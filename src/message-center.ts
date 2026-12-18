import { api, type Session } from './auth'
import { readStore, writeStore } from './storage'

/** xTab 消息类型：客服、活动、更新。 */
export type XtabMessageType = 'service' | 'activity' | 'update'

/** 配置接口下发的单条消息，字段与后端 /xtab/config 的 message.list 一致。 */
export interface XtabMessage {
  /** 消息主键，用于标记已读与列表去重。 */
  id: number
  /** 消息类型。 */
  type: XtabMessageType
  /** 标题。 */
  title: string
  /** 正文。 */
  content: string
  /** 可选跳转链接。 */
  link?: string
  /** 发布时间（ISO 文本）。 */
  time?: string
}

/** 配置接口的 message 字段：未读总数与本次需要弹出的列表。 */
export interface MessageInbox {
  count: number
  list: XtabMessage[]
}

const TYPES = new Set<XtabMessageType>(['service', 'activity', 'update'])
/** 本地已读键按账号隔离，游客与不同账号互不影响。 */
const SEEN_PREFIX = 'messageSeen:'
/** 本地最多保留的已读键数量，避免长期累积。 */
const SEEN_MAX = 300
/** 同页内已经展示过的消息，防止重复刷新时重复弹出。 */
const shown = new Set<string>()
/** 串行处理展示请求，避免同一份配置被并发消费两次。 */
let queue: Promise<unknown> = Promise.resolve()

/** 只接受有限长度的普通文本；空内容视为无效消息。 */
function text(value: unknown, max: number): string {
  if (typeof value !== 'string') throw Error('消息字段无效')
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > max) throw Error('消息字段无效')
  return trimmed
}

/** 跳转链接只接受 http/https，其他协议一律丢弃。 */
function link(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string' || value.length > 500 || !/^https?:\/\/\S+$/.test(value)) return undefined
  return value
}

/** 校验并归一化配置里的 message 字段；异常数据整体忽略，不能影响桌面启动。 */
export function normalizeMessageInbox(value: unknown): MessageInbox | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const source = value as Record<string, unknown>
  if (!Array.isArray(source.list)) return undefined
  const list: XtabMessage[] = []
  for (const item of source.list.slice(0, 50)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const row = item as Record<string, unknown>
    const id = typeof row.id === 'number' ? row.id : Number(row.id)
    const type = String(row.type || '') as XtabMessageType
    if (!Number.isSafeInteger(id) || id <= 0 || !TYPES.has(type)) continue
    try {
      const message: XtabMessage = {
        id,
        type,
        title: text(row.title, 200).slice(0, 200),
        content: text(row.content, 5000).slice(0, 5000),
      }
      const href = link(row.link)
      if (href) message.link = href
      if (typeof row.time === 'string' && row.time.length <= 64) message.time = row.time
      list.push(message)
    } catch {
      // 单条损坏只跳过该条，其余消息仍可展示。
    }
  }
  const count =
    typeof source.count === 'number' && Number.isFinite(source.count) && source.count >= 0 ? Math.floor(source.count) : list.length
  return { count, list }
}

/** 消息去重键：主键 + 发布时间，避免数据库重置后同 ID 误判为同一条。 */
function messageKey(message: XtabMessage): string {
  return message.id + '|' + (message.time || '')
}

/** 读取指定账号的本地已读键。 */
async function readSeen(scope: string): Promise<string[]> {
  const value = await readStore<unknown>(SEEN_PREFIX + scope).catch(() => undefined)
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

/**
 * 认领本次需要弹出的消息并立即标记已读。
 *
 * <p>登录用户写入服务端已读记录；游客只写本地已读键，下次打开新标签页不再弹出。
 * 同一页面内通过内存集合去重，页面之间通过本地已读键去重。</p>
 */
export function claimMessages(inbox?: MessageInbox): Promise<XtabMessage[]> {
  const task = queue.then(() => claim(inbox))
  queue = task.catch(() => undefined)
  return task
}

/** 串行执行的认领逻辑：先算账号范围，再过滤已读并落盘。 */
async function claim(inbox?: MessageInbox): Promise<XtabMessage[]> {
  if (!inbox || !inbox.list.length) return []
  const session = await readStore<Session | null>('session').catch(() => undefined)
  const scope = session?.profile?.userId ? 'user:' + session.profile.userId : 'guest'
  const seen = new Set(await readSeen(scope))
  const fresh: XtabMessage[] = []
  for (const message of inbox.list) {
    const key = messageKey(message)
    if (seen.has(key) || shown.has(scope + '|' + key)) continue
    shown.add(scope + '|' + key)
    fresh.push(message)
  }
  if (!fresh.length) return []
  const next = [...seen, ...fresh.map(messageKey)].slice(-SEEN_MAX)
  await writeStore(SEEN_PREFIX + scope, next).catch(() => undefined)
  // 只要弹出即视为已读；失败保留本地去重，下次配置刷新仍可能再次弹出。
  if (session?.token) {
    void api('/xtab/messages/read', session.token, { ids: fresh.map((message) => message.id) }).catch(() => undefined)
  }
  return fresh
}
