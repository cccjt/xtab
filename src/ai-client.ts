import { readStore, writeStore } from './storage'
import {
  AI_BRIDGE_DEFAULT_PORT,
  AI_BRIDGE_PROTOCOL,
  AI_BRIDGE_STORAGE_KEY,
  browserLabelOf,
  browserNameOf,
  browserVersionOf,
  defaultAiBridgeSettings,
  isTrustedClient,
  normalizeBridgePort,
  normalizeTrustedClients,
  rememberTrustedClient,
  type AiBridgeBrowser,
  type AiBridgeHello,
  type AiBridgePublicSettings,
  type AiBridgeSettings,
  type AiBridgeState,
  type AiBrowserInfo,
  type AiPairingConfirmation,
  type AiPairingRequest,
} from './ai-protocol'
import { handleAiCommand } from './ai-commands'
import { createDefaultDeps } from './ai-defaults'
import { AI_BROWSER_COMMANDS, type AiBrowserTools } from './ai-browser'

export interface AiBridgeClientOptions {
  mode: 'extension' | 'web'
  onState: (state: AiBridgeState) => void
  screenshot?: (params: { itemId?: string; groupId?: string }) => Promise<unknown>
  browserTools?: AiBrowserTools
  widgetRuntime?: import('./widget-runtime-protocol').WidgetRuntimePort
  fetchImpl?: typeof fetch
  WebSocketImpl?: typeof WebSocket
  /** 测试或特殊宿主可替换 Worker；网页版用它在 Worker 内探测本机桥接。 */
  WorkerImpl?: typeof Worker
  retryMs?: number
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const COMMAND_STORAGE_KEY = 'aiBridgeCommand'
// 网页版把本机桥接的 hello 探测放到 Worker：桥接未启动时连接失败只发生在 Worker 内，不污染主页面控制台。
const HELLO_WORKER_SOURCE = `self.onmessage = async (event) => {
  const { url, timeout } = event.data || {}
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), Number(timeout) || 2500)
  try {
    const response = await fetch(url, { signal: controller.signal, cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' })
    const data = response.ok ? await response.json() : undefined
    self.postMessage({ ok: response.ok, status: response.status, data })
  } catch (error) {
    self.postMessage({ ok: false, status: 0, error: String((error && error.message) || error || '本机桥接未启动') })
  } finally {
    clearTimeout(timer)
  }
}`
const randomId = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36)

function publicSettings(settings: AiBridgeSettings): AiBridgePublicSettings {
  return {
    enabled: settings.enabled,
    showIndicator: settings.showIndicator,
    guideSeen: settings.guideSeen,
    port: settings.port,
    paired: !!settings.token,
    pairedLabel: settings.pairedLabel,
  }
}

/**
 * 浏览器侧常连客户端：发现本机桥接、配对、鉴权、接收命令并回传结果。
 * 扩展后台与网页版共用同一实现，网页版在 WebSocket 不可用时退回 HTTP 长轮询。
 */
export function createAiBridgeClient(options: AiBridgeClientOptions) {
  const mode = options.mode
  const retryMs = Math.max(1000, options.retryMs || 3000)
  const fetchImpl = options.fetchImpl || globalThis.fetch?.bind(globalThis)
  const WebSocketImpl = options.WebSocketImpl || globalThis.WebSocket
  // 扩展版在后台 Service Worker 内运行，不需要额外建 Worker；网页版用 Worker 隔离探测失败的浏览器控制台日志。
  const WorkerImpl = mode === 'web' ? options.WorkerImpl || globalThis.Worker : undefined
  let helloWorkerUrl: string | undefined
  const deps = createDefaultDeps({
    mode,
    browser: placeholderBrowser(),
    screenshot: options.screenshot,
    browserTools: options.browserTools,
    widgetRuntime: options.widgetRuntime,
  })
  let settings: AiBridgeSettings | undefined
  let state: AiBridgeState | undefined
  let running = false
  let generation = 0
  let loopTask: Promise<void> | undefined
  let hello: AiBridgeHello | undefined
  let socket: WebSocket | undefined
  let socketAuthenticated = false
  let pingTimer: ReturnType<typeof setInterval> | undefined
  let idleTimer: ReturnType<typeof setTimeout> | undefined
  let transport: 'websocket' | 'http' = 'websocket'
  let httpTask: Promise<void> | undefined
  let session = randomId()
  let browsers: AiBridgeBrowser[] = []
  let sessionStartedAt = 0
  let lastActivity = 0
  let lastCommandSeq = 0
  let lastCommandTask: Promise<void> | undefined
  let clientEventSeq = 0
  let clientAck = 0
  let clientEvents: any[] = []
  let commandQueue: Promise<void> = Promise.resolve()
  let commandEpoch = 0
  let toolsReset: Promise<void> = Promise.resolve()
  const results = new Map<number, any>()
  let discoveryFailures = 0
  let wakeWait: (() => void) | undefined
  let visibilityBound = false
  // 已信任客户端的自动确认在途申请与尝试次数；失效申请最多自动重试一次，避免死循环。
  const autoPairing = new Set<string>()
  const autoPairAttempts = new Map<string, number>()
  // 用户主动撤销配对或重置时递增，阻止在途自动确认写回旧令牌。
  let revokeEpoch = 0

  const pageHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden'
  /** 页面恢复可见或连接断开时立刻结束退避；用户重新操作无需等待下一轮。 */
  function wake() {
    discoveryFailures = 0
    const resolve = wakeWait
    wakeWait = undefined
    resolve?.()
  }
  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      let done = false
      const finish = () => {
        if (done) return
        done = true
        clearTimeout(timer)
        if (wakeWait === finish) wakeWait = undefined
        resolve()
      }
      const timer = setTimeout(finish, ms)
      wakeWait = finish
    })
  }
  /** 连续失败按 3/6/12/24/48/60 秒退避；已连上时只做分钟级存活确认。 */
  function probeDelay(): number {
    if (discoveryFailures) return Math.min(60000, retryMs * 2 ** Math.min(discoveryFailures - 1, 5))
    return socketAuthenticated || httpTask ? 60000 : Math.max(retryMs, 10000)
  }
  const onVisibility = () => {
    if (!pageHidden()) wake()
  }

  function placeholderBrowser(): AiBrowserInfo {
    return { id: '', label: '浏览器', browser: 'other', version: '', platform: '', kind: mode, extensionVersion: '' }
  }

  /** 读取桥接 hello/广播中的合法连接申请；字段不完整或超限的申请一律忽略。 */
  function pairingRequestsOf(value: AiBridgeHello): AiPairingRequest[] {
    // 新桥接返回 pairingRequests 队列；旧桥接只有单个 pairingRequest，按一条队列兼容。
    const raw = Array.isArray(value.pairingRequests) ? value.pairingRequests : value.pairingRequest ? [value.pairingRequest] : []
    return raw
      .filter((request) => {
        const client = request?.client
        return (
          !!request &&
          typeof request.requestId === 'string' &&
          !!request.requestId &&
          !!client &&
          [
            ['id', 128],
            ['name', 80],
            ['model', 160],
          ].every(([key, limit]) => {
            const field = client[key as keyof typeof client]
            return typeof field === 'string' && field.trim() && field.length <= Number(limit) && !/[\u0000-\u001f\u007f]/.test(field)
          })
        )
      })
      .map((request) => ({
        requestId: request.requestId,
        browserId: request.browserId,
        client: { id: request.client.id, name: request.client.name, model: request.client.model },
        requestedAt: request.requestedAt,
      }))
  }

  /** 配对状态只来自 AI 的显式申请；拒绝过或正在自动确认的申请不暴露给页面弹窗。 */
  function bridgeInfo(value: AiBridgeHello): NonNullable<AiBridgeState['bridge']> {
    const rejected = new Set(settings?.rejectedRequestIds || [])
    const requests = pairingRequestsOf(value)
      .filter((request) => !rejected.has(request.requestId) && !autoPairing.has(request.requestId))
      .slice(0, 16)
    return {
      bridgeId: value.bridgeId,
      name: value.name,
      version: value.version,
      pairId: value.pairId,
      pairingRequest: requests[0] || null,
      pairingRequests: requests,
    }
  }

  /** 从 hello 快照移除已消费的申请，队列里其他申请保持原顺序。 */
  function withoutPairingRequest(value: AiBridgeHello, requestId: string): AiBridgeHello {
    const remaining = pairingRequestsOf(value).filter((item) => item.requestId !== requestId)
    return { ...value, pairingRequests: remaining, pairingRequest: remaining[0] || null }
  }

  function browserInfo(): AiBrowserInfo {
    const userAgent = typeof navigator === 'object' ? String(navigator.userAgent || '') : ''
    const brave = typeof navigator === 'object' && !!(navigator as unknown as { brave?: unknown }).brave
    const detected = browserNameOf(userAgent, brave)
    const extensionVersion =
      mode === 'extension' && globalThis.chrome?.runtime?.getManifest ? String(globalThis.chrome.runtime.getManifest().version || '') : ''
    return {
      id: settings?.browserId || '',
      label: mode === 'web' ? browserLabelOf(detected) + ' · 网页版' : browserLabelOf(detected),
      browser: detected,
      version: browserVersionOf(userAgent),
      platform: String(
        (navigator as unknown as { userAgentData?: { platform?: string } })?.userAgentData?.platform || navigator.platform || '',
      ),
      kind: mode,
      extensionVersion,
    }
  }

  function publish(next?: Partial<AiBridgeState>) {
    state = { ...(state || emptyState()), ...(next || {}) }
    try {
      options.onState(JSON.parse(JSON.stringify(state)))
    } catch {
      /* 页面关闭或后台重建时不阻断连接循环。 */
    }
  }

  function emptyState(): AiBridgeState {
    return {
      enabled: false,
      showIndicator: true,
      guideSeen: false,
      status: 'disabled',
      port: AI_BRIDGE_DEFAULT_PORT,
      paired: false,
      browser: browserInfo(),
      browsers: [],
    }
  }

  function setStatus(status: AiBridgeState['status'], extra: Partial<AiBridgeState> = {}) {
    // 浏览器通道就绪不等于 AI 已接入；只有完整身份才进入已连接/操作态。
    const clients = browsers.find((item) => item.id === settings?.browserId)?.clients || []
    const channelReady = status === 'connected' || status === 'active' || status === 'awaiting-client'
    if (channelReady) status = clients.length ? (status === 'active' ? 'active' : 'connected') : 'awaiting-client'
    publish({
      status,
      enabled: !!settings?.enabled,
      showIndicator: settings?.showIndicator !== false,
      guideSeen: !!settings?.guideSeen,
      port: settings?.port || AI_BRIDGE_DEFAULT_PORT,
      paired: !!settings?.token,
      browser: browserInfo(),
      browsers,
      // 连接身份只取当前宿主所属浏览器，断开后不能继续显示历史客户端。
      clients: channelReady ? clients : [],
      // 展示时长从当前 AI 会话登记开始计算；等待上报或断开时不显示已连接时长。
      sessionStartedAt: channelReady && clients.length ? Math.min(...clients.map((client) => client.connectedAt || sessionStartedAt)) : 0,
      lastActivity,
      ...extra,
    })
  }

  async function loadSettings(): Promise<AiBridgeSettings> {
    let stored: Partial<AiBridgeSettings> | undefined
    try {
      stored = await readStore<Partial<AiBridgeSettings>>(AI_BRIDGE_STORAGE_KEY)
    } catch {
      /* 存储不可用时使用内存默认值，仍允许本次会话连接。 */
    }
    const defaults = defaultAiBridgeSettings(stored?.browserId || randomId())
    const merged: AiBridgeSettings = { ...defaults, ...(stored || {}) }
    try {
      merged.port = normalizeBridgePort(merged.port)
    } catch {
      merged.port = AI_BRIDGE_DEFAULT_PORT
    }
    if (!merged.browserId) merged.browserId = randomId()
    if (typeof merged.token !== 'string') merged.token = ''
    if (typeof merged.bridgeId !== 'string') merged.bridgeId = ''
    if (typeof merged.rejectedRequestId !== 'string') merged.rejectedRequestId = ''
    // 旧版本只记录一个 rejectedRequestId，升级时并入列表，避免重复弹窗。
    const legacyRejected = merged.rejectedRequestId ? [merged.rejectedRequestId] : []
    merged.rejectedRequestIds = Array.isArray(merged.rejectedRequestIds)
      ? merged.rejectedRequestIds.filter((id) => typeof id === 'string' && id).slice(-20)
      : legacyRejected
    if (merged.rejectedRequestId && !merged.rejectedRequestIds.includes(merged.rejectedRequestId))
      merged.rejectedRequestIds.push(merged.rejectedRequestId)
    // 旧数据没有信任名单时初始化为空，字段异常的记录直接丢弃。
    merged.trustedClients = normalizeTrustedClients(merged.trustedClients)
    if (typeof merged.resetPending !== 'boolean') merged.resetPending = false
    settings = merged
    if (!stored?.browserId) await saveSettings(merged)
    deps.browser = browserInfo()
    return merged
  }

  async function saveSettings(next = settings) {
    if (!next) return
    settings = next
    try {
      await writeStore(AI_BRIDGE_STORAGE_KEY, next)
    } catch {
      /* 存储失败不丢弃本次运行状态；设置页会再次尝试。 */
    }
  }

  interface PairResult {
    token: string
    bridgeId: string
  }

  /** 构造带 HTTP 状态码的配对错误，便于区分申请失效与网络失败。 */
  function pairingError(message: string, status = 0) {
    const error = Error(message) as Error & { status?: number }
    error.status = status
    return error
  }

  /** 提交一次配对确认；撤销配对、停止或切换端口后丢弃迟到的成功响应。 */
  async function postPair(snapshot: AiBridgeHello, requestId: string): Promise<PairResult> {
    if (!fetchImpl) throw pairingError('当前环境不支持本机网络请求')
    const gen = generation
    const revoke = revokeEpoch
    const response = await fetchImpl('http://127.0.0.1:' + snapshot.port + '/xtab-ai/pair', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairId: snapshot.pairId, browser: browserInfo(), requestId }),
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    })
    const data = await response.json().catch(() => ({}))
    if (gen !== generation || revoke !== revokeEpoch || !running || !settings?.enabled) {
      throw pairingError('连接状态已变化，本次配对结果已忽略')
    }
    if (!response.ok || typeof data.token !== 'string' || !data.token) {
      throw pairingError(data.error || '配对失败，请重新启动 AI 桥接', response.status)
    }
    return { token: data.token, bridgeId: data.bridgeId || snapshot.bridgeId }
  }

  /** 配对成功后保存令牌、消费本次申请；remember 为真时把客户端写入本地信任名单。 */
  async function applyPairSuccess(snapshot: AiBridgeHello, request: AiPairingRequest, result: PairResult, remember: boolean) {
    if (!settings) return
    const gen = generation
    const revoke = revokeEpoch
    // 已认证通道存活时只消费申请，不重建现有连接。
    const channelAlive = socketAuthenticated || !!httpTask
    settings.token = result.token
    settings.bridgeId = result.bridgeId
    settings.rejectedRequestId = ''
    settings.rejectedRequestIds = settings.rejectedRequestIds.filter((id) => id !== request.requestId)
    settings.resetPending = false
    settings.pairedLabel = browserInfo().label
    if (remember) settings.trustedClients = rememberTrustedClient(settings.trustedClients, request.client.name, request.client.model)
    await saveSettings()
    if (gen !== generation || revoke !== revokeEpoch || !running || !settings?.enabled) return
    autoPairAttempts.delete(request.requestId)
    // 只消费本次申请；队列里其他客户端的申请继续处理。
    if (hello && hello.bridgeId === snapshot.bridgeId) hello = withoutPairingRequest(hello, request.requestId)
    const nextHello = hello || snapshot
    scheduleTrustedPairings(nextHello)
    if (channelAlive) {
      publish({ bridge: bridgeInfo(nextHello) })
      return
    }
    transport = 'websocket'
    setStatus('waiting', { bridge: bridgeInfo(nextHello) })
    connectSocket(nextHello)
  }

  /** 自动确认失败后刷新对外状态：没有可用通道时重新展示未信任申请等待用户确认。 */
  function syncPairingView() {
    if (!hello) return
    const bridge = bridgeInfo(hello)
    if (settings?.token && settings.bridgeId === hello.bridgeId) publish({ bridge })
    else setStatus(bridge.pairingRequest ? 'pairing' : 'waiting', { bridge })
  }

  /** 自动确认一条已信任客户端的申请；最多自动尝试两次，仍失败时交回用户手动确认。 */
  async function autoPairRequest(snapshot: AiBridgeHello, request: AiPairingRequest) {
    const requestId = request.requestId
    const gen = generation
    const revoke = revokeEpoch
    autoPairing.add(requestId)
    autoPairAttempts.set(requestId, (autoPairAttempts.get(requestId) || 0) + 1)
    if (autoPairAttempts.size > 128) autoPairAttempts.delete(autoPairAttempts.keys().next().value as string)
    try {
      const result = await postPair(snapshot, requestId)
      await applyPairSuccess(snapshot, request, result, false)
    } catch {
      // 用户撤销、停止或切换连接后不再重试，也不把旧申请重新弹回。
      if (revoke !== revokeEpoch || gen !== generation || !running || !settings?.enabled) return
      autoPairing.delete(requestId)
      if ((autoPairAttempts.get(requestId) || 0) < 2) {
        // 申请可能已被替换或桥接短暂重启，刷新快照后再自动确认一次。
        wake()
        return
      }
      // 两次自动确认仍失败时保留在队列里，由用户手动确认或拒绝。
      syncPairingView()
      wake()
    } finally {
      autoPairing.delete(requestId)
    }
  }

  /** 检查申请队列：同名客户端已在信任名单中时直接自动确认，不弹窗。 */
  function scheduleTrustedPairings(value: AiBridgeHello) {
    if (!fetchImpl || !settings?.enabled || !running) return
    const rejected = new Set(settings.rejectedRequestIds || [])
    for (const request of pairingRequestsOf(value).slice(0, 16)) {
      const requestId = request.requestId
      if (rejected.has(requestId) || autoPairing.has(requestId)) continue
      if (!isTrustedClient(settings.trustedClients, request.client.name)) continue
      if ((autoPairAttempts.get(requestId) || 0) >= 2) continue
      void autoPairRequest(value, request)
    }
  }

  /** 记住最后执行的命令序号，MV3 回收后不会重复执行同一条命令。 */
  async function loadLastCommand() {
    try {
      const value = await readStore<{ seq?: number }>(COMMAND_STORAGE_KEY)
      lastCommandSeq = Number.isSafeInteger(value?.seq) ? Number(value?.seq) : 0
    } catch {
      lastCommandSeq = 0
    }
  }

  function persistLastCommand() {
    if (lastCommandTask) return lastCommandTask
    lastCommandTask = writeStore(COMMAND_STORAGE_KEY, { seq: lastCommandSeq })
      .catch(() => undefined)
      .finally(() => {
        lastCommandTask = undefined
      })
    return lastCommandTask
  }

  function stopSocket() {
    commandEpoch++
    toolsReset = Promise.allSettled([toolsReset, options.browserTools?.reset()]).then(() => undefined)
    clearInterval(pingTimer)
    pingTimer = undefined
    clearTimeout(idleTimer)
    idleTimer = undefined
    socketAuthenticated = false
    sessionStartedAt = 0
    lastActivity = 0
    browsers = []
    const current = socket
    socket = undefined
    if (current) {
      current.onopen = current.onmessage = current.onclose = current.onerror = null
      try {
        current.close()
      } catch {
        /* 已断开。 */
      }
    }
  }

  function idleLater() {
    clearTimeout(idleTimer)
    idleTimer = setTimeout(() => {
      // 迟到的命令完成只能结束操作态，不能把已断线或待配对状态恢复成已连接。
      if (settings?.enabled && (state?.status === 'active' || state?.status === 'connected')) setStatus('connected')
    }, 6000)
  }

  function sendSocket(value: unknown) {
    if (socket && socket.readyState === 1) {
      try {
        socket.send(JSON.stringify(value))
        return true
      } catch {
        return false
      }
    }
    return false
  }

  function sendResult(command: any, ok: boolean, value?: unknown, error?: string) {
    const result = {
      type: 'result',
      id: String(command.id || ''),
      commandSeq: Number(command.seq || 0),
      ok,
      ...(ok ? { value } : { error: error || '命令执行失败' }),
    }
    results.set(result.commandSeq, result)
    if (results.size > 512) results.delete(results.keys().next().value as number)
    if (transport === 'websocket') sendSocket(result)
    else queueClientEvent(result)
  }

  /** 同一命令序号只执行一次；断线重连时直接复用缓存结果。 */
  function executeCommand(command: any) {
    if (!running || !settings?.enabled || !settings.token) return
    const acceptedEpoch = commandEpoch
    const seq = Number(command.seq || 0)
    if (!Number.isSafeInteger(seq) || seq < 1 || typeof command.id !== 'string' || typeof command.method !== 'string') return
    if (results.has(seq)) {
      const cached = { ...results.get(seq), id: String(command.id || '') }
      if (transport === 'websocket') sendSocket(cached)
      else queueClientEvent(cached)
      return
    }
    if (seq <= lastCommandSeq) {
      sendResult(command, false, undefined, '命令序号已使用')
      return
    }
    lastCommandSeq = seq
    void persistLastCommand()
    setStatus('active', { lastActivity: Date.now() })
    lastActivity = Date.now()
    // 页面脚本可能等待 Fetch.continueRequest/Debugger.resume，调试通道不能排在它后面。
    // 桌面业务写入仍使用原串行队列；浏览器有依赖的调用由客户端等 result 后再提交。
    const independent = (AI_BROWSER_COMMANDS as readonly string[]).includes(command.method)
    const task = (independent ? Promise.resolve() : commandQueue)
      .then(async () => {
        try {
          await toolsReset
          if (acceptedEpoch !== commandEpoch || !running || !settings?.enabled || !settings.token)
            throw Error('AI 连接已断开，排队命令已取消')
          const value = await handleAiCommand(
            deps,
            command.method,
            command.params && typeof command.params === 'object' ? command.params : {},
          )
          sendResult(command, true, value)
        } catch (error) {
          sendResult(command, false, undefined, String((error as Error)?.message || error))
        }
        if (acceptedEpoch === commandEpoch && running && settings?.enabled && settings.token) idleLater()
      })
      .catch(() => undefined)
    if (!independent) commandQueue = task
  }

  function acceptBrowsers(list: unknown) {
    if (!Array.isArray(list)) return
    browsers = list
      .filter((item) => item && typeof item === 'object' && typeof item.id === 'string')
      .map((item) => ({
        id: item.id,
        label: String(item.label || '浏览器'),
        browser: String(item.browser || ''),
        version: String(item.version || ''),
        platform: String(item.platform || ''),
        kind: item.kind === 'web' ? 'web' : 'extension',
        extensionVersion: String(item.extensionVersion || ''),
        connectedAt: Number(item.connectedAt || 0),
        lastSeen: Number(item.lastSeen || 0),
        activeAt: Number(item.activeAt || 0),
        transport: item.transport === 'http' ? 'http' : 'websocket',
        // 身份必须完整且符合桥接字段限制；不完整的广播不能产生已连接状态。
        clients: (Array.isArray(item.clients) ? item.clients : [])
          .filter(
            (client: any) =>
              client &&
              [
                ['id', 128],
                ['name', 80],
                ['model', 160],
              ].every(([key, limit]) => {
                const value = client[key]
                return typeof value === 'string' && value.trim() && value.length <= Number(limit) && !/[\u0000-\u001f\u007f]/.test(value)
              }),
          )
          .slice(0, 16)
          .map((client: any) => ({
            id: client.id.slice(0, 128),
            name: client.name.slice(0, 80),
            model: typeof client.model === 'string' ? client.model.slice(0, 160) : '',
            connectedAt: Number(client.connectedAt || 0),
            lastSeen: Number(client.lastSeen || 0),
          })),
        // 操作声明由客户端自报，只用于显示与其他 AI 的冲突提示，不参与授权。
        intents: (Array.isArray(item.intents) ? item.intents : [])
          .filter((intent: any) => {
            const kind = intent?.kind
            const fields = [
              ['target', 200],
              ['summary', 300],
            ]
            return (
              intent &&
              ['widget', 'desktop', 'page', 'other'].includes(kind) &&
              intent.client &&
              typeof intent.client.id === 'string' &&
              !!intent.client.id &&
              fields.every(([key, limit]) => {
                const value = intent[key]
                return value === undefined || value === null || (typeof value === 'string' && value.length <= Number(limit) && !/[\u0000-\u001f\u007f]/.test(value))
              })
            )
          })
          .slice(0, 32)
          .map((intent: any) => ({
            id: typeof intent.id === 'string' ? intent.id.slice(0, 128) : undefined,
            clientId: intent.client.id.slice(0, 128),
            clientName: typeof intent.client.name === 'string' ? intent.client.name.slice(0, 80) : '',
            kind: intent.kind,
            target: typeof intent.target === 'string' ? intent.target.slice(0, 200) : '',
            summary: typeof intent.summary === 'string' ? intent.summary.slice(0, 300) : '',
            auto: intent.auto === true,
            updatedAt: Number(intent.updatedAt || 0),
          })),
      }))
    setStatus(state?.status || 'waiting')
  }

  function connectSocket(currentHello: AiBridgeHello) {
    if (!WebSocketImpl) {
      transport = 'http'
      return false
    }
    if (socket && (socket.readyState === 0 || socket.readyState === 1)) return true
    const url = 'ws://127.0.0.1:' + currentHello.port + '/xtab-ai/socket'
    let next: WebSocket
    try {
      next = new WebSocketImpl(url)
    } catch {
      transport = 'http'
      return false
    }
    socket = next
    transport = 'websocket'
    socketAuthenticated = false
    next.onopen = () => {
      if (socket !== next || !settings) return
      sendSocket({ type: 'auth', token: settings.token, browser: browserInfo(), session, lastCommand: lastCommandSeq })
    }
    next.onmessage = (event: MessageEvent) => {
      if (socket !== next) return
      let data: any
      try {
        data = JSON.parse(String(event.data || ''))
      } catch {
        return
      }
      if (data?.type === 'ready') {
        socketAuthenticated = true
        sessionStartedAt = Date.now()
        lastActivity = Date.now()
        clearInterval(pingTimer)
        pingTimer = setInterval(() => {
          if (socket === next && next.readyState === 1) sendSocket({ type: 'ping' })
        }, 15000)
        setStatus('connected')
        return
      }
      if (data?.type === 'pairRequired') {
        settings!.token = ''
        settings!.bridgeId = ''
        settings!.pairedLabel = ''
        void saveSettings()
        // 桥接已不再认可旧令牌；需要 AI 重新申请连接，不能自动恢复成待配对弹窗。
        setStatus('waiting', {
          bridge: bridgeInfo(currentHello),
        })
        stopSocket()
        return
      }
      if (data?.type === 'commands') {
        if (!socketAuthenticated) return
        for (const command of Array.isArray(data.commands) ? data.commands : []) executeCommand(command)
        return
      }
      if (data?.type === 'browsers') {
        acceptBrowsers(data.browsers)
        // 已连接时也要看到其他 AI 客户端的配对申请与操作声明，不能只在发现循环里读取。
        if (Array.isArray(data.pairingRequests)) {
          const base = hello || currentHello
          hello = { ...base, pairingRequests: data.pairingRequests, pairingRequest: data.pairingRequests[0] || null }
          scheduleTrustedPairings(hello)
          publish({ bridge: bridgeInfo(hello) })
        }
        return
      }
    }
    next.onclose = () => {
      if (socket === next) {
        if (mode === 'web' && !socketAuthenticated) transport = 'http'
        stopSocket()
        if (settings?.enabled) setStatus('waiting')
        wake()
      }
    }
    next.onerror = () => {
      if (socket === next) {
        if (mode === 'web' && !socketAuthenticated) transport = 'http'
        stopSocket()
        if (settings?.enabled) setStatus('waiting')
        wake()
      }
    }
    return true
  }

  function queueClientEvent(event: any) {
    clientEvents.push({ ...event, seq: ++clientEventSeq, session, time: Date.now() })
    if (clientEvents.length > 512) clientEvents.shift()
  }

  async function httpExchange(currentHello: AiBridgeHello, signal: AbortSignal) {
    // 撤销配对、切换连接或停止后，在途响应不得写回旧身份和连接状态。
    const acceptedEpoch = commandEpoch
    const currentRequest = () => running && acceptedEpoch === commandEpoch && settings?.enabled && !!settings.token
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (settings?.token) headers.Authorization = 'Bearer ' + settings.token
    const response = await fetchImpl!('http://127.0.0.1:' + currentHello.port + '/xtab-ai/exchange', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        browser: browserInfo(),
        session,
        events: clientEvents.filter((event) => event.seq > clientAck),
        lastCommand: lastCommandSeq,
      }),
      signal,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    })
    if (!currentRequest()) return
    if (response.status === 401) {
      stopSocket()
      settings!.token = ''
      settings!.bridgeId = ''
      settings!.pairedLabel = ''
      await saveSettings()
      transport = 'websocket'
      // 凭据失效后等待 AI 重新申请连接，不直接弹出配对对话框。
      setStatus('waiting', {
        bridge: bridgeInfo(currentHello),
      })
      return
    }
    if (!response.ok) throw Error('本机桥接 HTTP ' + response.status)
    const data = await response.json()
    if (!currentRequest()) return
    if (typeof data.ack === 'number' && data.ack >= clientAck) {
      clientAck = data.ack
      clientEvents = clientEvents.filter((event) => event.seq > clientAck)
    }
    transport = 'http'
    sessionStartedAt = sessionStartedAt || Date.now()
    lastActivity = Date.now()
    // 先应用本次身份快照，避免短暂发布已过期身份；缺失快照按无客户端处理。
    acceptBrowsers(Array.isArray(data.browsers) ? data.browsers : [])
    if (Array.isArray(data.pairingRequests)) {
      const base = hello && hello.bridgeId === currentHello.bridgeId ? hello : currentHello
      hello = { ...base, pairingRequests: data.pairingRequests, pairingRequest: data.pairingRequests[0] || null }
      scheduleTrustedPairings(hello)
      publish({ bridge: bridgeInfo(hello) })
    }
    setStatus('connected')
    for (const command of Array.isArray(data.commands) ? data.commands : []) executeCommand(command)
  }

  async function httpLoop(currentHello: AiBridgeHello, gen: number) {
    if (httpTask) return httpTask
    const acceptedEpoch = commandEpoch
    httpTask = (async () => {
      while (
        running &&
        gen === generation &&
        acceptedEpoch === commandEpoch &&
        settings?.enabled &&
        settings.token &&
        transport === 'http'
      ) {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 20000)
        try {
          await httpExchange(currentHello, controller.signal)
        } catch (error) {
          if (gen !== generation || acceptedEpoch !== commandEpoch || !settings?.enabled) break
          // HTTP 失联立即丢弃身份快照及空闲计时，避免旧会话名称重新出现。
          clearTimeout(idleTimer)
          idleTimer = undefined
          browsers = []
          sessionStartedAt = 0
          setStatus('waiting', { error: String((error as Error)?.message || error) })
          // 交给发现循环按退避节奏探测，避免桥接退出后每 3 秒重复 POST。
          wake()
          break
        } finally {
          clearTimeout(timer)
        }
      }
    })().finally(() => {
      httpTask = undefined
    })
    return httpTask
  }

  /** 网页版在独立 Worker 里请求 hello；创建 Worker 失败时返回 undefined 交给普通 fetch 兜底。 */
  function createHelloWorker(): Worker | undefined {
    if (!WorkerImpl) return undefined
    try {
      if (!helloWorkerUrl) helloWorkerUrl = URL.createObjectURL(new Blob([HELLO_WORKER_SOURCE], { type: 'text/javascript' }))
      return new WorkerImpl(helloWorkerUrl)
    } catch {
      return undefined
    }
  }

  /** 探测本机桥接：网页版优先走 Worker，避免未启动桥接时每次重试都在主页面控制台产生 ERR_CONNECTION_REFUSED。 */
  async function probeHello(port: number): Promise<AiBridgeHello> {
    const url = 'http://127.0.0.1:' + port + '/xtab-ai/hello?browserId=' + encodeURIComponent(settings?.browserId || '')
    const worker = createHelloWorker()
    if (worker) {
      const result = await new Promise<{ ok?: boolean; status?: number; data?: unknown; error?: string }>((resolve) => {
        let settled = false
        const finish = (value: { ok?: boolean; status?: number; data?: unknown; error?: string }) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          try {
            worker.terminate()
          } catch {
            /* Worker 已结束 */
          }
          resolve(value)
        }
        const timer = setTimeout(() => finish({ ok: false, error: '本机桥接探测超时' }), 3000)
        worker.onmessage = (event: MessageEvent) =>
          finish(
            event.data && typeof event.data === 'object'
              ? (event.data as { ok?: boolean; status?: number; data?: unknown; error?: string })
              : { ok: false },
          )
        worker.onerror = () => finish({ ok: false, error: '本机桥接探测失败' })
        worker.postMessage({ url, timeout: 2500 })
      })
      if (!result.ok) throw Error(result.status ? '本机端口返回 HTTP ' + result.status : result.error || '本机桥接未启动')
      return result.data as AiBridgeHello
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 2500)
    try {
      const response = await fetchImpl!(url, {
        signal: controller.signal,
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
      })
      if (!response.ok) throw Error('本机端口返回 HTTP ' + response.status)
      return (await response.json()) as AiBridgeHello
    } finally {
      clearTimeout(timer)
    }
  }

  /** 通知桥接清除残留配对和占用；旧版桥接没有该接口时保留待办，更新后自动重试。 */
  async function flushReset(currentHello: AiBridgeHello): Promise<'done' | 'pending' | 'outdated'> {
    if (!settings?.resetPending) return 'done'
    if (!fetchImpl) return 'pending'
    let response: Response
    try {
      response = await fetchImpl('http://127.0.0.1:' + currentHello.port + '/xtab-ai/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pairId: currentHello.pairId, browser: browserInfo() }),
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout?.(3000),
      })
    } catch {
      return 'pending'
    }
    // 旧版桥接没有重置接口，提示更新后由发现循环继续补发。
    if (response.status === 404) return 'outdated'
    if (!response.ok) return 'pending'
    const data = await response.json().catch(() => ({}))
    if (!data?.reset) return 'pending'
    settings.resetPending = false
    // 桥接已清空申请，不能再拿重置前的 hello 快照弹配对。
    currentHello.pairingRequest = null
    currentHello.pairingRequests = []
    hello = currentHello
    await saveSettings()
    return 'done'
  }

  async function discover(gen: number) {
    if (!fetchImpl) throw Error('当前环境不支持本机网络请求')
    if (!settings?.enabled) {
      setStatus('disabled')
      return
    }
    const currentHello = await probeHello(settings.port)
    if (currentHello?.protocol !== AI_BRIDGE_PROTOCOL) throw Error('本机端口上的服务不是当前版本的 xTab AI 桥接')
    hello = currentHello
    // 桥接恢复后补发用户之前的重置请求，清除上次运行留下的配对与占用。
    if (settings.resetPending) await flushReset(currentHello)
    // 已信任客户端的申请直接自动确认，页面只看到未信任或自动确认失败的申请。
    scheduleTrustedPairings(currentHello)
    if (settings.token && settings.bridgeId === currentHello.bridgeId) {
      // 已配对后仍要刷新待确认队列：其他 AI 客户端可能随时申请连接。
      publish({ bridge: bridgeInfo(currentHello) })
      if (transport === 'http') {
        void httpLoop(currentHello, gen)
        return
      }
      const connected = connectSocket(currentHello)
      if (!connected && mode === 'web') {
        transport = 'http'
        void httpLoop(currentHello, gen)
      } else if (!connected) {
        throw Error('浏览器不支持 WebSocket，无法连接本机 AI 桥接')
      }
      return
    }
    const bridge = bridgeInfo(currentHello)
    // 只有 AI 显式申请连接才弹窗；bridgeInfo 已过滤用户拒绝过的申请。
    if (bridge.pairingRequest) {
      setStatus('pairing', { bridge })
      return
    }
    setStatus('waiting', { bridge })
  }

  async function loop(gen: number) {
    while (running && gen === generation) {
      if (!settings) await loadSettings()
      if (!settings?.enabled) {
        setStatus('disabled')
        await sleep(1000)
        continue
      }
      try {
        await discover(gen)
        discoveryFailures = 0
      } catch (error) {
        if (gen !== generation) return
        const message = String((error as Error)?.message || error)
        discoveryFailures = Math.min(discoveryFailures + 1, 6)
        // 已认证通道仍存活时，单次探测失败不改变连接状态，避免在等待与已连接之间闪烁；
        // 通道真正断开时 socket/http 回调会切回等待。
        if (!socketAuthenticated && !httpTask) {
          // 本机服务未启动是最常见状态，不把它当作错误弹窗；只有协议不匹配才标红。
          setStatus(/不是当前版本|不支持|HTTP 4|HTTP 5/.test(message) ? 'error' : 'waiting', { error: message })
        }
      }
      // 隐藏页不抢网络；恢复可见时 visibilitychange 会立即唤醒本轮等待。
      await sleep(pageHidden() ? Math.max(probeDelay(), 60000) : probeDelay())
    }
  }

  async function start() {
    if (running) return
    running = true
    generation++
    discoveryFailures = 0
    wake()
    if (typeof document !== 'undefined' && !visibilityBound) {
      document.addEventListener('visibilitychange', onVisibility)
      visibilityBound = true
    }
    settings = await loadSettings()
    await loadLastCommand()
    session = randomId()
    if (!settings.enabled) {
      setStatus('disabled')
      running = false
      return
    }
    setStatus('waiting')
    // 常连循环在后台运行，start() 只负责完成初始化，不能等待永不结束的 loop。
    loopTask = loop(generation).catch(() => undefined)
  }

  function stop() {
    running = false
    generation++
    stopSocket()
    if (helloWorkerUrl) {
      try {
        URL.revokeObjectURL(helloWorkerUrl)
      } catch {
        /* 已释放或环境不支持 */
      }
      helloWorkerUrl = undefined
    }
    if (visibilityBound && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibility)
      visibilityBound = false
    }
    wake()
    loopTask = undefined
    setStatus(settings?.enabled ? 'waiting' : 'disabled')
  }

  async function pair(confirmation?: AiPairingConfirmation) {
    if (!settings) settings = await loadSettings()
    if (!hello) {
      await start()
      wake()
      await wait(1500)
    }
    if (!hello) throw Error('还没有发现本机 AI 桥接，请确认 AI 已启动桥接服务')
    if (!fetchImpl) throw Error('当前环境不支持本机网络请求')
    const bridge = bridgeInfo(hello)
    const request = bridge.pairingRequest
    if (!request) throw Error('AI 还没有申请连接，请先在 AI 客户端重新申请')
    // 后台可能先于页面收到新的申请；只允许提交用户点击时看到的完整快照。
    if (
      !confirmation ||
      confirmation.browserId !== settings.browserId ||
      confirmation.bridgeId !== hello.bridgeId ||
      confirmation.pairId !== hello.pairId ||
      confirmation.requestId !== request.requestId
    ) {
      wake()
      throw Error('连接申请已变化，请查看客户端和模型后重新确认')
    }
    const snapshot = hello
    let result: PairResult
    try {
      result = await postPair(snapshot, request.requestId)
    } catch (error) {
      // 申请在确认前变化时立即刷新弹窗，不能静默接受新的客户端或模型。
      wake()
      throw error
    }
    // 用户手动允许并配对成功后记住客户端名称，下次同名申请直接自动确认。
    await applyPairSuccess(snapshot, request, result, true)
  }

  async function rejectPairing() {
    if (!settings) settings = await loadSettings()
    const bridge = hello ? bridgeInfo(hello) : null
    const request = bridge?.pairingRequest || null
    if (!hello || !request) {
      if (!settings.token) setStatus('waiting')
      return
    }
    // 先记录本次申请，避免拒绝通知在途时重复弹窗；AI 重新申请会产生新 ID。
    settings.rejectedRequestId = request.requestId
    settings.rejectedRequestIds = [...settings.rejectedRequestIds.filter((id) => id !== request.requestId), request.requestId].slice(-20)
    // 用户显式拒绝时同时移除同名信任记录，避免该客户端后续申请继续自动确认。
    if (isTrustedClient(settings.trustedClients, request.client.name)) {
      const name = request.client.name.trim()
      settings.trustedClients = settings.trustedClients.filter((item) => item.name !== name)
    }
    await saveSettings()
    // 通知桥接与 AI 本次申请已被拒绝；网络失败时本地拒绝仍然生效。
    if (fetchImpl) {
      try {
        await fetchImpl('http://127.0.0.1:' + hello.port + '/xtab-ai/pairing/reject', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pairId: hello.pairId, browser: browserInfo(), requestId: request.requestId }),
          cache: 'no-store',
          credentials: 'omit',
          redirect: 'error',
          referrerPolicy: 'no-referrer',
          signal: AbortSignal.timeout?.(1500),
        })
      } catch {
        /* 桥接已退出时本地拒绝仍然生效。 */
      }
    }
    // 只移除本次申请；已连接时其他客户端申请仍按队列展示，不打断当前连接。
    hello = withoutPairingRequest(hello, request.requestId)
    scheduleTrustedPairings(hello)
    if (settings.token && settings.bridgeId === hello.bridgeId) publish({ bridge: bridgeInfo(hello) })
    else setStatus('waiting', { bridge: bridgeInfo(hello) })
  }

  async function unpair() {
    if (!settings) settings = await loadSettings()
    const previousToken = settings.token
    // 用户主动撤销配对时作废在途自动确认，并清空所有已保存的信任记录。
    revokeEpoch++
    autoPairAttempts.clear()
    // 先取消本地排队操作和调试，再等待网络撤销，避免请求期间继续执行。
    stopSocket()
    settings.token = ''
    settings.bridgeId = ''
    settings.pairedLabel = ''
    settings.rejectedRequestId = ''
    settings.rejectedRequestIds = []
    settings.trustedClients = []
    setStatus(settings.enabled ? 'waiting' : 'disabled')
    await saveSettings()
    // 使用旧令牌通知桥接端撤销；桥接会推送“插件主动断开”事件并清理本次连接申请。
    let notified = !previousToken
    if (previousToken && fetchImpl) {
      try {
        const response = await fetchImpl('http://127.0.0.1:' + (hello?.port || settings.port) + '/xtab-ai/unpair', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + previousToken },
          body: JSON.stringify({ browser: browserInfo() }),
          cache: 'no-store',
          credentials: 'omit',
          redirect: 'error',
          referrerPolicy: 'no-referrer',
          signal: AbortSignal.timeout?.(1500),
        })
        notified = !!response?.ok
      } catch {
        /* 桥接已退出时无法通知，保留待重置标记。 */
      }
    }
    // 桥接没收到撤销时令牌仍可能留在状态文件里；下次发现桥接后补发重置，避免挡住新的 AI。
    if (!notified) settings.resetPending = true
    settings.token = ''
    settings.bridgeId = ''
    settings.pairedLabel = ''
    settings.trustedClients = []
    await saveSettings()
    stopSocket()
    // 断开后不弹配对；AI 必须重新申请连接才会再次出现允许对话框。
    setStatus(
      settings.enabled ? 'waiting' : 'disabled',
      hello ? { bridge: { ...bridgeInfo(hello), pairingRequest: null, pairingRequests: [] } } : {},
    )
  }

  /** 用户主动重置：清空本机配对，并通知桥接释放残留配对与占用，让新的 AI 可以重新申请。 */
  async function resetConnection(): Promise<{ reset: boolean; outdated: boolean }> {
    if (!settings) settings = await loadSettings()
    if (!settings.enabled) return { reset: false, outdated: false }
    // 重置连接同样作废在途自动确认，并清空信任记录，之后需要重新允许 AI 连接。
    revokeEpoch++
    autoPairAttempts.clear()
    // 无论桥接是否可达都先清空本机配对；不可达时保留标记，发现桥接后补发。
    settings.resetPending = true
    settings.token = ''
    settings.bridgeId = ''
    settings.pairedLabel = ''
    settings.rejectedRequestId = ''
    settings.rejectedRequestIds = []
    settings.trustedClients = []
    stopSocket()
    await saveSettings()
    setStatus('waiting')
    wake()
    const current = await probeHello(settings.port).catch(() => undefined)
    if (!current || current.protocol !== AI_BRIDGE_PROTOCOL) return { reset: false, outdated: false }
    hello = current
    const result = await flushReset(current)
    return { reset: result === 'done', outdated: result === 'outdated' }
  }

  type SettingsPatch = Partial<Pick<AiBridgeSettings, 'enabled' | 'showIndicator' | 'guideSeen' | 'port'>>

  async function updateSettings(patch: SettingsPatch) {
    if (!settings) settings = await loadSettings()
    const next = { ...settings }
    if (typeof patch.enabled === 'boolean') next.enabled = patch.enabled
    if (typeof patch.showIndicator === 'boolean') next.showIndicator = patch.showIndicator
    if (typeof patch.guideSeen === 'boolean') next.guideSeen = patch.guideSeen
    if (patch.port !== undefined) next.port = normalizeBridgePort(patch.port)
    const portChanged = next.port !== settings.port
    const wasEnabled = settings.enabled
    // 重新开启总开关视为用户重新授权，清除对上一次连接申请的拒绝记录。
    if (next.enabled && !wasEnabled) {
      next.rejectedRequestId = ''
      next.rejectedRequestIds = []
    }
    await saveSettings(next)
    deps.browser = browserInfo()
    // 只切换显示开关时保持现有连接状态，不能把已连接误报成等待。
    const nextStatus = !next.enabled ? 'disabled' : portChanged || !wasEnabled ? 'waiting' : state?.status || 'waiting'
    setStatus(nextStatus)
    if (portChanged) {
      running = false
      generation++
      stopSocket()
      hello = undefined
      transport = 'websocket'
      if (next.enabled) {
        running = false
        void start()
      }
    } else if (next.enabled && !wasEnabled) {
      void start()
    } else if (!next.enabled && wasEnabled) {
      stop()
    }
  }

  async function getSettings(): Promise<AiBridgePublicSettings> {
    if (!settings) settings = await loadSettings()
    return publicSettings(settings)
  }

  function getState(): AiBridgeState {
    return JSON.parse(JSON.stringify(state || emptyState()))
  }

  async function ensureStarted() {
    if (!settings) settings = await loadSettings()
    if (settings.enabled && !running) await start()
  }

  return {
    start,
    stop,
    wake,
    getSettings,
    getState,
    updateSettings,
    pair,
    rejectPairing,
    unpair,
    resetConnection,
    ensureStarted,
    browserInfo,
  }
}

export type AiBridgeClient = ReturnType<typeof createAiBridgeClient>
