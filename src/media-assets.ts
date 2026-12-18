import catalog from './media-assets.json'
import { legacyResourceRoot } from './native-model'
import { mediaManifest, mediaLock, notifyMediaChanged, validateMediaManifest, type MediaAsset } from './media-manifest'

interface Dependencies {
  extension: () => boolean
  read: (key: string) => Promise<Blob | undefined>
  write: (key: string, blob: Blob) => Promise<void>
  fetch: typeof fetch
  objectUrl: (blob: Blob) => string
  asset?: (path: string) => Promise<MediaAsset | undefined>
  lock?: <T>(name: string, operation: () => Promise<T>) => Promise<T>
  current?: (path: string) => Promise<MediaAsset | undefined>
  publish?: (asset: MediaAsset) => Promise<void>
  retry?: (key: string) => Promise<{ at: number; failures: number } | undefined>
  fail?: (key: string, retry: { at: number; failures: number }) => Promise<void>
  changed?: (path: string) => void
}
const entries = new Map(catalog.assets.map((entry) => [entry.path, entry]))

/** 只归一化扩展自身地址和历史本地根路径，用户外部地址不参与资源重写。 */
export function resourcePath(input: string): string {
  let value = input
  if (!value.startsWith('/')) {
    try {
      const url = new URL(value)
      if (typeof location === 'undefined' || url.protocol !== location.protocol || url.host !== location.host) return value
      value = url.pathname
    } catch {
      return value
    }
  }
  const legacy = legacyResourceRoot()
  if (value.startsWith(legacy)) value = '/media/' + value.slice(legacy.length)
  if (value.startsWith('/xtab/')) value = '/media/' + value.slice(6)
  return value.split(/[?#]/)[0]!
}

/** 只在扩展环境接管清单内文件，网页继续使用随站点部署的原路径。 */
export function isRemoteMedia(input: string): boolean {
  return typeof location !== 'undefined' && /^(chrome|moz)-extension:$/.test(location.protocol) && mediaManifest.has(resourcePath(input))
}

/** 对存储和下载设置期限，失败不阻塞桌面启动。 */
async function bounded<T>(operation: Promise<T>, milliseconds: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error('资源操作超时')), milliseconds)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

/** 每次事务结束关闭连接，升级或浏览器退出不会留下长期阻塞的连接。 */
function stored<T>(mode: IDBTransactionMode, key: string, value?: T): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    let expired = false
    let db: IDBDatabase | undefined
    const timer = setTimeout(() => {
      expired = true
      db?.close()
      reject(Error('资源存储超时'))
    }, 2000)
    const finish = (error?: unknown, result?: T) => {
      clearTimeout(timer)
      db?.close()
      if (error) reject(error)
      else resolve(result)
    }
    try {
      const request = indexedDB.open('xtab-static-media-v1', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('files')
      request.onerror = () => finish(request.error || Error('资源库不可用'))
      request.onsuccess = () => {
        db = request.result
        if (expired) {
          db.close()
          return
        }
        try {
          const transaction = db.transaction('files', mode)
          const query = value !== undefined ? transaction.objectStore('files').put(value, key) : transaction.objectStore('files').get(key)
          transaction.oncomplete = () => finish(undefined, value ?? query.result)
          transaction.onerror = transaction.onabort = () => finish(transaction.error || Error('资源事务失败'))
        } catch (error) {
          finish(error)
        }
      }
    } catch (error) {
      finish(error)
    }
  })
}

/** 同页合并、跨页锁及持久失败退避；新版本下载失败时继续显示已验证的旧版本。 */
export function createMediaResolver(deps: Dependencies): (input: string, cacheOnly?: boolean) => Promise<string> {
  const urls = new Map<string, string>()
  const pending = new Map<string, Promise<string>>()
  const reads = new Map<string, Promise<string>>()
  const waiters: (() => void)[] = []
  let active = 0
  const acquire = async () => {
    if (active < 4) active++
    else await new Promise<void>((resolve) => waiters.push(resolve))
  }
  const release = () => {
    const next = waiters.shift()
    if (next) next()
    else active--
  }
  const matches = async (blob: Blob, asset: MediaAsset) => {
    if (blob.size !== asset.size) return false
    const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
    return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('') === asset.sha256
  }
  const asUrl = (blob: Blob, key: string) => {
    if (!urls.has(key)) urls.set(key, deps.objectUrl(blob))
    return urls.get(key)!
  }
  const cached = (asset: MediaAsset): Promise<string> => {
    if (urls.has(asset.sha256)) return Promise.resolve(urls.get(asset.sha256)!)
    if (reads.has(asset.sha256)) return reads.get(asset.sha256)!
    // 仅合并在途本地读取和校验，完成后释放，不增加新的持久缓存。
    const task = (async () => {
      const blob = await bounded(deps.read(asset.sha256), 2200).catch(() => undefined)
      return blob instanceof Blob && (await matches(blob, asset)) ? asUrl(blob, asset.sha256) : ''
    })().finally(() => reads.delete(asset.sha256))
    reads.set(asset.sha256, task)
    return task
  }
  // 更新任务按摘要串行，拿锁后再查持久文件，其他标签完成下载后无需重复请求。
  const obtain = (asset: MediaAsset): Promise<string> => {
    const key = asset.sha256
    if (urls.has(key)) return Promise.resolve(urls.get(key)!)
    if (pending.has(key)) return pending.get(key)!
    const task = (async () => {
      await acquire()
      const load = async () => {
        const existing = await cached(asset)
        if (existing) return existing
        const retry = await deps.retry?.(key).catch(() => undefined)
        if (retry && retry.at > Date.now() && retry.at < Date.now() + 360000) return ''
        const controller = new AbortController()
        try {
          const blob = await bounded(
            (async () => {
              const response = await deps.fetch(catalog.base + asset.url, {
                credentials: 'omit',
                redirect: 'error',
                signal: controller.signal,
              })
              const mime = response.headers.get('content-type')?.split(';')[0]?.trim()
              if (!response.ok || (mime !== asset.type && !(asset.type === 'image/x-icon' && mime === 'image/vnd.microsoft.icon')))
                throw Error('资源响应无效')
              const reader = response.body?.getReader()
              if (!reader) throw Error('资源内容为空')
              const chunks: Uint8Array<ArrayBuffer>[] = []
              let length = 0
              while (true) {
                const next = await reader.read()
                if (next.done) break
                length += next.value.byteLength
                if (length > asset.size) {
                  await reader.cancel()
                  throw Error('资源长度异常')
                }
                chunks.push(new Uint8Array(next.value))
              }
              const result = new Blob(chunks, { type: asset.type })
              if (!(await matches(result, asset))) throw Error('资源摘要不符')
              return result
            })(),
            12000,
          )
          // 文件成功落盘后才切换稳定指针；无空间时仍可显示本页已下载内容。
          const persisted = await bounded(deps.write(key, blob), 2200).then(
            () => true,
            () => false,
          )
          if (persisted) await deps.publish?.(asset).catch(() => undefined)
          const url = asUrl(blob, key)
          deps.changed?.(asset.path)
          return url
        } catch {
          const failures = Math.min((retry?.failures || 0) + 1, 5)
          await deps.fail?.(key, { failures, at: Date.now() + Math.min(300000, 30000 * 2 ** (failures - 1)) }).catch(() => undefined)
          return ''
        } finally {
          controller.abort()
        }
      }
      try {
        return await (deps.lock ? deps.lock('asset:' + key, load) : load())
      } catch {
        return ''
      } finally {
        release()
      }
    })().finally(() => pending.delete(key))
    pending.set(key, task)
    return task
  }
  return async (input, cacheOnly = false) => {
    if (!deps.extension()) return input
    const path = resourcePath(input)
    const asset = deps.asset ? await deps.asset(path) : entries.get(path)
    if (!asset) return input
    if (urls.has(asset.sha256)) return urls.get(asset.sha256)!
    // 图标和壁纸的缓存命中均先返回，不进入下载队列或跨页网络锁。
    const current = await cached(asset)
    if (current) return current
    const previous = (await deps.current?.(path).catch(() => undefined)) || entries.get(path)
    if (previous && previous.sha256 !== asset.sha256) {
      const old = await cached(previous)
      if (old) {
        if (!cacheOnly) void obtain(asset)
        return old
      }
    }
    return cacheOnly ? '' : obtain(asset)
  }
}

/** 持久缓存适配器独立于环境识别，便于浏览器中验证真实 IndexedDB 生命周期。 */
export const mediaStorage = {
  read: (key) => stored<Blob>('readonly', key),
  write: async (key, blob) => {
    await stored('readwrite', key, blob)
  },
} satisfies Pick<Dependencies, 'read' | 'write'>

export const resolveMediaAsset = createMediaResolver({
  extension: () => typeof location !== 'undefined' && /^(chrome|moz)-extension:$/.test(location.protocol),
  ...mediaStorage,
  asset: (path) => mediaManifest.get(path),
  lock: mediaLock,
  current: async (path) => {
    const asset = await stored<MediaAsset>('readonly', 'current:' + path)
    return asset ? validateMediaManifest({ ...catalog, assets: [asset] }).assets[0] : undefined
  },
  publish: async (asset) => {
    await stored('readwrite', 'current:' + asset.path, asset)
  },
  retry: (key) => stored('readonly', 'retry:' + key),
  fail: async (key, value) => {
    await stored('readwrite', 'retry:' + key, value)
  },
  changed: notifyMediaChanged,
  fetch: (input, init) => fetch(input, init),
  objectUrl: (blob) => URL.createObjectURL(blob),
})
