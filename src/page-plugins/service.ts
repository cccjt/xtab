import { rulesApply } from './match'
import type { MenuControl } from './menu'
import { syncRegistrations, userScriptCapability } from './register'
import {
  clearSiteDisabled,
  installPagePlugin,
  readBallSettings,
  readPagePlugins,
  saveBallSettings,
  setPagePluginEnabled,
  setSiteDisabled,
  siteDisabled as siteOff,
  uninstallPagePlugin,
  restoreDesktopPagePlugin,
  type BallSettings,
  type PagePlugin,
} from './store'
import { scriptStorageService } from '../script-storage'
import { getConfigLocation } from '../config-location'
import { readStore, watchStore } from '../storage'
import { PREPARATION_KEY, prepareInstalledComponents, type PreparationStatus } from '../component-preparation'

export interface PagePluginMessage {
  type: 'pagePlugin'
  action: string
  params?: Record<string, unknown>
}

interface Sender {
  tab?: { id?: number; url?: string }
  url?: string
  id?: string
}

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
  matches: string[]
  siteDisabled: boolean
  menus: MenuItem[]
  errors: RuntimeError[]
}

const ACTIONS = new Set([
  'state',
  'list',
  'status',
  'retryRegistration',
  'restoreDesktop',
  'install',
  'uninstall',
  'toggle',
  'siteToggle',
  'clearSites',
  'settings',
  'openManage',
  'command',
])
const PORT_PREFIX = 'xtab-page-plugin:'
const MENU_PREFIX = 'pp:menu:'
const ERROR_PREFIX = 'pp:error:'
const MAX_MENUS = 12
const MAX_ERRORS = 5
const MANAGE_URL = 'newtab.html#plugins'

/** 用户脚本世界与宿主之间的长连接，键为「标签页:插件」。 */
const bridges = new Map<string, { postMessage: (message: unknown) => void }>()
let menuWrites: Promise<void> = Promise.resolve()

/** 多个设置菜单会并发登记；串行读取和写入，防止后一次覆盖前一次或移除项复活。 */
function updateMenus(tabId: number, pluginId: string, update: (items: MenuItem[]) => MenuItem[]): Promise<void> {
  const task = menuWrites.then(async () => {
    await writeSession(MENU_PREFIX + tabId + ':' + pluginId, update(await menusOf(tabId, pluginId)))
    await pushMenus(tabId, pluginId)
  })
  menuWrites = task.catch(() => undefined)
  return task
}

function chromeApi(): any {
  return (globalThis as { chrome?: unknown }).chrome
}

/** 来自扩展页面（无标签页或扩展协议）才能安装、卸载和全局启停。 */
function extensionSender(sender: Sender): boolean {
  if (!sender?.tab) return true
  return typeof sender.url === 'string' && /^(chrome|moz)-extension:\/\//.test(sender.url)
}

function pageUrl(sender: Sender): string {
  try {
    return new URL(sender?.tab?.url || sender?.url || '').href
  } catch {
    return ''
  }
}

function siteHost(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return ''
  }
}

/** 只允许 http/https，避免网页插件借助宿主打开本地文件或扩展页面。 */
function webUrl(value: unknown): string {
  const url = new URL(String(value || ''))
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw Error('只支持不含账号密码的 HTTP/HTTPS 地址')
  return url.href
}

async function sessionArea(): Promise<any> {
  return chromeApi()?.storage?.session
}

async function readSession<T>(key: string): Promise<T[]> {
  const area = await sessionArea()
  if (!area) return []
  try {
    const value = (await area.get(key))[key]
    return Array.isArray(value) ? (value as T[]) : []
  } catch {
    return []
  }
}

async function writeSession(key: string, value: unknown): Promise<void> {
  const area = await sessionArea()
  if (!area) return
  try {
    await area.set({ [key]: value })
  } catch {
    /* 会话存储仅用于面板展示，写入失败不影响脚本执行。 */
  }
}

async function notifyTab(tabId: number, message: unknown): Promise<void> {
  try {
    await chromeApi()?.tabs?.sendMessage(tabId, message)
  } catch {
    /* 标签页可能已关闭或不含内容脚本。 */
  }
}

/** 设置变化后让所有已打开的页面重新拉取状态。 */
async function broadcast(message: unknown): Promise<void> {
  const api = chromeApi()
  if (!api?.tabs?.query) return
  try {
    const tabs: Array<{ id?: number }> = await api.tabs.query({})
    for (const tab of tabs) if (typeof tab.id === 'number') void api.tabs.sendMessage(tab.id, message).catch(() => undefined)
  } catch {
    /* 浏览器不允许遍历标签页时忽略。 */
  }
}

/** 标签页关闭或跳转后清理旧的菜单与错误缓存。 */
export async function clearTabSession(tabId: number): Promise<void> {
  const area = await sessionArea()
  if (!area) return
  try {
    const values = (await area.get(null)) as Record<string, unknown>
    const stale = Object.keys(values)
      .filter((key) => key.startsWith(MENU_PREFIX) || key.startsWith(ERROR_PREFIX))
      .filter((key) => key.split(':')[2] === String(tabId))
    if (stale.length) await area.remove(stale)
  } catch {
    /* 清理失败不影响后续导航。 */
  }
}

async function menusOf(tabId: number, pluginId: string): Promise<MenuItem[]> {
  return readSession<MenuItem>(MENU_PREFIX + tabId + ':' + pluginId)
}

async function errorsOf(tabId: number, pluginId: string): Promise<RuntimeError[]> {
  return readSession<RuntimeError>(ERROR_PREFIX + tabId + ':' + pluginId)
}

async function pushMenus(tabId: number, pluginId: string): Promise<void> {
  await notifyTab(tabId, { type: 'pagePlugin:menus', pluginId, items: await menusOf(tabId, pluginId) })
}

async function pushError(tabId: number, pluginId: string): Promise<void> {
  const errors = await errorsOf(tabId, pluginId)
  await notifyTab(tabId, { type: 'pagePlugin:error', pluginId, error: errors[errors.length - 1] || null, errors })
}

/** 当前地址上应当生效的插件；被站点停用的仍返回，便于在面板里恢复。 */
async function matchedPlugins(url: string): Promise<PagePlugin[]> {
  return (await readPagePlugins()).filter((plugin) => plugin.enabled && rulesApply(plugin, url))
}

/** 内容脚本与商城共用的只读状态。 */
export async function pagePluginState(url: string, tabId?: number): Promise<unknown> {
  const host = siteHost(url)
  const plugins = url ? await matchedPlugins(url) : []
  const views: PluginView[] = []
  for (const plugin of plugins)
    views.push({
      id: plugin.id,
      name: plugin.name,
      version: plugin.version,
      matches: plugin.matches,
      siteDisabled: siteOff(plugin, host),
      menus: typeof tabId === 'number' ? await menusOf(tabId, plugin.id) : [],
      errors: typeof tabId === 'number' ? await errorsOf(tabId, plugin.id) : [],
    })
  return {
    capability: await userScriptCapability(),
    settings: await readBallSettings(),
    host,
    plugins: views,
  }
}

/** 管理页与内容脚本共用的只读列表；只有扩展页面才能附带源码用于本机组件展示。 */
async function listState(includeSource = false): Promise<unknown> {
  return {
    preparation: await readStore<PreparationStatus>(PREPARATION_KEY),
    capability: await userScriptCapability(),
    settings: await readBallSettings(),
    plugins: (await readPagePlugins()).map((plugin) => ({
      id: plugin.id,
      name: plugin.name,
      version: plugin.version,
      matches: plugin.matches,
      enabled: plugin.enabled,
      siteDisabled: plugin.siteDisabled,
      ...(includeSource ? { source: plugin.source } : {}),
    })),
  }
}

/** 注册结果与列表一起返回；注册失败时把原因纳入能力提示。 */
async function syncedState(result: { available: boolean; reason: string; registered: number }): Promise<unknown> {
  const list = (await listState(true)) as Record<string, any>
  return {
    ...list,
    ...result,
    capability: result.reason ? { available: false, reason: result.reason } : list.capability,
  }
}

/** 代理 GM_fetch：由扩展发起请求，天然绕过目标站点的 CORS 限制。 */
async function hostFetch(payload: any): Promise<unknown> {
  const url = webUrl(payload?.url)
  const options = payload?.options && typeof payload.options === 'object' ? payload.options : {}
  const method = typeof options.method === 'string' ? options.method.toUpperCase() : 'GET'
  if (!['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].includes(method)) throw Error('GM_fetch 不支持此请求方法')
  const headers = new Headers()
  if (options.headers) {
    const entries: Array<[unknown, unknown]> = Array.isArray(options.headers)
      ? options.headers.map((entry: unknown) => [Array.isArray(entry) ? entry[0] : '', Array.isArray(entry) ? entry[1] : ''])
      : Object.entries(options.headers)
    for (const [name, value] of entries) headers.set(String(name), String(value))
  }
  const init: RequestInit = {
    method,
    headers,
    credentials: options.credentials === 'include' ? 'include' : options.credentials === 'same-origin' ? 'same-origin' : 'omit',
    redirect: options.redirect === 'error' || options.redirect === 'manual' ? options.redirect : 'follow',
  }
  if (!['GET', 'HEAD'].includes(method) && typeof options.body === 'string') init.body = options.body
  const timeout = Number(options.timeout)
  if (Number.isFinite(timeout) && timeout > 0) init.signal = AbortSignal.timeout(Math.min(timeout, 120_000))
  const response = await fetch(url, init)
  const text = await response.text()
  const headersOut: Record<string, string> = {}
  response.headers.forEach((value, name) => (headersOut[name] = value))
  return { status: response.status, statusText: response.statusText, ok: response.ok, url: response.url, headers: headersOut, body: text }
}

async function hostOpen(payload: any): Promise<void> {
  const url = webUrl(payload?.url)
  await chromeApi()?.tabs?.create({ url })
}

/** 用户脚本世界发来的请求：先确认插件仍启用且匹配当前页面，再执行宿主能力。 */
async function handleBridge(pluginId: string, tabId: number, url: string, message: any): Promise<void> {
  const port = bridges.get(tabId + ':' + pluginId)
  if (!port) return
  const reply = (body: Record<string, unknown>) => {
    try {
      port.postMessage(body)
    } catch {
      /* 端口可能已断开。 */
    }
  }
  if (!message || typeof message !== 'object') return
  if (message.type === 'error') {
    const errors = await errorsOf(tabId, pluginId)
    const next = [
      ...errors,
      {
        message: String(message.message || '脚本运行失败').slice(0, 500),
        stack: String(message.stack || '').slice(0, 2000),
        time: Date.now(),
      },
    ].slice(-MAX_ERRORS)
    await writeSession(ERROR_PREFIX + tabId + ':' + pluginId, next)
    await pushError(tabId, pluginId)
    return
  }
  if (typeof message.id !== 'number') return
  try {
    const plugin = (await readPagePlugins()).find((item) => item.id === pluginId)
    if (!plugin || !plugin.enabled || !rulesApply(plugin, url)) throw Error('插件已停用或不再匹配当前页面')
    const payload = message.payload ?? {}
    let data: unknown
    if (message.type === 'storage') {
      const kind = ['local', 'cloud', 'config', 'notes'].includes(payload.kind) ? payload.kind : 'local'
      const action = payload.action
      const component = 'page-' + pluginId
      data = await scriptStorageService({ key: component, params: { component, kind, action, key: payload.key, value: payload.value } })
    } else if (message.type === 'location') data = await getConfigLocation()
    else if (message.type === 'fetch') data = await hostFetch(payload)
    else if (message.type === 'open') data = await hostOpen(payload)
    else if (message.type === 'menu') {
      const command = Number(payload.command)
      if (!Number.isInteger(command)) throw Error('菜单标识无效')
      const label = String(payload.label || '').trim() || '未命名操作'
      const item: MenuItem = { command, label: label.slice(0, 40) }
      // 不接收任意 HTML，仅允许有限的文本选项和值。
      if (payload.control?.type === 'select') {
        const options = Array.isArray(payload.control.options)
          ? payload.control.options
              .slice(0, 12)
              .map((option: any) => ({ value: String(option.value).slice(0, 80), label: String(option.label).slice(0, 40) }))
          : []
        const value = String(payload.control.value)
        if (!options.length || !options.some((option: { value: string }) => option.value === value)) throw Error('下拉设置选项无效')
        item.control = { type: 'select', value, options }
      } else if (payload.control?.type === 'number') {
        const { value, min, max } = payload.control
        if (![value, min, max].every(Number.isFinite) || min > max || value < min || value > max) throw Error('数字设置范围无效')
        item.control = {
          type: 'number',
          value,
          min,
          max,
          step: Number(payload.control.step) > 0 ? Number(payload.control.step) : 1,
          unit: String(payload.control.unit || '').slice(0, 8),
        }
      }
      await updateMenus(tabId, pluginId, (items) => [...items.filter((entry) => entry.command !== command), item].slice(-MAX_MENUS))
    } else if (message.type === 'menuRemove') {
      const command = Number(payload.command)
      await updateMenus(tabId, pluginId, (items) => items.filter((item) => item.command !== command))
    } else throw Error('不支持的插件请求')
    reply({ id: message.id, ok: true, data: data ?? null })
  } catch (error) {
    reply({ id: message.id, ok: false, error: error instanceof Error ? error.message : '插件请求失败' })
  }
}

/** 接收 USER_SCRIPT 世界的长连接；连接名与页面地址都必须通过校验。 */
export function handlePagePluginPort(port: any): void {
  const name = String(port?.name || '')
  if (!name.startsWith(PORT_PREFIX)) return
  const pluginId = name.slice(PORT_PREFIX.length)
  const tabId = Number(port?.sender?.tab?.id)
  const url = pageUrl(port.sender || {})
  if (!pluginId || !Number.isInteger(tabId) || !url) {
    try {
      port.disconnect()
    } catch {
      /* 已断开。 */
    }
    return
  }
  const key = tabId + ':' + pluginId
  bridges.set(key, port)
  // 只转发本地配置变更通知，网页脚本不能读取整个配置文档或同步状态。
  const unwatch =
    globalThis.chrome?.storage?.onChanged || typeof window !== 'undefined'
      ? watchStore((changed) => {
          if (!['guest', 'session'].includes(changed) || bridges.get(key) !== port) return
          try {
            for (const kind of ['config', 'notes']) port.postMessage({ type: 'storageChange', kind, event: { key: null, remote: true } })
          } catch {
            /* 端口关闭后忽略通知。 */
          }
        })
      : () => {}
  // 刷新后的命令编号从头开始，先清除上一运行实例的菜单，避免旧按钮调用错操作。
  void updateMenus(tabId, pluginId, () => []).catch(() => undefined)
  port.onDisconnect.addListener(() => {
    unwatch()
    if (bridges.get(key) !== port) return
    bridges.delete(key)
    void Promise.all([updateMenus(tabId, pluginId, () => []), writeSession(ERROR_PREFIX + tabId + ':' + pluginId, [])]).catch(
      () => undefined,
    )
  })
  port.onMessage.addListener((message: unknown) => {
    void handleBridge(pluginId, tabId, url, message)
  })
}

/** 内容脚本、插件商城与用户脚本共用的消息入口。 */
export async function pagePluginService(message: PagePluginMessage, sender: Sender = {}): Promise<unknown> {
  const action = message?.action
  if (typeof action !== 'string' || !ACTIONS.has(action)) throw Error('不支持的网页插件操作')
  const params = message.params ?? {}
  const api = chromeApi()

  if (action === 'state') {
    const url = pageUrl(sender)
    if (!url) throw Error('无法读取当前页面地址')
    return pagePluginState(url, sender.tab?.id)
  }

  if (action === 'list' || action === 'status') return listState(extensionSender(sender))

  // 用户完成浏览器授权后恢复已安装脚本，内容脚本无权触发全局注册。
  if (action === 'retryRegistration' || action === 'restoreDesktop') {
    if (!extensionSender(sender)) throw Error('只能在扩展页面恢复网页插件')
    if (action === 'restoreDesktop') await restoreDesktopPagePlugin(String(params.id || ''), String(params.instanceId || ''))
    const preparation = await prepareInstalledComponents({ retry: action === 'retryRegistration' })
    const result = await syncRegistrations()
    await broadcast({ type: 'pagePlugin:refresh' })
    return { ...((await syncedState(result)) as object), preparation }
  }

  if (action === 'install' || action === 'uninstall') {
    if (!extensionSender(sender)) throw Error('只能在扩展页面安装或卸载网页插件')
    if (action === 'install') {
      await installPagePlugin({
        id: String(params.id || ''),
        name: String(params.name || ''),
        version: String(params.version || ''),
        source: String(params.source || ''),
      })
    } else await uninstallPagePlugin(String(params.id || ''))
    const result = await syncRegistrations()
    await broadcast({ type: 'pagePlugin:refresh' })
    return syncedState(result)
  }

  if (action === 'toggle') {
    if (!extensionSender(sender)) throw Error('只能在扩展页面启用或停用网页插件')
    await setPagePluginEnabled(String(params.id || ''), params.enabled === true)
    const result = await syncRegistrations()
    await broadcast({ type: 'pagePlugin:refresh' })
    return syncedState(result)
  }

  if (action === 'siteToggle') {
    const tabId = sender.tab?.id
    const url = pageUrl(sender)
    if (typeof tabId !== 'number' || !url) throw Error('只能在网页中停用站点')
    const host = siteHost(url)
    if (!host) throw Error('当前页面没有可停用的域名')
    await setSiteDisabled(String(params.id || ''), host, params.disabled === true)
    // 站点停用不改变注册范围，只需让当前页面重新拉取状态。
    await broadcast({ type: 'pagePlugin:refresh' })
    return pagePluginState(url, tabId)
  }

  if (action === 'clearSites') {
    if (!extensionSender(sender)) throw Error('只能在扩展页面恢复站点')
    await clearSiteDisabled(String(params.id || ''))
    await broadcast({ type: 'pagePlugin:refresh' })
    return listState(true)
  }

  if (action === 'settings') {
    const patch = (params.settings ?? params.patch ?? {}) as Partial<BallSettings>
    const settings = await saveBallSettings(patch)
    await broadcast({ type: 'pagePlugin:settings', settings })
    return settings
  }

  if (action === 'command') {
    const tabId = sender.tab?.id
    if (typeof tabId !== 'number') throw Error('只能在网页中执行插件命令')
    const port = bridges.get(tabId + ':' + String(params.pluginId || ''))
    if (!port) throw Error('插件尚未连接，请刷新页面')
    const menu = (await menusOf(tabId, String(params.pluginId))).find((item) => item.command === Number(params.command))
    if (!menu) throw Error('设置已更新，请重试')
    if (menu.control?.type === 'select' && !menu.control.options.some((option) => option.value === params.value))
      throw Error('下拉设置值无效')
    if (
      menu.control?.type === 'number' &&
      (typeof params.value !== 'number' ||
        !Number.isFinite(params.value) ||
        params.value < menu.control.min ||
        params.value > menu.control.max)
    )
      throw Error('数字设置值无效')
    port.postMessage({ type: 'command', command: menu.command, ...(menu.control ? { value: params.value } : {}) })
    return true
  }

  // 打开插件商城：网页版没有扩展地址，直接忽略。
  if (typeof api?.runtime?.getURL === 'function') {
    await api.tabs.create({ url: api.runtime.getURL(MANAGE_URL) })
    return true
  }
  throw Error('请在扩展中打开插件商城')
}
