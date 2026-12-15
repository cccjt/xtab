/** 网页浮动球：只在匹配到已启用插件时出现，所有内容渲染在封闭的 Shadow DOM 中。 */
import type { BallSettings } from '../page-plugins/store'
import type { MenuControl } from '../page-plugins/menu'

interface MenuItem {
  command: number
  label: string
  control?: MenuControl
}

interface RuntimeError {
  message: string
  stack: string
  time: number
}

interface PluginView {
  id: string
  name: string
  version: string
  siteDisabled: boolean
  menus: MenuItem[]
  errors: RuntimeError[]
}

interface PageState {
  capability: { available: boolean; reason: string }
  settings: BallSettings
  host: string
  plugins: PluginView[]
}

const HOST_ID = 'xtab-page-ball'
const PANEL_WIDTH = 292
const STYLE = `
:host{all:initial}
*{box-sizing:border-box;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft YaHei',sans-serif}
.wrap{position:fixed;inset:0;pointer-events:none;z-index:2147483647}
.ball{position:fixed;display:flex;align-items:center;justify-content:center;border:0;border-radius:50%;cursor:pointer;pointer-events:auto;background:var(--accent);color:#fff;font-size:12px;font-weight:600;line-height:1;box-shadow:0 6px 20px rgba(10,25,50,.28);transition:transform .16s ease,box-shadow .16s ease;user-select:none}
.ball{transform:translateX(var(--peek,50%));touch-action:none}
.ball:hover,.ball:focus-visible,.ball[data-open="true"],.ball[data-dragging="true"]{transform:translateX(0)}
.ball[data-dragging="true"]{cursor:grabbing;transition:none}
@media(prefers-reduced-motion:reduce){.ball{transition:none}}
.ball-glyph{width:9px;height:9px;border-radius:50%;background:#fff;opacity:.92}
.ball-dot{position:absolute;top:2px;right:2px;width:9px;height:9px;border-radius:50%;background:#ff5a52;border:1.5px solid #fff}
.panel{position:fixed;display:flex;flex-direction:column;gap:8px;width:${PANEL_WIDTH}px;max-height:76vh;overflow:auto;padding:12px;border-radius:14px;background:var(--panel);color:var(--text);box-shadow:0 18px 46px rgba(8,20,42,.28);border:1px solid var(--border);pointer-events:auto}
.head{display:flex;align-items:center;gap:8px}
.head strong{flex:1;font-size:13px;font-weight:600}
.head small{font-size:11px;color:var(--muted)}
.ghost{border:0;background:none;color:var(--accent);font-size:11px;cursor:pointer;padding:2px 4px;border-radius:6px}
.ghost:hover{background:var(--hover)}
.hint{margin:0;padding:8px 10px;border-radius:9px;background:#fff6e6;color:#8a5a12;font-size:11px;line-height:16px}
.dark .hint{background:#3a2f1c;color:#f0c177}
.item{display:flex;flex-direction:column;gap:5px;padding:8px 10px;border-radius:10px;background:var(--item)}
.item-head{display:flex;align-items:center;gap:6px}
.item-head strong{flex:1;font-size:12px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.item-title{display:flex;align-items:center;gap:8px;flex:1;min-width:0;padding:4px 0;border:0;background:none;color:inherit;text-align:left;cursor:pointer}
.item-title::after{content:'›';font-size:16px;color:var(--muted);transform:rotate(0deg)}
.item-title[aria-expanded="true"]::after{transform:rotate(90deg)}
.item-title:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:4px}
.item-head em{font-style:normal;font-size:10px;color:var(--muted)}
.off{color:var(--muted)}
.menu{display:flex;flex-direction:column;gap:4px}
.menu[hidden]{display:none}
.setting-row{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:36px;font-size:11px;line-height:20px}
.setting-row>span{white-space:nowrap}
.setting-row select{min-width:0;width:110px;height:30px;padding:0 7px;border:1px solid var(--border);border-radius:7px;background:var(--panel);color:var(--text);font-size:11px}
.setting-number{display:flex;align-items:center;gap:5px;width:110px;color:var(--muted)}
.setting-number input{min-width:0;width:84px;height:30px;padding:0 7px;border:1px solid var(--border);border-radius:7px;background:var(--panel);color:var(--text);font-size:11px}
.menu button{text-align:left;border:1px solid var(--border);background:var(--panel);color:var(--text);font-size:11px;line-height:16px;padding:5px 8px;border-radius:8px;cursor:pointer}
.menu button:hover{background:var(--hover)}
.error{font-size:10.5px;line-height:15px;color:#c0392b;overflow-wrap:anywhere;white-space:pre-wrap}
.dark .error{color:#ff9a90}
.appearance{border-top:1px solid var(--border);padding-top:8px;display:flex;flex-direction:column;gap:7px}
.appearance summary{font-size:11px;line-height:20px;color:var(--muted);cursor:pointer;list-style:none}
.appearance summary::-webkit-details-marker{display:none}
/* details 的内容不直接参与外层 flex gap，设置行单独留出垂直间距。 */
.row{display:flex;align-items:center;gap:8px;min-height:34px;margin-top:6px;font-size:11px;line-height:20px;color:var(--muted)}
.row>span{width:52px;flex:none}
.seg{display:flex;gap:4px;flex:1}
.seg button{flex:1;border:1px solid var(--border);background:var(--panel);color:var(--text);font-size:11px;height:30px;border-radius:7px;cursor:pointer}
.seg button[data-active="true"]{background:var(--accent);border-color:var(--accent);color:#fff}
input[type="range"]{flex:1;accent-color:var(--accent)}
.empty{padding:6px 2px;font-size:11px;color:var(--muted)}
`

let state: PageState | null = null
let host: HTMLElement | null = null
let shadow: ShadowRoot | null = null
let ball: HTMLButtonElement | null = null
let panel: HTMLElement | null = null
let wrap: HTMLElement | null = null
let open = false
let hoverTimer: ReturnType<typeof setTimeout> | undefined
let refreshTimer: ReturnType<typeof setTimeout> | undefined
let settings: BallSettings | null = null
let drag: { id: number; startY: number; offsetY: number; moved: boolean } | null = null
let suppressClick = false
// 按组件保留展开状态，菜单回执刷新时不收起用户正在操作的设置。
const expandedPlugins = new Set<string>()

/** 内容脚本只能经后台读写状态；存储区域对内容脚本不可见。 */
async function request(action: string, params?: Record<string, unknown>): Promise<any> {
  const result = await chrome.runtime.sendMessage({ type: 'pagePlugin', action, params })
  if (!result?.ok) throw Error(result?.error || '网页插件服务暂不可用')
  return result.data
}

function theme(): 'light' | 'dark' {
  if (settings?.theme === 'light' || settings?.theme === 'dark') return settings.theme
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function applyTheme(root: HTMLElement): void {
  const dark = theme() === 'dark'
  root.classList.toggle('dark', dark)
  const vars: Record<string, string> = {
    '--accent': settings?.accent || '#1476e4',
    '--panel': dark ? '#161d29' : '#ffffff',
    '--item': dark ? '#1f2938' : '#f4f7fb',
    '--text': dark ? '#e6edf7' : '#1f2733',
    '--muted': dark ? '#93a2b8' : '#70809a',
    '--border': dark ? '#2a3647' : '#e3eaf3',
    '--hover': dark ? '#2a3647' : '#eaf2fd',
  }
  for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value)
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function close(): void {
  open = false
  render()
}

function scheduleRefresh(delay = 300): void {
  clearTimeout(refreshTimer)
  refreshTimer = setTimeout(() => void refresh(), delay)
}

/** 侧边与纵向位置由设置决定，超出视口时自动夹紧。 */
function placeBall(): void {
  if (!ball || !settings) return
  const top = Math.max(
    8,
    Math.min(window.innerHeight - settings.size - 8, (window.innerHeight * settings.offsetY) / 100 - settings.size / 2),
  )
  ball.style.top = `${Math.round(top)}px`
  ball.style.width = `${settings.size}px`
  ball.style.height = `${settings.size}px`
  ball.style.opacity = String(settings.opacity)
  if (settings.side === 'left') {
    ball.style.left = '0px'
    ball.style.right = 'auto'
    ball.style.setProperty('--peek', '-50%')
  } else {
    ball.style.right = '0px'
    ball.style.left = 'auto'
    ball.style.setProperty('--peek', '50%')
  }
  if (panel) {
    // 设置区展开后按实际高度夹紧，避免增大行距后面板底部越界。
    panel.style.top = `${Math.round(Math.max(10, Math.min(top - 40, window.innerHeight - (panel.offsetHeight || 320) - 10)))}px`
    if (settings.side === 'left') {
      panel.style.left = '12px'
      panel.style.right = 'auto'
    } else {
      panel.style.right = '12px'
      panel.style.left = 'auto'
    }
  }
}

/** 仅沿纵向拖动，越过阈值后阻止松手误触点击，结束时保存百分比位置。 */
function bindDrag(node: HTMLButtonElement): void {
  node.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !settings) return
    clearTimeout(hoverTimer)
    suppressClick = false
    drag = { id: event.pointerId, startY: event.clientY, offsetY: settings.offsetY, moved: false }
    node.setPointerCapture(event.pointerId)
  })
  node.addEventListener('pointermove', (event) => {
    if (!drag || drag.id !== event.pointerId || !settings) return
    const delta = event.clientY - drag.startY
    if (!drag.moved && Math.abs(delta) < 4) return
    event.preventDefault()
    drag.moved = true
    open = false
    node.dataset.dragging = 'true'
    const margin = Math.min(50, ((settings.size / 2 + 8) / window.innerHeight) * 100)
    settings.offsetY = Math.max(margin, Math.min(100 - margin, drag.offsetY + (delta / window.innerHeight) * 100))
    render()
  })
  // 取消手势恢复原位；正常松手只写一次设置，避免拖动中反复访问后台。
  const finish = (event: PointerEvent) => {
    if (!drag || drag.id !== event.pointerId || !settings) return
    const current = drag
    drag = null
    node.dataset.dragging = 'false'
    suppressClick = current.moved
    if (node.hasPointerCapture(event.pointerId)) node.releasePointerCapture(event.pointerId)
    if (event.type === 'pointercancel') settings.offsetY = current.offsetY
    if (current.moved && event.type !== 'pointercancel') void save({ offsetY: settings.offsetY })
    else render()
  }
  node.addEventListener('pointerup', finish)
  node.addEventListener('pointercancel', finish)
  node.addEventListener('lostpointercapture', finish)
}

function render(): void {
  if (!host || !shadow || !settings) return
  if (!state || !state.plugins.length) {
    host.remove()
    host = null
    shadow = null
    ball = null
    panel = null
    wrap = null
    open = false
    return
  }
  const root = wrap
  if (!root) return
  applyTheme(root)
  if (!ball) {
    const next = element('button', 'ball')
    next.type = 'button'
    next.setAttribute('aria-label', 'xTab 网页插件')
    next.addEventListener('click', (event) => {
      event.stopPropagation()
      if (suppressClick && event.detail !== 0) {
        suppressClick = false
        return
      }
      suppressClick = false
      open = !open
      render()
    })
    next.addEventListener('mouseenter', () => {
      clearTimeout(hoverTimer)
      if (drag) return
      if (settings?.expand !== 'hover') return
      open = true
      render()
    })
    next.addEventListener('mouseleave', () => {
      if (!drag && settings?.expand === 'hover') hoverTimer = setTimeout(close, 220)
    })
    bindDrag(next)
    ball = next
    root.append(next)
  }
  ball.textContent = ''
  if (settings.badge) ball.append(element('span', '', String(state.plugins.length)))
  else ball.append(element('i', 'ball-glyph'))
  if (state.plugins.some((plugin) => plugin.errors.length)) ball.append(element('span', 'ball-dot'))
  ball.dataset.open = String(open)
  ball.title = `本页 ${state.plugins.length} 个网页插件`
  placeBall()
  if (!open) {
    panel?.remove()
    panel = null
    return
  }
  if (!panel) {
    panel = buildPanel()
    root.append(panel)
    placeBall()
  } else {
    const next = buildPanel()
    panel.replaceWith(next)
    panel = next
    placeBall()
  }
}

function buildPanel(): HTMLElement {
  const box = element('div', 'panel')
  box.addEventListener('click', (event) => event.stopPropagation())
  box.addEventListener('mouseleave', () => {
    if (settings?.expand !== 'hover') return
    hoverTimer = setTimeout(close, 220)
  })
  box.addEventListener('mouseenter', () => clearTimeout(hoverTimer))
  const head = element('div', 'head')
  head.append(element('strong', '', `本页生效 ${state?.plugins.length || 0} 个插件`), element('small', '', state?.host || ''))
  box.append(head)
  if (state && !state.capability.available) box.append(element('p', 'hint', state.capability.reason))
  if (!state?.plugins.length) box.append(element('p', 'empty', '当前页面没有生效的插件'))
  for (const plugin of state?.plugins || []) box.append(pluginRow(plugin))
  box.append(appearance())
  return box
}

function pluginRow(plugin: PluginView): HTMLElement {
  const item = element('div', 'item')
  const head = element('div', 'item-head')
  const title = element('button', 'item-title')
  title.type = 'button'
  title.append(element('strong', '', plugin.name))
  title.setAttribute('aria-expanded', String(expandedPlugins.has(plugin.id)))
  title.setAttribute('aria-label', `${plugin.name}设置`)
  head.append(title, element('em', '', 'v' + plugin.version))
  if (plugin.siteDisabled) {
    const restore = element('button', 'ghost', '恢复')
    restore.type = 'button'
    restore.addEventListener('click', () => void toggleSite(plugin, false))
    head.append(element('em', 'off', '已在本站停用'), restore)
  } else {
    const off = element('button', 'ghost', '本站停用')
    off.type = 'button'
    off.addEventListener('click', () => void toggleSite(plugin, true))
    head.append(off)
  }
  item.append(head)
  // 设置项完全由组件的 GM_registerMenuCommand 提供，宿主只负责折叠和执行。
  const menu = element('div', 'menu')
  menu.hidden = !expandedPlugins.has(plugin.id)
  title.addEventListener('click', () => {
    menu.hidden = !menu.hidden
    if (menu.hidden) expandedPlugins.delete(plugin.id)
    else expandedPlugins.add(plugin.id)
    title.setAttribute('aria-expanded', String(!menu.hidden))
    placeBall()
  })
  if (plugin.menus.length) {
    for (const command of plugin.menus) {
      if (command.control?.type === 'number') {
        const control = command.control
        const row = element('label', 'setting-row')
        const field = element('span', 'setting-number')
        const input = element('input')
        input.type = 'number'
        input.min = String(control.min)
        input.max = String(control.max)
        input.step = String(control.step || 1)
        input.value = String(control.value)
        input.addEventListener('change', () => {
          if (!input.checkValidity() || !input.value.trim()) {
            input.reportValidity()
            return
          }
          const value = Number(input.value)
          void request('command', { pluginId: plugin.id, command: command.command, value }).catch((error) => report(error))
        })
        input.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') input.blur()
        })
        field.append(input, element('span', '', control.unit || ''))
        row.append(element('span', '', command.label), field)
        menu.append(row)
        continue
      }
      if (command.control?.type === 'select') {
        const row = element('label', 'setting-row')
        const select = element('select')
        for (const option of command.control.options) {
          const item = element('option', '', option.label)
          item.value = option.value
          select.append(item)
        }
        select.value = command.control.value
        select.addEventListener('change', () => {
          const value = select.value
          select.value = String(command.control!.value)
          void request('command', { pluginId: plugin.id, command: command.command, value }).catch((error) => report(error))
        })
        row.append(element('span', '', command.label), select)
        menu.append(row)
        continue
      }
      const button = element('button', '', command.label)
      button.type = 'button'
      button.addEventListener('click', () => {
        void request('command', { pluginId: plugin.id, command: command.command }).catch((error) => report(error))
      })
      menu.append(button)
    }
  } else menu.append(element('p', 'empty', '该组件暂无设置'))
  item.append(menu)
  if (plugin.errors.length) {
    const latest = plugin.errors[plugin.errors.length - 1]!
    item.append(element('div', 'error', `运行出错（${plugin.errors.length}）：${latest.message}`))
  }
  return item
}

function appearance(): HTMLElement {
  const details = element('details', 'appearance')
  details.addEventListener('toggle', placeBall)
  details.append(element('summary', '', '外观与展开方式'))
  if (!settings) return details
  details.append(
    choice(
      '位置',
      [
        ['right', '右侧'],
        ['left', '左侧'],
      ],
      settings.side,
      (value) => void save({ side: value as BallSettings['side'] }),
    ),
    choice(
      '展开',
      [
        ['hover', '悬停'],
        ['click', '点击'],
      ],
      settings.expand,
      (value) => void save({ expand: value as BallSettings['expand'] }),
    ),
    choice(
      '主题',
      [
        ['auto', '自动'],
        ['light', '浅色'],
        ['dark', '深色'],
      ],
      settings.theme,
      (value) => void save({ theme: value as BallSettings['theme'] }),
    ),
    slider('大小', 32, 56, settings.size, (value) => void save({ size: value })),
    slider('透明度', 40, 100, Math.round(settings.opacity * 100), (value) => void save({ opacity: value / 100 })),
    badgeToggle(),
  )
  return details
}

function choice(label: string, options: Array<[string, string]>, active: string, select: (value: string) => void): HTMLElement {
  const row = element('label', 'row')
  row.append(element('span', '', label))
  const group = element('div', 'seg')
  for (const [value, text] of options) {
    const button = element('button', '', text)
    button.type = 'button'
    button.dataset.active = String(value === active)
    button.addEventListener('click', () => select(value))
    group.append(button)
  }
  row.append(group)
  return row
}

function slider(label: string, min: number, max: number, value: number, commit: (value: number) => void): HTMLElement {
  const row = element('label', 'row')
  row.append(element('span', '', label))
  const input = element('input')
  input.type = 'range'
  input.min = String(min)
  input.max = String(max)
  input.value = String(value)
  input.addEventListener('change', () => commit(Number(input.value)))
  row.append(input, element('span', '', String(value)))
  return row
}

function badgeToggle(): HTMLElement {
  const row = element('label', 'row')
  row.append(element('span', '', '数量徽标'))
  const input = element('input')
  input.type = 'checkbox'
  input.checked = settings?.badge !== false
  input.addEventListener('change', () => void save({ badge: input.checked }))
  row.append(input)
  return row
}

async function save(patch: Partial<BallSettings>): Promise<void> {
  try {
    const next = (await request('settings', { settings: patch })) as BallSettings
    settings = next
    if (state) state.settings = next
    render()
  } catch (error) {
    report(error)
  }
}

async function toggleSite(plugin: PluginView, disabled: boolean): Promise<void> {
  try {
    const next = (await request('siteToggle', { id: plugin.id, disabled })) as PageState
    applyState(next)
  } catch (error) {
    report(error)
  }
}

function report(error: unknown): void {
  console.warn('[xTab] 网页插件面板：', error)
}

function applyState(next: PageState): void {
  state = next
  settings = next.settings
  if (!next.plugins.length) {
    render()
    return
  }
  if (!host) mount()
  render()
}

function mount(): void {
  host = document.createElement('div')
  host.id = HOST_ID
  shadow = host.attachShadow({ mode: 'closed' })
  const style = document.createElement('style')
  style.textContent = STYLE
  wrap = element('div', 'wrap')
  shadow.append(style, wrap)
  document.documentElement.append(host)
  // 球与面板会阻止冒泡，因此到达 document 的点击都是页面上的“外部点击”。
  document.addEventListener('click', () => {
    if (open) close()
  })
  window.addEventListener('resize', placeBall)
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && open) close()
  })
}

async function refresh(): Promise<void> {
  try {
    const next = (await request('state')) as PageState
    applyState(next)
  } catch {
    /* 扩展被更新或停用时静默退出。 */
  }
}

// 单页应用切换路由不会重新注入脚本，只刷新面板中的生效列表。
function watchRoute(): void {
  const fire = () => scheduleRefresh()
  window.addEventListener('popstate', fire)
  window.addEventListener('hashchange', fire)
  const wrapHistory = (name: 'pushState' | 'replaceState') => {
    const original = history[name]
    history[name] = function (this: History, ...args: unknown[]) {
      const result = (original as (...items: unknown[]) => void).apply(this, args)
      fire()
      return result
    } as typeof original
  }
  wrapHistory('pushState')
  wrapHistory('replaceState')
}

if (typeof chrome !== 'undefined' && chrome.runtime?.id) {
  chrome.runtime.onMessage.addListener((message: any) => {
    if (!message || typeof message !== 'object') return
    if (message.type === 'pagePlugin:refresh') void refresh()
    else if (message.type === 'pagePlugin:settings' && message.settings) {
      settings = message.settings as BallSettings
      if (state) state.settings = settings
      render()
    } else if (message.type === 'pagePlugin:menus' && state) {
      const plugin = state.plugins.find((item) => item.id === message.pluginId)
      if (plugin) plugin.menus = Array.isArray(message.items) ? message.items : []
      render()
    } else if (message.type === 'pagePlugin:error' && state) {
      const plugin = state.plugins.find((item) => item.id === message.pluginId)
      if (plugin) plugin.errors = Array.isArray(message.errors) ? message.errors : plugin.errors
      render()
    }
  })
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => render())
  watchRoute()
  void refresh()
}
