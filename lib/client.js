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
window.__ModuleLoader__.load({
  id: 'dsh-skill-groups',
  factory: (require) => {
    const React = require('react')
    const ReactDOM = require('react-dom')
    const h = React.createElement

    /** 四个路由与宿主半区 `lib/index.js` 的 ROUTES 必须一致；无前导斜杠，GUI 用 <base href="./"> 提供。 */
    const API = {
      state: 'api/dsh-skill-groups/state',
      set: 'api/dsh-skill-groups/set',
      sync: 'api/dsh-skill-groups/sync',
      rescan: 'api/dsh-skill-groups/rescan',
    }

    const STYLE_ID = 'dsh-skill-groups-css'
    /** 菜单宽度（px）。 */
    const MENU_WIDTH = 288

    const CSS = `
.sg-trigger { display: inline-flex; align-items: center; gap: 4px; height: 26px; padding: 0 8px; border: 1px solid transparent; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 12px; white-space: nowrap; cursor: pointer; }
.sg-trigger:hover { background: var(--dsw-alias-bg-l2); color: var(--dsw-alias-label-primary); }
.sg-trigger[data-open="true"] { background: var(--dsw-alias-bg-l2); color: var(--dsw-alias-label-primary); }
.sg-trigger:disabled { opacity: 0.5; cursor: default; }
.sg-badge { font-size: 10px; padding: 0 4px; border-radius: 999px; background: var(--dsw-alias-bg-l3); color: var(--dsw-alias-label-secondary); }
.sg-trigger[data-on="true"] .sg-badge { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 18%, transparent); color: var(--dsw-alias-brand-primary); }
.sg-menu { position: fixed; z-index: 2147483000; box-sizing: border-box; padding: 6px; border: 1px solid var(--dsw-alias-border-l1, rgba(255,255,255,0.14)); border-radius: 10px; background: var(--sg-surface); backdrop-filter: blur(16px) saturate(130%); -webkit-backdrop-filter: blur(16px) saturate(130%); box-shadow: 0 10px 32px rgba(0,0,0,0.45); color: var(--sg-text); font-size: 12px; }
.sg-menu-head { padding: 2px 6px 6px; color: var(--sg-text-dim); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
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
`
/** 菜单自己的配色。用固定的纸面+文字色，而不是主题变量：本机皮肤把 `bg-base`
 *  做成近乎透明的玻璃，菜单贴在壁纸与正文之上会读不出来。 */
const SURFACE_VARS = `
.sg-menu { --sg-surface: rgba(21,24,31,0.96); --sg-text: #e9edf5; --sg-text-dim: #a6afc0; --sg-border: rgba(255,255,255,0.14); --sg-hover: rgba(255,255,255,0.08); --sg-accent: var(--dsw-alias-brand-primary, #4c8dff); }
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
    async function request(url, init) {
      const response = await fetch(url, {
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
    function GroupTrigger() {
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
            ? await request(API.sync, { method: 'POST', body: '{}' })
            : await request(API.state))
          setError(null)
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure))
        }
      }, [])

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
          setState(await request(API.set, { method: 'POST', body: JSON.stringify({ enabled }) }))
          setError(null)
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure))
        } finally {
          setBusy(false)
        }
      }, [])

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
        h('div', { className: 'sg-menu-head', title: state?.cwd ?? '' },
          `工作区 ${basename(state?.cwd ?? '')} · 已启用 ${enabledCount}/${groups.length}`),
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

    /**
     * 挂载。
     * @param {object} ctx - 客户端插件上下文。
     * @returns {void}
     */
    function apply(ctx) {
      ensureStyles()
      ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
        name: 'conversation.input.right',
        id: 'dsh-skill-groups',
        // 该座位本身就在提交按钮之前、模型选择器旁边；0 让它排在最靠右的既有控件之前
        order: 0,
      }, GroupTrigger))
    }

    return { inject: ['slots'], apply }
  },
})
