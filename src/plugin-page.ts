import './tokens.css'
import './plugin-page.css'
import { isExtension, request, requestWidget } from './bridge'
import { scriptNetwork } from './script-network'
import { scriptScheduleStore } from './script-schedule-store'
import { fetchPluginRuntime } from './plugin-package-service'
import { comparePluginVersions, sourceScriptVersion } from './cloud-plugin-updates'
import { avatarImageUrl } from './avatar-url'
import { createScriptHost, type ScriptHost } from '../native/script-host.js'
import { readPluginFile, resolvePluginSource } from '../native/plugin-package-store.js'
import { scriptMessage, scriptMetadata, scriptPageCapable, websiteUrl } from '../native/script-model.js'
import {
  decodeShare,
  encodeShare,
  pageHash,
  parsePageUrl,
  shareLink,
  validScriptRoute,
  type ShareComponent,
} from '../native/script-share.js'
import type { ViewState } from './coordinator'

interface ScriptConfig {
  sourceScript?: string
  scriptEnabled?: boolean
  scriptStorage?: Record<string, unknown>
  scriptData?: Record<string, unknown>
  scriptUid?: string
  pluginId?: string
  pluginVersion?: string
  pluginPackage?: boolean
  pluginOpenSource?: boolean
  builtinTemplate?: string
}
interface ScriptItem {
  id?: string
  scriptStorageId?: string
  name?: string
  description?: string
  size?: string
  type?: string
  component?: string
  config?: ScriptConfig
  children?: ScriptItem[]
}

const shell = document.getElementById('plugin')!
const EXTENSION_INSTALL_URL = 'https://xtab.ycwlsoft.com/site/'

let host: ScriptHost | undefined
let frame: HTMLIFrameElement | undefined
let currentRoute = ''
let sharedPayload = ''
let packageKey = ''
let packageExpected = false
let packageVersion = ''
let packageOpenSource = true
let cloudPlugin = false
const run = crypto.randomUUID()
let toastTimer: ReturnType<typeof setTimeout> | undefined

/** 在根节点渲染完整页面骨架，失败信息也走同一入口。 */
function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

/** 没有组件或链接无效时只显示可读原因，不创建沙箱。 */
function fatal(title: string, detail = '') {
  shell.textContent = ''
  const box = element('main', 'xtab-page-fatal')
  box.append(element('strong', '', title))
  if (detail) box.append(element('p', '', detail))
  const actions = element('div', 'xtab-page-fatal-actions')
  const desktop = element('button', 'xtab-page-primary', '打开桌面')
  desktop.addEventListener('click', () => openDesktop())
  actions.append(desktop)
  box.append(actions)
  shell.append(box)
}

function toast(text: string) {
  let node = shell.querySelector<HTMLElement>('.xtab-page-toast')
  if (!node) {
    node = element('div', 'xtab-page-toast')
    node.setAttribute('role', 'status')
    shell.append(node)
  }
  node.textContent = text
  node.classList.add('is-visible')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => node?.classList.remove('is-visible'), 2400)
}

/** 独立页与桌面统一走新标签页模块：网页版打开静态页，扩展打开自身页面。 */
function desktopUrl(hash = '') {
  if (isExtension) return chrome.runtime.getURL('newtab.html' + hash)
  return new URL('newtab.html' + hash, location.origin + '/').href
}

function openDesktop(hash = '') {
  const url = desktopUrl(hash)
  if (isExtension) void chrome.tabs.create({ url })
  else window.open(url, '_blank', 'noopener,noreferrer')
}

/** 在桌面分组里按实例 ID 或唯一 ID 找到脚本组件。 */
function findScript(items: ScriptItem[] | undefined, instance: string, uid: string): ScriptItem | undefined {
  const list: ScriptItem[] = []
  const collect = (nodes: ScriptItem[] | undefined) => {
    for (const node of nodes || []) {
      if (node.type === 'folder') collect(node.children)
      else if (node.component === 'xtabScript') list.push(node)
    }
  }
  collect(items)
  if (instance) {
    const exact = list.find((node) => node.id === instance)
    if (exact) return exact
  }
  if (uid) return list.find((node) => node.config?.scriptUid === uid)
  return undefined
}

/** 复制文本；剪贴板被拒绝时退回隐藏文本框。 */
async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.cssText = 'position:fixed;left:-9999px;top:0'
    document.body.append(area)
    area.select()
    document.execCommand('copy')
    area.remove()
  }
}

/** 页面内的路由统一写回地址栏，并通知沙箱监听者。 */
function setRoute(value: string, push: boolean) {
  let next: string
  try {
    next = validScriptRoute(value)
  } catch (error) {
    toast((error as Error).message)
    return
  }
  if (next === currentRoute) return
  let hash: string
  try {
    hash = sharedPayload ? '#s=' + sharedPayload + (next ? '&r=' + encodeURIComponent(next) : '') : pageHash(uid || instanceId, next)
  } catch (error) {
    toast((error as Error).message)
    return
  }
  currentRoute = next
  const target = location.pathname + location.search + hash
  if (push) history.pushState(null, '', target)
  else history.replaceState(null, '', target)
  host?.route(next)
}

/** 浏览器前进后退时只更新沙箱，不再写一次历史。 */
function syncRoute() {
  try {
    const info = parsePageUrl(location.href, location.origin + '/')
    if (info.share !== sharedPayload) return
    if (info.route === currentRoute) return
    currentRoute = info.route
    host?.route(currentRoute)
  } catch {
    /* 浏览器历史里的旧地址不打断当前组件。 */
  }
}

let uid = ''
let instanceId = ''
let componentName = ''
let componentSize = ''
let source = ''
let metadata: ReturnType<typeof scriptMetadata>
let initialData: Record<string, unknown> = {}
let initialStorage: Record<string, unknown> = {}
// 固定组件的独立页面也沿用原业务存储，保持与桌面入口一致。
let storageComponent: string | undefined
let profile: ViewState['profile']
let stateKey = 'guest'

async function main() {
  let info
  try {
    info = parsePageUrl(location.href, location.origin + '/')
  } catch (error) {
    fatal('页面地址无效', (error as Error).message)
    return
  }
  if (!info.share && !info.uid) {
    fatal('缺少组件标识', '请从桌面组件或分享链接打开这个页面。')
    return
  }

  let state: ViewState
  try {
    state = await request({ type: 'load', localOnly: true })
  } catch (error) {
    fatal('无法读取桌面数据', (error as Error).message)
    return
  }
  profile = state.profile
  stateKey = state.key

  let item: ScriptItem | undefined
  let shared: ShareComponent | undefined
  if (info.share) {
    try {
      shared = await decodeShare(info.share)
    } catch (error) {
      fatal('分享链接无效', (error as Error).message)
      return
    }
    sharedPayload = info.share
    source = shared.source
    uid = shared.uid
    // 独立页转分享和添加到桌面时沿用原开源状态，不能默认恢复为开源。
    packageOpenSource = shared.openSource !== false
  } else {
    const groups = state.document.snapshot.navConfig as unknown as ScriptItem[]
    item = findScript(groups, info.instance, info.uid)
    const config = item?.config
    if (!item || typeof config?.sourceScript !== 'string' || !config.sourceScript) {
      fatal('找不到这个组件', '它可能已被删除，或链接来自另一台设备。')
      return
    }
    source = config.sourceScript
    uid = config.scriptUid || item.id || info.uid
    instanceId = item.id || ''
    initialData = config.scriptData || {}
    initialStorage = config.scriptStorage || {}
    storageComponent = typeof item.scriptStorageId === 'string' ? item.scriptStorageId : undefined
    // 独立页与桌面共用缓存键：市场组件用 pluginId，本机组件用 scriptUid。
    packageKey = config.pluginId || config.scriptUid || uid
    packageExpected = config.pluginPackage === true
    packageVersion = config.pluginVersion || ''
    packageOpenSource = config.pluginOpenSource !== false
    cloudPlugin = typeof config.pluginId === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(config.pluginId) && !config.pluginId.startsWith('local-')
    if (config.scriptEnabled === false) {
      renderPaused(shared?.name || item.name || '')
      return
    }
  }

  try {
    metadata = scriptMetadata(source)
  } catch (error) {
    fatal('组件源码无效', (error as Error).message)
    return
  }
  componentName = (shared?.name || metadata.name || item?.name || '').trim()
  // 分享与导入沿用桌面上的实际尺寸，没有桌面实例时退回源码头部推荐值。
  componentSize = (item?.size || shared?.size || metadata.size || '').trim()
  document.title = componentName ? componentName + ' · xTab' : 'xTab'
  currentRoute = info.route

  // 网页版没有注入能力，带匹配规则的组件只显示安装说明。
  if (!isExtension && scriptPageCapable(source)) {
    shell.textContent = ''
    const lock = element('main', 'xtab-page-fatal')
    lock.append(element('strong', '', '该组件仅扩展可用'))
    lock.append(element('p', '', '它会在匹配的网页上运行，网页版没有注入权限。'))
    const action = element('button', 'xtab-page-primary', '安装扩展')
    action.addEventListener('click', () => window.open(EXTENSION_INSTALL_URL, '_blank', 'noopener,noreferrer'))
    lock.append(action)
    shell.append(lock)
    return
  }

  render(shared)
}

/** 组件被暂停时保留标题和回桌面的入口。 */
function renderPaused(name: string) {
  shell.textContent = ''
  const box = element('main', 'xtab-page-fatal')
  box.append(element('strong', '', name))
  box.append(element('p', '', '组件已暂停，可在桌面右键重新启用。'))
  const action = element('button', 'xtab-page-primary', '打开桌面')
  action.addEventListener('click', () => openDesktop())
  box.append(action)
  shell.append(box)
}

/** 顶部栏提供分享、导入与回桌面；下方整块区域交给组件。 */
function render(shared: ShareComponent | undefined) {
  shell.textContent = ''
  const page = element('main', 'xtab-page')
  const bar = element('header', 'xtab-page-bar')
  const title = element('div', 'xtab-page-title')
  title.append(element('b', '', componentName))
  title.append(element('span', '', shared ? '来自分享链接' : '组件页面'))
  bar.append(title)

  const actions = element('div', 'xtab-page-actions')
  const share = element('button', 'xtab-page-action', '分享链接')
  share.type = 'button'
  share.addEventListener('click', () => void shareComponent())
  actions.append(share)

  if (shared) {
    const add = element('button', 'xtab-page-action is-primary', '添加到桌面')
    add.type = 'button'
    add.addEventListener('click', () => void addSharedComponent())
    actions.append(add)
  } else {
    const open = element('button', 'xtab-page-action', '打开桌面')
    open.type = 'button'
    open.addEventListener('click', () => openDesktop())
    actions.append(open)
  }
  bar.append(actions)
  page.append(bar)

  if (shared) {
    const note = element('p', 'xtab-page-note', '此页面来自分享链接，代码在独立沙箱中运行；你的数据只保存在本机。')
    page.append(note)
  }

  const body = element('div', 'xtab-page-body')
  frame = document.createElement('iframe')
  frame.className = 'xtab-page-frame'
  frame.src = '/sandbox/widget.html'
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.referrerPolicy = 'no-referrer'
  frame.allow = "camera 'none'; microphone 'none'; geolocation 'none'"
  frame.title = componentName
  frame.addEventListener('load', initialize)
  body.append(frame)
  page.append(body)
  shell.append(page)
}

/** 首次加载时创建宿主；卡片与页面共用同一份组件存储命名空间。 */
async function initialize(event: Event) {
  if (!frame || event.target !== frame || host) return
  const target = frame.contentWindow
  if (!target) return
  // 云端组件在独立页打开时检查最新运行包，升级后的源码同步用于本次运行。
  let effectiveSource = source
  if ((packageExpected || cloudPlugin) && !sharedPayload && /^[A-Za-z0-9_-]{1,40}$/.test(packageKey)) {
    try {
      const runtime = await fetchPluginRuntime(packageKey, packageVersion, packageOpenSource)
      const candidateVersion = runtime?.version || sourceScriptVersion(runtime?.source)
      const currentVersion = packageVersion || sourceScriptVersion(source)
      const older =
        candidateVersion && currentVersion ? comparePluginVersions(candidateVersion, currentVersion) < 0 : false
      if (runtime?.source && !older) effectiveSource = runtime.source
    } catch {
      /* 离线或网络失败时保留桌面已保存的源码 */
    }
  }
  let code = effectiveSource
  if (packageKey) {
    try {
      code = (await resolvePluginSource(packageKey, effectiveSource)).code
    } catch {
      /* 没有缓存包时按原源码运行 */
    }
  }
  const component = sharedPayload ? 'tmp-' + uid : instanceId || uid
  host = createScriptHost({
    component: /^[A-Za-z0-9_-]{1,64}$/.test(component) ? component : 'tmp-' + uid,
    runId: run,
    preview: false,
    initialStorage,
    storageComponent,
    readFile: (params) => readPluginFile(packageKey, String(params?.path || ''), params?.mode),
    send: (value) => target.postMessage({ run, ...value }, '*'),
    onDetail: () => undefined,
    onPage: routeAction,
    onRoute: routeAction,
    user: () =>
      profile
        ? {
            id: profile.userId,
            name: profile.nickname || '云创未来用户',
            avatar: avatarImageUrl(profile.avatar),
          }
        : null,
    onError: (error) => toast(String((error as Error)?.message || error)),
  })
  target.postMessage(
    {
      run,
      type: 'xtab-script:init',
      code,
      metadata,
      preview: false,
      debug: false,
      legacyBuiltin: false,
      initialData,
      view: 'page',
      route: currentRoute,
    },
    '*',
  )
}

/** GM_openPage 与 GM_setRoute 在独立页内都落到同一条路由。 */
function routeAction(params?: Record<string, unknown>) {
  const action = params?.action
  if (action === 'get') return currentRoute
  if (action === 'open' || action === 'set') {
    setRoute(String(params?.route || ''), true)
    return
  }
  throw Error('页面路由操作无效')
}

/** 沙箱只上报自有协议消息，宿主仍按当前运行 ID 过滤。 */
function receive(event: MessageEvent) {
  if (!frame || !scriptMessage(event, frame.contentWindow, run)) return
  const { type, value } = event.data as { type: string; value?: unknown }
  if (type === 'xtab-script:service') {
    const id = (value as { id?: unknown })?.id
    if (typeof id !== 'string' || !host) return
    Promise.resolve()
      .then(() => host!.handle(id, (value as { service: string }).service, (value as { params?: Record<string, unknown> }).params || {}))
      .then(
        (result) => frame?.contentWindow?.postMessage({ run, type: 'xtab-script:serviceResult', id, value: result }, '*'),
        (error) =>
          frame?.contentWindow?.postMessage(
            { run, type: 'xtab-script:serviceResult', id, error: String(error?.message || error), errorName: error?.name },
            '*',
          ),
      )
    return
  }
  if (type === 'xtab-script:cancel') {
    host?.cancel(String((value as { id?: unknown })?.id || ''))
    return
  }
  if (type === 'xtab-script:pollResult') {
    try {
      host?.result(value)
    } catch (error) {
      toast(String((error as Error)?.message || error))
    }
    return
  }
  if (type === 'xtab-script:open') {
    try {
      // 兼容旧的字符串载荷；newTab 为 false 时在当前标签页打开。
      const target = value && typeof value === 'object' ? (value as { url?: unknown; newTab?: unknown }) : { url: value, newTab: true }
      const url = websiteUrl(target.url)
      if (target.newTab === false) window.location.assign(url)
      else window.open(url, '_blank', 'noopener,noreferrer')
    } catch (error) {
      toast(String((error as Error)?.message || error))
    }
    return
  }
  if (type === 'xtab-script:error') toast(String(value || '组件运行失败'))
}

/** 分享链接自带组件数据，网页版与扩展都无需服务器即可打开。 */
async function shareComponent() {
  try {
    const payload = await encodeShare({
      uid,
      name: componentName,
      description: metadata.description,
      source,
      openSource: packageOpenSource,
      category: metadata.category || '',
      size: componentSize,
      author: metadata.author || '',
      version: metadata.version || '',
    })
    await copyText(shareLink(payload, currentRoute))
    toast('分享链接已复制')
  } catch (error) {
    toast(String((error as Error)?.message || error))
  }
}

/** 添加时把同一份载荷交给新标签页，由桌面按现有添加流程落位。 */
async function addSharedComponent() {
  try {
    const payload = await encodeShare({
      uid,
      name: componentName,
      description: metadata.description,
      source,
      openSource: packageOpenSource,
      category: metadata.category || '',
      size: componentSize,
      author: metadata.author || '',
      version: metadata.version || '',
    })
    const url = desktopUrl('#import=' + payload)
    if (isExtension) void chrome.tabs.create({ url })
    else window.open(url, '_blank', 'noopener,noreferrer')
    toast('已打开桌面，正在导入组件')
  } catch (error) {
    toast(String((error as Error)?.message || error))
  }
}

/** 桌面外的请求只开放沙箱需要的存储、网络与调度能力。 */
;(window as unknown as { __XTAB_SERVICE?: (service: string, params?: Record<string, unknown>) => Promise<unknown> }).__XTAB_SERVICE =
  async (service, params = {}) => {
    if (service === 'scriptStorage') return requestWidget({ type: 'widgetService', key: stateKey, service, params })
    if (service === 'scriptFetch') return scriptNetwork(params)
    if (service === 'scriptSchedule') return scriptScheduleStore(params)
    // 独立页同样可以按需下载并解密插件运行包，离线读取仍交给本机缓存。
    if (service === 'pluginPackage') {
      const id = typeof params.id === 'string' ? params.id.trim() : ''
      if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) throw Error('插件标识无效')
      if (params.action !== 'runtime') throw Error('不支持此插件包操作')
      return fetchPluginRuntime(id, typeof params.version === 'string' ? params.version : '', params.openSource !== false)
    }
    throw Error('不支持此组件服务')
  }
;(window as unknown as { __XTAB_OPEN?: (panel: string) => void }).__XTAB_OPEN = (panel) => openDesktop(panel ? '#' + panel : '')

window.addEventListener('message', receive)
window.addEventListener('hashchange', syncRoute)
window.addEventListener('popstate', syncRoute)
window.addEventListener('pagehide', () => host?.stop())

void main()
