import { currentMediaVersion, restoreMediaVersions } from './media-manifest'
import { configuredWallpaperUrl } from './wallpaper-access'

/** 远程非执行媒体的持久记录；失败元数据也落盘，防止高频新标签反复请求。 */
export interface RemoteMediaRecord {
  key: string
  blob?: Blob
  url: string
  etag?: string
  modified?: string
  checkedAt: number
  accessedAt: number
  retryAt: number
  failures: number
  revision: string
  sha256: string
  size: number
  alias?: string
}
export interface RemoteMediaStore {
  read(key: string): Promise<RemoteMediaRecord | undefined>
  write(record: RemoteMediaRecord): Promise<void>
  touch(key: string, now: number): Promise<void>
}
interface Dependencies {
  store: RemoteMediaStore
  fetch: typeof fetch
  now?: () => number
  revision?: () => string
  renewOfficial?: (input: string, owner: string) => Promise<string>
  ready?: () => Promise<void>
  accessUrl?: (input: string) => Promise<string>
  verifyMedia?: (blob: Blob) => Promise<void>
  objectUrl?: (blob: Blob) => string
  lock?: <T>(key: string, action: () => Promise<T>) => Promise<T>
  updated?: (input: string) => void
  persistenceFailure?: (error: unknown) => void
}
const MAX_RETRY_DELAY = 6 * 3600000
const MAX_BYTES = 384 * 1024 * 1024
const MAX_ENTRIES = 512
const official = /^https:\/\/api\.ycwlsoft\.com\/xtab\/wallpapers\/official\/(?:media|cover)\/[0-9a-f]{32}(?=[?#]|$)/

/** 普通媒体保留完整查询参数；仅调用方明确提供账号分区时规范本站官方签名。 */
export function remoteMediaIdentity(input: string, owner?: string): string {
  let identity = input
  if (owner && official.test(input)) {
    const url = new URL(input)
    url.searchParams.delete('e')
    url.searchParams.delete('f')
    url.searchParams.delete('s')
    identity = url.href
  }
  return JSON.stringify([owner || 'public', identity])
}

/** 续期只允许同官方文件变更内容版本，其他非签名参数仍参与隔离。 */
function officialFamily(input: string, owner: string): string {
  if (!official.test(input)) return ''
  const url = new URL(input)
  url.searchParams.delete('v')
  return remoteMediaIdentity(url.href, owner)
}

/** 每次事务使用短连接，超时后中止写入，成功只以事务完成为准。 */
function transaction<T>(mode: IDBTransactionMode, run: (tx: IDBTransaction, result: (value: T) => void) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    let db: IDBDatabase | undefined,
      tx: IDBTransaction | undefined,
      value: T,
      done = false
    const finish = (error?: unknown) => {
      if (done) return
      done = true
      clearTimeout(timer)
      db?.close()
      if (error) reject(error)
      else resolve(value)
    }
    const timer = setTimeout(() => {
      tx?.abort()
      finish(Error('媒体缓存存储超时'))
    }, 3000)
    try {
      const request = indexedDB.open('xtab-remote-media-v1', 1)
      request.onupgradeneeded = () => {
        request.result.createObjectStore('metadata', { keyPath: 'key' })
        request.result.createObjectStore('files')
      }
      request.onerror = () => finish(request.error || Error('媒体缓存不可用'))
      request.onsuccess = () => {
        db = request.result
        if (done) {
          db.close()
          return
        }
        try {
          tx = db.transaction(['metadata', 'files'], mode)
          tx.oncomplete = () => finish()
          tx.onabort = tx.onerror = () => finish(tx?.error || Error('媒体缓存事务失败'))
          run(tx, (result) => {
            value = result
          })
        } catch (error) {
          finish(error)
        }
      }
    } catch (error) {
      finish(error)
    }
  })
}

export const remoteMediaStore: RemoteMediaStore = {
  /** 元数据与文件一致读取，避免并发更新返回不同版本。 */
  read(key) {
    return transaction('readonly', (tx, result) => {
      const meta = tx.objectStore('metadata').get(key),
        file = tx.objectStore('files').get(key)
      file.onsuccess = () => result(meta.result ? { ...meta.result, blob: file.result } : undefined)
    })
  },
  /** 按最近使用顺序淘汰多余缓存；当前写入永不淘汰，元数据不携带大文件。 */
  write(record) {
    return transaction('readwrite', (tx, result) => {
      const metadata = tx.objectStore('metadata'),
        files = tx.objectStore('files')
      const { blob, ...meta } = record
      metadata.put({ ...meta, bytes: blob?.size || 0 })
      if (blob) files.put(blob, record.key)
      else files.delete(record.key)
      const all = metadata.getAll()
      all.onsuccess = () => {
        const entries = all.result as (Omit<RemoteMediaRecord, 'blob'> & { bytes: number })[]
        let bytes = entries.reduce((sum, entry) => sum + entry.bytes, 0),
          count = entries.length
        for (const entry of entries.sort((a, b) => a.accessedAt - b.accessedAt)) {
          if (bytes <= MAX_BYTES && count <= MAX_ENTRIES) break
          if (entry.key === record.key || entry.key === record.alias) continue
          metadata.delete(entry.key)
          files.delete(entry.key)
          bytes -= entry.bytes
          count--
        }
        result(undefined)
      }
    })
  },
  /** 小事务更新使用时间，不重复写入图片或视频。 */
  touch(key, now) {
    return transaction('readwrite', (tx, result) => {
      const store = tx.objectStore('metadata'),
        query = store.get(key)
      query.onsuccess = () => {
        if (query.result) store.put({ ...query.result, accessedAt: now })
        result(undefined)
      }
    })
  },
}

/** 只读判断用于官方签名续期：已落盘的媒体无需再次领票。 */
export async function hasCachedRemoteMedia(input: string, owner?: string): Promise<boolean> {
  return resolveRemoteMedia.cached(input, owner)
}

/** 第三方临时壁纸应用前只认磁盘记录，内存预览成功不代表下次仍可使用。 */
export async function hasPersistedRemoteMedia(input: string, owner: string): Promise<boolean> {
  return resolveRemoteMedia.persisted(input, owner)
}

/** 已解析地址的类型来自实际缓存文件；跨账号或未请求地址不返回媒体元数据。 */
export async function resolvedRemoteMediaMime(input: string, owner?: string): Promise<string> {
  return resolveRemoteMedia.mime(input, owner)
}

/** 冷缓存续期可能改变内容版本，保存同账号同官方文件的别名供下次刷新直接读取。 */
export async function rememberOfficialMediaAlias(input: string, target: string, owner: string): Promise<void> {
  return resolveRemoteMedia.alias(input, target, owner)
}

/** 严格限制类型和流长度；SVG 仅供 img/CSS 图片渲染，调用方不得用于 iframe 或执行入口。 */
async function readMedia(response: Response): Promise<Blob> {
  const mime = (response.headers.get('content-type') || '').split(';')[0]!.trim().toLowerCase()
  if (
    !/^(?:image\/(?:jpeg|png|gif|webp|avif|bmp|x-icon|vnd.microsoft.icon|svg\+xml)|audio\/(?:mpeg|mp3|mp4|ogg|wav|x-wav|webm|flac|aac)|video\/(?:mp4|webm|ogg|quicktime))$/.test(
      mime,
    )
  )
    throw Error('远程媒体类型不支持')
  const limit = (mime.startsWith('image/') ? 30 : 200) * 1024 * 1024
  if (Number(response.headers.get('content-length')) > limit) throw Error('远程媒体体积超限')
  const reader = response.body?.getReader()
  if (!reader) throw Error('远程媒体内容为空')
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let length = 0
  try {
    while (true) {
      const next = await reader.read()
      if (next.done) break
      length += next.value.byteLength
      if (length > limit) throw Error('远程媒体体积超限')
      chunks.push(new Uint8Array(next.value))
    }
  } catch (error) {
    await reader.cancel().catch(() => {})
    throw error
  }
  if (!length) throw Error('远程媒体内容为空')
  return new Blob(chunks, { type: mime })
}

/** 本地文件校验摘要，不能仅凭 MIME 或相同长度认定文件完好。 */
async function digest(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** 下载成功后先验证真实解码，伪装成图片/视频的200错误页不能永久污染缓存。 */
export async function verifyRemoteMedia(blob: Blob): Promise<void> {
  const image = blob.type.startsWith('image/')
  const media = image ? new Image() : document.createElement(blob.type.startsWith('video/') ? 'video' : 'audio')
  const url = URL.createObjectURL(blob)
  let timer: ReturnType<typeof setTimeout> | undefined
  let loaded: (() => void) | undefined, failed: (() => void) | undefined
  try {
    await new Promise<void>((resolve, reject) => {
      failed = () => reject(Error('远程媒体无法解码'))
      loaded = () => {
        if (image && (!(media as HTMLImageElement).naturalWidth || !(media as HTMLImageElement).naturalHeight)) failed!()
        else resolve()
      }
      timer = setTimeout(failed, 10000)
      media.addEventListener('error', failed, { once: true })
      if (!image) {
        ;(media as HTMLMediaElement).preload = 'metadata'
        media.addEventListener('loadedmetadata', loaded, { once: true })
      } else if (!(media as HTMLImageElement).decode) media.addEventListener('load', loaded, { once: true })
      media.src = url
      if (image && (media as HTMLImageElement).decode) void (media as HTMLImageElement).decode().then(loaded, failed)
      else if (!image) (media as HTMLMediaElement).load()
    })
  } finally {
    clearTimeout(timer)
    if (failed) media.removeEventListener('error', failed)
    if (loaded) {
      media.removeEventListener('load', loaded)
      media.removeEventListener('loadedmetadata', loaded)
    }
    media.removeAttribute('src')
    if (!image) (media as HTMLMediaElement).load()
    URL.revokeObjectURL(url)
  }
}

/** 续期服务共享下载截止时间，超时不继续占用跨页面媒体锁。 */
async function abortable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()
  let aborted: (() => void) | undefined
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_resolve, reject) => {
        aborted = () => reject(signal.reason || Error('媒体更新超时'))
        signal.addEventListener('abort', aborted, { once: true })
      }),
    ])
  } finally {
    if (aborted) signal.removeEventListener('abort', aborted)
  }
}

/** 页面内四路下载，跨页面锁后二次读盘；缓存命中不等待网络检查。 */
export function createRemoteMediaResolver(deps: Dependencies): ((input: string, owner?: string, cacheOnly?: boolean) => Promise<string>) & {
  cached(input: string, owner?: string): Promise<boolean>
  persisted(input: string, owner: string): Promise<boolean>
  mime(input: string, owner?: string): Promise<string>
  alias(input: string, target: string, owner: string): Promise<void>
} {
  const now = deps.now || Date.now,
    objectUrl = deps.objectUrl || URL.createObjectURL.bind(URL)
  const revision = deps.revision || (() => '')
  const pending = new Map<string, Promise<RemoteMediaRecord>>()
  const urls = new Map<string, { sha256: string; url: string }>()
  const reads = new Map<string, Promise<RemoteMediaRecord | undefined>>()
  const volatile = new Map<string, RemoteMediaRecord>()
  const touches = new Set<string>()
  const verified = new Set<string>()
  const requested = new Map<string, string>()
  const waiting: (() => void)[] = []
  let active = 0
  const lock = deps.lock || (async <T>(_key: string, action: () => Promise<T>) => action())
  const localUrl = (record: RemoteMediaRecord) => {
    const cached = urls.get(record.key)
    // 304 或配置版本变化没有改变文件内容，复用地址以免再次解码同一视频。
    if (cached?.sha256 === record.sha256) return cached.url
    const url = objectUrl(record.blob!)
    // 已显示的旧对象地址保留至页面退出，防止后台更新打断正在播放的视频。
    urls.set(record.key, { sha256: record.sha256, url })
    return url
  }
  const readRecord = async (key: string, followed = new Set<string>()): Promise<RemoteMediaRecord | undefined> => {
    if (followed.has(key) || followed.size >= 16) return undefined
    followed.add(key)
    const record = volatile.get(key) || (await deps.store.read(key).catch(() => undefined))
    if (record?.alias) return readRecord(record.alias, followed)
    if (!record?.blob) return record
    const version = JSON.stringify([key, record.sha256])
    if (record.blob.size === record.size && /^[a-f0-9]{64}$/.test(record.sha256 || '')) {
      if (verified.has(version) || (await digest(record.blob).catch(() => '')) === record.sha256) {
        verified.add(version)
        return record
      }
    }
    // 损坏/旧版无摘要记录按缺失处理，不携带条件请求头，必须重新取得完整文件。
    return { ...record, blob: undefined, etag: undefined, modified: undefined, retryAt: 0 }
  }
  /** 合并同页并发读取与整文件校验；完成即移除 Promise，避免长期持有大 Blob。 */
  const read = (key: string): Promise<RemoteMediaRecord | undefined> => {
    const existing = reads.get(key)
    if (existing) return existing
    const task = readRecord(key).finally(() => reads.delete(key))
    reads.set(key, task)
    return task
  }
  const refresh = (key: string, input: string, owner?: string): Promise<RemoteMediaRecord> => {
    const existing = pending.get(key)
    if (existing) return existing
    const task = lock(key, async () => {
      const old = await read(key),
        nextRevision = revision()
      // 时间流逝从不触发资源检查；只有业务接口确认的新版本标记可更新缓存。
      if (old?.blob && (!nextRevision || old.revision === nextRevision)) return old
      // 凭证只从统一配置缓存获取；新凭证可越过旧签名失败的退避，同签名仍受保护。
      const previousUrl = old?.blob && owner && official.test(input) ? old.url : input
      const accessUrl = deps.accessUrl ? await deps.accessUrl(previousUrl) : previousUrl
      if (!accessUrl) throw Error('等待统一配置提供有效壁纸地址')
      if (old && old.retryAt > now() && ((old.blob && !deps.accessUrl) || old.url === accessUrl))
        throw Error('远程媒体暂不可用，请稍后重试')
      if (active < 4) active++
      else await new Promise<void>((resolve) => waiting.push(resolve))
      const controller = new AbortController(),
        timer = setTimeout(() => controller.abort(), 30000)
      try {
        const headers = new Headers()
        if (old?.etag && old.blob) headers.set('If-None-Match', old.etag)
        if (old?.modified && old.blob) headers.set('If-Modified-Since', old.modified)
        // 已续期地址保存在缓存记录中；业务快照仍保留原地址也能使用有效签名。
        let downloadUrl = accessUrl
        const options: RequestInit = {
          headers,
          credentials: 'omit',
          cache: 'no-cache',
          referrerPolicy: 'no-referrer',
          signal: controller.signal,
        }
        let response = await deps.fetch(downloadUrl, options)
        if (
          response.status === 403 &&
          old?.blob &&
          nextRevision &&
          old.revision !== nextRevision &&
          owner &&
          official.test(input) &&
          deps.renewOfficial
        ) {
          await response.body?.cancel().catch(() => {})
          const renewed = await abortable(deps.renewOfficial(downloadUrl, owner), controller.signal)
          // 官方更换文件会改变v；同ID/媒体种类以外的跳转或参数变更仍拒绝。
          if (officialFamily(renewed, owner) !== officialFamily(input, owner)) throw Error('官方媒体续期身份不符')
          downloadUrl = renewed
          response = await deps.fetch(downloadUrl, options)
        }
        if (response.url && !response.url.startsWith('https://')) throw Error('远程媒体跳转地址不安全')
        if (!response.ok && !(response.status === 304 && old?.blob)) throw Error(`远程媒体下载失败 (${response.status})`)
        const blob = response.status === 304 ? old!.blob! : await readMedia(response)
        if (response.status !== 304 && deps.verifyMedia) await abortable(deps.verifyMedia(blob), controller.signal)
        const storageKey = owner && official.test(downloadUrl) ? remoteMediaIdentity(downloadUrl, owner) : key
        const record: RemoteMediaRecord = {
          key: storageKey,
          url: downloadUrl,
          blob,
          checkedAt: now(),
          accessedAt: now(),
          failures: 0,
          retryAt: 0,
          revision: nextRevision,
          sha256: response.status === 304 ? old!.sha256 : await digest(blob),
          size: blob.size,
          etag: response.headers.get('etag') || (response.status === 304 ? old?.etag : undefined),
          modified: response.headers.get('last-modified') || (response.status === 304 ? old?.modified : undefined),
        }
        try {
          await deps.store.write(record)
          volatile.delete(storageKey)
          // 新版只保存一份二进制，旧快照地址以持久别名跟随同ID的新内容。
          for (const aliasKey of new Set([key, old?.key])) {
            if (!aliasKey || aliasKey === storageKey) continue
            const alias = { ...record, key: aliasKey, blob: undefined, alias: storageKey }
            await deps.store.write(alias)
            volatile.delete(aliasKey)
          }
        } catch (error) {
          // 配额不足仍可显示本次下载；内存状态不冒充持久成功，下页仍以磁盘为准。
          volatile.set(key, record)
          deps.persistenceFailure?.(error)
        }
        if (old?.blob && response.status !== 304) deps.updated?.(input)
        return record
      } catch (error) {
        const failures = (old?.failures || 0) + 1
        const failed: RemoteMediaRecord = {
          ...old,
          key: old?.blob ? old.key : key,
          url: accessUrl,
          checkedAt: old?.checkedAt || 0,
          accessedAt: now(),
          failures,
          revision: old?.revision || '',
          sha256: old?.sha256 || '',
          size: old?.blob?.size || 0,
          retryAt: now() + Math.min(MAX_RETRY_DELAY, 60000 * 2 ** Math.min(failures - 1, 9)),
        }
        await deps.store.write(failed).catch(() => {
          volatile.set(key, failed)
        })
        throw error
      } finally {
        clearTimeout(timer)
        controller.abort()
        const next = waiting.shift()
        if (next) next()
        else active--
      }
    }).finally(() => pending.delete(key))
    pending.set(key, task)
    return task
  }
  const resolve = async (input: string, owner?: string, cacheOnly = false) => {
    if (!input.startsWith('https://')) return input
    // 首屏只读文件，不等待版本恢复，也不顺带启动远端校验。
    if (!cacheOnly) await deps.ready?.()
    const key = remoteMediaIdentity(input, owner),
      record = await read(key)
    if (record?.blob) {
      if (!touches.has(key)) {
        touches.add(key)
        void deps.store.touch(record.key, now()).catch(() => {})
      }
      if (!cacheOnly && revision() && record.revision !== revision() && (record.retryAt <= now() || deps.accessUrl))
        void refresh(key, input, owner).catch(() => {})
      requested.set(key, record.blob.type)
      return localUrl(record)
    }
    if (cacheOnly) return ''
    const downloaded = await refresh(key, input, owner)
    requested.set(key, downloaded.blob!.type)
    return localUrl(downloaded)
  }
  return Object.assign(resolve, {
    // 直接读取同账号原地址的磁盘对象，不使用 volatile 或别名；不发起任何网络请求。
    persisted: async (input: string, owner: string) => {
      const record = await deps.store.read(remoteMediaIdentity(input, owner)).catch(() => undefined)
      if (!record?.blob || record.blob.size === 0 || record.blob.size !== record.size || !/^[a-f0-9]{64}$/.test(record.sha256 || ''))
        return false
      return (await digest(record.blob).catch(() => '')) === record.sha256
    },
    // 只接受同官方文件的签名/版本变更，普通外链和跨账号地址不得合并缓存身份。
    alias: async (input: string, target: string, owner: string) => {
      if (!owner || !official.test(input) || officialFamily(input, owner) !== officialFamily(target, owner)) return
      const key = remoteMediaIdentity(input, owner),
        targetKey = remoteMediaIdentity(target, owner)
      if (key === targetKey) return
      const record = await read(targetKey)
      if (!record?.blob || record.key === key) return
      const alias = { ...record, key, blob: undefined, alias: record.key }
      try {
        await deps.store.write(alias)
        volatile.delete(key)
      } catch (error) {
        volatile.set(key, alias)
        deps.persistenceFailure?.(error)
      }
    },
    // 签名续期探测复用本页已验证摘要，损坏文件不能冒充缓存命中。
    cached: async (input: string, owner?: string) => {
      await deps.ready?.()
      return !!(await read(remoteMediaIdentity(input, owner)))?.blob
    },
    mime: async (input: string, owner?: string) => {
      const key = remoteMediaIdentity(input, owner)
      return requested.get(key) || ''
    },
  })
}

/** 新标签共用 Web Locks，未实现的浏览器仍保留页内去重与持久退避。 */
export const resolveRemoteMedia = createRemoteMediaResolver({
  store: remoteMediaStore,
  revision: currentMediaVersion,
  ready: restoreMediaVersions,
  accessUrl: configuredWallpaperUrl,
  verifyMedia: verifyRemoteMedia,
  // 运行时媒体缓存不接入续期服务，403保留旧文件，不额外请求壁纸配置。
  fetch: (...args) => fetch(...args),
  lock: async (key, action) =>
    typeof navigator !== 'undefined' && navigator.locks ? await navigator.locks.request('xtab-media:' + key, action) : await action(),
  updated: (source) => {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('xtab:media-updated', { detail: { source } }))
  },
  persistenceFailure: () => {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('xtab:media-storage-failed'))
  },
})
