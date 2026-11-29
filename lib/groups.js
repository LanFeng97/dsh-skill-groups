/**
 * 技能组的数据层：分组文件、工作区启用状态、SKILL.md 定位与 frontmatter 解析。
 *
 * 这里刻意只依赖 node 核心模块、不含任何 DSH 运行时对象，因此 tools/selftest.mjs
 * 能直接用 node 跑这一层，不需要起宿主。
 *
 * 两条铁律：
 * 1. 坏文件一律降级成「空状态」，绝不让分组文件的问题把 skill 目录搞坏；
 * 2. 任何写盘都是先写 .tmp 再改名（Windows 上 rename 覆盖是原子的），
 *    避免写一半崩溃留下半个 JSON。
 */
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'

/** 分组文件与工作区状态文件的格式版本，将来改结构时用它识别旧文件。 */
export const FORMAT_VERSION = 1

/** 组名长度上限：够写「游戏制作、发布、核心系统开发」这类描述性名字。 */
const GROUP_NAME_MAX = 60

/**
 * 组名是否合法。
 *
 * **组名就是唯一标识**（分组文件的键、`enabled` / `defaults` 里存的值），
 * 所以这里只要求「非空、不超长、无控制字符」，允许中文与空格——用户看到的名字
 * 与系统内部用的名字是同一个，不再有第二个看不见的 id。
 * @param {unknown} name - 候选组名。
 * @returns {boolean} 是否合法。
 */
export function isValidGroupName(name) {
  return typeof name === 'string'
    && name.trim() !== ''
    && name.length <= GROUP_NAME_MAX
    // eslint-disable-next-line no-control-regex
    && !/[\u0000-\u001f]/.test(name)
    && name !== 'default'
}

/**
 * 找项目根：最近的含 `.git` 的祖先目录；没有就退回 cwd 本身。
 * 与官方 skill-filesystem 的项目根判定保持一致，否则同一工作区两侧算出的
 * `.dsh/skills` 会不是同一个目录。
 * @param {string} cwd - 工作区目录（绝对路径）。
 * @returns {string} 项目根。
 */
export function findProjectRoot(cwd) {
  let current = resolve(cwd)
  for (;;) {
    if (existsSync(join(current, '.git'))) return current
    const parent = dirname(current)
    if (parent === current) return resolve(cwd)
    current = parent
  }
}

/**
 * 该工作区下要查的 skill 根，按官方 rank 顺序（先项目、再自定义、后用户、最后内置）。
 * 只用于「按组名把某个 skill 的 SKILL.md 找出来」与「列全量」，不参与发现逻辑。
 * @param {{cwd: string, customSkillDirs?: string[], dshHome: string, agentsHome: string, bundledSkillDirs?: string[]}} options - 解析入参。
 * @returns {string[]} 去重后的根目录列表。
 */
export function skillRootsFor({ cwd, customSkillDirs = [], dshHome, agentsHome, bundledSkillDirs = [] }) {
  const projectRoot = findProjectRoot(cwd)
  const candidates = [
    join(projectRoot, '.dsh', 'skills'),
    join(projectRoot, '.agents', 'skills'),
    ...customSkillDirs,
    join(dshHome, 'skills'),
    join(agentsHome, 'skills'),
    // 预设自带的内置 skill（rank 600）：不列进来，管理页就看不到 office / dsh-doc 这类条目
    ...bundledSkillDirs,
  ]
  const seen = new Set()
  const roots = []
  for (const candidate of candidates) {
    if (typeof candidate !== 'string' || candidate.trim() === '') continue
    const normalized = resolve(candidate)
    if (seen.has(normalized)) continue
    seen.add(normalized)
    roots.push(normalized)
  }
  return roots
}

/**
 * 读取分组文件。缺失、损坏、结构不对都退化成空分组，不抛异常。
 *
 * `defaults.enabled` 是「默认启用」名单：某个工作区**没有**自己的状态文件时，
 * 会话就按这份名单启用组。工作区一旦自己选过（写过状态文件），就以它为准。
 * @param {string} file - 分组文件绝对路径。
 * @returns {Promise<{version: number, groups: Record<string, {title?: string, prefixes?: string[], skills?: string[]}>, defaults: {enabled: string[]}}>} 分组定义。
 */
export async function readGroupFile(file) {
  const empty = { version: FORMAT_VERSION, groups: {}, defaults: { enabled: [] } }
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'))
    if (parsed === null || typeof parsed !== 'object' || typeof parsed.groups !== 'object' || parsed.groups === null) {
      return empty
    }
    const groups = {}
    for (const [id, raw] of Object.entries(parsed.groups)) {
      if (!isValidGroupName(id) || raw === null || typeof raw !== 'object') continue
      groups[id] = {
        // 组名 = 键。旧文件里的 `title` 只在键还是英文短名时才用（迁移期兼容），
        // 新写出的文件不再带 title 字段。
        title: typeof raw.title === 'string' && raw.title.trim() !== '' ? raw.title.trim() : id,
        // prefixes 只用于「重新扫描」时按前缀把新 skill 收进来
        prefixes: Array.isArray(raw.prefixes)
          ? raw.prefixes.filter((prefix) => typeof prefix === 'string' && prefix !== '')
          : [],
        skills: Array.isArray(raw.skills)
          ? [...new Set(raw.skills.filter((name) => typeof name === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)))].sort()
          : [],
      }
    }
    const defaults = normalizeDefaults(parsed.defaults)
    return { version: FORMAT_VERSION, groups, defaults }
  } catch {
    return empty
  }
}

/**
 * 规范化「默认启用」名单：只保留真实存在的组 id，去重排序。
 * @param {unknown} raw - 分组文件里的 `defaults` 字段。
 * @param {Record<string, unknown>} [groups] - 当前分组定义（给了就顺带过滤掉不存在的 id）。
 * @returns {{enabled: string[]}} 默认启用名单。
 */
export function normalizeDefaults(raw, groups) {
  const list = raw !== null && typeof raw === 'object' && Array.isArray(raw.enabled) ? raw.enabled : []
  const known = groups === undefined ? undefined : new Set(Object.keys(groups))
  const enabled = [...new Set(list.filter((id) => isValidGroupName(id) && (known === undefined || known.has(id))))].sort()
  return { enabled }
}

/**
 * 某个工作区实际生效的启用名单：有自己的状态文件就用它，否则回落到默认启用。
 * @param {{enabled: string[]} | undefined} activation - 工作区状态（可能不存在）。
 * @param {{enabled: string[]}} defaults - 默认启用名单。
 * @returns {{enabled: string[], fromDefaults: boolean}} 生效名单与其来源。
 */
export function effectiveActivation(activation, defaults) {
  if (activation !== undefined) return { enabled: activation.enabled, fromDefaults: false }
  return { enabled: defaults.enabled, fromDefaults: true }
}

/**
 * 原子写 JSON：先写 `<file>.tmp` 再改名。
 * @param {string} file - 目标文件绝对路径。
 * @param {unknown} value - 要落盘的值。
 * @returns {Promise<void>} 写完后 resolve。
 */
export async function writeJsonAtomic(file, value) {
  await mkdir(dirname(file), { recursive: true })
  const temporary = `${file}.tmp`
  // 显式 utf8：Windows 默认代码页会把中文标题写成乱码
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  await rename(temporary, file)
}

/**
 * 工作区启用状态文件的位置：`<工作区>/.dsh/skill-groups.json`。
 * 放在工作区里而不是全局，正是「按工作区选组」这条需求的落点。
 * @param {string} cwd - 工作区目录。
 * @returns {string} 状态文件绝对路径。
 */
export function workspaceStateFile(cwd) {
  return join(resolve(cwd), '.dsh', 'skill-groups.json')
}

/**
 * 读取工作区的启用状态。文件不存在返回 `undefined`（区分「没配过」与「配了空」）。
 * @param {string} file - 状态文件绝对路径。
 * @returns {Promise<{version: number, enabled: string[]} | undefined>} 状态或 undefined。
 */
export async function readActivation(file) {
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'))
    if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.enabled)) return undefined
    return {
      version: FORMAT_VERSION,
      enabled: [...new Set(parsed.enabled.filter((id) => typeof id === 'string'))],
    }
  } catch {
    return undefined
  }
}

/**
 * 写入工作区的启用状态。
 * @param {string} file - 状态文件绝对路径。
 * @param {string[]} enabled - 启用的组 id。
 * @returns {Promise<void>} 写完后 resolve。
 */
export async function writeActivation(file, enabled) {
  await writeJsonAtomic(file, {
    version: FORMAT_VERSION,
    enabled: [...new Set(enabled)].sort(),
    updatedAt: new Date().toISOString(),
  })
}

/**
 * 把一个 YAML 标量还原成字符串。
 * 支持双引号、单引号与裸值；不支持的写法按原文返回，不猜。
 * @param {string} raw - 冒号右侧的原文。
 * @returns {string} 解析结果。
 */
function scalarOf(raw) {
  const value = raw.trim()
  if (value === '') return ''
  const first = value[0]
  if (first === '"' || first === "'") {
    const last = value.lastIndexOf(first)
    if (last > 0) return value.slice(1, last)
  }
  return value
}

/**
 * 把 YAML 前导块的布尔写法统一成 true/false/undefined。
 * 与官方 provider 的严格语法一致：true/false、yes/no、on/off、1/0（大小写不敏感）。
 * 认不出来就返回 undefined，表示「没写或写坏了」，交给调用方按默认处理。
 * @param {string} raw - 原始值。
 * @returns {boolean | undefined} 解析结果。
 */
export function booleanOf(raw) {
  if (typeof raw !== 'string') return undefined
  const value = raw.trim().toLowerCase()
  if (value === 'true' || value === 'yes' || value === 'on' || value === '1') return true
  if (value === 'false' || value === 'no' || value === 'off' || value === '0') return false
  return undefined
}

/**
 * 解析 SKILL.md 的 frontmatter。
 *
 * 只需要 `name`/`description`/两个调用开关，因此实现很小：逐行读 key，
 * 遇到 `|`/`>` 块标量就吃掉后续缩进行，遇到其它嵌套键（例如 `metadata:`）
 * 就整块跳过。更花哨的 YAML 交给官方 provider，本插件只做「足够遮蔽」的判断。
 *
 * @param {string} text - SKILL.md 全文。
 * @returns {{name: string, description: string, whenToUse?: string, modelInvocable: boolean, userInvocable: boolean, body: string} | undefined} 解析结果；不合规时 undefined。
 */
export function parseSkillFile(text) {
  if (typeof text !== 'string') return undefined
  const source = text.startsWith('\uFEFF') ? text.slice(1) : text
  const lines = source.split(/\r?\n/)
  if (lines[0]?.trim() !== '---') return undefined
  let end = -1
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index].trim() === '---') {
      end = index
      break
    }
  }
  if (end < 0) return undefined

  const fields = new Map()
  let index = 1
  while (index < end) {
    const line = lines[index]
    index += 1
    const match = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(line)
    if (match === null) continue
    const key = match[1]
    const rest = match[2]
    // 块标量：`key: |` 或 `key: >`，后续所有缩进行都属于它的值
    if (/^[|>][-+]?$/.test(rest.trim())) {
      const collected = []
      while (index < end) {
        const next = lines[index]
        if (next.trim() === '') {
          collected.push('')
          index += 1
          continue
        }
        if (/^\s/.test(next)) {
          collected.push(next.replace(/^\s+/, ''))
          index += 1
          continue
        }
        break
      }
      fields.set(key, collected.join(' ').trim())
      continue
    }
    // 空值代表嵌套块（`metadata:` 之类）：把它的直接子键收进一个子表。
    // 这样 `metadata.author` / `metadata.url` 能被读出来当作来源线索，
    // 而不是像以前那样整块丢掉（那一版会让「按来源分组」无从下手）。
    if (rest.trim() === '') {
      const nested = {}
      while (index < end) {
        const next = lines[index]
        if (next.trim() === '') {
          index += 1
          continue
        }
        if (!/^\s/.test(next)) break
        const child = /^\s+([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(next)
        if (child !== null) nested[child[1]] = scalarOf(child[2])
        index += 1
      }
      fields.set(key, Object.keys(nested).length > 0 ? nested : '')
      continue
    }
    fields.set(key, scalarOf(rest))
  }

  const name = (fields.get('name') ?? '').trim()
  const description = (fields.get('description') ?? '').trim()
  // 与官方 provider 同一条门槛：名字是 kebab-case、描述非空，否则官方根本不会收录它
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || description === '') return undefined
  const whenToUse = (fields.get('whenToUse') ?? '').trim()
  const disableModel = booleanOf(fields.get('disable-model-invocation'))
  const userInvocable = booleanOf(fields.get('user-invocable'))
  const rawMetadata = fields.get('metadata')
  const metadata = rawMetadata !== null && typeof rawMetadata === 'object' ? rawMetadata : {}
  return {
    name,
    description,
    whenToUse: whenToUse === '' ? undefined : whenToUse,
    modelInvocable: disableModel !== true,
    userInvocable: userInvocable !== false,
    // 只留来源判定用得上的两个：作者与仓库地址
    author: typeof metadata.author === 'string' ? metadata.author.trim() : undefined,
    url: typeof metadata.url === 'string' ? metadata.url.trim() : undefined,
    body: lines.slice(end + 1).join('\n').replace(/^\n+/, ''),
  }
}

/**
 * 读取一个 SKILL.md 并解析；读不到或解析失败返回 undefined。
 * @param {string} file - SKILL.md 绝对路径。
 * @returns {Promise<ReturnType<typeof parseSkillFile>>} 解析结果。
 */
export async function readSkillFile(file) {
  try {
    return parseSkillFile(await readFile(file, 'utf8'))
  } catch {
    return undefined
  }
}

/**
 * 在给定根里按 skill 名找 SKILL.md：先看目录型 `<root>/<name>/SKILL.md`，
 * 再看单文件型 `<root>/<name>.md`。
 * @param {string[]} roots - 根目录列表（已按优先级排好）。
 * @param {string} name - skill 名。
 * @returns {Promise<string | undefined>} 命中的 SKILL.md 绝对路径。
 */
export async function resolveSkillFile(roots, name) {
  for (const root of roots) {
    const bundled = join(root, name, 'SKILL.md')
    if (existsSync(bundled)) return bundled
    const flat = join(root, `${name}.md`)
    if (existsSync(flat)) return flat
  }
  return undefined
}

/**
 * 把「组 → 名单」摊平成「skill 名 → 组 id」。
 * 同名 skill 出现在多个组时，按组 id 字典序取第一个并给出重复项，避免静默丢信息。
 * @param {Record<string, {skills?: string[]}>} groups - 分组定义。
 * @returns {{owned: Map<string, string>, duplicates: Array<{name: string, groups: string[]}>}} 归属表与重复项。
 */
export function flattenGroups(groups) {
  const idOrder = Object.keys(groups).sort()
  const buckets = new Map()
  for (const id of idOrder) {
    for (const name of groups[id].skills ?? []) {
      const list = buckets.get(name) ?? []
      list.push(id)
      buckets.set(name, list)
    }
  }
  const owned = new Map()
  const duplicates = []
  for (const [name, ids] of buckets) {
    owned.set(name, ids[0])
    if (ids.length > 1) duplicates.push({ name, groups: ids })
  }
  return { owned, duplicates }
}

/**
 * 扫出这批根目录里所有可用的 skill（同名取最先出现的根，与官方 rank 顺序一致）。
 *
 * 管理页要的是「本机能选的 skill 全集」，所以这里不按组分，只负责把名字、描述、
 * 路径捞出来。带本插件水印的占位文件会被跳过——否则 `_hidden-*` 会把被遮蔽的
 * skill 以占位描述再加回来，管理页看起来就像有两个同名条目。
 *
 * @param {string[]} roots - 已按优先级排好的根目录。
 * @returns {Promise<Array<{name: string, description: string, path: string, root: string, author?: string, url?: string}>>} skill 列表（按名字排序）。
 */
export async function scanAllSkills(roots) {
  const seen = new Map()
  for (const root of roots) {
    let entries = []
    try {
      entries = await readdir(root, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const name = entry.name.endsWith('.md') ? entry.name.slice(0, -3) : entry.name
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || seen.has(name)) continue
      const bundled = join(root, name, 'SKILL.md')
      const flat = join(root, `${name}.md`)
      const file = existsSync(bundled) ? bundled : existsSync(flat) ? flat : undefined
      if (file === undefined) continue
      let text
      try {
        text = await readFile(file, 'utf8')
      } catch {
        continue
      }
      if (text.includes(STUB_MARKER)) continue
      const parsed = parseSkillFile(text)
      if (parsed === undefined || parsed.name !== name) continue
      seen.set(name, {
        name,
        description: parsed.description,
        path: file,
        root,
        author: parsed.author,
        url: parsed.url,
      })
    }
  }
  return [...seen.values()].sort((left, right) => left.name.localeCompare(right.name))
}

/**
 * 来源登记表。DSH 本身不记录 skill 从哪来，而绝大多数 SKILL.md 的 frontmatter
 * 也没有 author/url —— 所以「按来源分组」必须有一份可维护的登记：来源 → 名单。
 *
 * 结构（`$DSH_HOME/skill-sources.json`）：
 * ```json
 * { "version": 1, "sources": { "mattpocock": { "label": "mattpocock/skills",
 *   "url": "https://github.com/mattpocock/skills", "skills": ["grilling", "..."] } } }
 * ```
 * 坏文件按空表降级，绝不因为登记表坏了让管理页打不开。
 * @param {string} file - 登记表绝对路径。
 * @returns {Promise<{version: number, sources: Record<string, {label: string, url?: string, skills: string[]}>}>} 登记表。
 */
export async function readSourceRegistry(file) {
  const empty = { version: FORMAT_VERSION, sources: {} }
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'))
    if (parsed === null || typeof parsed !== 'object' || parsed.sources === null || typeof parsed.sources !== 'object') {
      return empty
    }
    const sources = {}
    for (const [id, raw] of Object.entries(parsed.sources)) {
      if (!/^[a-z0-9][a-z0-9-]*$/.test(id) || raw === null || typeof raw !== 'object') continue
      sources[id] = {
        label: typeof raw.label === 'string' && raw.label.trim() !== '' ? raw.label.trim() : id,
        url: typeof raw.url === 'string' && raw.url.trim() !== '' ? raw.url.trim() : undefined,
        skills: Array.isArray(raw.skills)
          ? [...new Set(raw.skills.filter((name) => typeof name === 'string'))]
          : [],
      }
    }
    return { version: FORMAT_VERSION, sources }
  } catch {
    return empty
  }
}

/**
 * 把任意字符串压成可做组 id / 来源 id 的短名。
 * @param {string} value - 原始文本（作者名、仓库 owner 等）。
 * @returns {string} 小写、连字符分隔的短名。
 */
export function slugOf(value) {
  return String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/**
 * 判定一个 skill 的来源。优先级：登记表 → frontmatter 的 `metadata.url` → `metadata.author`。
 *
 * 登记表排第一是因为它才是权威：上游仓库里绝大多数 SKILL.md 根本不写 author/url，
 * 只靠 frontmatter 会得到「29 个 skill 只认出 2 个来源」这种结果。
 * @param {{name: string, url?: string, author?: string}} skill - 一个已扫描到的 skill。
 * @param {{sources: Record<string, {label: string, url?: string, skills: string[]}>}} registry - 来源登记表。
 * @returns {{id: string, label: string, url?: string} | null} 来源；认不出返回 null。
 */
export function resolveSource(skill, registry) {
  for (const [id, entry] of Object.entries(registry?.sources ?? {})) {
    if (entry.skills.includes(skill.name)) return { id, label: entry.label, url: entry.url }
  }
  // 有的作者把网址写进 `metadata.author`，两个字段都当链接看
  const looksLikeUrl = (value) => typeof value === 'string' && /^https?:\/\//i.test(value.trim())
  const link = looksLikeUrl(skill.url) ? skill.url : looksLikeUrl(skill.author) ? skill.author : undefined
  if (link !== undefined) {
    // github.com/<owner>/<repo> → 组 id 取 owner；只给了 owner（个人主页链接）就只用 owner
    const github = /github\.com\/([^/]+)(?:\/([^/#?]+))?/i.exec(link)
    if (github !== null) {
      const owner = github[1]
      const repo = typeof github[2] === 'string' ? github[2].replace(/\.git$/, '') : ''
      if (repo !== '') return { id: slugOf(owner), label: `${owner}/${repo}`, url: `https://github.com/${owner}/${repo}` }
      return { id: slugOf(owner), label: owner, url: `https://github.com/${owner}` }
    }
    return { id: slugOf(link.replace(/^https?:\/\//, '')), label: link, url: link }
  }
  if (typeof skill.author === 'string' && skill.author.trim() !== '') {
    return { id: slugOf(skill.author), label: skill.author.trim() }
  }
  return null
}

/**
 * 校验并规范化一份「组 → 名单」文档，供管理页整份保存。
 *
 * 整份写入是最小的写模型：客户端改完就交回来，服务端只做形状校验与原子落盘，
 * 不需要 diff 协议，也不会因为并发的小操作把文件写成半成品。
 *
 * @param {unknown} raw - 请求里的 groups 对象。
 * @returns {{ok: true, groups: Record<string, {title: string, prefixes: string[], skills: string[]}>} | {ok: false, error: string}} 结果。
 */
export function normalizeGroups(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'groups must be an object keyed by group name' }
  }
  const groups = {}
  for (const [id, value] of Object.entries(raw)) {
    if (!isValidGroupName(id)) {
      return { ok: false, error: `组名「${id}」不可用（不能为空、不超过 ${GROUP_NAME_MAX} 字、不能含控制字符）` }
    }
    if (value === null || typeof value !== 'object') {
      return { ok: false, error: `组「${id}」必须是一个对象` }
    }
    const prefixes = Array.isArray(value.prefixes)
      ? value.prefixes.filter((prefix) => typeof prefix === 'string' && prefix.trim() !== '').map((prefix) => prefix.trim())
      : []
    const skills = Array.isArray(value.skills)
      ? [...new Set(value.skills.filter((name) => typeof name === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)))].sort()
      : []
    groups[id] = { prefixes, skills }
  }
  return { ok: true, groups }
}

/**
 * 重新扫描：把每个带 `prefixes` 的组按根目录当前内容重算名单。
 *
 * 只扫「目录名或文件名命中前缀」的条目，并用 SKILL.md 是否可解析做校验，
 * 因此表单里写了个不存在的名字不会进名单。没有声明 prefixes 的组原样保留。
 *
 * @param {{groups: Record<string, {title?: string, prefixes?: string[], skills?: string[]}>, roots: string[]}} options - 入参。
 * @returns {Promise<{groups: Record<string, {title?: string, prefixes?: string[], skills?: string[]}>, report: Array<{id: string, before: number, after: number}>}>} 新分组定义与变更报告。
 */
export async function rescanGroups({ groups, roots }) {
  // 只做「收编」：把命中前缀、且**当前不属于任何组**的 skill 追加进对应组。
  // 组里原有的成员一律不动——自动分组类操作不该改写已经分好的结果。
  const { owned } = flattenGroups(groups)
  const next = {}
  const report = []
  for (const [id, group] of Object.entries(groups)) {
    const before = group.skills?.length ?? 0
    if (!group.prefixes || group.prefixes.length === 0) {
      next[id] = { ...group }
      report.push({ id, before, added: 0 })
      continue
    }
    const additions = new Set()
    for (const root of roots) {
      let entries = []
      try {
        entries = await readdir(root, { withFileTypes: true })
      } catch {
        continue
      }
      for (const entry of entries) {
        if (entry.name.startsWith('.')) continue
        // 目录名或文件名（去 .md）都可能命中前缀；**不能只看 isDirectory()**：
        // 目录符号链接（用户把 skill 链到别处很常见）在 Dirent 上不算目录，
        // 官方 provider 却是跟随链接的，只看 isDirectory() 会静默漏掉这类 skill。
        const name = entry.name.endsWith('.md') ? entry.name.slice(0, -3) : entry.name
        if (name === '' || !group.prefixes.some((prefix) => name.startsWith(prefix))) continue
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) continue
        // 已经被某个组收走的不再搬动（包括本组已有的成员）
        if (owned.has(name)) continue
        const bundled = join(root, name, 'SKILL.md')
        const flat = join(root, `${name}.md`)
        const resolved = existsSync(bundled) ? bundled : existsSync(flat) ? flat : undefined
        if (resolved === undefined) continue
        const parsed = await readSkillFile(resolved)
        if (parsed === undefined || parsed.name !== name) continue
        additions.add(name)
      }
    }
    next[id] = {
      ...group,
      skills: [...new Set([...(group.skills ?? []), ...additions])].sort(),
    }
    report.push({ id, before, added: additions.size })
  }
  return { groups: next, report }
}

/**
 * 默认分组文件内容：首次运行时写下的种子。
 *
 * 只覆盖用户当前确实存在、且只在特定工作区用得上的两批 skill；
 * 其它组由用户自己往文件里加（README 有格式说明）。
 * @returns {{version: number, groups: Record<string, {title: string, prefixes: string[], skills: string[]}>}} 种子定义。
 */
export function seedGroupFile() {
  return {
    version: FORMAT_VERSION,
    groups: {
      ue: { title: 'Unreal Engine', prefixes: ['ue-', 'unreal-'], skills: [] },
      godot: { title: 'Godot', prefixes: ['godot-'], skills: [] },
    },
  }
}

/**
 * 判断某个组是否已被该工作区启用。
 * @param {{enabled: string[]} | undefined} activation - 工作区状态。
 * @param {string} id - 组 id。
 * @returns {boolean} 是否启用。
 */
export function isEnabled(activation, id) {
  return activation !== undefined && activation.enabled.includes(id)
}

/**
 * 该工作区未启用组里的全部 skill 名（= 需要遮蔽的那批）。
 * @param {Record<string, {skills?: string[]}>} groups - 分组定义。
 * @param {{enabled: string[]} | undefined} activation - 工作区状态。
 * @returns {Array<{name: string, group: string}>} 需要遮蔽的条目。
 */
export function inactiveMembers(groups, activation) {
  const { owned } = flattenGroups(groups)
  const hidden = []
  for (const [name, group] of owned) {
    if (!isEnabled(activation, group)) hidden.push({ name, group })
  }
  return hidden
}

/**
 * 遮蔽占位文件里的水印。删除与重写都靠它确认「这是我们自己造的」，
 * 因此绝不会误删用户自己写的同名 skill 目录。
 */
export const STUB_MARKER = '由 dsh-skill-groups 生成'

/**
 * 占位目录名。
 *
 * skill 的**名字**来自 frontmatter，不来自目录名（官方发现只认
 * `<root>/<dir>/SKILL.md` 与 `<root>/<name>.md`），因此目录可以带前缀：
 * 这样占位目录在 `.dsh/skills` 里一眼可辨、可整批清理，也不会和用户自己的
 * 项目 skill 目录混杂。
 * @param {string} name - 被遮蔽的 skill 名。
 * @returns {string} 占位目录名。
 */
export function stubDirName(name) {
  return `_hidden-${name}`
}

/**
 * 占位 SKILL.md 的内容。
 *
 * 两个调用开关都写死为 false：占位文件的唯一职责是把同名 skill 挤出模型目录，
 * 它自己不该出现在模型目录、也不该出现在 `/` 菜单里——否则只是把 55 条噪音
 * 从一处挪到另一处。
 * @param {{name: string, group: string, title: string}} options - 被遮蔽的 skill 与所属组。
 * @returns {string} SKILL.md 全文。
 */
export function stubText({ name, group, title }) {
  return [
    '---',
    `name: ${name}`,
    `description: '${STUB_MARKER}：${title}（${group}）组在本工作区未启用，本文件为占位，不含任何指令'`,
    'disable-model-invocation: true',
    'user-invocable: false',
    '---',
    '',
    `本文件${STUB_MARKER}。`,
    `它存在的唯一目的：让同名 skill 在本工作区的发现顺序里排到最前面，从而不进模型目录。`,
    `在输入框上方的「技能组」里启用「${title}」后，本目录会被自动清理；手动删除同样有效。`,
    '',
  ].join('\n')
}

/**
 * 把工作区的占位状态对齐到「未启用组」名单。
 *
 * 三类动作：
 * - 名单里缺的占位 → 建；
 * - 已有且带水印的占位内容过期 → 重写；
 * - 不在名单里、且带水印的占位 → 删（整目录递归删）。
 *
 * 不带水印的同名目录一律不动，只记进 `conflicts` 让人来判断。
 *
 * @param {{skillDir: string, owners: Map<string, {group: string, title: string}>}} options - 项目 skill 目录与应遮蔽名单。
 * @returns {Promise<{created: string[], updated: string[], removed: string[], conflicts: string[]}>} 本次动作。
 */
export async function syncStubs({ skillDir, owners }) {
  const created = []
  const updated = []
  const removed = []
  const conflicts = []
  await mkdir(skillDir, { recursive: true })

  for (const [name, info] of owners) {
    const dir = join(skillDir, stubDirName(name))
    const file = join(dir, 'SKILL.md')
    const wanted = stubText({ name, group: info.group, title: info.title })
    let current
    try {
      current = await readFile(file, 'utf8')
    } catch {
      current = undefined
    }
    if (current === undefined) {
      await mkdir(dir, { recursive: true })
      await writeFile(file, wanted, 'utf8')
      created.push(name)
      continue
    }
    if (!current.includes(STUB_MARKER)) {
      // 目录里是别的东西（用户自己的同名 skill），不碰
      conflicts.push(name)
      continue
    }
    if (current !== wanted) {
      await writeFile(file, wanted, 'utf8')
      updated.push(name)
    }
  }

  let entries = []
  try {
    entries = await readdir(skillDir, { withFileTypes: true })
  } catch {
    entries = []
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('_hidden-')) continue
    const name = entry.name.slice('_hidden-'.length)
    if (owners.has(name)) continue
    const file = join(skillDir, entry.name, 'SKILL.md')
    let current
    try {
      current = await readFile(file, 'utf8')
    } catch {
      current = undefined
    }
    if (current !== undefined && !current.includes(STUB_MARKER)) {
      conflicts.push(name)
      continue
    }
    await rm(join(skillDir, entry.name), { recursive: true, force: true })
    removed.push(name)
  }

  return { created, updated, removed, conflicts }
}
