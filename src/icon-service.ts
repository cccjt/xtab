import { apiForm } from './auth'
import { readStore } from './storage'

/** 图标只保存服务端永久公开地址；未登录时先存本机，登录后补传到同一接口。 */
const ORIGIN = 'https://api.ycwlsoft.com'
const MAX_ICON_BYTES = 256 * 1024
const MAX_ICON_SIDE = 256
const LOCAL_ICON_PREFIX = 'local-icon:'
const DB_NAME = 'xtab-local-icons-v1'
const STORE_NAME = 'icons'

/** 本机图标记录：内容摘要寻址，重复上传同一张图只保留一份。 */
export interface LocalIconRecord {
  id: string
  blob: Blob
  mime: string
  size: number
  synced: boolean
  createdAt: number
}

const objectUrls = new Map<string, string>()
let database: Promise<IDBDatabase | null> | null = null

/** 判断桌面配置中的图标是否引用本机尚未同步的图片。 */
export function isLocalIconSource(value: unknown): value is string {
  return typeof value === 'string' && new RegExp('^' + LOCAL_ICON_PREFIX + '[0-9a-f]{64}$').test(value)
}

/** 本地图标引用与内容摘要互转。 */
export function localIconId(source: string): string {
  if (!isLocalIconSource(source)) throw Error('本机图标引用无效')
  return source.slice(LOCAL_ICON_PREFIX.length)
}
export function localIconSource(id: string): string {
  return LOCAL_ICON_PREFIX + id
}

/** 按内容摘要生成十六进制 ID，保证本机与云端图标地址一致。 */
async function sha256Hex(data: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** 打开本机图标库；非浏览器环境返回空，不影响测试与构建。 */
function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  if (!database) {
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1)
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME, { keyPath: 'id' })
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error || Error('打开本机图标库失败'))
    }).catch(() => null)
  }
  return database
}

/** 读取全部本机图标；按创建时间排序，供同步与备份打包使用。 */
export async function listLocalIcons(): Promise<LocalIconRecord[]> {
  const db = await openDatabase()
  if (!db) return []
  const records = await new Promise<LocalIconRecord[]>((resolve, reject) => {
    const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAll() as IDBRequest<LocalIconRecord[]>
    request.onsuccess = () => resolve(request.result || [])
    request.onerror = () => reject(request.error || Error('读取本机图标失败'))
  })
  return records.sort((a, b) => a.createdAt - b.createdAt)
}

/** 读取单条本机图标记录。 */
export async function readLocalIcon(id: string): Promise<LocalIconRecord | undefined> {
  const db = await openDatabase()
  if (!db) return undefined
  return new Promise<LocalIconRecord | undefined>((resolve, reject) => {
    const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(id) as IDBRequest<LocalIconRecord | undefined>
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || Error('读取本机图标失败'))
  })
}

/** 写入或覆盖一条本机图标记录；同步标记与备份恢复都复用此入口。 */
export async function saveLocalIconRecord(record: LocalIconRecord): Promise<void> {
  const db = await openDatabase()
  if (!db) throw Error('本机图标库不可用')
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite')
    transaction.objectStore(STORE_NAME).put(record)
    transaction.oncomplete = () => resolve()
    transaction.onerror = transaction.onabort = () => reject(transaction.error || Error('保存本机图标失败'))
  })
}

/** 删除本机图标记录并释放对应的预览地址。 */
export async function removeLocalIcon(id: string): Promise<void> {
  const url = objectUrls.get(id)
  if (url) {
    URL.revokeObjectURL(url)
    objectUrls.delete(id)
  }
  const db = await openDatabase()
  if (!db) return
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite')
    transaction.objectStore(STORE_NAME).delete(id)
    transaction.oncomplete = () => resolve()
    transaction.onerror = transaction.onabort = () => reject(transaction.error || Error('删除本机图标失败'))
  })
}

/** 把本机图标引用解析为可渲染的 blob 地址；多次读取复用同一地址。 */
export async function resolveLocalIconSource(source: string): Promise<string> {
  const id = localIconId(source)
  const cached = objectUrls.get(id)
  if (cached) return cached
  const record = await readLocalIcon(id)
  if (!record) throw Error('本机图标不存在，请重新上传')
  const url = URL.createObjectURL(record.blob)
  objectUrls.set(id, url)
  return url
}

/** 把 data URL 解码成二进制，避免把整张图片写进桌面配置。 */
export function dataUrlToBlob(dataUrl: string): Blob {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i.exec(String(dataUrl || '').trim())
  if (!match) throw Error('图标图片格式无效')
  try {
    const binary = atob(match[2].replace(/\s+/g, ''))
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
    return new Blob([bytes], { type: match[1].toLowerCase() })
  } catch {
    throw Error('图标图片解码失败')
  }
}

/** 浏览器环境将任意位图缩到服务端允许的尺寸并统一为 PNG；节点测试环境返回原图。 */
async function normalizedIconBlob(blob: Blob): Promise<Blob> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return blob
  try {
    const bitmap = await createImageBitmap(blob)
    if (bitmap.width <= MAX_ICON_SIDE && bitmap.height <= MAX_ICON_SIDE && blob.type === 'image/png') {
      bitmap.close?.()
      return blob
    }
    const scale = Math.min(1, MAX_ICON_SIDE / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close?.()
    const output = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (output) return output
  } catch {
    /* 解码失败交给服务端校验给出错误。 */
  }
  return blob
}

/** 统一缩放与 256 KB 校验，供本机保存与云端上传共用。 */
async function normalizedIcon(blob: Blob): Promise<Blob> {
  if (!(blob instanceof Blob) || !blob.size) throw Error('图标读取失败')
  if (blob.size > 4 * 1024 * 1024) throw Error('图标原图不能超过 4 MB')
  const output = await normalizedIconBlob(blob)
  if (output.size > MAX_ICON_BYTES) throw Error('图标不能超过 256 KB')
  return output
}

/** 未登录时把图标规范化后存到本机 IndexedDB，返回桌面配置可引用的稳定地址。 */
export async function saveLocalIcon(source: string | Blob): Promise<string> {
  const original = typeof source === 'string' ? dataUrlToBlob(source) : source
  const blob = await normalizedIcon(original)
  const id = await sha256Hex(await blob.arrayBuffer())
  const existing = await readLocalIcon(id)
  await saveLocalIconRecord({
    id,
    blob,
    mime: blob.type || 'image/png',
    size: blob.size,
    synced: existing?.synced ?? false,
    createdAt: existing?.createdAt ?? Date.now(),
  })
  return localIconSource(id)
}

/**
 * 上传桌面自定义图标：登录账号通过 multipart 上传，返回永久公开地址。
 * 配置只保存返回的 URL，不再写入 data:image；显式令牌供登录流程在会话落盘前补传。
 */
export async function uploadDesktopIcon(source: string | Blob, token?: string): Promise<string> {
  const session = token ? { token } : await readStore<{ token?: string } | null>('session')
  if (!session?.token) throw Error('请先登录后上传图标')
  const original = typeof source === 'string' ? dataUrlToBlob(source) : source
  const blob = await normalizedIcon(original)
  const form = new FormData()
  form.append('file', blob, blob.type === 'image/png' ? 'icon.png' : 'icon')
  const result = await apiForm<{ url?: unknown }>('/xtab/icons/upload', session.token, form, { timeout: 30000 })
  if (typeof result?.url !== 'string' || !/^\/xtab\/icons\/[0-9a-f]{64}$/.test(result.url)) throw Error('图标上传返回地址无效')
  return ORIGIN + result.url
}

/** 登录后补传全部未同步的本机图标，返回「本机引用 → 永久地址」映射；单条失败保留待重试。 */
export async function syncLocalIcons(token: string): Promise<Record<string, string>> {
  const remap: Record<string, string> = {}
  for (const record of await listLocalIcons()) {
    if (record.synced) continue
    try {
      const remote = await uploadDesktopIcon(record.blob, token)
      remap[localIconSource(record.id)] = remote
      await saveLocalIconRecord({ ...record, synced: true })
    } catch {
      /* 网络或鉴权失败保留本机图片，下次登录再试。 */
    }
  }
  return remap
}

/** 把桌面快照中的本机图标引用替换为云端永久地址；只有实际发生替换时才重建对象。 */
export function remapLocalIconReferences<T>(value: T, remap: Record<string, string>): { value: T; changed: boolean } {
  let changed = false
  const walk = (node: unknown): unknown => {
    if (typeof node === 'string') {
      const next = remap[node]
      if (next && next !== node) {
        changed = true
        return next
      }
      return node
    }
    if (Array.isArray(node)) return node.map(walk)
    if (node && typeof node === 'object') {
      const result: Record<string, unknown> = {}
      for (const [key, item] of Object.entries(node)) result[key] = walk(item)
      return result
    }
    return node
  }
  return { value: walk(value) as T, changed }
}
