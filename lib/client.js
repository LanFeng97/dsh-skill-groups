/**
 * dsh-skill-groups 的浏览器半区。
 *
 * 只在输入框工具行右侧（`conversation.input.right`，紧邻模型选择器之前）放**一个**
 * 按钮：点开才展开组菜单。组多的时候按钮宽度不变，不会把这一栏撑满。
 *
 * 两条布局约束（来自该座位的契约）：
 * 1. 座位在「docked composer」内部，容器会裁切溢出，所以菜单必须
 *    `createPortal` 到 `document.body` 并 `position: fixed`；
 * 2. 菜单按按钮的 `getBoundingClientRect()` 摆到按钮上方，并夹在视口内。
 */
const factory = (require) => {
    const React = require('react')
    const ReactDOM = require('react-dom')
    const h = React.createElement

    /** 路由与宿主半区 `lib/index.js` 的 ROUTES 必须一致；无前导斜杠，GUI 用 <base href="./"> 提供。 */
    const API = {
      state: 'api/dsh-skill-groups/state',
      set: 'api/dsh-skill-groups/set',
      sync: 'api/dsh-skill-groups/sync',
      rescan: 'api/dsh-skill-groups/rescan',
      catalog: 'api/dsh-skill-groups/catalog',
      groups: 'api/dsh-skill-groups/groups',
      classify: 'api/dsh-skill-groups/classify',
    }

    const STYLE_ID = 'dsh-skill-groups-css'
    /** 菜单宽度（px）。 */
    const MENU_WIDTH = 288
    /** 侧边栏面板行与中栏页面共用的稳定 id。 */
    const PANEL_ID = 'skill-groups'
    /** 项目主页：管理页右上角那个「GitHub 页面」按钮指向这里。 */
    const REPO_URL = 'https://github.com/LanFeng97/dsh-skill-groups'

    const CSS = `
.sg-trigger { display: inline-flex; align-items: center; gap: 4px; height: 26px; padding: 0 8px; border: 1px solid transparent; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 12px; white-space: nowrap; cursor: pointer; }
.sg-trigger:hover { background: var(--dsw-alias-bg-l2); color: var(--dsw-alias-label-primary); }
.sg-trigger[data-open="true"] { background: var(--dsw-alias-bg-l2); color: var(--dsw-alias-label-primary); }
.sg-trigger:disabled { opacity: 0.5; cursor: default; }
.sg-badge { font-size: 10px; padding: 0 4px; border-radius: 999px; background: var(--dsw-alias-bg-l3); color: var(--dsw-alias-label-secondary); }
.sg-trigger[data-on="true"] .sg-badge { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 18%, transparent); color: var(--dsw-alias-brand-primary); }
.sg-menu { position: fixed; z-index: 2147483000; box-sizing: border-box; padding: 6px; border: 1px solid var(--dsw-alias-border-l1, rgba(255,255,255,0.14)); border-radius: 10px; background: var(--sg-surface); backdrop-filter: blur(16px) saturate(130%); -webkit-backdrop-filter: blur(16px) saturate(130%); box-shadow: 0 10px 32px rgba(0,0,0,0.45); color: var(--sg-text); font-size: 12px; }
.sg-menu-head { padding: 2px 6px 6px; color: var(--sg-text-dim); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sg-scope { margin-left: 4px; color: var(--sg-text-dim); opacity: 0.85; }
.sg-item { display: flex; align-items: center; gap: 8px; width: 100%; padding: 5px 6px; border: 0; border-radius: 7px; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.sg-item:hover { background: var(--sg-hover); }
.sg-item:disabled { opacity: 0.5; cursor: default; }
.sg-check { flex: 0 0 14px; width: 14px; height: 14px; border: 1px solid var(--sg-border); border-radius: 4px; display: inline-flex; align-items: center; justify-content: center; font-size: 10px; line-height: 1; color: var(--sg-surface); }
.sg-item[data-on="true"] .sg-check { border-color: var(--sg-accent); background: var(--sg-accent); color: #0b0d11; }
.sg-name { flex: 1 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sg-count { flex: 0 0 auto; color: var(--sg-text-dim); font-size: 11px; }
.sg-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 4px; padding: 6px 6px 2px; border-top: 1px solid var(--sg-border); color: var(--sg-text-dim); font-size: 11px; }
.sg-link { border: 0; background: transparent; color: var(--sg-text); font: inherit; font-size: 11px; text-decoration: underline; cursor: pointer; padding: 0; }
.sg-link:disabled { opacity: 0.5; cursor: default; }
.sg-error { padding: 4px 6px; color: #ff8a8a; font-size: 11px; white-space: pre-wrap; }

.sgp-page { display: flex; flex-direction: column; gap: 10px; height: 100%; box-sizing: border-box; padding: 16px 20px; overflow: hidden; background: var(--sg-surface); backdrop-filter: blur(18px) saturate(120%); -webkit-backdrop-filter: blur(18px) saturate(120%); color: var(--sg-text); font-size: 13px; }
.sgp-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.sgp-gh { display: inline-flex; flex-direction: column; align-items: flex-end; gap: 1px; padding: 4px 10px; border: 1px solid var(--sg-border); border-radius: 8px; color: var(--sg-text); text-decoration: none; white-space: nowrap; }
.sgp-gh:hover { background: var(--sg-hover); border-color: var(--sg-accent); }
.sgp-gh-main { font-size: 12px; font-weight: 600; }
.sgp-gh-hint { font-size: 10px; color: var(--sg-text-dim); }
.sgp-gh:hover .sgp-gh-hint { color: var(--sg-accent); }
.sgp-title { font-size: 16px; font-weight: 600; }
.sgp-sub { margin-top: 3px; color: var(--sg-text-dim); font-size: 12px; }
.sgp-sub code { padding: 0 4px; border-radius: 4px; background: var(--sg-hover); font-size: 11px; }
.sgp-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.sgp-btn { border: 1px solid var(--sg-border); border-radius: 7px; padding: 4px 10px; background: transparent; color: var(--sg-text); font: inherit; font-size: 12px; white-space: nowrap; cursor: pointer; }
.sgp-btn:hover { background: var(--sg-hover); }
.sgp-btn:disabled { opacity: 0.5; cursor: default; }
.sgp-primary { border-color: var(--sg-accent); color: var(--sg-accent); }
.sgp-danger { border-color: #ff8a8a; color: #ff8a8a; }
.sgp-input { box-sizing: border-box; border: 1px solid var(--sg-border); border-radius: 7px; padding: 4px 8px; background: rgba(255,255,255,0.05); color: var(--sg-text); font: inherit; font-size: 12px; }
.sgp-input::placeholder { color: var(--sg-text-dim); }
.sgp-input:focus { outline: none; border-color: var(--sg-accent); }
.sgp-newid { width: 190px; }
.sgp-list { display: flex; flex-direction: column; gap: 10px; flex: 1 1 auto; min-width: 0; min-height: 0; overflow: auto; padding-right: 4px; }
.sgp-card { display: flex; flex-direction: column; gap: 8px; padding: 12px; border: 1px solid var(--sg-border); border-radius: 10px; background: rgba(255,255,255,0.03); }
.sgp-card-head { display: flex; align-items: center; gap: 8px; }
.sgp-title-input { flex: 0 1 260px; font-size: 13px; font-weight: 600; }
.sgp-meta { flex: 1 1 auto; color: var(--sg-text-dim); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sgp-badge-on { padding: 1px 6px; border-radius: 999px; background: color-mix(in srgb, var(--sg-accent) 18%, transparent); color: var(--sg-accent); font-size: 11px; white-space: nowrap; }
.sgp-default-toggle { border: 1px solid var(--sg-border); border-radius: 999px; padding: 1px 8px; background: transparent; color: var(--sg-text-dim); font: inherit; font-size: 11px; white-space: nowrap; cursor: pointer; }
.sgp-default-toggle:hover { background: var(--sg-hover); color: var(--sg-text); }
.sgp-default-toggle[data-on="true"] { border-color: var(--sg-accent); color: var(--sg-accent); background: color-mix(in srgb, var(--sg-accent) 14%, transparent); }
.sgp-default-toggle:disabled { opacity: 0.5; cursor: default; }
.sgp-card-row { display: flex; align-items: center; gap: 8px; }
.sgp-label { color: var(--sg-text-dim); font-size: 11px; white-space: nowrap; }
.sgp-prefix-input { flex: 1 1 auto; }
.sgp-chips { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.sgp-chip { display: inline-flex; align-items: center; gap: 2px; padding: 2px 4px 2px 8px; border: 1px solid var(--sg-border); border-radius: 999px; background: rgba(255,255,255,0.06); font-size: 11px; }
.sgp-chip-name { white-space: nowrap; }
.sgp-chip-x { border: 0; background: transparent; color: var(--sg-text-dim); font: inherit; font-size: 12px; line-height: 1; padding: 0 3px; cursor: pointer; }
.sgp-chip-x:hover { color: #ff8a8a; }
.sgp-add { font-size: 11px; padding: 2px 8px; }
.sgp-hint { color: var(--sg-text-dim); font-size: 12px; padding: 4px 0; }
.sgp-picker { display: flex; flex-direction: column; gap: 6px; padding-top: 4px; border-top: 1px dashed var(--sg-border); }
.sgp-picker-list { display: flex; flex-direction: column; max-height: 240px; overflow: auto; }
.sgp-picker-row { display: flex; align-items: baseline; gap: 10px; padding: 5px 8px; border: 0; border-radius: 6px; background: transparent; color: inherit; font: inherit; font-size: 12px; text-align: left; cursor: pointer; }
.sgp-picker-row:hover { background: var(--sg-hover); }
.sgp-picker-name { flex: 0 0 auto; font-family: ui-monospace, monospace; font-size: 11px; }
.sgp-picker-desc { flex: 1 1 auto; color: var(--sg-text-dim); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sgp-error { padding: 8px 10px; border: 1px solid #ff8a8a; border-radius: 8px; color: #ff8a8a; font-size: 12px; white-space: pre-wrap; }
.sgp-notice { padding: 8px 10px; border-radius: 8px; background: rgba(76,141,255,0.14); color: #b9d1ff; font-size: 12px; }
.sgp-token { border-color: var(--sg-accent); color: var(--sg-accent); }
.sgp-warn { padding: 8px 10px; border-radius: 8px; background: rgba(216,161,42,0.16); color: #e0b34a; font-size: 12px; }
.sgp-foot { padding-top: 8px; border-top: 1px solid var(--sg-border); color: var(--sg-text-dim); font-size: 11px; }
.sgp-foot-sep { margin: 0 6px; }
.sgp-body { display: flex; align-items: stretch; gap: 12px; flex: 1 1 auto; min-height: 0; }
.sgp-side { position: sticky; top: 0; flex: 0 0 280px; display: flex; flex-direction: column; gap: 6px; min-height: 0; padding: 10px; border: 1px solid var(--sg-border); border-radius: 10px; background: rgba(255,255,255,0.03); }
.sgp-side-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.sgp-scan { font-size: 11px; padding: 2px 8px; align-self: center; }
.sgp-side-title { font-size: 13px; font-weight: 600; }
.sgp-side-list { display: flex; flex-direction: column; gap: 2px; overflow: auto; }
.sgp-side-item { display: flex; flex-direction: column; gap: 1px; padding: 5px 8px; border-radius: 6px; cursor: grab; }
.sgp-side-group { display: flex; flex-direction: column; gap: 2px; }
.sgp-side-grouphead { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-top: 6px; padding: 2px 8px; border-bottom: 1px solid var(--sg-border); color: var(--sg-text-dim); font-size: 11px; }
.sgp-side-sourcelabel { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sgp-side-item:hover { background: var(--sg-hover); }
.sgp-side-item:active { cursor: grabbing; }
.sgp-side-name { font-family: ui-monospace, monospace; font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sgp-side-desc { color: var(--sg-text-dim); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sgp-card { transition: border-color 120ms, background 120ms; }
.sgp-card[data-drop="true"] { border-color: var(--sg-accent); background: color-mix(in srgb, var(--sg-accent) 10%, transparent); }
.sgp-card-default { border-style: dashed; }
.sgp-default-title { flex: 0 0 auto; min-width: 120px; font-size: 13px; font-weight: 600; }
.sgp-hint-inline { flex: 1 1 auto; color: var(--sg-text-dim); font-size: 11px; }
.sgp-chip-plain { cursor: grab; }
.sgp-chip-plain:active { cursor: grabbing; }
.sgp-chip { cursor: grab; }
`
/** 菜单与页面自己的配色。用固定的纸面+文字色，而不是主题变量：本机皮肤把 `bg-base`
 *  做成近乎透明的玻璃，内容贴在壁纸与正文之上会读不出来；中栏的 main 座位本身
 *  也不带背景，页面必须自己给纸面。 */
const SURFACE_VARS = `
.sg-menu, .sgp-page { --sg-surface: rgba(21,24,31,0.96); --sg-surface-solid: rgba(24,27,34,0.98); --sg-text: #e9edf5; --sg-text-dim: #a6afc0; --sg-border: rgba(255,255,255,0.14); --sg-hover: rgba(255,255,255,0.08); --sg-accent: var(--dsw-alias-brand-primary, #4c8dff); }
`

    /** 只注入一次样式表；重复挂载会复查标记。 */
    function ensureStyles() {
      if (typeof document === 'undefined') return
      if (document.querySelector(`style[data-dsh-plugin-css="${STYLE_ID}"]`) !== null) return
      const tag = document.createElement('style')
      tag.dataset.dshPluginCss = STYLE_ID
      tag.textContent = `${SURFACE_VARS}${CSS}`
      document.head.appendChild(tag)
    }

    /**
     * 取路径最后一段，用来显示工作区名。
     * @param {string} path - 绝对路径。
     * @returns {string} 末段。
     */
    function basename(path) {
      if (typeof path !== 'string') return ''
      const parts = path.split(/[\\/]/).filter((part) => part !== '')
      return parts.length === 0 ? path : parts[parts.length - 1]
    }

    /**
     * 发请求并把非 2xx 也变成异常——菜单要把失败原因显示出来，而不是装作成功。
     * @param {string} url - 相对路由。
     * @param {object} [init] - fetch 选项。
     * @returns {Promise<object>} 解析后的响应体。
     */
    /**
     * 从座位 props 里挑出「当前会话 id」。
     *
     * 宿主只知道「最近活跃会话」，而用户可能正停在另一个对话上，所以由客户端把
     * 自己所属的会话显式告诉宿主。字段名随版本而异，这里按候选顺序取第一个字符串。
     * 刻意不读 `props.id`——那通常是组件 id，不是会话 id，误用会把勾选记到假会话上。
     * @param {object} props - 座位传给组件的 props。
     * @returns {string | undefined} 会话 id。
     */
    function pickSessionId(props) {
      if (props === null || typeof props !== 'object') return undefined
      const candidates = [
        props.sessionId,
        props.sessionID,
        props.sessionKey,
        props.session?.id,
        props.session?.sessionId,
        props.session?.key,
        props.session?.header?.id,
        props.session?.header?.sessionId,
      ]
      for (const value of candidates) {
        if (typeof value === 'string' && value !== '') return value
      }
      // 兜底：座位没给会话 id 时，试试宿主页面上的全局/标记值
      try {
        const globals = [
          window.__DSH_SESSION_ID__,
          window.__DSH_BOOT__?.sessionId,
          window.__DSH_BOOT__?.activeSessionId,
          window.__DSH_BOOT__?.session?.id,
        ]
        for (const value of globals) {
          if (typeof value === 'string' && value !== '') return value
        }
        const marked = document.documentElement?.dataset?.sessionId ?? document.body?.dataset?.sessionId
        if (typeof marked === 'string' && marked !== '') return marked
      } catch {
        // 读不到就当没有
      }
      return undefined
    }

    /** 诊断用：把座位 props 的键名收集起来，取不到会话 id 时贴到菜单 title 上。 */
    function propKeys(props) {
      try {
        return Object.keys(props ?? {}).join(', ')
      } catch {
        return ''
      }
    }

    async function request(url, init, sessionId) {
      const target = typeof sessionId === 'string' && sessionId !== ''
        ? `${url}${url.includes('?') ? '&' : '?'}session=${encodeURIComponent(sessionId)}`
        : url
      const response = await fetch(target, {
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        ...init,
      })
      const data = await response.json().catch(() => null)
      if (!response.ok || data === null) {
        throw new Error(data !== null && typeof data.error === 'string' ? data.error : `HTTP ${response.status}`)
      }
      return data
    }

    /** 工具行右侧的「技能组」按钮 + 展开菜单。 */
    function GroupTrigger(props) {
      const sessionId = pickSessionId(props)
      const [state, setState] = React.useState(null)
      const [error, setError] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [open, setOpen] = React.useState(false)
      const [anchor, setAnchor] = React.useState(null)
      const buttonRef = React.useRef(null)
      const menuRef = React.useRef(null)

      /**
       * 拉状态。`sync` 为真时走 POST /sync：把本工作区的占位文件对齐到当前分组
       * 选择，因此**打开会话即生效**，不需要用户先做任何操作。
       */
      const load = React.useCallback(async (sync) => {
        try {
          setState(sync
            ? await request(API.sync, { method: 'POST', body: '{}' }, sessionId)
            : await request(API.state, undefined, sessionId))
          setError(null)
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure))
        }
      }, [sessionId])

      React.useEffect(() => {
        void load(true)
      }, [load])

      // 点空白处或按 Esc 关闭
      React.useEffect(() => {
        if (!open) return undefined
        const onDown = (event) => {
          if (menuRef.current?.contains(event.target)) return
          if (buttonRef.current?.contains(event.target)) return
          setOpen(false)
        }
        const onKey = (event) => {
          if (event.key === 'Escape') setOpen(false)
        }
        document.addEventListener('mousedown', onDown, true)
        document.addEventListener('keydown', onKey)
        return () => {
          document.removeEventListener('mousedown', onDown, true)
          document.removeEventListener('keydown', onKey)
        }
      }, [open])

      /** 写一次启用名单，并用返回的状态刷界面（宿主回的是写入后的真实状态）。 */
      const write = React.useCallback(async (enabled) => {
        setBusy(true)
        try {
          setState(await request(API.set, { method: 'POST', body: JSON.stringify({ enabled }) }, sessionId))
          setError(null)
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure))
        } finally {
          setBusy(false)
        }
      }, [sessionId])

      const rescan = React.useCallback(async () => {
        setBusy(true)
        try {
          setState(await request(API.rescan, { method: 'POST', body: '{}' }))
          setError(null)
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure))
        } finally {
          setBusy(false)
        }
      }, [])

      const toggleGroup = React.useCallback((id) => {
        if (state === null) return
        const enabled = state.groups.filter((group) => group.enabled).map((group) => group.id)
        const next = enabled.includes(id) ? enabled.filter((candidate) => candidate !== id) : [...enabled, id]
        void write(next)
      }, [state, write])

      const groups = state?.groups ?? []
      const enabledCount = groups.filter((group) => group.enabled).length

      /** 按钮与菜单的显隐：state 还没回来也可以点开（菜单自己会显示加载/错误）。 */
      const openMenu = () => {
        if (!open && buttonRef.current !== null) {
          const box = buttonRef.current.getBoundingClientRect()
          setAnchor({ left: box.left, right: box.right, top: box.top, bottom: box.bottom })
        }
        setOpen((value) => !value)
        if (!open) void load(false)
      }

      let menu = null
      if (open && anchor !== null) {
        const rows = groups.length === 0
          ? [h('div', { key: 'empty', className: 'sg-menu-head' }, '还没有分组：先点「扫描」建立')]
          : groups.map((group) => h('button', {
            key: group.id,
            type: 'button',
            className: 'sg-item',
            'data-on': group.enabled ? 'true' : 'false',
            disabled: busy,
            onClick: () => toggleGroup(group.id),
          },
          h('span', { className: 'sg-check' }, group.enabled ? '✓' : ''),
          h('span', { className: 'sg-name' }, group.title),
          h('span', { className: 'sg-count' }, group.available === 0 ? '空' : `${group.available}/${group.members}`)))

        const viewportWidth = window.innerWidth
        const viewportHeight = window.innerHeight
        // 工具行贴着窗口底部，菜单默认往上翻；上面实在放不下才往下
        const estimatedHeight = 56 + rows.length * 30 + 34
        const below = anchor.top < estimatedHeight + 8
        // 右对齐按钮，并夹在视口内
        const left = Math.max(8, Math.min(anchor.right - MENU_WIDTH, viewportWidth - MENU_WIDTH - 8))
        const style = below
          ? { left, top: anchor.bottom + 6, width: MENU_WIDTH }
          : { left, bottom: viewportHeight - anchor.top + 6, width: MENU_WIDTH }

        menu = ReactDOM.createPortal(h('div', {
          className: 'sg-menu',
          ref: menuRef,
          style,
          role: 'menu',
          'data-dsh-skill-groups-menu': '',
        },
        h('div', { className: 'sg-menu-head', title: `${state?.cwd ?? ''}${state?.session?.id === undefined ? '' : `\n会话 ${state.session.id}`}${sessionId === undefined ? `\n座位 props: ${propKeys(props)}` : ''}` },
          `工作区 ${basename(state?.cwd ?? '')} · 已启用 ${enabledCount}/${groups.length}`,
          h('span', { className: 'sg-scope' },
            sessionId === undefined
              ? '（未取到会话 id，按工作区记）'
              : state?.session?.id === undefined
                ? '（按工作区记）'
              : state?.session?.fromSession === true
                ? '（按本对话记）'
                : '（本对话沿用工作区，改一下即单独记）')),
        ...rows,
        error === null ? null : h('div', { className: 'sg-error' }, error),
        h('div', { className: 'sg-foot' },
          h('span', null, state?.synced === false ? '占位待同步' : '占位已对齐'),
          h('button', {
            type: 'button',
            className: 'sg-link',
            disabled: busy,
            title: '重新按分组文件里的前缀扫描本机 skill',
            onClick: () => void rescan(),
          }, busy ? '处理中…' : '扫描'))), document.body)
      }

      return h(React.Fragment, null,
        h('button', {
          ref: buttonRef,
          type: 'button',
          className: 'sg-trigger',
          'data-open': open ? 'true' : 'false',
          'data-on': enabledCount > 0 ? 'true' : 'false',
          'data-dsh-skill-groups-trigger': '',
          title: '技能组：按工作区启用/停用一组 skill',
          'aria-haspopup': 'menu',
          'aria-expanded': open,
          onClick: openMenu,
        },
        '技能组',
        groups.length === 0 ? null : h('span', { className: 'sg-badge' }, `${enabledCount}/${groups.length}`)),
        menu)
    }

    /** 侧边栏面板行的字形（外壳负责按钮、标签、tooltip 与选中态）。 */
    function GroupsIcon({ size }) {
      const edge = size === undefined ? 16 : size
      return h('svg', {
        'data-dsh-panel-entry': PANEL_ID,
        viewBox: '0 0 16 16',
        width: edge,
        height: edge,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: '1.3',
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
      },
      h('path', { d: 'M2.6 4.2h4.2l1.2 1.4h5.4v6.2H2.6z' }),
      h('path', { d: 'M5.6 8.9l1.5 1.5 3.2-3.4' }))
    }

    /**
     * 分组管理页：组的增删改、成员增删、前缀与重扫，全部在这一页完成。
     *
     * 写模型是「整份交回」：改完把 groups 对象整个 POST 给宿主，宿主做形状校验与
     * 原子落盘。这样不需要 diff 协议，也不会因为并发的小操作把文件写成半成品。
     */
    function GroupsPage() {
      const [catalog, setCatalog] = React.useState(null)
      const [error, setError] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      /** 正在输入、还没提交的标题/前缀，按组 id 存，避免每敲一个字就发一次请求。 */
      const [draft, setDraft] = React.useState({})
      /** 哪个组展开了「添加 skill」选择器。 */
      const [adding, setAdding] = React.useState(null)
      const [search, setSearch] = React.useState('')
      /** 两段式删除：先点一次进入待确认，再点一次才真删。 */
      const [pendingDelete, setPendingDelete] = React.useState(null)
      const [newId, setNewId] = React.useState('')
      /** 右侧 Default 列表的搜索词。 */
      const [defaultSearch, setDefaultSearch] = React.useState('')
      /** 一次性提示（模型分组的战果等）。 */
      const [notice, setNotice] = React.useState(null)
      /** 正在拖的 skill 与当前高亮的落点组。 */
      const [dragging, setDragging] = React.useState(null)
      const [dropTarget, setDropTarget] = React.useState(null)

      const load = React.useCallback(async () => {
        try {
          setCatalog(await request(API.catalog))
          setError(null)
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure))
        }
      }, [])

      React.useEffect(() => {
        void load()
      }, [load])

      /**
       * 把一份组列表整份写回宿主，并用返回的 catalog 刷新界面。
       * @param {Array<{id: string, title: string, prefixes: string[], skills: string[]}>} groups - 新的组列表。
       * @param {string[]} defaults - 「默认启用」名单（没有自己选过的工作区按它启用）。
       * @returns {Promise<object | null>} 写入后的 catalog；失败为 null。
       */
      const save = React.useCallback(async (groups, defaults) => {
        const document = Object.fromEntries(groups.map((group) => [
          group.id,
          { title: group.title, prefixes: group.prefixes, skills: group.skills },
        ]))
        setBusy(true)
        try {
          const parsed = await request(API.groups, {
            method: 'POST',
            body: JSON.stringify({ groups: document, defaults: { enabled: defaults ?? [] } }),
          })
          setCatalog(parsed)
          setDraft({})
          setError(null)
          return parsed
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure))
          return null
        } finally {
          setBusy(false)
        }
      }, [])

      const rescan = React.useCallback(async () => {
        setBusy(true)
        setNotice(null)
        try {
          const result = await request(API.rescan, { method: 'POST', body: '{}' })
          const added = (result.report ?? []).reduce((sum, entry) => sum + (entry.added ?? 0), 0)
          setCatalog(await request(API.catalog))
          setDraft({})
          setNotice({ tone: 'ok', text: added === 0 ? '按前缀收编：没有新的命中项' : `按前缀收编：新增 ${added} 个 skill 到已有组（原有成员未动）` })
          setError(null)
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure))
        } finally {
          setBusy(false)
        }
      }, [])

      /**
       * 「扫描」：重新拉一次 catalog，宿主每次都会重新扫磁盘与注册表。
       * 新装（或删掉）的 skill 因此会反映到 Default 列表里；不改任何分组。
       * @returns {Promise<void>} 完成后 resolve。
       */
      const scanNow = React.useCallback(async () => {
        setBusy(true)
        setNotice(null)
        try {
          const parsed = await request(API.catalog)
          setCatalog(parsed)
          setNotice({
            tone: 'ok',
            text: `扫描完成：本机可见 ${parsed.skills.length} 个 skill，其中 ${parsed.ungrouped.length} 个还没归组`,
          })
          setError(null)
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure))
        } finally {
          setBusy(false)
        }
      }, [])

      if (catalog === null) {
        return h('div', { className: 'sgp-page' },
          h('div', { className: 'sgp-head' }, h('div', { className: 'sgp-title' }, '技能组管理')),
          error === null
            ? h('div', { className: 'sgp-sub' }, '读取中…')
            : h('div', { className: 'sgp-error' }, error,
              h('button', { type: 'button', className: 'sgp-btn', onClick: () => void load() }, '重试')))
      }

      const groups = Array.isArray(catalog.groups) ? catalog.groups : []
      /** 「默认启用」名单：没有自己选过启用状态的工作区按它启用。 */
      const defaultsNow = Array.isArray(catalog.defaults) ? catalog.defaults : []
      const enabledCount = groups.filter((group) => group.enabled).length
      const groupDefaultsCount = groups.filter((group) => defaultsNow.includes(group.id)).length
      const ungrouped = (catalog.ungrouped ?? []).filter((name) => search === '' || name.includes(search.toLowerCase()))
      const descriptionOf = new Map((catalog.skills ?? []).map((skill) => [skill.name, skill.description]))

      /** 改一个组的某几个字段并立即保存。 */
      const patch = (id, changes) => {
        void save(groups.map((group) => (group.id === id ? { ...group, ...changes } : group)), defaultsNow)
      }

      /**
       * 新建一个空组。组名唯一（它就是标识），重名直接拒绝。
       * @returns {void}
       */
      const createGroup = () => {
        const name = newId.trim()
        if (name === '') return
        if (name.length > 60) {
          setError('组名不能超过 60 个字符')
          return
        }
        if (groups.some((group) => group.id === name)) {
          setError(`组名「${name}」已存在`)
          return
        }
        setNewId('')
        setError(null)
        void save([...groups, { id: name, title: name, prefixes: [], skills: [] }], defaultsNow)
      }

      /**
       * 改组名 = 改键。
       *
       * 组名同时是「默认启用」名单与本工作区 `enabled` 里存的值，所以改名要三处一起动：
       * 分组文件（保存时换键）、defaults（跟着换）、本工作区启用状态（否则这个组会掉线）。
       * @param {string} oldName - 旧组名。
       * @param {string} nextName - 新组名。
       * @returns {Promise<void>} 完成后 resolve。
       */
      const renameGroup = async (oldName, nextName) => {
        if (nextName === oldName) return
        if (nextName.trim().length > 60) {
          setError('组名不能超过 60 个字符')
          return
        }
        if (groups.some((group) => group.id === nextName)) {
          setError(`组名「${nextName}」已存在`)
          return
        }
        const wasEnabled = groups.find((group) => group.id === oldName)?.enabled === true
        const next = groups.map((group) => (group.id === oldName ? { ...group, id: nextName, title: nextName } : group))
        const nextDefaults = defaultsNow.map((name) => (name === oldName ? nextName : name))
        const saved = await save(next, nextDefaults)
        if (saved === null) return
        // 保存后旧键已不存在，本工作区的启用列表要跟着换名
        const enabled = new Set(saved.groups.filter((group) => group.enabled).map((group) => group.id))
        enabled.delete(oldName)
        if (wasEnabled) enabled.add(nextName)
        try {
          await request(API.set, { method: 'POST', body: JSON.stringify({ enabled: [...enabled] }) })
          setCatalog(await request(API.catalog))
          setNotice({ tone: 'ok', text: `已把「${oldName}」改名为「${nextName}」` })
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure))
        }
      }

      /** 标题/前缀输入框的当前值（本地草稿优先）。 */
      const fieldValue = (id, field, fallback) => {
        const local = draft[id]
        return local !== undefined && local[field] !== undefined ? local[field] : fallback
      }
      const setField = (id, field, value) => {
        setDraft({ ...draft, [id]: { ...(draft[id] ?? {}), [field]: value } })
      }

      const defaultNames = catalog.ungrouped ?? []
      const visibleDefault = defaultNames.filter((name) => defaultSearch === '' || name.includes(defaultSearch.toLowerCase()))
      /** skill 名 → 来源（{id,label,url} 或 null）。 */
      const sourceOf = new Map((catalog.skills ?? []).map((skill) => [skill.name, skill.source ?? null]))
      /** 把 Default 按来源分段：有来源的按来源 id，认不出来源的归到空 id 那一桶。 */
      const groupedDefault = (() => {
        const buckets = new Map()
        for (const name of visibleDefault) {
          const source = sourceOf.get(name) ?? null
          const key = source === null ? '' : source.id
          const bucket = buckets.get(key) ?? {
            id: key,
            label: source === null ? null : source.label,
            url: source === null ? undefined : source.url,
            skills: [],
          }
          bucket.skills.push(name)
          buckets.set(key, bucket)
        }
        // 有来源的排前面（按 label），「未标来源」永远是最后一桶
        return [...buckets.values()].sort((left, right) => {
          if (left.label === null) return 1
          if (right.label === null) return -1
          return left.label.localeCompare(right.label)
        })
      })()
      /** Default 里带来源的 skill 总数，用于按钮可用性判断。 */
      const sourcedDefault = defaultNames.filter((name) => (sourceOf.get(name) ?? null) !== null)

      /**
       * 保存并顺手在当前工作区启用本次新建的组——分组不该让 skill 从目录里消失。
       * @param {Array<object>} next - 新的组列表。
       * @param {string[]} createdIds - 本次新建的组 id。
       * @returns {Promise<void>} 完成后 resolve。
       */
      const saveAndEnable = async (next, createdIds) => {
        const after = await save(next, defaultsNow)
        if (after === null || createdIds.length === 0) return
        const enabled = new Set(after.groups.filter((group) => group.enabled).map((group) => group.id))
        for (const id of createdIds) enabled.add(id)
        try {
          // /set 回的是「工作区状态」，没有 skills/sources/ungrouped，不能直接当 catalog 用；
          // 启用完必须重新拉一次 catalog（否则渲染时会按 state 的形状去读 group.skills）
          await request(API.set, { method: 'POST', body: JSON.stringify({ enabled: [...enabled] }) })
          setCatalog(await request(API.catalog))
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure))
        }
      }

      /**
       * 按**来源**分组：把 Default 里能认出同一来源的 skill 收进以来源命名的组。
       *
       * 来源由宿主判定（登记表 `skill-sources.json` → `metadata.url` → `metadata.author`），
       * 因为绝大多数 SKILL.md 根本不写 author/url，只靠 frontmatter 认不出几个。
       * @returns {Promise<void>} 完成后 resolve。
       */
      const autoGroupBySource = async () => {
        const next = groups.map((group) => ({ ...group, skills: [...group.skills] }))
        const createdIds = []
        let moved = 0
        for (const name of defaultNames) {
          const source = sourceOf.get(name) ?? null
          if (source === null) continue
          const existing = next.find((group) => group.id === source.label)
          if (existing !== undefined) {
            if (!existing.skills.includes(name)) existing.skills = [...existing.skills, name].sort()
          } else {
            next.push({ id: source.label, title: source.label, prefixes: [], skills: [name] })
            createdIds.push(source.label)
          }
          moved += 1
        }
        if (moved === 0) {
          setError('没有可用的来源信息：先在 skill-sources.json 里登记「来源 → skill 名单」，或给 SKILL.md 的 metadata 写 author / url。')
          return
        }
        setError(null)
        await saveAndEnable(next, createdIds)
      }

      /**
       * 自动分组：只按**名字前缀族**归组，规则可预测、不需要调用模型。
       *
       * 取名字第一个 `-` 之前的段（至少 3 个字符）作为族名；该族在 Default 里
       * 有 ≥ 2 个成员才成组。已有同名组就直接并进去，否则新建一个以族名命名的组。
       * 单件（族里只有一个，或名字没有 `-`）留在 Default——Default 本身也是一个组。
       *
       * 新建的组会**顺手在当前工作区启用**：分组是整理，不该让这些 skill 因为
       * 「新组默认未启用」而从目录里凭空消失；想省 token 再到工具行里关掉即可。
       * @returns {Promise<void>} 完成后 resolve。
       */
      const autoGroup = async () => {
        const buckets = new Map()
        for (const name of defaultNames) {
          const dash = name.indexOf('-')
          if (dash < 3) continue
          const family = name.slice(0, dash)
          const list = buckets.get(family) ?? []
          list.push(name)
          buckets.set(family, list)
        }
        const next = groups.map((group) => ({ ...group, skills: [...group.skills] }))
        const createdIds = []
        let moved = 0
        for (const family of [...buckets.keys()].sort()) {
          const members = buckets.get(family)
          if (members.length < 2) continue
          const existing = next.find((group) => group.id === family)
          if (existing !== undefined) {
            existing.skills = [...new Set([...existing.skills, ...members])].sort()
          } else {
            next.push({
              id: family.charAt(0).toUpperCase() + family.slice(1),
              title: family.charAt(0).toUpperCase() + family.slice(1),
              prefixes: [`${family}-`],
              skills: [...members].sort(),
            })
            createdIds.push(family)
          }
          moved += members.length
        }
        if (moved === 0) {
          setError('没有可以自动分组的族：需要同一个前缀（第一个 `-` 之前、至少 3 个字符）下至少有 2 个未分组的 skill。')
          return
        }
        setError(null)
        await saveAndEnable(next, createdIds)
      }

      /**
       * 把某个 skill 放进指定组（并从此前的组里摘掉）；放进 Default 等于移出所有组。
       * @param {string} groupId - 目标组 id；`default` 表示移出。
       * @param {string} name - skill 名。
       * @returns {void}
       */
      const moveSkill = (groupId, name) => {
        if (name === '') return
        const next = groups.map((group) => ({
          ...group,
          skills: group.id === groupId
            ? [...new Set([...group.skills, name])].sort()
            : group.skills.filter((candidate) => candidate !== name),
        }))
        if (groupId === 'default') {
          // Default 不是文件里的组：所有组都摘掉它即可
          void save(next, defaultsNow)
          return
        }
        const target = groups.find((group) => group.id === groupId)
        if (target !== undefined && target.skills.includes(name)) return
        void save(next, defaultsNow)
      }

      /**
       * 「自动分组（消耗 token）」：把 Default 里的 skill 交给宿主默认模型按功能归类。
       *
       * 这一步会真的消耗 token，所以按钮上直接写明；只送名字 + 截断的描述，
       * 已分好的组一个都不发给模型。
       * @returns {Promise<void>} 完成后 resolve。
       */
      const classifyByModel = async () => {
        setBusy(true)
        setNotice(null)
        try {
          const result = await request(API.classify, { method: 'POST', body: '{}' })
          setCatalog(result)
          const report = result.report ?? { classified: 0, groups: [], created: [] }
          if (report.classified === 0) {
            setNotice({ tone: 'ok', text: 'Default 里没有待分组的 skill。' })
          } else {
            const names = report.groups.map((group) => group.title).join('、')
            setNotice({
              tone: 'ok',
              text: `模型把 ${report.classified} 个 skill 归成 ${report.groups.length} 组：${names}${report.created.length > 0 ? `（新建 ${report.created.length} 组，已在当前工作区启用）` : '（并入已有组）'}`,
            })
          }
          setError(null)
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure))
        } finally {
          setBusy(false)
        }
      }

      /**
       * 切换某个组的「默认启用」。
       *
       * 语义：工作区**没有**自己的状态文件时（从没手点过工具行开关），会话按这份名单启用；
       * 一旦某工作区自己选过，就以它自己的状态为准，默认名单不再影响它。
       * @param {string} id - 组 id。
       * @returns {void}
       */
      const toggleDefault = (id) => {
        const next = defaultsNow.includes(id)
          ? defaultsNow.filter((candidate) => candidate !== id)
          : [...defaultsNow, id].sort()
        void save(groups, next)
      }

      /** 拖拽：记录正在拖的 skill，供卡片显示落点。 */

      /**
       * 可拖动条目的公共事件。
       * @param {string} name - skill 名。
       * @returns {object} 事件集合。
       */
      const dragProps = (name) => ({
        draggable: true,
        onDragStart: (event) => {
          event.dataTransfer.setData('text/plain', name)
          event.dataTransfer.effectAllowed = 'move'
          setDragging(name)
        },
        onDragEnd: () => {
          setDragging(null)
          setDropTarget(null)
        },
      })

      /**
       * 卡片作为投放目标的事件。
       * @param {string} groupId - 目标组 id（`default` 表示移出）。
       * @returns {object} 事件集合。
       */
      const dropProps = (groupId) => ({
        onDragOver: (event) => {
          if (dragging === null) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'move'
          if (dropTarget !== groupId) setDropTarget(groupId)
        },
        onDragLeave: () => {
          if (dropTarget === groupId) setDropTarget(null)
        },
        onDrop: (event) => {
          event.preventDefault()
          const name = event.dataTransfer.getData('text/plain') || dragging || ''
          setDragging(null)
          setDropTarget(null)
          moveSkill(groupId, name)
        },
      })

      const groupCards = groups.map((group) => {
        const chips = (group.skills ?? []).map((name) => h('span', {
          key: name,
          className: 'sgp-chip',
          title: `${descriptionOf.get(name) ?? name}\n拖动可移到别的组`,
          ...dragProps(name),
        },
        h('span', { className: 'sgp-chip-name' }, name),
        h('button', {
          type: 'button',
          className: 'sgp-chip-x',
          disabled: busy,
          title: '从这个组移除',
          onClick: () => patch(group.id, { skills: group.skills.filter((candidate) => candidate !== name) }),
        }, '×')))

        const picker = adding !== group.id ? null : h('div', { className: 'sgp-picker' },
          h('input', {
            className: 'sgp-input',
            placeholder: '搜索未分组的 skill…',
            value: search,
            autoFocus: true,
            onChange: (event) => setSearch(event.target.value),
          }),
          h('div', { className: 'sgp-picker-list' },
            ungrouped.length === 0
              ? h('div', { className: 'sgp-hint' }, search === '' ? '所有 skill 都已分组' : '没有匹配的 skill')
              : ungrouped.slice(0, 200).map((name) => h('button', {
                key: name,
                type: 'button',
                className: 'sgp-picker-row',
                disabled: busy,
                onClick: () => {
                  setSearch('')
                  setAdding(null)
                  patch(group.id, { skills: [...group.skills, name] })
                },
              },
              h('span', { className: 'sgp-picker-name' }, name),
              h('span', { className: 'sgp-picker-desc' }, (descriptionOf.get(name) ?? '').slice(0, 90))))),
          h('button', {
            type: 'button',
            className: 'sgp-btn',
            onClick: () => { setAdding(null); setSearch('') },
          }, '收起'))

        return h('div', {
          key: group.id,
          className: 'sgp-card',
          'data-group': group.id,
          'data-drop': dropTarget === group.id ? 'true' : undefined,
          ...dropProps(group.id),
        },
          h('div', { className: 'sgp-card-head' },
            h('input', {
              className: 'sgp-input sgp-title-input',
              value: fieldValue(group.id, 'name', group.id),
              disabled: busy,
              title: '组名（同时是唯一标识）：回车或失焦保存，改名会一并更新「默认启用」与本工作区的启用状态',
              onChange: (event) => setField(group.id, 'name', event.target.value),
              onBlur: () => {
                const next = fieldValue(group.id, 'name', group.id).trim()
                setDraft({ ...draft, [group.id]: { ...(draft[group.id] ?? {}), name: undefined } })
                if (next !== '' && next !== group.id) void renameGroup(group.id, next)
              },
              onKeyDown: (event) => { if (event.key === 'Enter') event.currentTarget.blur() },
            }),
            h('span', { className: 'sgp-meta' },
              `${group.skills.length} 个${group.available !== group.skills.length ? `（${group.available} 可解析）` : ''}`),
            group.enabled ? h('span', { className: 'sgp-badge-on' }, '当前工作区已启用') : null,
            h('button', {
              type: 'button',
              className: 'sgp-default-toggle',
              'data-on': defaultsNow.includes(group.id) ? 'true' : 'false',
              disabled: busy,
              title: '默认启用：还没自己选过启用状态的工作区，会按这份名单启用本组（本工作区已自己选过，以它自己的状态为准）',
              onClick: () => toggleDefault(group.id),
            }, defaultsNow.includes(group.id) ? '默认启用 ✓' : '默认启用'),
            h('button', {
              type: 'button',
              className: pendingDelete === group.id ? 'sgp-btn sgp-danger' : 'sgp-btn',
              disabled: busy,
              onClick: () => {
                if (pendingDelete === group.id) {
                  setPendingDelete(null)
                  void save(groups.filter((candidate) => candidate.id !== group.id), defaultsNow)
                } else {
                  setPendingDelete(group.id)
                  window.setTimeout(() => setPendingDelete((current) => (current === group.id ? null : current)), 4000)
                }
              },
            }, pendingDelete === group.id ? '确认删除' : '删除组')),

          h('div', { className: 'sgp-card-row' },
            h('span', { className: 'sgp-label' }, '前缀'),
            h('input', {
              className: 'sgp-input sgp-prefix-input',
              value: fieldValue(group.id, 'prefixes', group.prefixes.join(', ')).toString(),
              disabled: busy,
              placeholder: '前缀，如 blender-（逗号分隔，供「扫描」使用）',
              title: '「扫描」会把这些前缀开头的 skill 收进本组',
              onChange: (event) => setField(group.id, 'prefixes', event.target.value),
              onBlur: () => {
                const raw = fieldValue(group.id, 'prefixes', group.prefixes.join(', '))
                const list = String(raw).split(',').map((prefix) => prefix.trim()).filter((prefix) => prefix !== '')
                setDraft({ ...draft, [group.id]: { ...(draft[group.id] ?? {}), prefixes: undefined } })
                if (list.join(',') !== group.prefixes.join(',')) patch(group.id, { prefixes: list })
              },
              onKeyDown: (event) => { if (event.key === 'Enter') event.currentTarget.blur() },
            })),

          h('div', { className: 'sgp-chips' },
            chips.length === 0 ? h('span', { className: 'sgp-hint' }, '还没有成员') : chips,
            h('button', {
              type: 'button',
              className: 'sgp-btn sgp-add',
              disabled: busy,
              onClick: () => { setAdding(adding === group.id ? null : group.id); setSearch('') },
            }, adding === group.id ? '取消添加' : '＋ 添加 skill')),

          picker)
      })

      // Default 也是一个组，只是它的成员来自「谁都没收走」的 skill；
      // 它固定排在最前面，本身是投放目标——把条目拖回这里等于从所有组里移出。
      // 卡片上只放前 12 条 chip（全集在右侧列表里），否则 60 多个 chip 会把下面的组顶走。
      const DEFAULT_CHIP_CAP = 12
      const defaultChips = defaultNames.length === 0
        ? [h('span', { key: 'none', className: 'sgp-hint' }, '所有 skill 都已分组')]
        : defaultNames.slice(0, DEFAULT_CHIP_CAP).map((name) => h('span', {
          key: name,
          className: 'sgp-chip sgp-chip-plain',
          title: `${descriptionOf.get(name) ?? name}\n拖动到上面任意组即可归组`,
          ...dragProps(name),
        }, h('span', { className: 'sgp-chip-name' }, name)))
      if (defaultNames.length > DEFAULT_CHIP_CAP) {
        defaultChips.push(h('span', { key: 'more', className: 'sgp-hint-inline' },
          `…还有 ${defaultNames.length - DEFAULT_CHIP_CAP} 个，见右侧列表`))
      }

      const defaultCard = h('div', {
        className: 'sgp-card sgp-card-default',
        'data-group': 'default',
        'data-drop': dropTarget === 'default' ? 'true' : undefined,
        ...dropProps('default'),
      },
      h('div', { className: 'sgp-card-head' },
        h('div', { className: 'sgp-default-title' }, 'Default'),
        h('span', { className: 'sgp-meta' }, `未归组的 ${defaultNames.length} 个 skill`),
        h('span', { className: 'sgp-hint-inline' }, '把右侧条目拖进任意组即可归组；拖回这里等于从组里移出')),
      h('div', { className: 'sgp-chips' }, ...defaultChips))

      const cards = [defaultCard, ...groupCards]

      // 右侧常驻列表：Default 的全部成员，按来源分段（认不出来源的放在最后一段）
      const sideList = groupedDefault.length === 0
        ? h('div', { className: 'sgp-hint' }, defaultNames.length === 0 ? '没有未分组的 skill' : '没有匹配项')
        : groupedDefault.map((bucket) => h('div', { key: bucket.id === '' ? '__unknown' : bucket.id, className: 'sgp-side-group' },
          h('div', { className: 'sgp-side-grouphead' },
            h('span', { className: 'sgp-side-sourcelabel', title: bucket.url ?? '' }, bucket.label ?? '未标来源'),
            h('span', { className: 'sgp-hint-inline' }, String(bucket.skills.length))),
          bucket.skills.map((name) => h('div', {
            key: name,
            className: 'sgp-side-item',
            title: `${descriptionOf.get(name) ?? name}\n来源：${(sourceOf.get(name) ?? null) === null ? '未登记' : sourceOf.get(name).label}`,
            ...dragProps(name),
          },
          h('span', { className: 'sgp-side-name' }, name),
          h('span', { className: 'sgp-side-desc' }, (descriptionOf.get(name) ?? '').slice(0, 60))))))

      const sidePanel = h('div', { className: 'sgp-side' },
        h('div', { className: 'sgp-side-head' },
          h('span', { className: 'sgp-side-title' }, 'Default'),
          h('span', { className: 'sgp-hint-inline' }, `${defaultNames.length} 个未分组`),
          h('button', {
            type: 'button',
            className: 'sgp-btn sgp-scan',
            disabled: busy,
            title: '重新扫描本机 skill：新装（或删掉）的会立刻反映到这份列表里；不改任何分组',
            onClick: () => void scanNow(),
          }, busy ? '扫描中…' : '扫描')),
        h('input', {
          className: 'sgp-input',
          placeholder: '搜索未分组的 skill…',
          value: defaultSearch,
          onChange: (event) => setDefaultSearch(event.target.value),
        }),
        h('div', { className: 'sgp-side-list' }, sideList),
        h('div', { className: 'sgp-hint' }, '拖动条目到左侧任意组卡片上，就加到该组末尾。'))

      return h('div', { className: 'sgp-page' },
        h('div', { className: 'sgp-head' },
          h('div', { className: 'sgp-headline' },
            h('div', { className: 'sgp-title' }, '技能组管理'),
            h('div', { className: 'sgp-sub' },
              `组是全局配置。点卡片上的「默认启用」决定新工作区默认用哪几组；当前 `,
              h('code', null, basename(catalog.cwd)),
              ` 已启用 ${enabledCount}/${groups.length} 组`,
              catalog.fromDefaults === true ? '（按默认名单）' : '（本工作区自己选过）',
              `，默认启用 ${groupDefaultsCount} 组。`)),
          h('a', {
            className: 'sgp-gh',
            href: REPO_URL,
            target: '_blank',
            rel: 'noreferrer noopener',
            title: `打开 GitHub 仓库：${REPO_URL}`,
          },
            h('span', { className: 'sgp-gh-main' }, 'GitHub 页面'),
            h('span', { className: 'sgp-gh-hint' }, '去点个 ⭐？')),
          h('div', { className: 'sgp-actions' },
            h('button', {
              type: 'button',
              className: 'sgp-btn sgp-primary',
              disabled: busy || defaultNames.length === 0,
              title: '按名字前缀族自动归组：同一个前缀（第一个 - 之前、至少 3 个字符）下有 2 个以上未分组 skill 就成一组；单件的留在 Default',
              onClick: () => autoGroup(),
            }, '自动分组'),
            h('button', {
              type: 'button',
              className: 'sgp-btn',
              disabled: busy || sourcedDefault.length === 0,
              title: sourcedDefault.length === 0
                ? 'Default 里没有能认出处的 skill：它们要么已经归组，要么没登记来源（补登记：skill-sources.json）'
                : '按来源归组：来源登记在 skill-sources.json（其次看 SKILL.md 的 metadata.author / url）。认不出来源的留在 Default',
              onClick: () => autoGroupBySource(),
            }, `按来源分组 (${sourcedDefault.length})`),
            h('button', {
              type: 'button',
              className: 'sgp-btn sgp-token',
              disabled: busy || defaultNames.length === 0,
              title: defaultNames.length === 0
                ? 'Default 里已经没有未分组的 skill，不需要再调用模型'
                : '会消耗 token：调用宿主默认模型一次，只把 Default 里未分组的 skill 名称与描述交给它按功能归组；已分好的组不动',
              onClick: () => classifyByModel(),
            }, busy ? '识别中…' : `自动分组（消耗 token） (${defaultNames.length})`),
            h('button', {
              type: 'button',
              className: 'sgp-btn',
              disabled: busy,
              title: '把命中各组前缀、且**还没归组**的 skill 追加进对应组；组里原有成员一律不动',
              onClick: () => void rescan(),
            }, '按前缀收编'),
            h('input', {
              className: 'sgp-input sgp-newid',
              placeholder: '新组名（如 游戏策划）',
              value: newId,
              onChange: (event) => setNewId(event.target.value),
              onKeyDown: (event) => { if (event.key === 'Enter') event.currentTarget.blur() },
            }),
            h('button', {
              type: 'button',
              className: 'sgp-btn sgp-primary',
              disabled: busy || newId.trim() === '',
              onClick: () => createGroup(),
            }, '新建组'))),

        error === null ? null : h('div', { className: 'sgp-error' }, error),
        notice === null ? null : h('div', { className: 'sgp-notice' }, notice.text),

        h('div', { className: 'sgp-body' },
          h('div', { className: 'sgp-list' }, cards),
          sidePanel),

        catalog.duplicates !== undefined && catalog.duplicates.length > 0
          ? h('div', { className: 'sgp-warn' },
            '同名 skill 出现在多个组（按组名字典序取第一个生效）：',
            catalog.duplicates.map((entry) => `${entry.name} → ${entry.groups.join(' / ')}`).join('；'))
          : null,

        h('div', { className: 'sgp-foot' },
          `分组文件：${catalog.groupFile}`,
          h('span', { className: 'sgp-foot-sep' }, '·'),
          `本机可见 skill ${catalog.skills.length} 个，其中 ${catalog.ungrouped.length} 个未分组`))
    }

    /**
     * 挂载：工具行按钮（用得最多）+ 侧边栏面板行与中栏管理页（改配置的地方）。
     * @param {object} ctx - 客户端插件上下文。
     * @returns {void}
     */
    function apply(ctx) {
      ensureStyles()
      // 输入框工具行：一键切当前工作区的组
      ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
        name: 'conversation.input.right',
        id: 'dsh-skill-groups',
        // 该座位本身就在提交按钮之前、模型选择器旁边；0 让它排在最靠右的既有控件之前
        order: 0,
      }, GroupTrigger))
      // 侧边栏面板行：外壳负责按钮与选中态，这里只给字形；点击后中栏换成本页
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: PANEL_ID,
        // 外壳已有：插件 0、自动化任务 10、任务看板 20、技能中心 30 —— 排在技能中心前一位
        order: 25,
        label: () => '技能组',
      }, GroupsIcon))
      ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main',
        key: PANEL_ID,
      }, GroupsPage))
    }

    return { inject: ['slots'], apply }
}

// 同一份工厂注册到两个 id 上。
//
// 宿主按「模块名」请求客户端半区，而模块名来自**安装时的依赖键**：
// 从 npm 装（`@lanfeng97/dsh-skill-groups`）时是 scope 名；早期用 `link:` 装成
// `dsh-skill-groups` 时是短名，`cordis.patch.yml` 的 `name` 也是短名。
// 两个都注册，两种装法都不会因为对不上而整套不加载——反过来说，**漏注册就意味着
// 侧边栏入口与工具行按钮一起消失，而宿主半区看起来一切正常**。
for (const id of ['@lanfeng97/dsh-skill-groups', 'dsh-skill-groups']) {
  try {
    window.__ModuleLoader__.load({ id, factory })
  } catch (error) {
    // 同一个 id 重复注册不致命；真出错也不能让整块模块崩掉
    console.warn(`[dsh-skill-groups] client module "${id}" not registered`, error)
  }
}
