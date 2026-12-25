/** xTab AI 桥接的公开协议常量与前端共用类型。 */
export const AI_BRIDGE_PROTOCOL = 'xtab-ai/1'
export const AI_BRIDGE_DEFAULT_PORT = 17333
export const AI_BRIDGE_STORAGE_KEY = 'aiBridge'
/** 单次命令体上限；组件包总大小（源码与内置资源合计）不超过 20 MB。 */
export const AI_BRIDGE_MAX_BODY = 32 * 1024 * 1024

export type AiBridgeMode = 'extension' | 'web'
export type AiBridgeStatus = 'disabled' | 'waiting' | 'pairing' | 'awaiting-client' | 'connected' | 'active' | 'error'

/** 浏览器身份只用于本机展示和 AI 选择目标，不参与鉴权。 */
export interface AiBrowserInfo {
  id: string
  label: string
  browser: string
  version: string
  platform: string
  kind: AiBridgeMode
  extensionVersion: string
}

export interface AiBridgeSettings {
  enabled: boolean
  showIndicator: boolean
  guideSeen: boolean
  port: number
  browserId: string
  token: string
  bridgeId: string
  /** 用户已拒绝的连接申请 ID；AI 重新申请会生成新 ID 并再次弹窗。 */
  rejectedRequestId: string
  /** 多客户端逐个确认时，记录所有已拒绝的申请 ID，避免离线拒绝通知失败后重复弹窗。 */
  rejectedRequestIds: string[]
  /** 首次允许连接成功后的 AI 客户端名单；同名客户端后续申请自动确认。 */
  trustedClients: AiTrustedClient[]
  /** 桥接暂时不可达时记下的重置意图；下次发现桥接后补发 /reset。 */
  resetPending: boolean
  pairedLabel: string
}

/** 已允许过的 AI 客户端；按客户端名称匹配，模型仅记录展示。 */
export interface AiTrustedClient {
  /** 客户端名称（去掉首尾空白后作为信任匹配键）。 */
  name: string
  /** 最近一次允许连接时上报的模型名称。 */
  model: string
  /** 允许连接成功的时间戳。 */
  approvedAt: number
}

/** 信任名单最多保留的客户端数量，避免异常数据无限累积。 */
export const AI_TRUSTED_CLIENT_LIMIT = 32

/** 页面只读取公开设置，配对令牌始终留在后台或网页脚本内部。 */
export interface AiBridgePublicSettings {
  enabled: boolean
  showIndicator: boolean
  guideSeen: boolean
  port: number
  paired: boolean
  pairedLabel: string
}

export interface AiBridgeHello {
  protocol: string
  bridgeId: string
  pairId: string
  port: number
  name: string
  version: string
  startedAt: number
  /** AI 显式申请连接时生成；没有申请时不弹配对对话框。 */
  pairingRequest?: AiPairingRequest | null
  /** 同一个浏览器可能有多个 AI 客户端分别申请，宿主逐个展示与确认。 */
  pairingRequests?: AiPairingRequest[]
}

/** 配对前展示的自报身份；不包含令牌和连接计时。 */
export type AiPairingClient = Pick<AiClientInfo, 'id' | 'name' | 'model'>

/** AI 客户端主动发起的连接申请，与桥接启动的 pairId 一起用于确认。 */
export interface AiPairingRequest {
  requestId: string
  browserId?: string
  client: AiPairingClient
  requestedAt?: number
}

/** 客户端通过 /client/intent 声明的操作目标；只用于提示其他 AI，不阻断命令。 */
export interface AiClientIntent {
  id?: string
  clientId: string
  clientName: string
  kind: 'widget' | 'desktop' | 'page' | 'other'
  target: string
  summary: string
  auto?: boolean
  updatedAt: number
}

/** 用户点击允许时所见的配对快照，跨页面/后台消息传递时不能替换为最新身份。 */
export interface AiPairingConfirmation {
  bridgeId: string
  pairId: string
  browserId: string
  requestId: string
}

/** 管理客户端自行上报的会话身份，仅用于展示，不参与授权。 */
export interface AiClientInfo {
  id: string
  name: string
  model: string
  connectedAt: number
  lastSeen: number
}

export interface AiBridgeBrowser {
  id: string
  label: string
  browser: string
  version: string
  platform: string
  kind: AiBridgeMode
  extensionVersion: string
  connectedAt: number
  lastSeen: number
  activeAt: number
  transport: 'websocket' | 'http'
  clients?: AiClientInfo[]
  intents?: AiClientIntent[]
}

export interface AiBridgeState {
  enabled: boolean
  showIndicator: boolean
  guideSeen: boolean
  status: AiBridgeStatus
  port: number
  paired: boolean
  browser: AiBrowserInfo
  browsers: AiBridgeBrowser[]
  clients?: AiClientInfo[]
  bridge?: Pick<AiBridgeHello, 'bridgeId' | 'name' | 'version' | 'pairId' | 'pairingRequest' | 'pairingRequests'>
  sessionStartedAt?: number
  lastActivity?: number
  error?: string
}

export function defaultAiBridgeSettings(browserId = ''): AiBridgeSettings {
  return {
    enabled: false,
    showIndicator: true,
    guideSeen: false,
    port: AI_BRIDGE_DEFAULT_PORT,
    browserId,
    token: '',
    bridgeId: '',
    rejectedRequestId: '',
    rejectedRequestIds: [],
    trustedClients: [],
    resetPending: false,
    pairedLabel: '',
  }
}

/** 清理并去重本地信任名单，字段异常或超限的记录直接丢弃，不阻断连接流程。 */
export function normalizeTrustedClients(value: unknown): AiTrustedClient[] {
  if (!Array.isArray(value)) return []
  const byName = new Map<string, AiTrustedClient>()
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const raw = item as Partial<AiTrustedClient>
    const name = typeof raw.name === 'string' ? raw.name.trim() : ''
    if (!name || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name)) continue
    const rawModel = typeof raw.model === 'string' ? raw.model.trim() : ''
    const model = rawModel.length <= 160 && !/[\u0000-\u001f\u007f]/.test(rawModel) ? rawModel : ''
    const approvedAt = Number.isFinite(Number(raw.approvedAt)) && Number(raw.approvedAt) > 0 ? Number(raw.approvedAt) : 0
    const existing = byName.get(name)
    if (!existing || approvedAt >= existing.approvedAt) byName.set(name, { name, model, approvedAt })
  }
  return [...byName.values()]
    .sort((a, b) => a.approvedAt - b.approvedAt)
    .slice(-AI_TRUSTED_CLIENT_LIMIT)
}

/** 判断客户端名称是否在信任名单中；只比较名称，模型变化不影响自动连接。 */
export function isTrustedClient(clients: AiTrustedClient[] | undefined, name: string): boolean {
  const target = String(name || '').trim()
  return !!target && (clients || []).some((item) => item.name === target)
}

/** 允许连接成功后写入信任名单；同名客户端更新模型并保留首次允许时间。 */
export function rememberTrustedClient(
  clients: AiTrustedClient[] | undefined,
  name: string,
  model: string,
  now = Date.now(),
): AiTrustedClient[] {
  const target = String(name || '').trim()
  if (!target) return normalizeTrustedClients(clients)
  const previous = (clients || []).find((item) => item.name === target)
  const next = (clients || []).filter((item) => item.name !== target)
  next.push({ name: target, model: String(model || '').trim(), approvedAt: previous?.approvedAt || now })
  return normalizeTrustedClients(next)
}

/** 端口只接受用户可输入的普通整数，避免把调试端口或系统端口当作桥接端口。 */
export function normalizeBridgePort(value: unknown): number {
  const port = typeof value === 'number' ? value : Number(String(value ?? '').trim())
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('桥接端口必须是 1024 到 65535 之间的整数')
  return port
}

/** 浏览器名称与服务端来源标识保持同一套 UA 规则，避免扩展内外显示不一致。 */
export function browserNameOf(userAgent: string, brave = false): string {
  if (/Firefox\//i.test(userAgent)) return 'firefox'
  if (/Edg\//i.test(userAgent)) return 'edge'
  if (/OPR\/|Opera\//i.test(userAgent)) return 'opera'
  if (/Vivaldi\//i.test(userAgent)) return 'vivaldi'
  if (/YaBrowser\//i.test(userAgent)) return 'yandex'
  if (/QihooBrowser|QHBrowser|360SE|360EE/i.test(userAgent)) return '360'
  if (/QQBrowser\//i.test(userAgent)) return 'qq'
  if (/MetaSr|SogouMobileBrowser/i.test(userAgent)) return 'sogou'
  if (brave) return 'brave'
  if (/Chrome\/|Chromium\//i.test(userAgent)) return 'chrome'
  return 'other'
}

const BROWSER_LABELS: Record<string, string> = {
  chrome: 'Chrome',
  edge: 'Edge',
  firefox: 'Firefox',
  opera: 'Opera',
  vivaldi: 'Vivaldi',
  yandex: 'Yandex',
  '360': '360 浏览器',
  qq: 'QQ 浏览器',
  sogou: '搜狗浏览器',
  brave: 'Brave',
  web: '网页版',
  other: '浏览器',
}

export function browserLabelOf(name: string, mode: AiBridgeMode = 'extension'): string {
  if (mode === 'web') return BROWSER_LABELS.web
  return BROWSER_LABELS[name] || BROWSER_LABELS.other
}

/** 版本只取主版本号，指示器不需要完整 UA 版本。 */
export function browserVersionOf(userAgent: string): string {
  const match =
    /(?:Firefox|Edg|OPR|Opera|Vivaldi|YaBrowser|Chrome|Chromium)\/([\d.]+)/i.exec(userAgent) || /Version\/([\d.]+)/i.exec(userAgent)
  return match ? match[1].split('.')[0] : ''
}

/** 未知客户端或模型明确标记，不能把桥接进程名称当作真实 AI 客户端。 */
export function aiClientsText(clients: AiClientInfo[] = []): string {
  return clients.length ? clients.map((client) => `${client.name} / ${client.model || '模型未上报'}`).join('；') : '客户端未上报'
}

const AI_INTENT_KIND_TEXT: Record<AiClientIntent['kind'], string> = {
  widget: '组件',
  desktop: '桌面',
  page: '页面',
  other: '其他',
}

/** 单个客户端的简短摘要；多客户端时只显示首个名称和数量，避免状态行被撑高。 */
export function aiClientSummary(clients: AiClientInfo[] = []): string {
  if (!clients.length) return '等待 AI 上报客户端和模型'
  const first = clients[0]
  if (clients.length === 1) return `${first.name} / ${first.model || '模型未上报'}`
  return `${first.name} 等 ${clients.length} 个 AI 客户端`
}

/** 单个操作声明文案；客户端行内展示时可以省略重复的客户端名称。 */
export function aiIntentText(intent: AiClientIntent, includeClient = true): string {
  const kind = AI_INTENT_KIND_TEXT[intent.kind] || AI_INTENT_KIND_TEXT.other
  const target = intent.target === '*' ? '全部' : intent.target
  const summary = intent.summary ? `（${intent.summary}）` : ''
  const prefix = includeClient ? `${intent.clientName || 'AI 客户端'} ` : ''
  return `${prefix}正在修改：${kind} ${target}${summary}`
}

/** 设置页与指示器共用同一段「谁在改什么」描述，不展示内部自动声明的细节。 */
export function aiIntentsText(intents: AiClientIntent[] = []): string[] {
  return intents.map((intent) => aiIntentText(intent, true))
}

/** 指示器与设置页共用同一段状态文案；已连接时直接从客户端开始，不再重复「AI 已连接」。 */
export function bridgeStatusText(state: AiBridgeState): string {
  // 桌面状态条只展示状态与客户端，不展示浏览器版本；版本只保留在配对确认等必要位置。
  const label = state.browser.label
  if (!state.enabled) return 'AI 连接已关闭'
  if (state.status === 'pairing') return 'AI 待确认连接申请'
  if (state.status === 'waiting' && state.bridge && !state.paired) return '等待 AI 申请连接'
  if (state.status === 'awaiting-client') return '等待 AI 上报客户端和模型 · ' + label
  if (state.status === 'connected') return 'AI 已连接 · ' + aiClientsText(state.clients)
  if (state.status === 'active') return 'AI 正在操作 · ' + aiClientsText(state.clients)
  if (state.status === 'error') return 'AI 连接异常'
  return '等待 AI 桥接'
}

export function formatConnectedDuration(startedAt?: number, now = Date.now()): string {
  if (!startedAt) return ''
  const seconds = Math.max(0, Math.floor((now - startedAt) / 1000))
  if (seconds < 60) return seconds + ' 秒'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return minutes + ' 分钟'
  const hours = Math.floor(minutes / 60)
  return hours + ' 小时 ' + (minutes % 60) + ' 分钟'
}
