/** Web 应用整页：从本机组件包缓存读取静态构建产物，在独立沙箱 iframe 中离线运行。 */
import './app-page.css'
import { isExtension, request, requestWidget } from './bridge'
import { bytesToBase64 } from '../native/plugin-package.js'
import { parseCachedPluginPackage, readPluginPackageRecord, retainPluginPackage } from '../native/plugin-package-store.js'
import { scriptMetadata } from '../native/script-model.js'
import { fetchPluginRuntime } from './plugin-package-service'
import { findScriptItem, type ScriptLookupItem } from './plugin-page-lookup'
import { parseWebAppPageParams } from './webapp-entry'

// Web 应用整页宿主加载/错误界面同样禁止浏览器原生右键菜单，应用内容由沙箱默认拦截。
document.addEventListener('contextmenu', (event) => event.preventDefault(), true)
const shell = document.getElementById('app-page') as HTMLElement
const EXTENSION_INSTALL_URL = 'https://xtab.ycwlsoft.com/site/'

let stateKey = ''
let uid = ''
let packageKey = ''
let packageVersion = ''
let packageOpenSource = true
let cloudPlugin = false
let storageComponent = ''
let appName = 'Web 应用'
let metadata: ReturnType<typeof scriptMetadata>
let files = new Map<string, Uint8Array>()
let frame: HTMLIFrameElement | undefined
let bodyNode: HTMLElement | undefined
let loadingNode: HTMLElement | undefined
let run = ''
let releasePackage: (() => void) | undefined
let toastTimer: ReturnType<typeof setTimeout> | undefined
let failed = false

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function desktopUrl(hash = '') {
  if (isExtension) return chrome.runtime.getURL('newtab.html' + hash)
  return new URL('newtab.html' + hash, location.origin + '/').href
}

function openDesktop(hash = '') {
  const url = desktopUrl(hash)
  if (isExtension) void chrome.tabs.create({ url })
  else window.open(url, '_blank', 'noopener,noreferrer')
}

function openExtension() {
  if (typeof window.open === 'function') window.open(EXTENSION_INSTALL_URL, '_blank', 'noopener,noreferrer')
}

function toast(text: string) {
  let node = document.querySelector<HTMLElement>('.xtab-app-toast')
  if (!node) {
    node = element('div', 'xtab-app-toast')
    node.setAttribute('role', 'status')
    document.body.append(node)
  }
  node.textContent = text
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => node?.remove(), 3600)
}

function fatal(title: string, detail = '') {
  failed = true
  shell.textContent = ''
  const box = element('main', 'xtab-app-fatal')
  box.append(element('strong', '', title))
  if (detail) box.append(element('p', '', detail))
  const actions = element('div', 'xtab-app-fatal-actions')
  const retry = element('button', 'xtab-app-action', '重试')
  retry.type = 'button'
  retry.addEventListener('click', () => location.reload())
  const desktop = element('button', 'xtab-app-primary', '打开桌面')
  desktop.type = 'button'
  desktop.addEventListener('click', () => openDesktop())
  actions.append(retry, desktop)
  box.append(actions)
  shell.append(box)
}

function renderPaused(name: string) {
  failed = true
  shell.textContent = ''
  const box = element('main', 'xtab-app-fatal')
  box.append(element('strong', '', name || 'Web 应用'))
  box.append(element('p', '', '应用已暂停，可在桌面右键重新启用。'))
  const actions = element('div', 'xtab-app-fatal-actions')
  const desktop = element('button', 'xtab-app-primary', '打开桌面')
  desktop.type = 'button'
  desktop.addEventListener('click', () => openDesktop())
  actions.append(desktop)
  box.append(actions)
  shell.append(box)
}

function renderShell(name: string) {
  shell.textContent = ''
  const app = element('div', 'xtab-app')
  const bar = element('header', 'xtab-app-bar')
  const title = element('div', 'xtab-app-title')
  const icon = element('span', 'xtab-app-icon', (name || 'A').slice(0, 2).toUpperCase())
  icon.setAttribute('aria-hidden', 'true')
  title.append(icon, element('b', '', name || 'Web 应用'), element('span', 'xtab-app-badge', 'Web 应用'))
  const actions = element('div', 'xtab-app-actions')
  const reload = element('button', 'xtab-app-action', '重新加载')
  reload.type = 'button'
  reload.addEventListener('click', () => location.reload())
  const desktop = element('button', 'xtab-app-action', '打开桌面')
  desktop.type = 'button'
  desktop.addEventListener('click', () => openDesktop())
  actions.append(reload, desktop)
  bar.append(title, actions)
  bodyNode = element('div', 'xtab-app-body')
  loadingNode = element('div', 'xtab-app-state', '正在读取本机应用资源…')
  loadingNode.setAttribute('role', 'status')
  loadingNode.setAttribute('aria-busy', 'true')
  bodyNode.append(loadingNode)
  app.append(bar, bodyNode)
  shell.append(app)
  return bodyNode
}

function showRuntimeError(message: string) {
  if (!bodyNode || failed) return
  failed = true
  loadingNode?.remove()
  loadingNode = undefined
  try {
    frame?.remove()
  } catch {
    /* 页面卸载时移除失败可忽略 */
  }
  frame = undefined
  const box = element('div', 'xtab-app-error')
  box.setAttribute('role', 'alert')
  box.append(element('strong', '', '应用运行失败'))
  box.append(element('p', 'xtab-app-error-detail', message))
  const actions = element('div', 'xtab-app-error-actions')
  const retry = element('button', 'xtab-app-primary', '重新加载')
  retry.type = 'button'
  retry.addEventListener('click', () => location.reload())
  const desktop = element('button', 'xtab-app-action', '打开桌面')
  desktop.type = 'button'
  desktop.addEventListener('click', () => openDesktop())
  actions.append(retry, desktop)
  box.append(actions)
  bodyNode.append(box)
}

async function scriptStorage(action: string, extra: Record<string, unknown> = {}): Promise<unknown> {
  return requestWidget({
    type: 'widgetService',
    key: stateKey,
    service: 'scriptStorage',
    params: { component: storageComponent, kind: 'local', action, ...extra },
  })
}

async function loadPackage(): Promise<{ source: string; files: Map<string, Uint8Array> } | null> {
  let record = await readPluginPackageRecord(packageKey).catch(() => null)
  let parsed = record ? await parseCachedPluginPackage(packageKey, record) : null
  if (!parsed && cloudPlugin) {
    try {
      await fetchPluginRuntime(packageKey, packageVersion, packageOpenSource)
    } catch (error) {
      const message = (error as Error)?.message || String(error)
      throw Error('应用资源包尚未下载：' + message)
    }
    record = await readPluginPackageRecord(packageKey).catch(() => null)
    parsed = record ? await parseCachedPluginPackage(packageKey, record) : null
  }
  if (!parsed) return null
  return { source: parsed.source, files: parsed.files }
}

function sendInit() {
  if (!frame?.contentWindow || !metadata) return
  const payload = {
    type: 'xtab-webapp:init',
    run,
    entry: 'index.html',
    baseUrl: metadata.webBase || '',
    storageKey: storageComponent,
    files: [...files.keys()],
  }
  frame.contentWindow.postMessage(payload, '*')
}

function mountFrame() {
  if (!bodyNode) return
  run = crypto.randomUUID()
  frame = document.createElement('iframe')
  frame.className = 'xtab-app-frame'
  frame.title = appName
  frame.referrerPolicy = 'no-referrer'
  frame.setAttribute('sandbox', 'allow-scripts allow-popups allow-popups-to-escape-sandbox allow-downloads allow-forms')
  frame.setAttribute('allow', 'fullscreen; autoplay; clipboard-write')
  frame.addEventListener('load', () => sendInit())
  frame.src = '/sandbox/webapp.html?v=' + encodeURIComponent(__XTAB_BUILD__)
  bodyNode.append(frame)
}

async function main() {
  const { instanceId: queryInstance, uid: queryUid } = parseWebAppPageParams(location.href)
  if (!queryInstance && !queryUid) {
    fatal('缺少应用标识', '请从桌面上的 Web 应用图标打开。')
    return
  }
  let state
  try {
    state = await request({ type: 'load', localOnly: true })
  } catch (error) {
    fatal('无法读取桌面数据', (error as Error)?.message || String(error))
    return
  }
  stateKey = state.key
  const groups = state.document.snapshot.navConfig as unknown as ScriptLookupItem[]
  const item = findScriptItem(groups, queryInstance, queryUid)
  const config = item?.config
  if (!item || !config) {
    fatal('找不到这个应用', '它可能已被删除，或链接来自另一台设备。')
    return
  }
  uid = config.scriptUid || queryUid || item.id || ''
  const instanceId = item.id || queryInstance
  const local =
    config.localDraft === true || config.scriptShared === true || !config.pluginId || String(config.pluginId).startsWith('local-')
  packageKey = config.pluginId || config.scriptUid || uid
  packageVersion = config.pluginVersion || ''
  packageOpenSource = config.pluginOpenSource !== false
  cloudPlugin = !local && /^[A-Za-z0-9_-]{1,40}$/.test(packageKey) && !packageKey.startsWith('local-')
  storageComponent = typeof item.scriptStorageId === 'string' && item.scriptStorageId.trim() ? item.scriptStorageId.trim() : ''
  if (!storageComponent) storageComponent = uid || instanceId
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(storageComponent)) {
    fatal('应用标识无效', '桌面实例缺少有效的存储标识，请重新添加到桌面。')
    return
  }
  if (config.scriptEnabled === false) {
    renderPaused(item.name || config.scriptUid || 'Web 应用')
    return
  }
  if (!packageKey || !/^[A-Za-z0-9_-]{1,64}$/.test(packageKey)) {
    fatal('应用资源标识无效', '请重新上传并添加到桌面。')
    return
  }
  let loaded: { source: string; files: Map<string, Uint8Array> } | null = null
  try {
    loaded = await loadPackage()
  } catch (error) {
    fatal('无法加载应用资源', (error as Error)?.message || String(error))
    return
  }
  if (!loaded) {
    fatal('应用资源包尚未下载', cloudPlugin ? '请联网后重试，首次使用需要下载一次应用资源包。' : '请重新上传静态应用包并添加到桌面。')
    return
  }
  try {
    metadata = scriptMetadata(loaded.source)
  } catch (error) {
    fatal('应用资源包无效', (error as Error)?.message || String(error))
    return
  }
  if (metadata.runtime !== 'webapp' && config.webApp !== true) {
    fatal('这不是 Web 应用', '请从桌面组件入口或组件独立页打开。')
    return
  }
  files = new Map([...loaded.files].filter(([path]) => path !== 'main.js' && path !== 'introduction.json'))
  if (!files.has('index.html')) {
    fatal('应用资源包缺少入口页面', '请重新上传包含 index.html 的静态构建产物 ZIP。')
    return
  }
  releasePackage = await retainPluginPackage(packageKey)
  appName = (metadata.name || item.name || 'Web 应用').trim()
  document.title = appName + ' · xTab'
  renderShell(appName)
  mountFrame()
}

window.addEventListener('message', (event) => {
  if (!frame || event.source !== frame.contentWindow) return
  const message = event.data
  if (!message || typeof message !== 'object' || message.run !== run) return
  if (message.type === 'xtab-webapp:rpc') {
    const id = String(message.id || '')
    const reply = (payload: Record<string, unknown>) => {
      try {
        frame?.contentWindow?.postMessage({ type: 'xtab-webapp:rpcResult', run, id, ...payload }, '*')
      } catch {
        /* iframe 已销毁 */
      }
    }
    Promise.resolve()
      .then(async () => {
        const action = String(message.action || '')
        const params = (message.params && typeof message.params === 'object' ? message.params : {}) as Record<string, unknown>
        if (action === 'readFile') {
          const path = String(params.path || '')
            .replace(/^\.\//, '')
            .replace(/^\/+/, '')
          if (!path) throw Error('文件路径无效')
          const bytes = files.get(path)
          if (!bytes) throw Error('应用包中不存在文件 ' + path)
          return bytesToBase64(bytes)
        }
        if (action === 'storageLoad') {
          const snapshot = (await scriptStorage('poll')) as { values?: Record<string, unknown> } | null
          return snapshot?.values && typeof snapshot.values === 'object' ? snapshot.values : {}
        }
        if (action === 'storageWrite') {
          const write = String(params.action || '')
          const key = params.key
          if (write === 'set') {
            if (typeof key !== 'string' || !key) throw Error('存储键无效')
            await scriptStorage('set', { key, value: params.value })
          } else if (write === 'remove') {
            if (typeof key !== 'string' || !key) throw Error('存储键无效')
            await scriptStorage('remove', { key })
          } else if (write === 'clear') {
            const snapshot = (await scriptStorage('poll')) as { values?: Record<string, unknown> } | null
            for (const name of Object.keys(snapshot?.values || {})) await scriptStorage('remove', { key: name })
          } else {
            throw Error('不支持的存储操作')
          }
          return null
        }
        throw Error('不支持的应用请求：' + action)
      })
      .then(
        (value) => reply({ value }),
        (error) => reply({ error: String((error as Error)?.message || error) }),
      )
    return
  }
  if (message.type === 'xtab-webapp:progress') {
    if (loadingNode) loadingNode.textContent = message.stage === 'read' ? '正在读取本机应用资源…' : '正在启动应用…'
    return
  }
  if (message.type === 'xtab-webapp:ready') return
  if (message.type === 'xtab-webapp:painted') {
    loadingNode?.remove()
    loadingNode = undefined
    return
  }
  if (message.type === 'xtab-webapp:error') {
    showRuntimeError(String(message.message || '应用运行失败'))
    return
  }
  if (message.type === 'xtab-webapp:storageError') {
    toast('应用本地数据保存失败：' + String(message.message || '未知错误'))
    return
  }
  if (message.type === 'xtab-webapp:warn') {
    console.warn('[xTab Web 应用]', message.message || message)
  }
})

window.addEventListener('pagehide', () => {
  failed = true
  clearTimeout(toastTimer)
  releasePackage?.()
  releasePackage = undefined
  if (frame?.contentWindow) {
    try {
      frame.contentWindow.postMessage({ type: 'xtab-webapp:dispose', run }, '*')
    } catch {
      /* 页面关闭时忽略 */
    }
  }
})

window.addEventListener('online', () => {
  if (!frame && !failed) location.reload()
})

void main()
