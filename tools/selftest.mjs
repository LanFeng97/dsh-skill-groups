/**
 * 自测：不依赖 DSH 运行时，用 node 直接跑。
 *
 *   node tools/selftest.mjs
 *
 * 覆盖四层：
 * 1. frontmatter 解析（引号、块标量、布尔写法、缺描述）；
 * 2. 分组归属与「未启用组」的计算；
 * 3. 工作区状态文件的原子读写 + 占位文件的增删改（水印保护）；
 * 4. 真跑一次 `apply()`——用桩 ctx 起路由，验证 set/sync 会把占位落到
 *    `<工作区>/.dsh/skills`、启用组后又会清掉。
 */
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm, readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import {
  STUB_MARKER,
  flattenGroups,
  inactiveMembers,
  parseSkillFile,
  readActivation,
  readSourceRegistry,
  resolveSource,
  normalizeDefaults,
  effectiveActivation,
  rescanGroups,
  skillRootsFor,
  stubDirName,
  stubText,
  syncStubs,
  workspaceStateFile,
  writeActivation,
} from '../lib/groups.js'
import { apply } from '../lib/index.js'
import { classifySkills, normalizeGroupsResult, parseJsonResponse } from '../lib/classify.js'

const results = []
/**
 * 跑一个用例并记下结果；失败直接抛出，避免后面的用例在坏状态上继续。
 * @param {string} title - 用例名。
 * @param {() => Promise<void> | void} body - 用例体。
 * @returns {Promise<void>} 跑完 resolve。
 */
async function test(title, body) {
  try {
    await body()
    results.push({ title, ok: true })
  } catch (error) {
    results.push({ title, ok: false, error })
    throw error
  }
}

/**
 * 写一个目录型 skill 包。
 * @param {string} root - skill 根目录。
 * @param {string} name - skill 名（同时也是目录名）。
 * @param {string} frontmatter - 前导块内容（不含分隔线）。
 * @param {string} [body] - 正文。
 * @returns {Promise<void>} 写完 resolve。
 */
async function writeSkill(root, name, frontmatter, body) {
  const dir = join(root, name)
  await mkdir(dir, { recursive: true })
  const text = body === undefined ? `# ${name}\n正文。` : body
  await writeFile(join(dir, 'SKILL.md'), `---\n${frontmatter}\n---\n\n${text}\n`, 'utf8')
}

const sandbox = await mkdtemp(join(tmpdir(), 'dsh-skill-groups-'))
const agentsHome = join(sandbox, 'agents')
const dshHome = join(sandbox, 'dsh-home')
const skillsRoot = join(agentsHome, 'skills')
const workspace = join(sandbox, 'ws')
await mkdir(skillsRoot, { recursive: true })
await mkdir(workspace, { recursive: true })

await writeSkill(skillsRoot, 'ue-physics-collision', 'name: ue-physics-collision\ndescription: "Collision, trace and physics in Unreal Engine."')
await writeSkill(skillsRoot, 'ue-cpp-foundations', 'name: ue-cpp-foundations\ndescription: UE C++ foundations\nwhenToUse: writing UPROPERTY code')
await writeSkill(skillsRoot, 'pdf', 'name: pdf\ndescription: PDF files')
// 单文件型 skill
await writeFile(join(skillsRoot, 'godot-tilemap.md'), '---\nname: godot-tilemap\ndescription: |\n  瓦片地图\n  多行描述\n---\n\n正文\n', 'utf8')

await test('frontmatter：双引号描述', () => {
  const parsed = parseSkillFile('---\nname: a-b\ndescription: "带引号的描述"\n---\n\n正文\n')
  assert.equal(parsed?.name, 'a-b')
  assert.equal(parsed?.description, '带引号的描述')
  assert.equal(parsed?.modelInvocable, true)
  assert.equal(parsed?.userInvocable, true)
  assert.equal(parsed?.body, '正文\n')
})

await test('frontmatter：块标量描述被合并成一行', () => {
  const parsed = parseSkillFile('---\nname: a-b\ndescription: |\n  第一行\n  第二行\nwhenToUse: x\n---\nbody\n')
  assert.equal(parsed?.description, '第一行 第二行')
  assert.equal(parsed?.whenToUse, 'x')
})

await test('frontmatter：布尔写法与调用开关', () => {
  const off = parseSkillFile('---\nname: a-b\ndescription: d\ndisable-model-invocation: yes\nuser-invocable: off\n---\n')
  assert.equal(off?.modelInvocable, false)
  assert.equal(off?.userInvocable, false)
  const on = parseSkillFile('---\nname: a-b\ndescription: d\ndisable-model-invocation: 0\n---\n')
  assert.equal(on?.modelInvocable, true)
})

await test('frontmatter：缺描述或名字不合规 → undefined', () => {
  assert.equal(parseSkillFile('---\nname: a-b\n---\n'), undefined)
  assert.equal(parseSkillFile('---\nname: A_B\ndescription: d\n---\n'), undefined)
  assert.equal(parseSkillFile('没有前导块\n'), undefined)
})

await test('分组归属：同名 skill 落在多个组时要报重复', () => {
  const { owned, duplicates } = flattenGroups({
    ue: { skills: ['a', 'b'] },
    godot: { skills: ['b', 'c'] },
  })
  assert.equal(owned.get('b'), 'godot')
  assert.deepEqual(duplicates, [{ name: 'b', groups: ['godot', 'ue'] }])
})

await test('未启用组的计算：没状态文件时全部算未启用', () => {
  const groups = { ue: { skills: ['a'] }, godot: { skills: ['b'] } }
  assert.deepEqual(inactiveMembers(groups, undefined), [
    { name: 'b', group: 'godot' },
    { name: 'a', group: 'ue' },
  ])
  assert.deepEqual(inactiveMembers(groups, { enabled: ['ue'] }), [{ name: 'b', group: 'godot' }])
  assert.deepEqual(inactiveMembers(groups, { enabled: ['ue', 'godot'] }), [])
})

await test('工作区状态：写到 <工作区>/.dsh/skill-groups.json 并能读回', async () => {
  const file = workspaceStateFile(workspace)
  assert.equal(file, join(workspace, '.dsh', 'skill-groups.json'))
  assert.equal(await readActivation(file), undefined)
  await writeActivation(file, ['ue', 'ue'])
  const back = await readActivation(file)
  assert.deepEqual(back?.enabled, ['ue'])
  const raw = JSON.parse(await readFile(file, 'utf8'))
  assert.equal(raw.version, 1)
})

await test('skill 根顺序：项目在前、用户在后且去重', () => {
  const custom = join(sandbox, 'custom-skills')
  const roots = skillRootsFor({ cwd: workspace, customSkillDirs: [custom], dshHome, agentsHome })
  assert.deepEqual(roots, [
    join(workspace, '.dsh', 'skills'),
    join(workspace, '.agents', 'skills'),
    custom,
    join(dshHome, 'skills'),
    join(agentsHome, 'skills'),
  ])
  // 自定义目录与用户根重复时只保留先出现的那一次
  const deduped = skillRootsFor({ cwd: workspace, customSkillDirs: [join(agentsHome, 'skills')], dshHome, agentsHome })
  assert.equal(new Set(deduped).size, deduped.length)
  assert.equal(deduped.at(-1), join(dshHome, 'skills'))
})

await test('重新扫描：按前缀收名字，并要求 SKILL.md 可解析', async () => {
  const { groups, report } = await rescanGroups({
    groups: { ue: { prefixes: ['ue-'], skills: [] }, godot: { prefixes: ['godot-'], skills: [] } },
    roots: [skillsRoot],
  })
  assert.deepEqual(groups.ue.skills, ['ue-cpp-foundations', 'ue-physics-collision'])
  assert.deepEqual(groups.godot.skills, ['godot-tilemap'])
  assert.deepEqual(report.map((entry) => entry.id), ['ue', 'godot'])
})

await test('占位内容：名字正确、两个开关都关、带水印', () => {
  const text = stubText({ name: 'ue-cpp-foundations', group: 'ue', title: 'Unreal Engine' })
  const parsed = parseSkillFile(text)
  assert.equal(parsed?.name, 'ue-cpp-foundations')
  assert.equal(parsed?.modelInvocable, false)
  assert.equal(parsed?.userInvocable, false)
  assert.equal(text.includes(STUB_MARKER), true)
  assert.equal(stubDirName('ue-cpp-foundations'), '_hidden-ue-cpp-foundations')
})

await test('占位同步：建、幂等、标题变了重写、名单外删除、外来目录不动', async () => {
  const dir = join(sandbox, 'stub-dir')
  const owners = new Map([
    ['aa-one', { group: 'ue', title: 'Unreal Engine' }],
    ['bb-two', { group: 'ue', title: 'Unreal Engine' }],
  ])
  const first = await syncStubs({ skillDir: dir, owners })
  assert.deepEqual(first.created.sort(), ['aa-one', 'bb-two'])
  const again = await syncStubs({ skillDir: dir, owners })
  assert.deepEqual(again, { created: [], updated: [], removed: [], conflicts: [] })

  const renamed = new Map([['aa-one', { group: 'ue', title: 'UE 改名后' }]])
  const third = await syncStubs({ skillDir: dir, owners: renamed })
  assert.deepEqual(third.updated, ['aa-one'])
  assert.deepEqual(third.removed, ['bb-two'])

  // 用户自己的同名目录（无水印）不许动
  await mkdir(join(dir, '_hidden-bb-two'), { recursive: true })
  await writeFile(join(dir, '_hidden-bb-two', 'SKILL.md'), '---\nname: bb-two\ndescription: mine\n---\n', 'utf8')
  const fourth = await syncStubs({ skillDir: dir, owners: new Map() })
  assert.deepEqual(fourth.conflicts, ['bb-two'])
  assert.equal(existsSync(join(dir, '_hidden-bb-two', 'SKILL.md')), true)
  assert.equal(existsSync(join(dir, '_hidden-aa-one')), false)
})

// ---- 集成：真跑 apply()，用桩 ctx 起路由 ----
// 单独一个工作区：上面那条用例已经往 workspace 里写过 enabled:["ue"]，
// 混用会让「未启用组」的期望值变得不可读。
const providerWorkspace = join(sandbox, 'ws-provider')
await mkdir(providerWorkspace, { recursive: true })
const groupFile = join(sandbox, 'skill-groups.json')
await writeFile(groupFile, `${JSON.stringify({
  version: 1,
  groups: {
    ue: { title: 'Unreal Engine', prefixes: ['ue-'], skills: ['ue-cpp-foundations', 'ue-physics-collision'] },
    godot: { title: 'Godot', prefixes: ['godot-'], skills: ['godot-tilemap'] },
  },
}, null, 2)}\n`, 'utf8')

const disposers = []
const routes = new Map()
const ctx = {
  logger: { warn: () => {} },
  effect(body) {
    disposers.push(body())
  },
  skills: { list: async () => [] },
  webServer: {
    register(route) {
      routes.set(route.path, route)
      return () => routes.delete(route.path)
    },
  },
  sessions: { list: () => [{ header: { cwd: providerWorkspace } }] },
}

apply(ctx, { groupFile, dshHome, agentsHome })

/**
 * 造一个最小的 JSON 请求，用来直接调路由处理器。
 * @param {string} method - HTTP 方法。
 * @param {string} url - 请求地址。
 * @returns {PassThrough & {method: string, url: string, headers: object, socket: object}} 假请求。
 */
function fakeRequest(method, url) {
  return Object.assign(new PassThrough(), {
    method,
    url,
    headers: { host: '127.0.0.1:5520', 'content-type': 'application/json' },
    socket: { remoteAddress: '127.0.0.1' },
  })
}

/**
 * 造一个收响应的最小对象。
 * @returns {{status?: number, chunks: string[], writeHead: Function, end: Function}} 假响应。
 */
function fakeResponse() {
  return {
    status: undefined,
    chunks: [],
    writeHead(status) { this.status = status },
    end(payload) { this.chunks.push(payload) },
  }
}

/**
 * 发一个 POST 并解析 JSON 响应。
 * @param {string} path - 路由路径。
 * @param {unknown} body - 请求体。
 * @returns {Promise<{status: number, json: object}>} 结果。
 */
async function post(path, body) {
  const route = routes.get(path)
  const request = fakeRequest('POST', path)
  const response = fakeResponse()
  const running = route.handler(request, response)
  request.end(JSON.stringify(body))
  await running
  return { status: response.status, json: JSON.parse(response.chunks.join('')) }
}

/**
 * 发一个 GET 并解析 JSON 响应。
 * @param {string} path - 路由路径。
 * @returns {Promise<{status: number, json: object}>} 结果。
 */
async function get(path) {
  // 路由表按 pathname 注册，这里允许带 query（state 的 cwd 覆盖就是这么传的）
  const pathname = path.split('?')[0]
  const route = routes.get(pathname)
  const response = fakeResponse()
  await route.handler({
    method: 'GET',
    url: path,
    headers: { host: '127.0.0.1:5520' },
    socket: { remoteAddress: '127.0.0.1' },
  }, response)
  return { status: response.status, json: JSON.parse(response.chunks.join('')) }
}

await test('apply()：注册了九条路由', () => {
  assert.deepEqual([...routes.keys()].sort(), [
    '/api/dsh-skill-groups/catalog',
    '/api/dsh-skill-groups/classify',
    '/api/dsh-skill-groups/client-check',
    '/api/dsh-skill-groups/diagnose',
    '/api/dsh-skill-groups/groups',
    '/api/dsh-skill-groups/health',
    '/api/dsh-skill-groups/rescan',
    '/api/dsh-skill-groups/set',
    '/api/dsh-skill-groups/state',
    '/api/dsh-skill-groups/sync',
  ])
})

await test('sync：默认全隐藏，占位落到项目根的 .dsh/skills', async () => {
  const { status, json } = await post('/api/dsh-skill-groups/sync', {})
  assert.equal(status, 200)
  assert.equal(json.configured, false)
  assert.equal(json.synced, true)
  assert.equal(json.stubCount, 3)
  const dir = join(providerWorkspace, '.dsh', 'skills')
  const entries = (await readdir(dir)).sort()
  assert.deepEqual(entries, ['_hidden-godot-tilemap', '_hidden-ue-cpp-foundations', '_hidden-ue-physics-collision'])
  const text = await readFile(join(dir, '_hidden-ue-cpp-foundations', 'SKILL.md'), 'utf8')
  assert.equal(text.includes('disable-model-invocation: true'), true)
  // 真实 skill 本体不许被改
  const original = await readFile(join(skillsRoot, 'ue-cpp-foundations', 'SKILL.md'), 'utf8')
  assert.equal(original.includes('disable-model-invocation'), false)
})

await test('set：启用 ue 组 → 清掉 ue 的占位、保留 godot', async () => {
  const { status, json } = await post('/api/dsh-skill-groups/set', { enabled: ['ue'] })
  assert.equal(status, 200)
  assert.deepEqual(json.actions.removed.sort(), ['ue-cpp-foundations', 'ue-physics-collision'])
  assert.equal(json.stubCount, 1)
  const dir = join(providerWorkspace, '.dsh', 'skills')
  assert.deepEqual((await readdir(dir)).sort(), ['_hidden-godot-tilemap'])
  const state = JSON.parse(await readFile(json.stateFile, 'utf8'))
  assert.deepEqual(state.enabled, ['ue'])
})

await test('set：全部启用 → 占位目录清空', async () => {
  const { json } = await post('/api/dsh-skill-groups/set', { enabled: ['ue', 'godot'] })
  assert.equal(json.stubCount, 0)
  assert.equal(json.synced, true)
  const dir = join(providerWorkspace, '.dsh', 'skills')
  assert.deepEqual(await readdir(dir), [])
})

await test('state：报组、启用状态与解析数量', async () => {
  const { status, json } = await get('/api/dsh-skill-groups/state')
  assert.equal(status, 200)
  assert.equal(json.cwd, providerWorkspace)
  assert.deepEqual(json.groups.map((group) => group.id), ['godot', 'ue'])
  assert.equal(json.groups.find((group) => group.id === 'godot').enabled, true)
  assert.equal(json.groups.find((group) => group.id === 'ue').available, 2)
})

await test('diagnose：逐个名字回报占位状态与注册表胜出者', async () => {
  // 先回到「都没启用」，让 diagnose 有东西可看
  await post('/api/dsh-skill-groups/set', { enabled: [] })
  const { status, json } = await get('/api/dsh-skill-groups/diagnose')
  assert.equal(status, 200)
  assert.equal(json.hidden, 3)
  assert.deepEqual(json.rows.map((row) => row.stub).sort(), ['present', 'present', 'present'])
  // 桩 ctx 的 skills.list() 返回空：说明这些名字在注册表里根本不存在（= 被挡掉了）
  assert.deepEqual(json.stillVisible, [])
  assert.equal(json.rows.every((row) => row.winningProvider === null), true)
})

await test('rescan：按前缀重算名单并落盘', async () => {
  const route = routes.get('/api/dsh-skill-groups/rescan')
  const request = fakeRequest('POST', '/api/dsh-skill-groups/rescan')
  const response = fakeResponse()
  const running = route.handler(request, response)
  request.end('{}')
  await running
  assert.equal(response.status, 200)
  const parsed = JSON.parse(response.chunks.join(''))
  assert.deepEqual(parsed.groups.find((group) => group.id === 'ue').members, 2)
  const onDisk = JSON.parse(await readFile(groupFile, 'utf8'))
  assert.deepEqual(onDisk.groups.ue.skills, ['ue-cpp-foundations', 'ue-physics-collision'])
})

await test('set：未知组名 400', async () => {
  const { status, json } = await post('/api/dsh-skill-groups/set', { enabled: ['nope'] })
  assert.equal(status, 400)
  assert.match(json.error, /unknown group/)
})

await test('set：工作区不存在 400', async () => {
  const { status, json } = await post('/api/dsh-skill-groups/set', { enabled: [], cwd: join(sandbox, 'nope') })
  assert.equal(status, 400)
  assert.match(json.error, /does not exist/)
})

await test('frontmatter：嵌套 metadata 里的 author / url 能读出来', () => {
  const parsed = parseSkillFile('---\nname: a-b\ndescription: d\nmetadata:\n  version: "3.0"\n  author: Dex Horthy\n  url: "https://github.com/humanlayer/skills/blob/main/x/SKILL.md"\n---\n')
  assert.equal(parsed?.author, 'Dex Horthy')
  assert.equal(parsed?.url, 'https://github.com/humanlayer/skills/blob/main/x/SKILL.md')
  // 没有 metadata 的普通 skill 两个字段都是 undefined
  const plain = parseSkillFile('---\nname: a-b\ndescription: d\n---\n')
  assert.equal(plain?.author, undefined)
  assert.equal(plain?.url, undefined)
})

await test('来源判定：登记表 > metadata.url > metadata.author', () => {
  const registry = {
    version: 1,
    sources: { mattpocock: { label: 'mattpocock/skills', url: 'https://github.com/mattpocock/skills', skills: ['grilling'] } },
  }
  assert.deepEqual(resolveSource({ name: 'grilling' }, registry), {
    id: 'mattpocock',
    label: 'mattpocock/skills',
    url: 'https://github.com/mattpocock/skills',
  })
  // 登记表里没有，就看 frontmatter 的 url（归一成 owner/repo）
  assert.deepEqual(resolveSource({ name: 'x', url: 'https://github.com/humanlayer/skills/blob/main/x/SKILL.md' }, registry), {
    id: 'humanlayer',
    label: 'humanlayer/skills',
    url: 'https://github.com/humanlayer/skills',
  })
  // 只有作者
  assert.deepEqual(resolveSource({ name: 'y', author: 'tt-a1i' }, registry), { id: 'tt-a1i', label: 'tt-a1i' })
  // 什么都没有
  assert.equal(resolveSource({ name: 'z' }, registry), null)
  assert.equal(resolveSource({ name: 'z' }, { sources: {} }), null)
})

await test('来源登记表：坏文件降级、非法 id 丢弃、名单去重', async () => {
  const file = join(sandbox, 'skill-sources.json')
  assert.deepEqual((await readSourceRegistry(file)).sources, {})
  await writeFile(file, '{ not json', 'utf8')
  assert.deepEqual((await readSourceRegistry(file)).sources, {})
  await writeFile(file, JSON.stringify({
    version: 1,
    sources: {
      ok: { label: 'OK repo', url: 'https://example.com', skills: ['a', 'a', 'b'] },
      'Bad Id': { skills: ['c'] },
    },
  }), 'utf8')
  const registry = await readSourceRegistry(file)
  assert.deepEqual(Object.keys(registry.sources), ['ok'])
  assert.deepEqual(registry.sources.ok.skills, ['a', 'b'])
})

/** 用桩 ctx 起的宿主里，同一批 skill 的 catalog 也要带上 source 字段。 */
await test('catalog：每个 skill 带 source（登记表优先）', async () => {
  const registryFile = join(sandbox, 'skill-sources.json')
  await writeFile(registryFile, JSON.stringify({
    version: 1,
    sources: { upstream: { label: 'upstream/repo', url: 'https://github.com/upstream/repo', skills: ['ue-cpp-foundations'] } },
  }), 'utf8')
  // 重新挂一份宿主，指向这份登记表
  const localRoutes = new Map()
  const localCtx = {
    logger: { warn: () => {} },
    effect: (body) => { body() },
    skills: { list: async () => [] },
    webServer: { register: (route) => { localRoutes.set(route.path, route); return () => {} } },
    sessions: { list: () => [{ header: { cwd: providerWorkspace } }] },
  }
  apply(localCtx, { groupFile, dshHome, agentsHome, sourceFile: registryFile })
  const response = { chunks: [], writeHead(status) { this.status = status }, end(payload) { this.chunks.push(payload) } }
  await localRoutes.get('/api/dsh-skill-groups/catalog').handler({
    method: 'GET',
    url: '/api/dsh-skill-groups/catalog',
    headers: { host: '127.0.0.1:5520' },
    socket: { remoteAddress: '127.0.0.1' },
  }, response)
  const catalog = JSON.parse(response.chunks.join(''))
  const byName = new Map(catalog.skills.map((skill) => [skill.name, skill]))
  assert.equal(byName.get('ue-cpp-foundations').source.id, 'upstream')
  assert.equal(byName.get('pdf').source, null)
  assert.deepEqual(catalog.sources.map((source) => source.id), ['', 'upstream'])
})

await test('模型分组：容忍 ``` 包裹与前后废话', () => {
  assert.deepEqual(parseJsonResponse('```json\n{"groups":[]}\n```'), { groups: [] })
  assert.deepEqual(parseJsonResponse('好的，结果如下：{"groups":[]} 以上。'), { groups: [] })
  assert.throws(() => parseJsonResponse('完全不是 JSON'), /不是 JSON/)
})

await test('模型分组：非法 id 兜底、未知名字丢弃、同 id 合并、空组剔除', () => {
  const known = new Set(['pdf', 'office-xlsx', 'game-ai'])
  const { assignments, groups } = normalizeGroupsResult({
    groups: [
      { id: '文档办公', title: '文档办公', skills: ['pdf', 'ghost-skill'] },
      { id: 'office', title: '办公', skills: ['office-xlsx'] },
      { id: 'game', title: '游戏', skills: ['game-ai'] },
      { id: 'game', title: '游戏', skills: ['game-ai'] },
      { id: 'empty', title: '空组', skills: [] },
    ],
  }, { knownNames: known, existingIds: new Set(['mattpocock']) })
  // 组名就是标识：中文 title 直接用，不再兜底成 group-N
  assert.equal(assignments.get('pdf'), '文档办公')
  assert.equal(groups.has('文档办公'), true)
  // 不存在的 skill 被丢掉，组还在（它自己收到了合法成员之外的东西就没成员了 → 组被剔除）
  assert.equal(assignments.has('ghost-skill'), false)
  assert.equal(groups.has('empty'), false)
  assert.equal(assignments.get('office-xlsx'), '办公')
  assert.equal(assignments.get('game-ai'), '游戏')
})

await test('模型分组：假 llm 跑通整条链路，并把已有组交给提示词', async () => {
  const prompts = []
  const fakeCtx = {
    get: (name) => {
      if (name === 'llm') {
        return {
          stream: async function* (request) {
            prompts.push(request)
            yield { type: 'text-delta', text: '{"groups":[{"id":"docs","title":"文档办公","skills":["pdf"]}]}' }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      }
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'p', model: 'm' }) }
      return undefined
    },
  }
  const result = await classifySkills({
    ctx: fakeCtx,
    skills: [{ name: 'pdf', description: 'PDF 工具' }, { name: 'xlsx', description: '表格' }],
    existingGroups: [{ id: 'mattpocock', title: 'mattpocock/skills' }],
  })
  assert.equal(result.ok, true)
  assert.equal(result.assignments.get('pdf'), '文档办公')
  assert.equal(prompts.length, 1)
  assert.match(prompts[0].system, /mattpocock/)
  assert.equal(prompts[0].provider, 'p')
})

await test('模型分组：宿主没给 llm 时明确报错而不是崩', async () => {
  const result = await classifySkills({ ctx: { get: () => undefined }, skills: [{ name: 'pdf', description: '' }], existingGroups: [] })
  assert.equal(result.ok, false)
  assert.match(result.error, /llm/)
})

await test('catalog：列出组、全部 skill 与未分组项', async () => {
  const { status, json } = await get('/api/dsh-skill-groups/catalog')
  assert.equal(status, 200)
  assert.deepEqual(json.groups.map((group) => group.id), ['godot', 'ue'])
  assert.deepEqual(json.skills.map((skill) => skill.name).sort(), [
    'godot-tilemap',
    'pdf',
    'ue-cpp-foundations',
    'ue-physics-collision',
  ])
  assert.deepEqual(json.ungrouped, ['pdf'])
  assert.equal(json.skills.find((skill) => skill.name === 'pdf').group, null)
  // 项目根里已经写了 _hidden- 占位，扫全量时必须跳过，否则管理页会出现占位描述
  assert.equal(json.skills.some((skill) => skill.description.includes(STUB_MARKER)), false)
})

await test('catalog：注册表里的 runtime/bundled skill 也要补进来（office 这类没有磁盘文件）', async () => {
  const localRoutes = new Map()
  const localCtx = {
    logger: { warn: () => {} },
    effect: (body) => { body() },
    // 注册表多报一个磁盘上没有 SKILL.md 的名字
    skills: {
      list: async () => [
        { name: 'office-docx', description: 'Word 文档', invocation: { modelInvocable: true, userInvocable: true } },
        { name: 'pdf', description: 'PDF 文件' },
      ],
    },
    webServer: { register: (route) => { localRoutes.set(route.path, route); return () => {} } },
    sessions: { list: () => [{ header: { cwd: providerWorkspace } }] },
  }
  apply(localCtx, { groupFile, dshHome, agentsHome })
  const response = { chunks: [], writeHead(status) { this.status = status }, end(payload) { this.chunks.push(payload) } }
  await localRoutes.get('/api/dsh-skill-groups/catalog').handler({
    method: 'GET',
    url: '/api/dsh-skill-groups/catalog',
    headers: { host: '127.0.0.1:5520' },
    socket: { remoteAddress: '127.0.0.1' },
  }, response)
  const catalog = JSON.parse(response.chunks.join(''))
  const entry = catalog.skills.find((skill) => skill.name === 'office-docx')
  assert.ok(entry !== undefined, 'office-docx 应该出现在 catalog 里')
  assert.equal(entry.group, null)
  // 已在磁盘上找到的 pdf 不会被注册表重复追加
  assert.equal(catalog.skills.filter((skill) => skill.name === 'pdf').length, 1)
})

await test('groups：改名/加成员/删组都能落盘并对齐占位', async () => {
  const dir = join(providerWorkspace, '.dsh', 'skills')
  const first = await post('/api/dsh-skill-groups/groups', {
    groups: {
      'UE 改名': { prefixes: ['ue-'], skills: ['ue-cpp-foundations'] },
      godot: { title: 'Godot', prefixes: ['godot-'], skills: ['godot-tilemap', 'pdf'] },
    },
  })
  assert.equal(first.status, 200)
  assert.equal(first.json.groups.some((group) => group.id === 'UE 改名'), true)
  assert.equal(first.json.groups.find((group) => group.id === 'godot').skills.length, 2)
  // pdf 原本未分组，现在归 godot；ue 组这次只留了一个成员，另一个回到未分组
  assert.deepEqual(first.json.ungrouped, ['ue-physics-collision'])
  assert.deepEqual((await readdir(dir)).filter((entry) => entry.startsWith('_hidden-')).sort(), [
    '_hidden-godot-tilemap',
    '_hidden-pdf',
    '_hidden-ue-cpp-foundations',
  ])
  assert.deepEqual(Object.keys(JSON.parse(await readFile(groupFile, 'utf8')).groups), ['UE 改名', 'godot'])

  const second = await post('/api/dsh-skill-groups/groups', {
    groups: { godot: { title: 'Godot', prefixes: ['godot-'], skills: ['godot-tilemap'] } },
  })
  assert.equal(second.status, 200)
  assert.deepEqual(second.json.groups.map((group) => group.id), ['godot'])
  // 删掉的组留下的占位要清掉
  assert.deepEqual((await readdir(dir)).filter((entry) => entry.startsWith('_hidden-')).sort(), ['_hidden-godot-tilemap'])
})

await test('groups：组名不合法 / 形状不对 400', async () => {
  // 空名、超长名、保留字 default 都不接受；中文与前缀「游戏策划」这类名字正常
  const empty = await post('/api/dsh-skill-groups/groups', { groups: { '   ': { skills: [] } } })
  assert.equal(empty.status, 400)
  assert.match(empty.json.error, /组名/)
  const tooLong = await post('/api/dsh-skill-groups/groups', { groups: { ['x'.repeat(61)]: { skills: [] } } })
  assert.equal(tooLong.status, 400)
  const reserved = await post('/api/dsh-skill-groups/groups', { groups: { default: { skills: [] } } })
  assert.equal(reserved.status, 400)
  const notObject = await post('/api/dsh-skill-groups/groups', { groups: [] })
  assert.equal(notObject.status, 400)
})

await test('groups：中文组名可以直接存，键就是组名', async () => {
  const saved = await post('/api/dsh-skill-groups/groups', {
    groups: { '游戏策划': { prefixes: [], skills: ['level-design'] } },
    defaults: { enabled: ['游戏策划'] },
  })
  assert.equal(saved.status, 200)
  assert.deepEqual(saved.json.groups.map((group) => group.id), ['游戏策划'])
  const onDisk = JSON.parse(await readFile(groupFile, 'utf8'))
  assert.deepEqual(Object.keys(onDisk.groups), ['游戏策划'])
  // 写盘不再带 title：组名就是键
  assert.equal(onDisk.groups['游戏策划'].title, undefined)
  assert.deepEqual(onDisk.defaults.enabled, ['游戏策划'])
})

await test('默认启用：名单规范化与回落规则', () => {
  assert.deepEqual(normalizeDefaults({ enabled: ['b', 'a', 'a', '游戏策划'] }).enabled, ['a', 'b', '游戏策划'])
  assert.deepEqual(normalizeDefaults(undefined).enabled, [])
  assert.deepEqual(normalizeDefaults({ enabled: 'nope' }).enabled, [])
  // 给了组定义就顺带过滤掉不存在的 id
  assert.deepEqual(normalizeDefaults({ enabled: ['a', 'ghost'] }, { a: {} }).enabled, ['a'])
  // 工作区没自己选过 → 用默认；选过 → 用它自己的
  assert.deepEqual(effectiveActivation(undefined, { enabled: ['a'] }), { enabled: ['a'], fromDefaults: true })
  assert.deepEqual(effectiveActivation({ enabled: [] }, { enabled: ['a'] }), { enabled: [], fromDefaults: false })
})

await test('默认启用：/groups 存得下，/state 对没选过的工作区按它生效', async () => {
  const fresh = join(sandbox, 'ws-defaults')
  await mkdir(fresh, { recursive: true })
  const saved = await post('/api/dsh-skill-groups/groups', {
    groups: {
      ue: { title: 'UE', prefixes: ['ue-'], skills: ['ue-cpp-foundations'] },
      godot: { title: 'Godot', prefixes: ['godot-'], skills: ['godot-tilemap'] },
    },
    defaults: { enabled: ['ue', 'nope'] },
  })
  assert.equal(saved.status, 200)
  assert.deepEqual(saved.json.defaults, ['ue'], '不存在的组名要被过滤掉')
  const onDisk = JSON.parse(await readFile(groupFile, 'utf8'))
  assert.deepEqual(onDisk.defaults.enabled, ['ue'])

  const state = await get(`/api/dsh-skill-groups/state?cwd=${encodeURIComponent(fresh)}`)
  assert.equal(state.json.fromDefaults, true)
  assert.deepEqual(state.json.defaults, ['ue'])
  assert.equal(state.json.groups.find((group) => group.id === 'ue').enabled, true)
  assert.equal(state.json.groups.find((group) => group.id === 'godot').enabled, false)

  // 工作区自己选过之后，默认名单不再影响它
  await post('/api/dsh-skill-groups/set', { cwd: fresh, enabled: [] })
  const after = await get(`/api/dsh-skill-groups/state?cwd=${encodeURIComponent(fresh)}`)
  assert.equal(after.json.fromDefaults, false)
  assert.equal(after.json.groups.every((group) => group.enabled === false), true)
})

// 放在最后：这条会用独立 ctx 跑「同一工作区里两个会话各用各的组」
await test('会话级勾选：同一工作区的两个会话互不影响，没设过的回落到工作区', async () => {
  const ws = join(sandbox, 'ws-per-session')
  await mkdir(ws, { recursive: true })
  let activeSession = { id: 'sess-A', header: { cwd: ws } }
  const routesB = new Map()
  const ctxB = {
    logger: { warn: () => {} },
    effect: (body) => { body() },
    skills: { list: async () => [] },
    webServer: { register: (route) => { routesB.set(route.path, route); return () => {} } },
    sessions: { list: () => [activeSession] },
  }
  const existingGroups = Object.keys(JSON.parse(await readFile(groupFile, 'utf8')).groups).sort()
  assert.ok(existingGroups.length >= 2, '需要至少两个组才能验证会话隔离')
  const [g1, g2] = existingGroups
  apply(ctxB, { groupFile, dshHome, agentsHome })

  const call = async (path, method, body) => {
    const response = fakeResponse()
    const req = fakeRequest(method, path)
    if (method === 'POST' && body !== undefined) req.end(JSON.stringify(body))
    await routesB.get(path.split('?')[0]).handler(req, response)
    return { status: response.status, json: JSON.parse(response.chunks.join('')) }
  }

  // 会话 A 把「游戏策划」以外的都关掉
  const written = await call('/api/dsh-skill-groups/set', 'POST', { enabled: [g1], cwd: ws })
  assert.equal(written.status, 200)
  assert.equal(written.json.session.id, 'sess-A')
  assert.equal(written.json.session.fromSession, true)
  assert.deepEqual(written.json.session.field, 'id')

  // 会话 B 从没设过 → 落回工作区那份；而 A 的勾选**没有**污染工作区那份，所以 B 看到的是老样子
  activeSession = { id: 'sess-B', header: { cwd: ws } }
  const asB = await call('/api/dsh-skill-groups/state?cwd=' + encodeURIComponent(ws), 'GET')
  assert.equal(asB.json.session.id, 'sess-B')
  assert.equal(asB.json.session.fromSession, false)
  // 这个工作区从没写过工作区状态，也没写过默认名单 → B 走「默认启用」回落
  assert.equal(asB.json.fromDefaults, true)
  assert.equal(asB.json.groups.find((group) => group.id === g1).enabled, false)

  // B 自己勾一组 → 只有 B 变，A 的会话记录还在盘上
  await call('/api/dsh-skill-groups/set', 'POST', { enabled: [g2], cwd: ws })
  const sessionFile = join(ws, '.dsh', 'skill-groups-sessions.json')
  const map = JSON.parse(await readFile(sessionFile, 'utf8')).sessions
  assert.deepEqual(map['sess-A'], [g1])
  assert.deepEqual(map['sess-B'], [g2])

  // 切回 A：拿到的是 A 自己的勾选，不是 B 刚写的
  activeSession = { id: 'sess-A', header: { cwd: ws } }
  const backToA = await call('/api/dsh-skill-groups/state?cwd=' + encodeURIComponent(ws), 'GET')
  assert.equal(backToA.json.session.fromSession, true)
  assert.equal(backToA.json.groups.find((group) => group.id === g1).enabled, true)
  assert.equal(backToA.json.groups.find((group) => group.id === g2).enabled, false)
})

await test('路由围栏：非回环来源 403', async () => {
  const route = routes.get('/api/dsh-skill-groups/state')
  const response = fakeResponse()
  await route.handler({
    method: 'GET',
    url: '/api/dsh-skill-groups/state',
    headers: { host: '192.168.1.9:5520' },
    socket: { remoteAddress: '192.168.1.9' },
  }, response)
  assert.equal(response.status, 403)
})

// 放在最后：这条会把分组文件改写成 ue / pinned 两组
await test('rescan：只收编「还没归组」的前缀命中项，已有成员一律不动', async () => {
  await post('/api/dsh-skill-groups/groups', {
    groups: {
      ue: { title: 'UE', prefixes: ['ue-'], skills: ['ue-cpp-foundations'] },
      pinned: { title: '手放组', prefixes: [], skills: ['pdf'] },
    },
  })
  const result = await post('/api/dsh-skill-groups/rescan', {})
  assert.equal(result.status, 200)
  const onDisk = JSON.parse(await readFile(groupFile, 'utf8'))
  // 原有成员保留 + 未归组的命中项被收编
  assert.deepEqual(onDisk.groups.ue.skills, ['ue-cpp-foundations', 'ue-physics-collision'])
  // 没有前缀的组完全不动
  assert.deepEqual(onDisk.groups.pinned.skills, ['pdf'])
  // report 只报「新增了几个」，不再报「重算后有几个」
  assert.equal(result.json.report.find((entry) => entry.id === 'ue').added, 1)
  assert.equal(result.json.report.find((entry) => entry.id === 'pinned').added, 0)
})

for (const dispose of disposers.reverse()) {
  if (typeof dispose === 'function') dispose()
}
await rm(sandbox, { recursive: true, force: true })

const failed = results.filter((entry) => !entry.ok)
for (const entry of results) {
  console.log(`${entry.ok ? 'ok  ' : 'FAIL'} ${entry.title}`)
}
console.log(`\n${results.length - failed.length}/${results.length} 通过`)
if (failed.length > 0) process.exitCode = 1
