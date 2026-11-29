/**
 * 用宿主默认模型给「还没归组」的 skill 按功能分组。
 *
 * 这是本插件里唯一会花钱的按钮：一次调用把 Default 里的 skill 名称与描述交给模型，
 * 让它吐出「组 → 成员」的映射。因此提示词只送必要的元数据（描述截断），并要求
 * 模型优先并入已有组，避免每次点击都新建一堆同义组。
 */

/** 每个 skill 大约 90 token 的输入 + 输出余量，上限 8192（与本站其他插件一致）。 */
function tokenBudget(skillCount) {
  return Math.min(8192, 1024 + skillCount * 90)
}

/**
 * 组装系统提示词。
 * @param {{id: string, title: string}[]} existingGroups - 已存在的组（用于让模型优先并入）。
 * @returns {string} 系统提示词。
 */
function systemPrompt(existingGroups) {
  return [
    '你是 DSH（DeepSeek Harness）的技能目录整理助手。',
    '用户会给你一批**还没归组**的 skill（名字 + 描述），请按它们**实际能做什么**把它们归到若干组。',
    '',
    '规则：',
    '1. 只输出一个 JSON 对象，不要 markdown 代码块，不要任何解释文字。',
    '2. JSON 结构：{"groups":[{"id":"docs-office","title":"文档办公","skills":["pdf","office-xlsx"]}]}',
    '3. id 只用小写英文与连字符（如 docs-office、research、game-dev）；title 用 4 到 8 个汉字。',
    `4. 优先并入已有组：如果某个 skill 明显属于下面列出的已有组，直接输出那个组的 id，服务端会合并；已有组 id 为：${
      existingGroups.length > 0 ? existingGroups.map((group) => `${group.id}(${group.title})`).join('、') : '（暂无）'
    }。`,
    '5. 组的数量控制在 3 到 6 个，避免出现只有一个成员的组；确实无法归类的放进 id 为 misc、title 为「其他」的组。',
    '6. 必须覆盖输入的每一个 skill，一个不多一个不少，skills 里的名字必须与输入完全一致，不要编造。',
  ].join('\n')
}

/**
 * 把一次流式调用收集成完整文本。
 * @param {AsyncIterable<{type: string, text?: string}>} stream - `ctx.llm.stream` 的返回。
 * @returns {Promise<string>} 拼接后的文本。
 */
async function collectText(stream) {
  let text = ''
  for await (const chunk of stream) {
    if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
    if (chunk?.type === 'finish' && chunk.reason?.kind === 'error') {
      throw new Error(chunk.reason.failure?.message ?? 'model call failed')
    }
  }
  return text
}

/**
 * 从模型回复里取出 JSON 对象：容忍 ``` 包裹或前后带话。
 * @param {string} raw - 模型原始回复。
 * @returns {unknown} 解析结果。
 */
export function parseJsonResponse(raw) {
  const trimmed = String(raw ?? '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
  try {
    return JSON.parse(trimmed)
  } catch {
    const start = trimmed.indexOf('{')
    const end = trimmed.lastIndexOf('}')
    if (start < 0 || end <= start) throw new Error(`模型回复不是 JSON：${trimmed.slice(0, 120)}`)
    return JSON.parse(trimmed.slice(start, end + 1))
  }
}

/**
 * 校验并规范化模型给出的分组结果：丢掉不在待分名单里的名字、补合法 id、合并同 id。
 * @param {unknown} parsed - 解析后的 JSON。
 * @param {{knownNames: Set<string>, existingIds: Set<string>}} options - 待分名单与已有组 id。
 * @returns {{assignments: Map<string, string>, groups: Map<string, string>}} skill → 组 id，以及 组 id → 标题。
 */
export function normalizeGroupsResult(parsed, { knownNames, existingIds }) {
  const assignments = new Map()
  const groups = new Map()
  const rawGroups = Array.isArray(parsed?.groups) ? parsed.groups : []
  let fallback = 0
  for (const entry of rawGroups) {
    if (entry === null || typeof entry !== 'object') continue
    const title = typeof entry.title === 'string' ? entry.title.trim().slice(0, 24) : ''
    let id = typeof entry.id === 'string' ? entry.id.trim().toLowerCase() : ''
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) {
      // 模型偶尔会给中文 id：保留它的 title，id 用序号兜底
      fallback += 1
      id = `group-${fallback}`
    }
    if (id === '') continue
    if (!groups.has(id)) groups.set(id, title === '' ? id : title)
    else if (title !== '' && groups.get(id) === id) groups.set(id, title)

    const names = Array.isArray(entry.skills) ? entry.skills : []
    for (const raw of names) {
      const name = typeof raw === 'string' ? raw.trim() : ''
      if (name === '' || !knownNames.has(name) || assignments.has(name)) continue
      assignments.set(name, id)
    }
    // 一个成员都没收到的组不必留下
    if (![...assignments.values()].includes(id) && !existingIds.has(id)) groups.delete(id)
  }
  return { assignments, groups }
}

/**
 * 调模型给 Default 里的 skill 分组。
 * @param {object} deps - 依赖。
 * @param {object} deps.ctx - 宿主插件上下文（需要已 inject 的 `llm` 与 `agentDefaultModel`）。
 * @param {{name: string, description: string}[]} deps.skills - 待分组的 skill。
 * @param {{id: string, title: string}[]} deps.existingGroups - 已有组。
 * @returns {Promise<{ok: true, assignments: Map<string, string>, groups: Map<string, string>} | {ok: false, error: string}>} 结果。
 */
export async function classifySkills({ ctx, skills, existingGroups }) {
  const llm = ctx.get?.('llm', false)
  if (llm === undefined || llm === null) return { ok: false, error: '宿主未提供 llm 服务，无法调用模型' }
  const defaultModel = ctx.get?.('agentDefaultModel', false)
  if (defaultModel === undefined || defaultModel === null) return { ok: false, error: '宿主未提供 agentDefaultModel 服务，无法确定用哪个模型' }

  let selection
  try {
    selection = typeof defaultModel.currentSelection === 'function' ? defaultModel.currentSelection() : undefined
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
  const provider = typeof selection?.provider === 'string' ? selection.provider : ''
  const model = typeof selection?.model === 'string' ? selection.model : ''
  if (provider === '' || model === '') return { ok: false, error: '宿主没有配置默认模型，无法调用模型' }

  const payload = skills.map((skill) => ({
    name: skill.name,
    description: String(skill.description ?? '').slice(0, 400),
  }))
  const userPrompt = [
    `待归组的 skill 共 ${payload.length} 个：`,
    JSON.stringify(payload, null, 1),
  ].join('\n')

  let raw = ''
  try {
    raw = await collectText(llm.stream({
      provider,
      model,
      reasoningEffort: typeof selection?.reasoningEffort === 'string' ? selection.reasoningEffort : undefined,
      system: systemPrompt(existingGroups),
      maxTokens: tokenBudget(skills.length),
      messages: [{ role: 'user', content: [{ type: 'text', text: userPrompt }] }],
    }))
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }

  try {
    const { assignments, groups } = normalizeGroupsResult(parseJsonResponse(raw), {
      knownNames: new Set(skills.map((skill) => skill.name)),
      existingIds: new Set(existingGroups.map((group) => group.id)),
    })
    if (assignments.size === 0) return { ok: false, error: '模型没有返回任何可用的分组结果' }
    return { ok: true, assignments, groups }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}
