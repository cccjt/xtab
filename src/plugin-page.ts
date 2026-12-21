import './tokens.css'
import './plugin-page.css'
import { isExtension, request, requestWidget } from './bridge'
import { readStore } from './storage'
import type { Session } from './auth'
import { scriptNetwork } from './script-network'
import { renderScriptPage, disposeScriptPageRenders } from './script-render-client'
import { scriptScheduleStore } from './script-schedule-store'
import { fetchPluginRuntime, readCachedPluginRuntime } from './plugin-package-service'
import { comparePluginVersions, sourceScriptVersion } from './cloud-plugin-updates'
import { avatarImageUrl } from './avatar-url'
import { createScriptHost, type ScriptHost } from '../native/script-host.js'
import { aggregateSearchUrl } from '../native/aggregate-search.js'
import { createScriptMedia, type ScriptMediaController } from '../native/script-media.js'
import { createBackgroundBridge } from '../native/script-background-client.js'
import { createPageChannel } from '../native/script-page-channel.js'
import { readPluginFile, resolvePluginSource, retainPluginPackage } from '../native/plugin-package-store.js'
import { scriptMessage, scriptMetadata, scriptPageCapable, websiteUrl } from '../native/script-model.js'
import { pageHash, parsePageUrl, validScriptRoute } from '../native/script-share.js'
import type { ViewState } from './coordinator'
import { findScriptItem, type ScriptLookupItem } from './plugin-page-lookup'
import { readScriptDraft } from './script-draft-store'

const shell = document.getElementById('plugin')!
const EXTENSION_INSTALL_URL = 'https://xtab.ycwlsoft.com/site/'

let host: ScriptHost | undefined
let frame: HTMLIFrameElement | undefined
let media: ScriptMediaController | undefined
let backgroundBridge: ReturnType<typeof createBackgroundBridge> | undefined
let pageChannel: ReturnType<typeof createPageChannel> | undefined
let currentRoute = ''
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

/** 在桌面分组里按实例 ID 或唯一 ID 找到脚本组件；顶层分组没有 type 字段，统一按 children 递归。 */
function findScript(items: ScriptLookupItem[] | undefined, instance: string, uid: string): ScriptLookupItem | undefined {
  return findScriptItem(items, instance, uid)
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
    hash = pageHash(uid || instanceId, next)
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
  if (!info.uid) {
    fatal('缺少组件标识', '请从桌面组件打开这个页面。')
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

  const groups = state.document.snapshot.navConfig as unknown as ScriptLookupItem[]
  const item: ScriptLookupItem | undefined = findScript(groups, info.instance, info.uid)
  const config = item?.config
  if (!item || !config) {
    fatal('找不到这个组件', '它可能已被删除，或链接来自另一台设备。')
    return
  }
  // 桌面配置不再保存源码：云端组件从运行包按需读取，本机组件从本地草稿库读取。
  source = ''
  uid = config.scriptUid || item.id || info.uid
  instanceId = item.id || ''
  initialData = {}
  initialStorage = {}
  storageComponent = typeof item.scriptStorageId === 'string' ? item.scriptStorageId : undefined
  // 独立页与桌面共用缓存键：市场组件用 pluginId，本机组件用 scriptUid。
  packageKey = config.pluginId || config.scriptUid || uid
  packageExpected = config.pluginPackage === true
  packageVersion = config.pluginVersion || ''
  packageOpenSource = config.pluginOpenSource !== false
  cloudPlugin =
    typeof config.pluginId === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(config.pluginId) && !config.pluginId.startsWith('local-')
  const localComponent = config.localDraft === true || config.scriptShared === true || !cloudPlugin
  if (localComponent) {
    try {
      source = (await readScriptDraft(String(uid)))?.source || ''
    } catch {
      source = ''
    }
    if (!source) {
      fatal('本地组件草稿缺失', '请在桌面重新保存该组件后再从桌面打开。')
      return
    }
  } else if (!cloudPlugin && !packageExpected) {
    fatal('找不到这个组件', '它可能已被删除，或链接来自另一台设备。')
    return
  }
  if (config.scriptEnabled === false) {
    renderPaused(item.name || '')
    return
  }

  if (source) {
    try {
      metadata = scriptMetadata(source)
    } catch (error) {
      fatal('组件源码无效', (error as Error).message)
      return
    }
  } else {
    metadata = {
      name: String(item.name || ''),
      description: '',
      version: packageVersion,
      author: '',
      vue: false,
      matches: [],
      excludes: [],
      runAt: '',
      extensionOnly: false,
    }
  }
  componentName = (metadata.name || item?.name || '').trim()
  // 独立页沿用桌面上的实际尺寸，没有桌面实例时退回源码头部推荐值。
  componentSize = (item?.size || metadata.size || '').trim()
  document.title = componentName ? componentName + ' · xTab' : 'xTab'
  currentRoute = info.route

  // 网页版没有注入能力，带匹配规则的组件只显示安装说明。
  if (!isExtension && source && scriptPageCapable(source)) {
    showWebLock()
    return
  }

  render()
}

/** 网页版不能运行需要扩展注入的组件，显示安装说明而不是创建沙箱。 */
function showWebLock() {
  shell.textContent = ''
  const lock = element('main', 'xtab-page-fatal')
  lock.append(element('strong', '', '请在扩展新标签页使用'))
  lock.append(element('p', '', '已安装 xTab？请打开浏览器新标签页，再从桌面打开此组件。网页版无法运行网页脚本。'))
  lock.append(element('p', '', '请在 xTab 扩展详情中开启“允许用户脚本”；旧版 Chrome（138 之前）需开启“开发者模式”。'))
  const action = element('button', 'xtab-page-primary', '尚未安装？安装扩展')
  action.addEventListener('click', () => window.open(EXTENSION_INSTALL_URL, '_blank', 'noopener,noreferrer'))
  lock.append(action)
  shell.append(lock)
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

/** 顶部栏提供回桌面入口；下方整块区域交给组件。 */
function render() {
  shell.textContent = ''
  const page = element('main', 'xtab-page')
  const bar = element('header', 'xtab-page-bar')
  const title = element('div', 'xtab-page-title')
  title.append(element('b', '', componentName))
  title.append(element('span', '', '组件页面'))
  bar.append(title)

  const actions = element('div', 'xtab-page-actions')
  const open = element('button', 'xtab-page-action', '打开桌面')
  open.type = 'button'
  open.addEventListener('click', () => openDesktop())
  actions.append(open)
  bar.append(actions)
  page.append(bar)

  const body = element('div', 'xtab-page-body')
  frame = document.createElement('iframe')
  frame.className = 'xtab-page-frame'
  // 附带构建版本号绕过旧静态缓存，避免部署后仍加载缓存的沙箱页面与脚本。
  frame.src = '/sandbox/widget.html?v=' + encodeURIComponent(__XTAB_BUILD__)
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.referrerPolicy = 'no-referrer'
  // allow-scripts 沙箱保持不透明来源，设备权限默认关闭，避免重复声明 none 产生浏览器告警。
  frame.title = componentName
  frame.addEventListener('load', initialize)
  body.append(frame)
  page.append(body)
  shell.append(page)
}

/** 首次加载时创建宿主；卡片与页面共用同一份组件存储命名空间。 */
let releasePackage: (() => void) | undefined
let pageHidden = false
let initializing = false
async function initialize(event: Event) {
  if (!frame || event.target !== frame || host || initializing || pageHidden) return
  const target = frame.contentWindow
  if (!target) return
  initializing = true
  try {
    // 独立页可在桌面删除后继续运行，持有使用锁直到页面退出。
    if (!releasePackage) {
      const release = await retainPluginPackage(packageKey)
      if (pageHidden) {
        release()
        return
      }
      releasePackage = release
    }
    // 云端组件在独立页打开时检查最新运行包，升级后的源码同步用于本次运行。
    let effectiveSource = source
    if ((packageExpected || cloudPlugin || !effectiveSource) && /^[A-Za-z0-9_-]{1,40}$/.test(packageKey)) {
      try {
        // init 已按版本/摘要更新本地包；页面启动只读缓存，缺失时才请求详情。
        const runtime =
          (await readCachedPluginRuntime(packageKey)) ||
          (cloudPlugin || packageExpected ? await fetchPluginRuntime(packageKey, packageVersion, packageOpenSource) : null)
        const candidateVersion = runtime?.version || sourceScriptVersion(runtime?.source)
        const currentVersion = packageVersion
        const older = candidateVersion && currentVersion ? comparePluginVersions(candidateVersion, currentVersion) < 0 : false
        if (runtime?.source && (!effectiveSource || !older)) effectiveSource = runtime.source
      } catch {
        /* 离线或网络失败时保留本地草稿源码；云端组件进入下一段错误提示 */
      }
    }
    if (!effectiveSource) {
      fatal('组件源码尚未就绪', '请联网后刷新重试，或先打开桌面准备组件资源。')
      return
    }
    if (!isExtension && scriptPageCapable(effectiveSource)) {
      showWebLock()
      return
    }
    if (effectiveSource !== source) {
      source = effectiveSource
      try {
        metadata = scriptMetadata(source)
        componentName = (metadata.name || componentName).trim()
        const label = shell.querySelector('.xtab-page-title b')
        if (label) label.textContent = componentName
        document.title = componentName ? componentName + ' · xTab' : 'xTab'
      } catch {
        /* 运行包源码异常时沿用已有标题与元数据 */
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
    if (pageHidden) return
    const component = instanceId || uid
    try {
      media?.destroy()
    } catch {
      /* 旧媒体层已清理 */
    }
    media = createScriptMedia({
      getFrame: () => frame,
      notify: (mediaId, event, data) =>
        frame?.contentWindow?.postMessage({ run, type: 'xtab-script:mediaEvent', mediaId, event, data }, '*'),
    })
    const currentMedia = media
    try {
      backgroundBridge?.dispose()
    } catch {
      /* 旧后台连接已释放 */
    }
    backgroundBridge = instanceId
      ? createBackgroundBridge(instanceId, {
          onBroadcast: (data) =>
            frame?.contentWindow?.postMessage({ run, type: 'xtab-script:backgroundBroadcast', data }, '*'),
          onState: (info) =>
            frame?.contentWindow?.postMessage({ run, type: 'xtab-script:backgroundState', ...info }, '*'),
        })
      : undefined
    try {
      pageChannel?.dispose()
    } catch {
      /* 旧页面通道已释放 */
    }
    pageChannel = createPageChannel(instanceId || uid, (data) =>
      frame?.contentWindow?.postMessage({ run, type: 'xtab-script:pageMessage', data }, '*'),
    )
    pageChannel.start()
    host = createScriptHost({
      component: /^[A-Za-z0-9_-]{1,64}$/.test(component) ? component : 'tmp-' + uid,
      cacheComponent: instanceId || component,
      runId: run,
      preview: false,
      initialStorage,
      storageComponent,
      readFile: (params) => readPluginFile(packageKey, String(params?.path || ''), params?.mode),
      send: (value) => target.postMessage({ run, ...value }, '*'),
      onDetail: () => undefined,
      onMedia: (params) => currentMedia.handle(params),
      onBackground: (params) =>
        backgroundBridge
          ? backgroundBridge.handleService(params)
          : Promise.reject(Error('后台运行仅支持桌面组件实例')),
      onPage: routeAction,
      onRoute: routeAction,
      user: async () => {
        if (!profile) return null
        const session = await readStore<Session | null>('session')
        return {
          id: profile.userId,
          name: profile.nickname || '云创未来用户',
          avatar: avatarImageUrl(profile.avatar),
          token: session?.token || '',
        }
      },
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
  } finally {
    initializing = false
  }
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
  if (type === 'xtab-script:aggregate') {
    try {
      // 聚合搜索页位于扩展根目录，相对地址在当前独立页上下文中解析。
      const target = value && typeof value === 'object' ? (value as { query?: unknown; engines?: unknown; newTab?: unknown }) : {}
      const url = aggregateSearchUrl(target.query, target.engines)
      if (target.newTab === false) window.location.assign(url)
      else window.open(url, '_blank', 'noopener,noreferrer')
    } catch (error) {
      toast(String((error as Error)?.message || error))
    }
    return
  }
  if (type === 'xtab-script:pageMessage') {
    try {
      pageChannel?.post((value as { data?: unknown } | undefined)?.data)
    } catch (error) {
      toast(String((error as Error)?.message || error))
    }
    return
  }
  if (type === 'xtab-script:error') toast(String(value || '组件运行失败'))
}

/** 桌面外的请求只开放沙箱需要的存储、网络与调度能力。 */
;(window as unknown as { __XTAB_SERVICE?: (service: string, params?: Record<string, unknown>) => Promise<unknown> }).__XTAB_SERVICE =
  async (service, params = {}) => {
    if (service === 'scriptStorage' || service === 'location')
      return requestWidget({ type: 'widgetService', key: stateKey, service, params })
    if (service === 'scriptFetch') return scriptNetwork(params)
    if (service === 'scriptRender') return renderScriptPage(params)
    if (service === 'scriptSchedule') return scriptScheduleStore(params)
    // 独立页同样可以按需下载并解密插件运行包，离线读取仍交给本机缓存。
    if (service === 'pluginPackage') {
      const id = typeof params.id === 'string' ? params.id.trim() : ''
      if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) throw Error('插件标识无效')
      if (params.action === 'runtimeCached') return readCachedPluginRuntime(id)
      if (params.action !== 'runtime') throw Error('不支持此插件包操作')
      return fetchPluginRuntime(id, typeof params.version === 'string' ? params.version : '', params.openSource !== false)
    }
    throw Error('不支持此组件服务')
  }
;(window as unknown as { __XTAB_OPEN?: (panel: string) => void }).__XTAB_OPEN = (panel) => openDesktop(panel ? '#' + panel : '')

window.addEventListener('message', receive)
window.addEventListener('hashchange', syncRoute)
window.addEventListener('popstate', syncRoute)
window.addEventListener('pagehide', () => {
  pageHidden = true
  releasePackage?.()
  releasePackage = undefined
  disposeScriptPageRenders()
  try {
    backgroundBridge?.dispose()
  } catch {
    /* 页面关闭时忽略后台连接清理异常 */
  }
  backgroundBridge = undefined
  try {
    pageChannel?.dispose()
  } catch {
    /* 页面关闭时忽略页面通道清理异常 */
  }
  pageChannel = undefined
  try {
    media?.destroy()
  } catch {
    /* 页面关闭时忽略清理异常 */
  }
  media = undefined
  host?.stop()
})

void main()
