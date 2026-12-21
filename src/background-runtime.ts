import type { Desktop } from './native-model'
import { avatarImageUrl } from './avatar-url'
import { createTaskFileOutputs } from './script-task-outputs'
import type { ScriptMetadata } from '../native/script-model.js'
import {
  BACKGROUND_CLIENT_PREFIX,
  BACKGROUND_HOST_PORT,
  BACKGROUND_MESSAGE_LIMIT,
  BACKGROUND_OFFSCREEN_PATH,
  BACKGROUND_SETTINGS_KEY,
  BACKGROUND_WAKE_MESSAGE,
  MAX_BACKGROUND_RUNTIMES,
  computeBackgroundDigest,
  isExtensionPageSender,
  pickBackgroundSource,
  type BackgroundDescriptor,
  type BackgroundItemConfig,
  type BackgroundRuntimeListResult,
  type BackgroundRuntimeListItem,
  type BackgroundSettings,
  type BackgroundStateEntry,
  type BackgroundStateName,
} from './background-runtime-shared'

export interface RuntimePortLike {
  name: string
  postMessage(message: unknown): void
  disconnect(): void
  onMessage: { addListener(listener: (message: any) => void): void }
  onDisconnect: { addListener(listener: () => void): void }
}

export interface BackgroundRuntimeChrome {
  runtime: {
    id: string
    getURL(path: string): string
    sendMessage(message: unknown): unknown
    getContexts?(filter: { contextTypes?: string[]; documentUrls?: string[] }): Promise<unknown[]>
  }
  offscreen?: {
    createDocument(params: { url: string; reasons: string[]; justification: string }): Promise<void>
    closeDocument?(): Promise<void>
  }
  storage?: {
    onChanged?: {
      addListener(listener: (changes: Record<string, unknown>, area: string) => void): void
      removeListener?(listener: (changes: Record<string, unknown>, area: string) => void): void
    }
  }
}

export interface BackgroundRuntimeStorage {
  read<T = unknown>(key: string): Promise<T | undefined>
  write(key: string, value: unknown): Promise<void>
}

export interface BackgroundRuntimeDeps {
  chromeApi: BackgroundRuntimeChrome
  loadDesktop: () => Promise<Desktop | null>
  storage: BackgroundRuntimeStorage
  now?: () => number
}

interface ScriptItemNode {
  id?: string
  component?: string
  name?: string
  scriptStorageId?: string
  config?: BackgroundItemConfig
}

interface ResolvedDesktopItem {
  itemId: string
  name: string
  storageComponent: string
  config: BackgroundItemConfig
  metadata: ScriptMetadata
  source: string
  packageKey: string
  digest: string
  scriptEnabled: boolean
}

interface RuntimeState {
  state: BackgroundStateName
  startedAt: number
  error: string
  digest: string
}

interface HostPending {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

const ITEM_ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/

function errorMessage(error: unknown): string {
  return String((error as Error)?.message || error || '后台操作失败')
}

function normalizeState(entry: Partial<BackgroundStateEntry> | null | undefined): RuntimeState {
  const state: BackgroundStateName =
    entry?.state === 'running' ? 'running' : entry?.state === 'starting' ? 'starting' : 'stopped'
  return {
    state,
    startedAt: Number.isFinite(entry?.startedAt) ? Number(entry?.startedAt) : 0,
    error: typeof entry?.error === 'string' ? entry.error : '',
    digest: typeof entry?.digest === 'string' ? entry.digest : '',
  }
}

/** 递归收集桌面脚本组件，忽略普通图标、文件夹与内置原生组件。 */
function collectScriptNodes(desktop: Desktop | null): ScriptItemNode[] {
  const result: ScriptItemNode[] = []
  const visit = (nodes: unknown) => {
    if (!Array.isArray(nodes)) return
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue
      const record = node as Record<string, unknown>
      if (record.component === 'xtabScript' && typeof record.id === 'string' && ITEM_ID_PATTERN.test(record.id)) {
        result.push(record as unknown as ScriptItemNode)
      }
      if (Array.isArray(record.children)) visit(record.children)
    }
  }
  visit((desktop as unknown as { navConfig?: unknown } | null)?.navConfig)
  return result
}

/** 传给后台宿主的配置不重复携带完整源码；源码由 descriptor.source 单独传递。 */
function sanitizeConfig(config: BackgroundItemConfig): BackgroundItemConfig {
  const { sourceScript: _sourceScript, ...rest } = config
  return rest
}

export function createBackgroundRuntime(deps: BackgroundRuntimeDeps) {
  const api = deps.chromeApi
  const now = deps.now || (() => Date.now())
  const states = new Map<string, RuntimeState>()
  const clients = new Map<number, { port: RuntimePortLike; itemId: string }>()
  const hostRequests = new Map<string, HostPending>()
  const hostWaiters = new Set<{ resolve: () => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>()
  let hostPort: RuntimePortLike | null = null
  let creatingDocument: Promise<void> | null = null
  let clientSerial = 0
  let hostRequestSerial = 0
  let reconcileTimer: ReturnType<typeof setTimeout> | undefined
  let reconcileQueue: Promise<void> = Promise.resolve()
  let settingsQueue: Promise<unknown> = Promise.resolve()

  const offscreenSupported = () => typeof api.offscreen?.createDocument === 'function'
  const offscreenUrl = () => api.runtime.getURL(BACKGROUND_OFFSCREEN_PATH)
  const isActive = (itemId: string) => {
    const current = states.get(itemId)
    return current?.state === 'running' || current?.state === 'starting'
  }
  const countActive = () => {
    let count = 0
    for (const state of states.values()) if (state.state === 'running' || state.state === 'starting') count += 1
    return count
  }

  function stateInfo(itemId: string, state?: RuntimeState): BackgroundStateEntry {
    const current = state || states.get(itemId) || { state: 'stopped' as const, startedAt: 0, error: '', digest: '' }
    return { itemId, state: current.state, startedAt: current.startedAt, error: current.error, digest: current.digest }
  }

  function broadcastState(itemId: string) {
    const payload = stateInfo(itemId)
    for (const client of clients.values()) {
      if (client.itemId !== itemId) continue
      try {
        client.port.postMessage({ kind: 'state', ...payload })
      } catch {
        /* 端口已关闭时由 onDisconnect 清理 */
      }
    }
  }

  function setState(itemId: string, entry: Partial<BackgroundStateEntry>) {
    const next = normalizeState({ ...entry, itemId })
    const previous = states.get(itemId)
    states.set(itemId, next)
    if (
      !previous ||
      previous.state !== next.state ||
      previous.startedAt !== next.startedAt ||
      previous.error !== next.error ||
      previous.digest !== next.digest
    ) {
      broadcastState(itemId)
    }
    return next
  }

  function replaceStates(entries: BackgroundStateEntry[]) {
    const next = new Map<string, RuntimeState>()
    for (const entry of Array.isArray(entries) ? entries : []) {
      if (!entry || typeof entry.itemId !== 'string' || !ITEM_ID_PATTERN.test(entry.itemId)) continue
      next.set(entry.itemId, normalizeState(entry))
    }
    const touched = new Set<string>([...states.keys(), ...next.keys()])
    states.clear()
    for (const [itemId, state] of next) states.set(itemId, state)
    for (const itemId of touched) broadcastState(itemId)
  }

  async function loadSettings(): Promise<BackgroundSettings> {
    const value = await deps.storage.read<BackgroundSettings>(BACKGROUND_SETTINGS_KEY).catch(() => undefined)
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    const clean: BackgroundSettings = {}
    for (const [itemId, entry] of Object.entries(value)) {
      if (!ITEM_ID_PATTERN.test(itemId) || !entry || typeof entry !== 'object' || Array.isArray(entry)) continue
      if (typeof (entry as { autoStart?: unknown }).autoStart === 'boolean') {
        clean[itemId] = { autoStart: (entry as { autoStart: boolean }).autoStart === true }
      }
    }
    return clean
  }

  async function resolveDesktopItems(): Promise<Map<string, ResolvedDesktopItem>> {
    const desktop = await deps.loadDesktop().catch(() => null)
    const items = new Map<string, ResolvedDesktopItem>()
    for (const node of collectScriptNodes(desktop)) {
      if (!node.id) continue
      const config: BackgroundItemConfig =
        node.config && typeof node.config === 'object' ? (node.config as BackgroundItemConfig) : {}
      const resolved = await pickBackgroundSource(config)
      if (!resolved) continue
      items.set(node.id, {
        itemId: node.id,
        name: resolved.metadata.name || node.name || '组件',
        storageComponent:
          typeof node.scriptStorageId === 'string' && node.scriptStorageId ? node.scriptStorageId : node.id,
        config,
        metadata: resolved.metadata,
        source: resolved.source,
        packageKey: resolved.packageKey,
        digest: computeBackgroundDigest(resolved.source, config),
        scriptEnabled: config.scriptEnabled !== false,
      })
    }
    return items
  }

  async function offscreenDocumentExists(): Promise<boolean> {
    const getContexts = api.runtime.getContexts
    if (typeof getContexts !== 'function') return false
    try {
      const contexts = await getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT'],
        documentUrls: [offscreenUrl()],
      })
      return Array.isArray(contexts) && contexts.length > 0
    } catch {
      return false
    }
  }

  /** 没有运行中的后台时关闭共享隐藏文档，避免空宿主长期占用资源。 */
  async function maybeCloseOffscreen() {
    if (countActive() > 0 || creatingDocument || !hostPort) return
    if (typeof api.offscreen?.closeDocument !== 'function') return
    try {
      await api.offscreen.closeDocument()
    } catch {
      /* 文档已关闭或浏览器不支持时忽略 */
    }
  }

  function resolveHostWaiters() {
    for (const waiter of [...hostWaiters]) {
      hostWaiters.delete(waiter)
      clearTimeout(waiter.timer)
      waiter.resolve()
    }
  }

  async function ensureHostReady(): Promise<RuntimePortLike> {
    if (!offscreenSupported()) throw Error('当前浏览器不支持后台运行（需要 Chromium 扩展）')
    if (hostPort) return hostPort
    const exists = await offscreenDocumentExists()
    if (!exists) {
      if (!creatingDocument) {
        creatingDocument = Promise.resolve()
          .then(() =>
            api.offscreen!.createDocument({
              url: BACKGROUND_OFFSCREEN_PATH,
              reasons: ['IFRAME_SCRIPTING'],
              justification: '运行已声明 @background 的组件后台任务',
            }),
          )
          .finally(() => {
            creatingDocument = null
          })
      }
      await creatingDocument
    } else {
      // 已存在的 offscreen 文档在 SW 重建后需要立即重连端口；发送唤醒消息并忽略无监听端口的错误。
      try {
        const pending = api.runtime.sendMessage({ type: BACKGROUND_WAKE_MESSAGE, target: 'offscreen' })
        if (pending && typeof (pending as Promise<unknown>).catch === 'function') {
          ;(pending as Promise<unknown>).catch(() => undefined)
        }
      } catch {
        /* 唤醒失败时由端口重连兜底 */
      }
    }
    if (hostPort) return hostPort
    await new Promise<void>((resolve, reject) => {
      const waiter = {
        resolve,
        reject,
        timer: setTimeout(() => {
          hostWaiters.delete(waiter)
          reject(Error('后台宿主启动失败，请重试'))
        }, 5000),
      }
      hostWaiters.add(waiter)
    })
    if (!hostPort) throw Error('后台宿主未就绪')
    return hostPort
  }

  function sendHostRequest<T = unknown>(
    action: string,
    payload: Record<string, unknown> = {},
    timeoutMs = 5000,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const requestId = 'h' + String(++hostRequestSerial)
      const timer = setTimeout(() => {
        hostRequests.delete(requestId)
        reject(Error('后台宿主响应超时'))
      }, timeoutMs)
      hostRequests.set(requestId, {
        resolve: (value) => resolve(value as T),
        reject,
        timer,
      })
      try {
        const port = hostPort
        if (!port) throw Error('后台宿主尚未连接')
        port.postMessage({ kind: 'request', requestId, action, ...payload })
      } catch (error) {
        clearTimeout(timer)
        hostRequests.delete(requestId)
        reject(error instanceof Error ? error : Error(errorMessage(error)))
      }
    })
  }

  function sendClientReply(clientId: number, payload: { requestId: string; value?: unknown; error?: string }) {
    const client = clients.get(clientId)
    if (!client) return
    try {
      client.port.postMessage({
        kind: 'reply',
        requestId: payload.requestId,
        ...(payload.error ? { error: payload.error } : { value: payload.value === undefined ? null : payload.value }),
      })
    } catch {
      /* 端口已断开时忽略 */
    }
  }

  async function onHostMessage(message: any) {
    if (!message || typeof message !== 'object') return
    if (message.kind === 'hello') {
      replaceStates(Array.isArray(message.items) ? message.items : [])
      return
    }
    if (message.kind === 'state') {
      if (typeof message.itemId === 'string' && ITEM_ID_PATTERN.test(message.itemId)) {
        setState(message.itemId, {
          state: message.state,
          startedAt: message.startedAt,
          error: message.error,
          digest: message.digest,
        })
      }
      return
    }
    if (message.kind === 'reply') {
      sendClientReply(Number(message.clientId), {
        requestId: String(message.requestId || ''),
        ...(message.error ? { error: String(message.error) } : { value: message.value }),
      })
      return
    }
    if (message.kind === 'broadcast') {
      const itemId = String(message.itemId || '')
      for (const client of clients.values()) {
        if (client.itemId !== itemId) continue
        try {
          client.port.postMessage({ kind: 'broadcast', data: message.data === undefined ? null : message.data })
        } catch {
          /* 忽略已关闭端口 */
        }
      }
      return
    }
    if (message.kind === 'response') {
      const pending = hostRequests.get(String(message.requestId || ''))
      if (!pending) return
      hostRequests.delete(String(message.requestId || ''))
      clearTimeout(pending.timer)
      if (message.ok) pending.resolve(message.data)
      else pending.reject(Error(String(message.error || '后台宿主操作失败')))
    }
  }

  function handleHostPort(port: RuntimePortLike): boolean {
    if (!port || port.name !== BACKGROUND_HOST_PORT) return false
    if (hostPort && hostPort !== port) {
      try {
        hostPort.disconnect()
      } catch {
        /* 旧宿主连接已关闭 */
      }
    }
    hostPort = port
    port.onMessage.addListener((message) => {
      void onHostMessage(message)
    })
    port.onDisconnect.addListener(() => {
      if (hostPort !== port) return
      hostPort = null
      for (const [requestId, pending] of hostRequests) {
        hostRequests.delete(requestId)
        clearTimeout(pending.timer)
        pending.reject(Error('后台宿主已断开'))
      }
      // 宿主断开意味着隐藏文档已关闭，不再保留运行中状态。
      for (const [itemId, state] of [...states]) {
        if (state.state === 'stopped') continue
        setState(itemId, { state: 'stopped', startedAt: 0, error: '', digest: '' })
      }
    })
    resolveHostWaiters()
    return true
  }

  async function forwardClientPost(clientId: number, itemId: string, requestId: string, data: unknown) {
    const text = JSON.stringify(data === undefined ? null : data)
    if (typeof text !== 'string') throw Error('后台消息必须是普通 JSON')
    if (new TextEncoder().encode(text).length > BACKGROUND_MESSAGE_LIMIT) {
      throw Error('后台消息不能超过 256 KB')
    }
    const known = states.get(itemId)
    if (known && known.state === 'stopped') throw Error(known.error || '后台尚未运行')
    let port = hostPort
    if (!port) {
      if (!(await offscreenDocumentExists())) throw Error('后台尚未运行')
      port = await ensureHostReady()
    }
    port.postMessage({
      kind: 'request',
      requestId: 'd' + String(++hostRequestSerial),
      action: 'deliver',
      itemId,
      clientId,
      uiRequestId: requestId,
      data: data === undefined ? null : data,
    })
  }

  function handleClientPort(port: RuntimePortLike): boolean {
    if (!port?.name?.startsWith(BACKGROUND_CLIENT_PREFIX)) return false
    const itemId = port.name.slice(BACKGROUND_CLIENT_PREFIX.length)
    if (!ITEM_ID_PATTERN.test(itemId)) {
      try {
        port.disconnect()
      } catch {
        /* 无效端口直接断开 */
      }
      return true
    }
    const clientId = ++clientSerial
    clients.set(clientId, { port, itemId })
    const current = states.get(itemId)
    if (current) {
      try {
        port.postMessage({ kind: 'state', ...stateInfo(itemId, current) })
      } catch {
        /* 初始状态发送失败不阻断后续消息 */
      }
    }
    port.onMessage.addListener((message) => {
      if (!message || typeof message !== 'object') return
      if (message.kind !== 'post') return
      const requestId = typeof message.requestId === 'string' ? message.requestId : ''
      if (!requestId) return
      void forwardClientPost(clientId, itemId, requestId, message.data).catch((error) => {
        sendClientReply(clientId, { requestId, error: errorMessage(error) })
      })
    })
    port.onDisconnect.addListener(() => {
      clients.delete(clientId)
    })
    return true
  }

  async function ensureItem(itemId: string, start: boolean): Promise<BackgroundStateEntry> {
    if (typeof itemId !== 'string' || !ITEM_ID_PATTERN.test(itemId)) throw Error('组件标识无效')
    const items = await resolveDesktopItems()
    const item = items.get(itemId)
    if (!item) throw Error('组件未在桌面安装或已被移除')
    if (item.metadata.background !== true) throw Error('组件未声明 @background，不支持后台运行')
    if (!item.scriptEnabled) throw Error('组件已暂停，请先启用后再运行后台')
    const existing = states.get(itemId)
    if (existing && existing.digest === item.digest && (existing.state === 'running' || existing.state === 'starting')) {
      return stateInfo(itemId, existing)
    }
    if (!start) {
      return {
        itemId,
        state: existing && (existing.state === 'running' || existing.state === 'starting') ? existing.state : 'stopped',
        startedAt: existing?.startedAt || 0,
        error: existing?.error || '',
        digest: existing?.digest || '',
      }
    }
    if (!offscreenSupported()) throw Error('当前浏览器不支持后台运行（需要 Chromium 扩展）')
    if (!isActive(itemId) && countActive() >= MAX_BACKGROUND_RUNTIMES) {
      throw Error('后台运行组件已达上限（最多 ' + MAX_BACKGROUND_RUNTIMES + ' 个），请先停止其他后台组件')
    }
    const descriptor: BackgroundDescriptor = {
      itemId,
      storageComponent: item.storageComponent,
      name: item.name,
      digest: item.digest,
      source: item.source,
      packageKey: item.packageKey,
      config: sanitizeConfig(item.config),
    }
    try {
      if (!hostPort) await ensureHostReady()
      const data = await sendHostRequest<Partial<BackgroundStateEntry>>('start', { descriptor }, 12000)
      const next = setState(itemId, {
        state: data?.state || 'starting',
        startedAt: data?.startedAt || now(),
        error: data?.error || '',
        digest: data?.digest || item.digest,
      })
      return stateInfo(itemId, next)
    } catch (error) {
      setState(itemId, { state: 'stopped', startedAt: 0, error: errorMessage(error), digest: '' })
      await maybeCloseOffscreen()
      throw error
    }
  }

  async function stopItem(itemId: string, closeIfIdle = true): Promise<BackgroundStateEntry> {
    if (typeof itemId !== 'string' || !ITEM_ID_PATTERN.test(itemId)) throw Error('组件标识无效')
    let result: Partial<BackgroundStateEntry> | undefined
    try {
      if (offscreenSupported()) {
        const exists = hostPort ? true : await offscreenDocumentExists()
        if (exists) {
          if (!hostPort) await ensureHostReady()
          result = await sendHostRequest<Partial<BackgroundStateEntry>>('stop', { itemId }, 6000)
        }
      }
    } catch (error) {
      if (states.has(itemId)) result = undefined
      else throw error
    }
    const next = setState(
      itemId,
      result ? { state: 'stopped', startedAt: 0, error: result.error || '', digest: '' } : {
        state: 'stopped',
        startedAt: 0,
        error: '',
        digest: '',
      },
    )
    if (closeIfIdle) await maybeCloseOffscreen()
    return stateInfo(itemId, next)
  }

  async function list(): Promise<BackgroundRuntimeListResult> {
    const supported = offscreenSupported()
    const items = await resolveDesktopItems()
    const settings = await loadSettings()
    try {
      const exists = hostPort ? true : await offscreenDocumentExists()
      if (exists) {
        if (!hostPort) await ensureHostReady()
        const data = await sendHostRequest<BackgroundStateEntry[]>('inspect', {}, 2500)
        if (Array.isArray(data)) replaceStates(data)
      } else if (!hostPort) {
        for (const [itemId, state] of [...states]) {
          if (state.state !== 'stopped') setState(itemId, { state: 'stopped', startedAt: 0, error: state.error, digest: '' })
        }
      }
    } catch {
      /* 宿主暂不可用时按已知状态或停止展示 */
    }
    const rows: BackgroundRuntimeListItem[] = []
    for (const item of items.values()) {
      if (item.metadata.background !== true) continue
      const current = states.get(item.itemId)
      const declaredAutoStart = item.metadata.backgroundAutoStart === true
      rows.push({
        itemId: item.itemId,
        name: item.name,
        state: current?.state || 'stopped',
        startedAt: current?.startedAt || 0,
        error: current?.error || '',
        declaredAutoStart,
        autoStartEnabled: declaredAutoStart && settings[item.itemId]?.autoStart === true,
        scriptEnabled: item.scriptEnabled,
      })
    }
    rows.sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'))
    return { supported, limit: MAX_BACKGROUND_RUNTIMES, items: rows }
  }

  function setAutoStart(itemId: string, enabled: boolean): Promise<{ itemId: string; autoStartEnabled: boolean }> {
    const task = settingsQueue
      .catch(() => undefined)
      .then(async () => {
        if (typeof itemId !== 'string' || !ITEM_ID_PATTERN.test(itemId)) throw Error('组件标识无效')
        const items = await resolveDesktopItems()
        const item = items.get(itemId)
        if (!item) throw Error('组件未在桌面安装或已被移除')
        if (item.metadata.background !== true) throw Error('组件未声明 @background，不支持后台运行')
        if (enabled && item.metadata.backgroundAutoStart !== true) {
          throw Error('组件未声明 @backgroundAutoStart true，不能开启自动启动')
        }
        const settings = await loadSettings()
        settings[itemId] = { ...(settings[itemId] || {}), autoStart: enabled === true }
        await deps.storage.write(BACKGROUND_SETTINGS_KEY, settings)
        return { itemId, autoStartEnabled: enabled === true }
      })
    settingsQueue = task.catch(() => undefined)
    return task
  }

  async function profile() {
    const session = await deps.storage
      .read<{ token?: string; profile?: { userId?: string; nickname?: string; avatar?: string | null } } | null>('session')
      .catch(() => undefined)
    if (!session?.profile?.userId) return null
    return {
      id: session.profile.userId,
      name: session.profile.nickname || '云创未来用户',
      avatar: avatarImageUrl(session.profile.avatar),
      token: session.token || '',
    }
  }

  async function reconcile(options: { autoStart?: boolean } = {}): Promise<void> {
    if (!offscreenSupported()) return
    const items = await resolveDesktopItems()
    const settings = await loadSettings()
    let hostEntries: BackgroundStateEntry[] = []
    try {
      const exists = hostPort ? true : await offscreenDocumentExists()
      if (exists) {
        if (!hostPort) await ensureHostReady()
        const data = await sendHostRequest<BackgroundStateEntry[]>('inspect', {}, 2500)
        if (Array.isArray(data)) hostEntries = data
      }
    } catch {
      hostEntries = []
    }
    replaceStates(hostEntries)
    const restartIds = new Set<string>()
    for (const entry of hostEntries) {
      if (entry.state !== 'running' && entry.state !== 'starting') continue
      const item = items.get(entry.itemId)
      if (!item || !item.scriptEnabled || item.metadata.background !== true) {
        await stopItem(entry.itemId, false).catch(() => undefined)
        continue
      }
      if (item.digest !== entry.digest) {
        await stopItem(entry.itemId, false).catch(() => undefined)
        restartIds.add(entry.itemId)
      }
    }
    const starts = new Set<string>(restartIds)
    if (options.autoStart) {
      for (const [itemId, item] of items) {
        if (item.metadata.background !== true || !item.scriptEnabled) continue
        if (
          item.metadata.backgroundAutoStart === true &&
          settings[itemId]?.autoStart === true &&
          !starts.has(itemId) &&
          !isActive(itemId)
        ) {
          starts.add(itemId)
        }
      }
    }
    for (const itemId of starts) {
      if (isActive(itemId)) continue
      if (countActive() >= MAX_BACKGROUND_RUNTIMES) break
      try {
        await ensureItem(itemId, true)
      } catch (error) {
        setState(itemId, { state: 'stopped', startedAt: 0, error: errorMessage(error), digest: '' })
      }
    }
    await maybeCloseOffscreen()
  }

  function scheduleReconcile(options: { autoStart?: boolean } = {}): Promise<void> {
    reconcileQueue = reconcileQueue
      .catch(() => undefined)
      .then(() => reconcile(options))
      .catch(() => undefined)
    return reconcileQueue
  }

  function requestDesktopReconcile() {
    if (reconcileTimer) return
    reconcileTimer = setTimeout(() => {
      reconcileTimer = undefined
      void scheduleReconcile({ autoStart: false })
    }, 150)
  }

  function attachStorageListener(): () => void {
    const onChanged = api.storage?.onChanged
    if (!onChanged?.addListener) return () => {}
    const listener = (changes: Record<string, unknown>, area: string) => {
      if (area === 'local' && changes && Object.hasOwn(changes, 'guest')) requestDesktopReconcile()
    }
    onChanged.addListener(listener)
    return () => onChanged.removeListener?.(listener)
  }

  let downloads: ReturnType<typeof createTaskFileOutputs> | undefined
  async function handleMessage(
    message: Record<string, unknown>,
    sender: { id?: string; url?: string },
  ): Promise<unknown> {
    if (!isExtensionPageSender(sender, api.runtime.id, api.runtime.getURL(''))) {
      throw Error('不允许的后台运行消息来源')
    }
    const action = String(message?.action || '')
    const itemId = typeof message?.itemId === 'string' ? message.itemId : ''
    if (action === 'taskOutputStart' || action === 'taskOutputStatus') {
      if (sender.url?.split('?')[0] !== api.runtime.getURL(BACKGROUND_OFFSCREEN_PATH)) throw Error('下载仅接受后台宿主请求')
      if (!ITEM_ID_PATTERN.test(itemId)) throw Error('组件标识无效')
      if (action === 'taskOutputStart' && stateInfo(itemId).state !== 'running') throw Error('组件后台未运行')
      downloads ||= createTaskFileOutputs(chrome.downloads, api.runtime.getURL(''))
      return action === 'taskOutputStart' ? downloads.start(itemId, message.url, message.filename) : downloads.status(itemId, message.downloadId)
    }
    if (action === 'profile') return profile()
    if (action === 'list') return list()
    if (action === 'ensure') return ensureItem(itemId, message.start !== false)
    if (action === 'start') return ensureItem(itemId, true)
    if (action === 'stop') return stopItem(itemId)
    if (action === 'setAutoStart') return setAutoStart(itemId, message.enabled === true)
    if (action === 'state') return stateInfo(itemId)
    throw Error('不支持的后台操作')
  }

  return {
    handleMessage,
    handleHostPort,
    handleClientPort,
    ensureItem,
    stopItem,
    list,
    setAutoStart,
    reconcile,
    scheduleReconcile,
    attachStorageListener,
    stateOf: (itemId: string) => stateInfo(itemId),
  }
}

export type BackgroundRuntime = ReturnType<typeof createBackgroundRuntime>
