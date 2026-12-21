// 隐藏后台宿主：在单个 offscreen 文档内为每个已声明组件创建沙箱 iframe。
// 扩展 API 仅使用 runtime，其余存储/网络/插件包能力经受控消息与本地模块完成。
import { createScriptHost, type ScriptHost } from '../native/script-host.js'
import { scriptMessage, scriptMetadata, type ScriptMetadata } from '../native/script-model.js'
import {
  readPluginFile,
  resolvePluginSource,
  retainPluginPackage,
  setPluginResourceProvider,
} from '../native/plugin-package-store.js'
import { scriptNetwork } from './script-network'
import { publishTaskFile } from '../native/script-task-output.js'
import { readScriptResourceFiles } from './script-resource-store'
import {
  BACKGROUND_HOST_PORT,
  BACKGROUND_RUNTIME_MESSAGE,
  BACKGROUND_WAKE_MESSAGE,
  type BackgroundDescriptor,
  type BackgroundStateEntry,
  type BackgroundStateName,
} from './background-runtime-shared'

interface BackgroundContext {
  itemId: string
  storageComponent: string
  name: string
  digest: string
  packageKey: string
  run: string
  iframe: HTMLIFrameElement
  host: ScriptHost | null
  state: BackgroundStateName
  startedAt: number
  error: string
  initialized: boolean
  disposed: boolean
  ready: Promise<void>
  resolveReady: () => void
  rejectReady: (error: Error) => void
  stopResolve: (() => void) | null
  startTimer: number | undefined
  releasePackage: (() => void) | null
  send: (value: Record<string, unknown>) => void
}

interface PendingDelivery {
  context: BackgroundContext
  clientId: number
  requestId: string
}

// 编辑器保存的本机资源与桌面卡片共用同一提供器，后台也能解析本地资源包。
setPluginResourceProvider((key) => readScriptResourceFiles(key))

const root = document.getElementById('offscreen-root') || document.body
const contexts = new Map<string, BackgroundContext>()
const pendingDeliveries = new Map<string, PendingDelivery>()
let hostPort: chrome.runtime.Port | null = null
let reconnectTimer: number | undefined
let closing = false
let deliverySerial = 0

function errorText(error: unknown): string {
  return String((error as Error)?.message || error || '后台操作失败')
}

function plainCopy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value ?? null)) as T
}

/** 通过 runtime 消息调用 Service Worker 的受控内部服务；响应统一为 { ok, data, error }。 */
async function runtimeCall<T = unknown>(message: Record<string, unknown>): Promise<T> {
  const result = (await chrome.runtime.sendMessage(message)) as
    | { ok?: boolean; data?: T; error?: string }
    | undefined
  if (!result?.ok) throw Error(result?.error || '后台服务暂不可用')
  return result.data as T
}

function widgetCall<T = unknown>(service: string, params: Record<string, unknown>): Promise<T> {
  return runtimeCall<T>({ type: 'widgetService', key: '', service, params })
}

/** 后台视图可用的宿主服务：网络直连，存储/定位/调度经 SW，渲染与页面相关能力禁用。 */
async function backgroundService(service: string, params: Record<string, unknown> = {}): Promise<unknown> {
  if (service === 'scriptFetch') return scriptNetwork(params)
  if (service === 'scriptStorage' || service === 'location' || service === 'scriptSchedule') {
    return widgetCall(service, params)
  }
  if (service === 'scriptRender') throw Error('后台上下文不支持页面渲染')
  throw Error('后台上下文不支持此组件服务')
}

// 宿主调度器直接读取全局服务入口；后台宿主统一转发到受控实现。
;(window as unknown as { __XTAB_SERVICE?: typeof backgroundService }).__XTAB_SERVICE = backgroundService
;(window as unknown as { __XTAB_OPEN?: (panel: string) => void }).__XTAB_OPEN = () => {
  throw Error('后台上下文不支持打开账号面板，请在组件界面中操作')
}

async function requestProfile(): Promise<{ id: string; name: string; avatar: string; token: string } | null> {
  try {
    return await runtimeCall({ type: BACKGROUND_RUNTIME_MESSAGE, action: 'profile' })
  } catch {
    return null
  }
}

function inspectEntries(): BackgroundStateEntry[] {
  return [...contexts.values()].map((context) => ({
    itemId: context.itemId,
    state: context.state,
    startedAt: context.startedAt,
    error: context.error,
    digest: context.digest,
  }))
}

function postHost(message: Record<string, unknown>) {
  try {
    hostPort?.postMessage(message)
  } catch {
    /* 端口断开由 onDisconnect 重连 */
  }
}

function emitState(context: BackgroundContext) {
  postHost({
    kind: 'state',
    itemId: context.itemId,
    state: context.state,
    startedAt: context.startedAt,
    error: context.error,
    digest: context.digest,
  })
}

function scheduleHostReconnect() {
  if (closing || reconnectTimer) return
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = undefined
    if (!closing) connectHost()
  }, 600)
}

function connectHost() {
  if (hostPort || closing) return
  let port: chrome.runtime.Port
  try {
    port = chrome.runtime.connect({ name: BACKGROUND_HOST_PORT })
  } catch {
    scheduleHostReconnect()
    return
  }
  hostPort = port
  port.onMessage.addListener((message) => {
    void handleHostMessage(message as Record<string, unknown>)
  })
  port.onDisconnect.addListener(() => {
    if (hostPort !== port) return
    hostPort = null
    scheduleHostReconnect()
  })
  postHost({ kind: 'hello', items: inspectEntries() })
}

/** 回复客户端消息（后台处理函数返回值或错误）。 */
function replyClient(clientId: number, requestId: string, payload: { value?: unknown; error?: string }) {
  postHost({
    kind: 'reply',
    clientId,
    requestId,
    ...(payload.error ? { error: payload.error } : { value: payload.value === undefined ? null : payload.value }),
  })
}

function rejectContextDeliveries(context: BackgroundContext, message: string) {
  for (const [key, pending] of [...pendingDeliveries]) {
    if (pending.context !== context) continue
    pendingDeliveries.delete(key)
    replyClient(pending.clientId, pending.requestId, { error: message })
  }
}

function cleanupContext(context: BackgroundContext) {
  if (context.startTimer !== undefined) {
    clearTimeout(context.startTimer)
    context.startTimer = undefined
  }
  try {
    context.host?.stop()
  } catch {
    /* 宿主已停止 */
  }
  context.host = null
  try {
    context.releasePackage?.()
  } catch {
    /* 包使用锁已释放 */
  }
  context.releasePackage = null
  context.iframe.remove()
  rejectContextDeliveries(context, '后台已停止')
  if (contexts.get(context.itemId) === context) contexts.delete(context.itemId)
}

function failStartingContext(context: BackgroundContext, error: unknown) {
  if (context.disposed) return
  const message = errorText(error)
  context.disposed = true
  context.error = message
  context.rejectReady(Error(message))
  cleanupContext(context)
  postHost({
    kind: 'state',
    itemId: context.itemId,
    state: 'stopped',
    startedAt: 0,
    error: message,
    digest: '',
  })
}

function waitSandboxDispose(context: BackgroundContext): Promise<void> {
  if (!context.initialized || !context.iframe.contentWindow) return Promise.resolve()
  return new Promise<void>((resolve) => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (context.stopResolve === finish) context.stopResolve = null
      resolve()
    }
    const timer = window.setTimeout(finish, 800)
    context.stopResolve = finish
    try {
      context.iframe.contentWindow?.postMessage({ run: context.run, type: 'xtab-script:dispose' }, '*')
    } catch {
      finish()
    }
  })
}

async function stopContext(itemId: string): Promise<void> {
  const context = contexts.get(itemId)
  if (!context) return
  context.disposed = true
  await waitSandboxDispose(context)
  cleanupContext(context)
  postHost({ kind: 'state', itemId, state: 'stopped', startedAt: 0, error: '', digest: '' })
}

async function resolveBackgroundCode(source: string, packageKey: string): Promise<string> {
  if (!packageKey) return source
  try {
    const resolved = await resolvePluginSource(packageKey, source)
    return resolved.code
  } catch {
    return source
  }
}

async function startContext(descriptor: BackgroundDescriptor): Promise<BackgroundStateEntry> {
  if (!descriptor || typeof descriptor.itemId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(descriptor.itemId)) {
    throw Error('后台组件描述无效')
  }
  const itemId = descriptor.itemId
  const existing = contexts.get(itemId)
  if (
    existing &&
    existing.digest === descriptor.digest &&
    !existing.disposed &&
    (existing.state === 'running' || existing.state === 'starting')
  ) {
    return {
      itemId,
      state: existing.state,
      startedAt: existing.startedAt,
      error: existing.error,
      digest: existing.digest,
    }
  }
  if (existing) await stopContext(itemId)
  const source = typeof descriptor.source === 'string' ? descriptor.source : ''
  let metadata: ScriptMetadata
  try {
    metadata = scriptMetadata(source)
  } catch (error) {
    throw Error('后台脚本头部无效：' + errorText(error))
  }
  if (metadata.background !== true) throw Error('组件未声明 @background，不支持后台运行')
  const packageKey = typeof descriptor.packageKey === 'string' ? descriptor.packageKey : ''
  const code = await resolveBackgroundCode(source, packageKey)
  let releasePackage: (() => void) | null = null
  if (packageKey) {
    try {
      releasePackage = await retainPluginPackage(packageKey)
    } catch {
      releasePackage = null
    }
  }
  if (closing) {
    releasePackage?.()
    throw Error('后台宿主正在关闭')
  }
  let resolveReady!: () => void
  let rejectReady!: (error: Error) => void
  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = resolve
    rejectReady = reject
  })
  ready.catch(() => undefined)
  const iframe = document.createElement('iframe')
  iframe.setAttribute('sandbox', 'allow-scripts')
  iframe.setAttribute('referrerpolicy', 'no-referrer')
  iframe.title = descriptor.name || metadata.name || '后台组件'
  iframe.style.cssText =
    'position:fixed;left:-10000px;top:-10000px;width:1px;height:1px;opacity:0;pointer-events:none;border:0'
  const buildTag = typeof __XTAB_BUILD__ === 'string' ? '?v=' + encodeURIComponent(__XTAB_BUILD__) : ''
  iframe.src = '/sandbox/widget.html' + buildTag
  const run = crypto.randomUUID()
  const context: BackgroundContext = {
    itemId,
    storageComponent: descriptor.storageComponent || itemId,
    name: descriptor.name || metadata.name || '组件',
    digest: typeof descriptor.digest === 'string' ? descriptor.digest : '',
    packageKey,
    run,
    iframe,
    host: null,
    state: 'starting',
    startedAt: Date.now(),
    error: '',
    initialized: false,
    disposed: false,
    ready,
    resolveReady,
    rejectReady,
    stopResolve: null,
    startTimer: undefined,
    releasePackage,
    send: (value) => {
      try {
        iframe.contentWindow?.postMessage({ run, ...value }, '*')
      } catch {
        /* iframe 已移除 */
      }
    },
  }
  contexts.set(itemId, context)
  const initialize = () => {
    if (context.initialized || context.disposed) return
    context.initialized = true
    try {
      context.host = createScriptHost({
        component: itemId,
        storageComponent: context.storageComponent,
        runId: run,
        preview: false,
        background: true,
        initialStorage: plainCopy(descriptor.config?.scriptStorage || {}),
        call: backgroundService,
        send: (value) => context.send(value),
        onDetail: () => {
          throw Error('后台上下文不支持详情弹窗')
        },
        onPage: () => {
          throw Error('后台上下文不支持打开组件页面，请在组件界面中调用 GM_openPage')
        },
        onRoute: () => {
          throw Error('后台上下文不支持页面路由')
        },
        onMedia: () => {
          throw Error('后台上下文不支持媒体浮窗')
        },
        readFile: (params) => {
          if (!packageKey) return Promise.reject(Error('当前组件没有资源包'))
          return readPluginFile(packageKey, String(params?.path || ''), params?.mode)
        },
        user: () => requestProfile(),
        onTaskOutput: (params) => publishTaskFile(params || {}, async (url, filename) => {
          const id = await runtimeCall<number>({ type: BACKGROUND_RUNTIME_MESSAGE, action: 'taskOutputStart', itemId, url, filename })
          for (;;) {
            const result = await runtimeCall<{ state: string; error: string }>({ type: BACKGROUND_RUNTIME_MESSAGE, action: 'taskOutputStatus', itemId, downloadId: id })
            if (result.state === 'complete') return
            if (result.state === 'interrupted') throw Error(result.error || '下载被中断或取消')
            await new Promise((resolve) => setTimeout(resolve, 500))
          }
        }),
        onError: (error) => {
          const message = errorText(error)
          if (context.state === 'starting') {
            failStartingContext(context, error)
            return
          }
          context.error = message
          emitState(context)
        },
      })
      context.send({
        type: 'xtab-script:init',
        code,
        metadata: plainCopy(metadata),
        preview: false,
        debug: false,
        legacyBuiltin: false,
        initialData: plainCopy(descriptor.config?.scriptData || {}),
        view: 'background',
      })
    } catch (error) {
      failStartingContext(context, error)
    }
  }
  iframe.addEventListener('load', initialize)
  iframe.addEventListener('error', () => failStartingContext(context, Error('后台沙箱加载失败')))
  context.startTimer = window.setTimeout(() => {
    if (context.state === 'starting' && !context.disposed) failStartingContext(context, Error('后台启动超时'))
  }, 15000)
  root.appendChild(iframe)
  emitState(context)
  return {
    itemId,
    state: context.state,
    startedAt: context.startedAt,
    error: context.error,
    digest: context.digest,
  }
}

function handleService(context: BackgroundContext, value: Record<string, unknown>) {
  const id = value?.id
  if (typeof id !== 'string' || !context.host) return
  const currentHost = context.host
  Promise.resolve()
    .then(() => currentHost.handle(id, String(value.service || ''), (value.params as Record<string, unknown>) || {}))
    .then(
      (result) => context.send({ type: 'xtab-script:serviceResult', id, value: result }),
      (error) =>
        context.send({
          type: 'xtab-script:serviceResult',
          id,
          error: errorText(error),
          errorName: (error as Error)?.name,
        }),
    )
}

function handleSandboxMessage(context: BackgroundContext, data: Record<string, any>) {
  const type = data.type
  const value = data.value
  if (type === 'xtab-script:disposed') {
    context.stopResolve?.()
    return
  }
  if (context.disposed) return
  if (type === 'xtab-script:ready') {
    if (context.state === 'starting') {
      if (context.startTimer !== undefined) {
        clearTimeout(context.startTimer)
        context.startTimer = undefined
      }
      context.state = 'running'
      context.error = ''
      context.resolveReady()
      emitState(context)
    } else if (context.state === 'running' && context.error) {
      context.error = ''
      emitState(context)
    }
    return
  }
  if (type === 'xtab-script:backgroundReply') {
    const requestId = String(value?.requestId || '')
    const pending = pendingDeliveries.get(requestId)
    if (!pending) return
    pendingDeliveries.delete(requestId)
    if (value?.error) replyClient(pending.clientId, pending.requestId, { error: String(value.error) })
    else replyClient(pending.clientId, pending.requestId, { value: value?.value })
    return
  }
  if (type === 'xtab-script:backgroundBroadcast') {
    postHost({ kind: 'broadcast', itemId: context.itemId, data: value?.data === undefined ? null : value.data })
    return
  }
  if (type === 'xtab-script:service') {
    handleService(context, value)
    return
  }
  if (type === 'xtab-script:cancel') {
    context.host?.cancel(String(value?.id || ''))
    return
  }
  if (type === 'xtab-script:pollResult') {
    try {
      context.host?.result(value)
    } catch (error) {
      context.error = errorText(error)
      emitState(context)
    }
    return
  }
  if (type === 'xtab-script:error') {
    const message = String(value || '后台运行出错')
    if (context.state === 'starting') {
      failStartingContext(context, Error(message))
      return
    }
    context.error = message
    emitState(context)
  }
}

async function deliverToContext(
  itemId: string,
  clientId: number,
  requestId: string,
  data: unknown,
): Promise<void> {
  const context = contexts.get(itemId)
  if (!context || context.disposed) {
    replyClient(clientId, requestId, { error: '后台尚未运行' })
    return
  }
  if (context.state === 'starting') {
    try {
      await context.ready
    } catch (error) {
      replyClient(clientId, requestId, { error: errorText(error) })
      return
    }
  }
  if (context.disposed || context.state !== 'running' || !contexts.has(itemId)) {
    replyClient(clientId, requestId, { error: context.error || '后台尚未运行' })
    return
  }
  const hostRequestId = 'm' + String(++deliverySerial)
  pendingDeliveries.set(hostRequestId, { context, clientId, requestId })
  try {
    context.iframe.contentWindow?.postMessage(
      {
        run: context.run,
        type: 'xtab-script:backgroundMessage',
        requestId: hostRequestId,
        data: data === undefined ? null : data,
      },
      '*',
    )
  } catch (error) {
    pendingDeliveries.delete(hostRequestId)
    replyClient(clientId, requestId, { error: errorText(error) })
  }
}

async function handleHostMessage(message: Record<string, any>) {
  if (!message || typeof message !== 'object' || message.kind !== 'request') return
  const requestId = String(message.requestId || '')
  try {
    if (message.action === 'start') {
      const entry = await startContext(message.descriptor as BackgroundDescriptor)
      postHost({ kind: 'response', requestId, ok: true, data: entry })
      return
    }
    if (message.action === 'stop') {
      const itemId = String(message.itemId || '')
      await stopContext(itemId)
      postHost({
        kind: 'response',
        requestId,
        ok: true,
        data: { itemId, state: 'stopped', startedAt: 0, error: '', digest: '' },
      })
      return
    }
    if (message.action === 'inspect') {
      postHost({ kind: 'response', requestId, ok: true, data: inspectEntries() })
      return
    }
    if (message.action === 'deliver') {
      await deliverToContext(
        String(message.itemId || ''),
        Number(message.clientId),
        String(message.uiRequestId || ''),
        message.data,
      )
      postHost({ kind: 'response', requestId, ok: true, data: true })
      return
    }
    throw Error('不支持的后台宿主操作')
  } catch (error) {
    postHost({ kind: 'response', requestId, ok: false, error: errorText(error) })
  }
}

window.addEventListener('message', (event) => {
  const data = event?.data
  if (!data || typeof data !== 'object') return
  for (const context of contexts.values()) {
    const source = context.iframe.contentWindow
    if (!source || event.source !== source) continue
    // 沙箱启动/测量消息不带运行 ID，不参与后台消息分发。
    if (typeof data.type === 'string' && !data.type.startsWith('xtab-script:')) return
    if (!scriptMessage(event, source, context.run)) return
    handleSandboxMessage(context, data)
    return
  }
})

chrome.runtime.onMessage.addListener((message) => {
  if (
    message &&
    typeof message === 'object' &&
    (message as { type?: string }).type === BACKGROUND_WAKE_MESSAGE &&
    (message as { target?: string }).target === 'offscreen'
  ) {
    connectHost()
  }
  return false
})

window.addEventListener('pagehide', () => {
  closing = true
  if (reconnectTimer !== undefined) {
    clearTimeout(reconnectTimer)
    reconnectTimer = undefined
  }
  for (const context of [...contexts.values()]) {
    context.disposed = true
    try {
      context.iframe.contentWindow?.postMessage({ run: context.run, type: 'xtab-script:dispose' }, '*')
    } catch {
      /* 文档正在卸载 */
    }
    try {
      context.host?.stop()
    } catch {
      /* 宿主已停止 */
    }
    try {
      context.releasePackage?.()
    } catch {
      /* 使用锁释放失败不影响退出 */
    }
    context.iframe.remove()
  }
  contexts.clear()
  pendingDeliveries.clear()
  try {
    hostPort?.disconnect()
  } catch {
    /* 端口已断开 */
  }
  hostPort = null
})

connectHost()
