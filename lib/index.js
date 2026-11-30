/**
 * dsh-skill-groups 的宿主半区。
 *
 * 做的事只有一件：让「技能组」成为**按工作区**生效的开关。
 *
 * 机制（这一版是唯一能在当前 DSH 里成立的机制，原因见下）：
 * 对「当前工作区未启用的组」里的每个 skill，在**本工作区项目根**的
 * `.dsh/skills/_hidden-<name>/SKILL.md` 写一份占位 SKILL.md，frontmatter 里
 * 关掉两个调用开关。官方 `skill-filesystem` provider 给出的项目根 rank 是 100，
 * 高于用户根的 400/500，同名时项目那份胜出 —— 于是这个 skill 不进模型目录。
 *
 * 为什么不用「注册一个 rank 更低的 provider」：
 * Web 产品里 `skill-filesystem` 是挂在 **agent preset 作用域**里的（宿主那行被
 * `dsh-web-app` 显式 disabled，见其 cordis.patch.yml 的注释「presets own local
 * discovery」）。注册表按层合并，**更近的层整体覆盖更远的层，rank 只在同层内比较**，
 * 所以宿主层 rank=1 的候选永远压不过预设层 rank=400 的候选。要让 provider 生效
 * 就得把本插件塞进 preset 声明，而那要求把 138 行的 `preset-standard` 整份抄进
 * profile 补丁，DSH 升级即失配 —— 用一个会被升级冲掉的补丁换一点点优雅，不划算。
 *
 * 三条设计边界：
 * 1. **只碰自己造的文件**：占位目录名统一 `_hidden-` 前缀、内容带水印；
 *    没有水印的同名目录一律不动（记进 conflicts）。
 * 2. **不动 skill 本体**：`~/.agents/skills` 里的文件、符号链接、frontmatter 全都原样。
 * 3. **cwd 不明就什么都不做**：拿不到工作区目录时不写任何占位，宁可多花 token，
 *    也不能因为一次解析失败把用户的 skill 全藏了。
 */
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { isLocalRequest } from './guard.js'
import { classifySkills } from './classify.js'
import {
  FORMAT_VERSION,
  STUB_MARKER,
  findProjectRoot,
  flattenGroups,
  inactiveMembers,
  effectiveActivation,
  normalizeDefaults,
  normalizeGroups,
  readActivation,
  readGroupFile,
  readSourceRegistry,
  rescanGroups,
  resolveSkillFile,
  resolveSource,
  scanAllSkills,
  seedGroupFile,
  skillRootsFor,
  stubDirName,
  syncStubs,
  workspaceStateFile,
  writeActivation,
  writeJsonAtomic,
} from './groups.js'

/** 插件名，同时也是日志前缀。 */
const PLUGIN_NAME = 'skill-groups'

/** 路由表；与浏览器半区 `lib/client.js` 里的 API 常量必须一致。 */
const ROUTES = {
  state: '/api/dsh-skill-groups/state',
  set: '/api/dsh-skill-groups/set',
  sync: '/api/dsh-skill-groups/sync',
  rescan: '/api/dsh-skill-groups/rescan',
  catalog: '/api/dsh-skill-groups/catalog',
  groups: '/api/dsh-skill-groups/groups',
  classify: '/api/dsh-skill-groups/classify',
  diagnose: '/api/dsh-skill-groups/diagnose',
  health: '/api/dsh-skill-groups/health',
}

/** 请求体上限：分组操作只有几十字节，64KB 足够且能挡住误用的巨块。 */
const BODY_LIMIT = 64 * 1024

/** 需要注入的宿主服务；`llm` 与 `agentDefaultModel` 只被「自动分组（消耗 token）」用到。 */
export const inject = ['webServer', 'skills', 'sessions', 'llm', 'agentDefaultModel']

/**
 * 写 JSON 响应。
 * @param {import('node:http').ServerResponse} res - 响应对象。
 * @param {number} status - HTTP 状态码。
 * @param {unknown} body - 响应体。
 * @returns {void}
 */
function writeJson(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify(body))
}

/**
 * 读 JSON 请求体。
 * @param {import('node:http').IncomingMessage} req - 请求对象。
 * @returns {Promise<Record<string, unknown>>} 解析后的对象。
 */
function readJsonBody(req) {
  return new Promise((resolvePromise, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > BODY_LIMIT) {
        reject(new Error('body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim()
      if (text === '') return resolvePromise({})
      try {
        const parsed = JSON.parse(text)
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return reject(new Error('body must be a JSON object'))
        }
        resolvePromise(parsed)
      } catch (error) {
        reject(error)
      }
    })
    req.on('error', reject)
  })
}

/**
 * 插件入口。
 * @param {object} ctx - 宿主插件上下文（webServer/skills/sessions）。
 * @param {object} [config] - 插件配置。
 * @param {string} [config.groupFile] - 分组文件路径覆盖。
 * @param {string} [config.dshHome] - DSH 配置根覆盖。
 * @param {string} [config.agentsHome] - 共享 agent 配置根覆盖。
 * @returns {void}
 */
export function apply(ctx, config) {
  const dshHome = config?.dshHome ?? process.env.DSH_HOME ?? join(homedir(), '.dsh')
  const agentsHome = config?.agentsHome ?? process.env.DSH_AGENTS_HOME ?? join(homedir(), '.agents')
  const groupFile = config?.groupFile ?? join(dshHome, 'skill-groups.json')
  // 来源登记表：DSH 不记录 skill 从哪来，得有一份可维护的「来源 → 名单」。
  const sourceFile = config?.sourceFile ?? join(dshHome, 'skill-sources.json')
  // 预设自带的内置 skill 目录（agent-preset 的 skills/，rank 600）。
  // 不列进管理页就永远看不到 office / dsh-doc 这类条目，也就无法给它们分组。
  // 取法优先读**活的 loader 行**：标准预设那一行的 `customSkillDirs` 就是指向内置目录的
  // `!!js` 表达式，loader 会把它求值进 `fiber.config`；拿不到才退回按安装目录猜。
  const bundledSkillDirs = () => {
    const dirs = []
    try {
      const loader = ctx.get('loader', false)
      const entries = typeof loader?.entries === 'function' ? loader.entries() : loader?.entries
      for (const entry of entries ?? []) {
        const rowName = entry?.name ?? entry?.options?.name
        if (typeof rowName !== 'string') continue
        if (rowName !== 'skill-filesystem' && !rowName.endsWith('/dsh-skill-filesystem')) continue
        for (const config of [entry.options?.config, entry.fiber?.config]) {
          if (config === null || typeof config !== 'object') continue
          if (Array.isArray(config.customSkillDirs)) {
            // 只收真实存在的目录：raw config 里可能还是 `!!js ...` 表达式字符串
            dirs.push(...config.customSkillDirs.filter((dir) => typeof dir === 'string' && dir !== '' && existsSync(dir)))
          }
        }
      }
    } catch (error) {
      ctx.logger.warn(error)
    }
    const installDir = process.env.DSH_INSTALL_DIR
    if (typeof installDir === 'string' && installDir !== '') {
      const guess = join(dirname(installDir), 'dsh-agent-preset', 'skills')
      if (existsSync(guess)) dirs.push(guess)
    }
    if (Array.isArray(config?.extraSkillRoots)) {
      dirs.push(...config.extraSkillRoots.filter((dir) => typeof dir === 'string' && dir !== ''))
    }
    return [...new Set(dirs)]
  }

  /**
   * 当前工作区的 cwd：显式覆盖 → 活动会话的工作区 → 进程 cwd。
   * @param {unknown} override - 请求里带的显式工作区。
   * @returns {string} 工作区目录。
   */
  const resolveCwd = (override) => {
    if (typeof override === 'string' && override.trim() !== '') return override
    try {
      const sessions = ctx.sessions
      if (typeof sessions?.list === 'function') {
        const found = sessions.list().find((session) => typeof session.header?.cwd === 'string' && session.header.cwd !== '')
        if (found !== undefined) return found.header.cwd
      }
    } catch (error) {
      ctx.logger.warn(error)
    }
    return process.cwd()
  }

  /**
   * 当前活动会话：DSH 的会话列表里第一个就是它（`resolveCwd` 也是这么取的）。
   *
   * 会话级勾选要靠它区分「同一个工作区里的不同对话」。字段名在各版本里不完全一致，
   * 这里按候选顺序取第一个非空字符串，并把命中的字段名一起返回，方便 `/state` 自证。
   * @returns {{id?: string, field?: string, cwd?: string}} 活动会话（拿不到 id 时只有 cwd）。
   */
  const currentSession = () => {
    try {
      const sessions = ctx.sessions
      if (typeof sessions?.list !== 'function') return {}
      const found = sessions.list()[0]
      if (found === undefined || found === null) return {}
      const cwd = typeof found.header?.cwd === 'string' ? found.header.cwd : undefined
      for (const field of ['id', 'sessionId', 'key', 'sid']) {
        for (const scope of [found, found.header]) {
          const value = scope?.[field]
          if (typeof value === 'string' && value !== '') return { id: value, field, cwd }
        }
      }
      return { cwd }
    } catch (error) {
      ctx.logger.warn(error)
      return {}
    }
  }

  /**
   * 解析「这次请求属于哪个会话」。
   *
   * 客户端最清楚用户此刻在看哪个对话，所以它传 `session` 就用它；
   * 没传（或传了空串）才回落到宿主侧的「最近活跃会话」。
   * @param {unknown} override - 客户端给的会话 id。
   * @returns {{id?: string, field?: string, cwd?: string}} 会话信息。
   */
  const resolveSession = (override) => {
    if (typeof override === 'string' && override.trim() !== '') {
      const local = currentSession()
      return { id: override.trim(), field: 'client', cwd: local.cwd }
    }
    return currentSession()
  }

  /**
   * 会话级勾选的存档：每个工作区一份，`{ sessions: { <会话 id>: [组名...] } }`。
   * @param {string} cwd - 工作区目录。
   * @returns {string} 存档路径。
   */
  const sessionStateFile = (cwd) => join(cwd, '.dsh', 'skill-groups-sessions.json')

  /**
   * 从请求 URL 上取客户端声明的会话 id（GET 与 POST 一样，都用 `?session=`）。
   * @param {import('node:http').IncomingMessage} req - 请求对象。
   * @returns {string | undefined} 会话 id。
   */
  const sessionFromUrl = (req) => {
    try {
      return new URL(req.url ?? '/', 'http://localhost').searchParams.get('session') ?? undefined
    } catch {
      return undefined
    }
  }

  /**
   * 读会话级勾选表；文件缺失或损坏都退化成空表。
   * @param {string} file - 存档路径。
   * @returns {Promise<Record<string, string[]>>} 会话 id → 组名列表。
   */
  const readSessionMap = async (file) => {
    try {
      const parsed = JSON.parse(await readFile(file, 'utf8'))
      const sessions = parsed?.sessions
      if (sessions === null || typeof sessions !== 'object') return {}
      return sessions
    } catch {
      return {}
    }
  }

  /**
   * 写某个会话的勾选（保留其它会话）。
   * @param {string} file - 存档路径。
   * @param {string} id - 会话 id。
   * @param {string[]} enabled - 该会话启用的组名。
   * @returns {Promise<void>} 写完 resolve。
   */
  const writeSessionEntry = async (file, id, enabled) => {
    const map = await readSessionMap(file)
    map[id] = [...enabled].sort()
    await writeJsonAtomic(file, { version: 1, sessions: map })
  }

  /**
   * 工作区里应该被遮蔽的 skill（= 未启用组的全部成员），以及组信息。
   *
   * 启用名单的优先级：**当前会话的勾选** → 工作区自己选过的 → 「默认启用」名单。
   * 会话级在最前面，所以同一个工作区里的不同对话可以各用各的组。
   * @param {string} cwd - 工作区目录。
   * @returns {Promise<{groups: object, activation: {enabled: string[]} | undefined, owners: Map<string, {group: string, title: string}>, effective: {enabled: string[], fromDefaults: boolean}, session: {id?: string, field?: string, fromSession: boolean}}>} 名单。
   */
  const ownersFor = async (cwd, sessionOverride) => {
    const { groups, defaults } = await readGroupFile(groupFile)
    const session = resolveSession(sessionOverride)
    const workspaceActivation = await readActivation(workspaceStateFile(cwd))
    let activation = workspaceActivation
    let fromSession = false
    if (typeof session.id === 'string') {
      const map = await readSessionMap(sessionStateFile(cwd))
      const picked = map[session.id]
      if (Array.isArray(picked)) {
        activation = { enabled: normalizeDefaults({ enabled: picked }, groups).enabled }
        fromSession = true
      }
    }
    // 都没写过时用「默认启用」名单——这就是「默认启用」的全部语义
    const effective = effectiveActivation(activation, defaults)
    const owners = new Map()
    for (const entry of inactiveMembers(groups, { enabled: effective.enabled })) {
      owners.set(entry.name, { group: entry.group, title: groups[entry.group]?.title ?? entry.group })
    }
    return { groups, defaults, effective, owners, session: { ...session, fromSession } }
  }

  /**
   * 占位文件落地的目录：**项目根**的 `.dsh/skills`。
   *
   * 官方 provider 的项目根是「最近的含 `.git` 的祖先，没有就用 cwd」，这里用同一个
   * 判定，否则写进工作区子目录时 rank 100 的覆盖条件就不成立了。
   * @param {string} cwd - 工作区目录。
   * @returns {string} 占位目录。
   */
  const projectSkillDir = (cwd) => join(findProjectRoot(cwd), '.dsh', 'skills')

  /**
   * 把某个工作区的占位文件对齐到当前名单。
   * @param {string} cwd - 工作区目录。
   * @returns {Promise<{skillDir: string, actions: object, owners: Map<string, object>}>} 动作结果。
   */
  const syncWorkspace = async (cwd, sessionOverride) => {
    const { owners, groups, effective } = await ownersFor(cwd, sessionOverride)
    const skillDir = projectSkillDir(cwd)
    // 名单为空也要跑一次：它会清掉此前留下的占位
    const actions = await syncStubs({ skillDir, owners })
    return { skillDir, actions, owners, groups, effective }
  }

  /**
   * 统计目录里当前有几个占位（用于显示「已同步 / 待同步」）。
   * @param {string} skillDir - 占位目录。
   * @returns {Promise<number>} 占位个数。
   */
  const countStubs = async (skillDir) => {
    try {
      const entries = await readdir(skillDir, { withFileTypes: true })
      return entries.filter((entry) => entry.isDirectory() && entry.name.startsWith('_hidden-')).length
    } catch {
      return 0
    }
  }

  /**
   * 组装面板/接口要的状态。
   * @param {string} cwd - 工作区目录。
   * @returns {Promise<object>} 状态对象。
   */
  const buildState = async (cwd, sessionOverride) => {
    const { groups, defaults } = await readGroupFile(groupFile)
    const stateFile = workspaceStateFile(cwd)
    const workspaceActivation = await readActivation(stateFile)
    // 会话级勾选优先；没有就用工作区那份（等价于「这个会话还没单独设过」）
    const session = resolveSession(sessionOverride)
    const sessionFile = sessionStateFile(cwd)
    const sessionMap = typeof session.id === 'string' ? await readSessionMap(sessionFile) : {}
    const sessionEnabled = typeof session.id === 'string' && Array.isArray(sessionMap[session.id])
      ? normalizeDefaults({ enabled: sessionMap[session.id] }, groups).enabled
      : undefined
    const activation = sessionEnabled === undefined ? workspaceActivation : { enabled: sessionEnabled }
    const effective = effectiveActivation(activation, defaults)
    const { duplicates } = flattenGroups(groups)
    const roots = skillRootsFor({ cwd, dshHome, agentsHome, bundledSkillDirs: bundledSkillDirs() })
    const skillDir = projectSkillDir(cwd)
    const list = []
    let expectStubs = 0
    for (const id of Object.keys(groups).sort()) {
      const group = groups[id]
      // available 统计「这一组里现在真能找到文件的」，界面据此显示可信数量
      let available = 0
      for (const skill of group.skills ?? []) {
        if (await resolveSkillFile(roots, skill) !== undefined) available += 1
      }
      const enabled = effective.enabled.includes(id)
      if (!enabled) expectStubs += available
      list.push({
        id,
        title: group.title,
        enabled,
        members: (group.skills ?? []).length,
        available,
        prefixes: group.prefixes ?? [],
      })
    }
    const stubCount = await countStubs(skillDir)
    return {
      cwd,
      groupFile,
      stateFile,
      stubDir: skillDir,
      // configured=false 表示这个工作区没自己选过，正按「默认启用」走
      configured: activation !== undefined,
      fromDefaults: effective.fromDefaults,
      defaults: defaults.enabled,
      // 会话级勾选的自证信息：谁在生效、用哪个字段当会话键、这个会话有没有单独设过
      session: {
        id: session.id,
        field: session.field,
        fromSession: sessionEnabled !== undefined,
        file: sessionFile,
      },
      synced: stubCount === expectStubs,
      stubCount,
      expectStubs,
      groups: list,
      duplicates,
    }
  }

  /**
   * 本机能看到的全部 skill：磁盘扫描 + 注册表补集。
   *
   * 光扫文件会漏掉「插件用 `ctx.skills.register()` 注册的 runtime skill」和
   * 「预设作用域里的 bundled skill」——它们没有磁盘上的 SKILL.md（`office`、
   * `office-docx` 就是这类），管理页因此永远列不出、也分不了组。这里用
   * `ctx.skills.list()` 把它们补进来，描述仍由注册表提供。
   * @param {string} cwd - 工作区目录。
   * @returns {Promise<Array<{name: string, description: string, path?: string, root?: string, registryOnly?: boolean}>>} skill 列表。
   */
  const collectAllSkills = async (cwd) => {
    const scanned = await scanAllSkills(skillRootsFor({ cwd, dshHome, agentsHome, bundledSkillDirs: bundledSkillDirs() }))
    const merged = new Map(scanned.map((skill) => [skill.name, skill]))
    try {
      const summaries = await ctx.skills.list({ cwd })
      for (const summary of summaries) {
        if (merged.has(summary.name)) continue
        merged.set(summary.name, {
          name: summary.name,
          description: summary.description,
          registryOnly: true,
        })
      }
    } catch (error) {
      ctx.logger.warn(error)
    }
    return [...merged.values()].sort((left, right) => left.name.localeCompare(right.name))
  }

  /**
   * 管理页要的全量数据：所有组 + 本机能选的全部 skill（含未被任何组收走的）。
   * @param {string} cwd - 工作区目录（决定项目根从而决定可见的项目 skill）。
   * @returns {Promise<object>} catalog。
   */
  const buildCatalog = async (cwd, sessionOverride) => {
    const { groups, defaults } = await readGroupFile(groupFile)
    const registry = await readSourceRegistry(sourceFile)
    // 与 buildState 同一套优先级：当前会话的勾选 → 工作区那份 → 默认启用名单
    const session = resolveSession(sessionOverride)
    const workspaceActivation = await readActivation(workspaceStateFile(cwd))
    const sessionMap = typeof session.id === 'string' ? await readSessionMap(sessionStateFile(cwd)) : {}
    const sessionEnabled = typeof session.id === 'string' && Array.isArray(sessionMap[session.id])
      ? normalizeDefaults({ enabled: sessionMap[session.id] }, groups).enabled
      : undefined
    const activation = sessionEnabled === undefined ? workspaceActivation : { enabled: sessionEnabled }
    const effective = effectiveActivation(activation, defaults)
    const { owned, duplicates } = flattenGroups(groups)
    const roots = skillRootsFor({ cwd, dshHome, agentsHome, bundledSkillDirs: bundledSkillDirs() })
    const skills = await collectAllSkills(cwd)
    const present = new Set(skills.map((skill) => skill.name))
    const list = Object.keys(groups).sort().map((id) => ({
      id,
      title: groups[id].title,
      prefixes: groups[id].prefixes ?? [],
      skills: groups[id].skills ?? [],
      available: (groups[id].skills ?? []).filter((name) => present.has(name)).length,
      enabled: effective.enabled.includes(id),
    }))
    // 每个 skill 带上推断出的来源；再按来源汇总一份，供界面分段显示与「按来源分组」
    const decorated = skills.map((skill) => ({
      name: skill.name,
      description: skill.description,
      group: owned.get(skill.name) ?? null,
      source: resolveSource(skill, registry),
    }))
    const bySource = new Map()
    for (const skill of decorated) {
      const key = skill.source === null ? '' : skill.source.id
      const bucket = bySource.get(key) ?? { id: key, label: skill.source === null ? null : skill.source.label, url: skill.source === null ? undefined : skill.source.url, skills: [] }
      bucket.skills.push(skill.name)
      bySource.set(key, bucket)
    }
    return {
      cwd,
      groupFile,
      sourceFile,
      roots,
      groups: list,
      skills: decorated,
      ungrouped: skills.filter((skill) => !owned.has(skill.name)).map((skill) => skill.name),
      sources: [...bySource.values()].sort((left, right) => (left.label ?? '').localeCompare(right.label ?? '')),
      // 默认启用名单与它的来源（工作区没自己选过时，enabled 就是从这份名单来的）
      defaults: defaults.enabled,
      fromDefaults: effective.fromDefaults,
      // 管理页据此显示「这些勾选是记在当前会话名下的」
      session: { id: session.id, field: session.field, fromSession: sessionEnabled !== undefined },
      duplicates,
    }
  }

  const routes = [
    {
      /**
       * 诊断：客户端半区的模块表里到底有没有我们。
       *
       * 现象与成因：宿主按「模块名」向浏览器投放客户端半区，名字对不上时**整套浏览器
       * 半区都不加载**（侧栏入口和工具行按钮一起消失），而宿主侧的 /health 一切正常，
       * 极容易被误判成「面板被隐藏」。这条路由把模块表原样吐出来，省得靠猜。
       */
      kind: 'exact',
      path: '/api/dsh-skill-groups/client-check',
      handler: async (req, res) => {
        if (!isLocalRequest(req)) return writeJson(res, 403, { error: 'forbidden: loopback-only' })
        if (req.method !== 'GET') return writeJson(res, 405, { error: `method not allowed: ${req.method}` })
        const report = {}
        const msg = (error) => (error instanceof Error ? error.message : String(error))
        /** 把一个模块表项压缩成可读摘要（Map 值可能是类实例，直接 JSON 化会变成 {}）。 */
        const preview = (value) => {
          if (value === null || typeof value !== 'object') return value
          const out = {}
          for (const key of ['name', 'id', 'package', 'url', 'file', 'path', 'version', 'length', 'source']) {
            if (value[key] !== undefined) out[key] = typeof value[key] === 'string' ? value[key].slice(0, 160) : value[key]
          }
          try {
            out.keys = Object.keys(value).slice(0, 16)
          } catch {
            out.keys = 'unreadable'
          }
          return out
        }
        /** Map / 普通对象都展开成 [key, preview] 列表。 */
        const entriesOf = (container, limit) => {
          const rows = []
          if (container instanceof Map) {
            for (const [key, value] of container) rows.push({ key: String(key), value: preview(value) })
          } else if (container !== null && typeof container === 'object') {
            for (const [key, value] of Object.entries(container)) rows.push({ key, value: preview(value) })
          }
          return rows.slice(0, limit)
        }
        let service
        try {
          service = ctx.get('clientModules', false)
        } catch (error) {
          report.get = msg(error)
        }
        report.service = service === undefined ? 'absent' : typeof service
        if (service !== undefined) {
          try {
            report.keys = Object.keys(service)
          } catch {
            report.keys = 'unreadable'
          }
          for (const field of ['table', 'sources']) {
            try {
              const container = service[field]
              report[field] = {
                type: container instanceof Map ? 'Map' : typeof container,
                size: container instanceof Map ? container.size : undefined,
                entries: entriesOf(container, 120),
              }
            } catch (error) {
              report[`${field}Error`] = msg(error)
            }
          }
          try {
            const container = service.responses
            const keys = container instanceof Map ? [...container.keys()] : Object.keys(container ?? {})
            report.responses = {
              type: container instanceof Map ? 'Map' : typeof container,
              size: keys.length,
              ours: keys.filter((key) => /skill-group/i.test(String(key))).map(String).slice(0, 20),
            }
          } catch (error) {
            report.responsesError = msg(error)
          }
          try {
            if (typeof service.readSourceMap === 'function') {
              const text = JSON.stringify(service.readSourceMap())
              report.sourceMap = text === undefined ? 'undefined' : text.slice(0, 2000)
            }
          } catch (error) {
            report.sourceMapError = msg(error)
          }
        }
        writeJson(res, 200, report)
      },
    },
    {
      kind: 'exact',
      path: ROUTES.state,
      handler: async (req, res) => {
        if (!isLocalRequest(req)) return writeJson(res, 403, { error: 'forbidden: loopback-only' })
        if (req.method !== 'GET') return writeJson(res, 405, { error: `method not allowed: ${req.method}` })
        try {
          const url = new URL(req.url ?? '/', 'http://localhost')
          const cwd = resolveCwd(url.searchParams.get('cwd') ?? undefined)
          writeJson(res, 200, await buildState(cwd, sessionFromUrl(req)))
        } catch (error) {
          ctx.logger.warn(error)
          writeJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
        }
      },
    },
    {
      kind: 'exact',
      path: ROUTES.set,
      handler: async (req, res) => {
        if (!isLocalRequest(req)) return writeJson(res, 403, { error: 'forbidden: loopback-only' })
        if (req.method !== 'POST') return writeJson(res, 405, { error: `method not allowed: ${req.method}` })
        try {
          const body = await readJsonBody(req)
          const enabled = body.enabled
          if (!Array.isArray(enabled) || !enabled.every((id) => typeof id === 'string')) {
            return writeJson(res, 400, { error: 'body must be {"enabled":["<group-id>", ...]}' })
          }
          const cwd = resolveCwd(body.cwd)
          // 工作区必须真实存在：写状态会 mkdir，路径写错就会凭空造出一个空工作区
          if (!existsSync(cwd)) {
            return writeJson(res, 400, { error: `workspace does not exist: ${cwd}` })
          }
          const { groups } = await readGroupFile(groupFile)
          const unknown = enabled.filter((id) => groups[id] === undefined)
          if (unknown.length > 0) {
            return writeJson(res, 400, { error: `unknown group: ${unknown.join(', ')}` })
          }
          // 分两种落盘口径，这是「一个对话一套勾选」的关键：
          // - 拿得到会话 id → **只**记到该会话名下。工作区那份保持不动，所以其它
          //   「还没单独设过」的对话不会跟着变（它们继续用工作区那份当起点）。
          // - 拿不到会话 id（老路径）→ 才写工作区那份。
          const session = resolveSession(sessionFromUrl(req))
          if (typeof session.id === 'string') {
            await writeSessionEntry(sessionStateFile(cwd), session.id, enabled)
          } else {
            await writeActivation(workspaceStateFile(cwd), enabled)
          }
          // 写完立刻对齐占位：官方 provider 监视项目根，占位增减会在下一次模型请求前
          // 触发目录重算，不需要重启也不需要轮询
          const result = await syncWorkspace(cwd, sessionFromUrl(req))
          writeJson(res, 200, { ...(await buildState(cwd, sessionFromUrl(req))), actions: result.actions })
        } catch (error) {
          ctx.logger.warn(error)
          writeJson(res, 400, { error: error instanceof Error ? error.message : String(error) })
        }
      },
    },
    {
      kind: 'exact',
      path: ROUTES.sync,
      handler: async (req, res) => {
        if (!isLocalRequest(req)) return writeJson(res, 403, { error: 'forbidden: loopback-only' })
        if (req.method !== 'POST') return writeJson(res, 405, { error: `method not allowed: ${req.method}` })
        try {
          const body = await readJsonBody(req)
          const cwd = resolveCwd(body.cwd)
          if (!existsSync(cwd)) {
            return writeJson(res, 400, { error: `workspace does not exist: ${cwd}` })
          }
          const result = await syncWorkspace(cwd, sessionFromUrl(req))
          writeJson(res, 200, { ...(await buildState(cwd, sessionFromUrl(req))), actions: result.actions })
        } catch (error) {
          ctx.logger.warn(error)
          writeJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
        }
      },
    },
    {
      kind: 'exact',
      path: ROUTES.rescan,
      handler: async (req, res) => {
        if (!isLocalRequest(req)) return writeJson(res, 403, { error: 'forbidden: loopback-only' })
        if (req.method !== 'POST') return writeJson(res, 405, { error: `method not allowed: ${req.method}` })
        try {
          const body = await readJsonBody(req)
          const cwd = resolveCwd(body.cwd)
          // 没有分组文件时先落一份种子，用户点一次「扫描」就能用
          const loaded = existsSync(groupFile) ? await readGroupFile(groupFile) : { groups: seedGroupFile().groups, defaults: { enabled: [] } }
          const existing = loaded.groups
          // 重扫只改成员，不该动「默认启用」名单
          const previousDefaults = loaded.defaults
          const roots = [
            join(agentsHome, 'skills'),
            join(dshHome, 'skills'),
            ...bundledSkillDirs(),
          ]
          const { groups, report } = await rescanGroups({ groups: existing, roots })
          // 名单变了，但「默认启用」名单要原样保留
          await writeJsonAtomic(groupFile, { version: FORMAT_VERSION, groups, defaults: previousDefaults })
          // 名单变了，本工作区的占位要跟着对齐
          const result = existsSync(cwd) ? await syncWorkspace(cwd, sessionFromUrl(req)) : { actions: {} }
          writeJson(res, 200, { ...(await buildState(cwd, sessionFromUrl(req))), report, actions: result.actions })
        } catch (error) {
          ctx.logger.warn(error)
          writeJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
        }
      },
    },
    {
      kind: 'exact',
      path: ROUTES.catalog,
      handler: async (req, res) => {
        if (!isLocalRequest(req)) return writeJson(res, 403, { error: 'forbidden: loopback-only' })
        if (req.method !== 'GET') return writeJson(res, 405, { error: `method not allowed: ${req.method}` })
        try {
          const url = new URL(req.url ?? '/', 'http://localhost')
          const cwd = resolveCwd(url.searchParams.get('cwd') ?? undefined)
          writeJson(res, 200, await buildCatalog(cwd, sessionFromUrl(req)))
        } catch (error) {
          ctx.logger.warn(error)
          writeJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
        }
      },
    },
    {
      kind: 'exact',
      path: ROUTES.groups,
      handler: async (req, res) => {
        if (!isLocalRequest(req)) return writeJson(res, 403, { error: 'forbidden: loopback-only' })
        if (req.method !== 'POST') return writeJson(res, 405, { error: `method not allowed: ${req.method}` })
        try {
          const body = await readJsonBody(req)
          const normalized = normalizeGroups(body.groups)
          if (!normalized.ok) return writeJson(res, 400, { error: normalized.error })
          // defaults 是「默认启用」名单：允许客户端一起交回；没给就保留文件里原有的
          const previous = await readGroupFile(groupFile)
          const defaults = body.defaults === undefined
            ? previous.defaults
            : normalizeDefaults(body.defaults, normalized.groups)
          const cwd = resolveCwd(body.cwd)
          await writeJsonAtomic(groupFile, { version: FORMAT_VERSION, groups: normalized.groups, defaults })
          // 名单或默认启用变了：本工作区的占位要跟着对齐
          if (existsSync(cwd)) await syncWorkspace(cwd, sessionFromUrl(req))
          writeJson(res, 200, await buildCatalog(cwd, sessionFromUrl(req)))
        } catch (error) {
          ctx.logger.warn(error)
          writeJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
        }
      },
    },
    {
      kind: 'exact',
      path: ROUTES.classify,
      handler: async (req, res) => {
        if (!isLocalRequest(req)) return writeJson(res, 403, { error: 'forbidden: loopback-only' })
        if (req.method !== 'POST') return writeJson(res, 405, { error: `method not allowed: ${req.method}` })
        try {
          const body = await readJsonBody(req)
          const cwd = resolveCwd(body.cwd)
          // 只把「谁都没收走」的 skill 交给模型：已经分好的组不动，省钱也避免它乱改
          const { groups, defaults: previousDefaults } = await readGroupFile(groupFile)
          const { owned } = flattenGroups(groups)
          const scanned = await collectAllSkills(cwd)
          const pending = scanned.filter((skill) => !owned.has(skill.name))
          if (pending.length === 0) {
            return writeJson(res, 200, { ...(await buildCatalog(cwd, sessionFromUrl(req))), report: { classified: 0, created: [], groups: [] } })
          }
          const existingGroups = Object.keys(groups).sort().map((id) => ({ id, title: groups[id].title }))
          const result = await classifySkills({ ctx, skills: pending, existingGroups })
          if (!result.ok) return writeJson(res, 502, { error: result.error })

          const next = Object.keys(groups).sort().map((id) => ({
            id,
            title: groups[id].title,
            prefixes: groups[id].prefixes ?? [],
            skills: [...(groups[id].skills ?? [])],
          }))
          const created = []
          for (const [name, groupId] of result.assignments) {
            const target = next.find((group) => group.id === groupId) ?? (() => {
              const fresh = { id: groupId, title: groupId, prefixes: [], skills: [] }
              next.push(fresh)
              created.push(groupId)
              return fresh
            })()
            if (!target.skills.includes(name)) target.skills = [...target.skills, name].sort()
          }
          await writeJsonAtomic(groupFile, {
            version: FORMAT_VERSION,
            groups: Object.fromEntries(next.map((group) => [group.id, {
              title: group.title,
              prefixes: group.prefixes,
              skills: group.skills,
            }])),
            // 保留「默认启用」名单：模型分组不该把它冲掉
            defaults: previousDefaults,
          })
          // 模型新建的组也顺手在当前工作区启用：分组是整理，不该让 skill 从目录里消失
          if (created.length > 0) {
            // 工作区没自己选过时以「默认启用」为基底，避免把默认名单当空表覆盖掉
            const effectiveNow = effectiveActivation(await readActivation(workspaceStateFile(cwd)), previousDefaults)
            const enabled = new Set(effectiveNow.enabled)
            for (const id of created) enabled.add(id)
            if (existsSync(cwd)) await writeActivation(workspaceStateFile(cwd), [...enabled])
          }
          if (existsSync(cwd)) await syncWorkspace(cwd, sessionFromUrl(req))
          writeJson(res, 200, {
            ...(await buildCatalog(cwd, sessionFromUrl(req))),
            report: {
              classified: result.assignments.size,
              created,
              groups: [...result.groups].map(([id, title]) => ({ id, title })),
            },
          })
        } catch (error) {
          ctx.logger.warn(error)
          writeJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
        }
      },
    },
    {
      kind: 'exact',
      path: ROUTES.diagnose,
      handler: async (req, res) => {
        if (!isLocalRequest(req)) return writeJson(res, 403, { error: 'forbidden: loopback-only' })
        if (req.method !== 'GET') return writeJson(res, 405, { error: `method not allowed: ${req.method}` })
        try {
          const url = new URL(req.url ?? '/', 'http://localhost')
          const cwd = resolveCwd(url.searchParams.get('cwd') ?? undefined)
          const { owners } = await ownersFor(cwd)
          const skillDir = projectSkillDir(cwd)
          // 直接问注册表：这些名字最终赢的是谁、模型还能不能看到。
          // 这是唯一能自证「遮蔽真的生效」的读法——技能中心面板读的是文件系统扫描与
          // 自己的合并优先级，看不出注册表实际选了哪一份。
          const summaries = await ctx.skills.list({ cwd })
          const byName = new Map(summaries.map((summary) => [summary.name, summary]))
          const rows = []
          for (const [name, info] of owners) {
            const winning = byName.get(name)
            let stub = 'missing'
            try {
              const text = await readFile(join(skillDir, stubDirName(name), 'SKILL.md'), 'utf8')
              stub = text.includes(STUB_MARKER) ? 'present' : 'foreign'
            } catch {
              stub = 'missing'
            }
            rows.push({
              name,
              group: info.group,
              stub,
              winningProvider: winning?.provider ?? null,
              winningSource: winning?.source ?? null,
              modelInvocable: winning === undefined ? null : winning.invocation.modelInvocable,
              hiddenFromModel: winning === undefined ? null : winning.invocation.modelInvocable === false,
            })
          }
          writeJson(res, 200, {
            cwd,
            stubDir: skillDir,
            marker: STUB_MARKER,
            hidden: rows.length,
            stillVisible: rows.filter((row) => row.hiddenFromModel === false).map((row) => row.name),
            rows,
          })
        } catch (error) {
          ctx.logger.warn(error)
          writeJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
        }
      },
    },
    {
      kind: 'exact',
      path: ROUTES.health,
      handler: async (req, res) => {
        if (!isLocalRequest(req)) return writeJson(res, 403, { error: 'forbidden: loopback-only' })
        if (req.method !== 'GET') return writeJson(res, 405, { error: `method not allowed: ${req.method}` })
        writeJson(res, 200, {
          ok: true,
          plugin: PLUGIN_NAME,
          groupFile,
          groupFileExists: existsSync(groupFile),
          marker: STUB_MARKER,
        })
      },
    },
  ]

  ctx.effect(() => {
    const disposers = routes.map((route) => ctx.webServer.register(route))
    return () => {
      for (const dispose of disposers) dispose()
    }
  }, 'skill-groups: routes')
}

/** 供测试与文档引用。 */
export { ROUTES }
