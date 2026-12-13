import catalog from './media-assets.json'
import { legacyResourceRoot } from './native-model'

interface Dependencies {
  extension: () => boolean
  read: (key: string) => Promise<Blob | undefined>
  write: (key: string, blob: Blob) => Promise<void>
  fetch: typeof fetch
  objectUrl: (blob: Blob) => string
}
const entries = new Map(catalog.assets.map((entry) => [entry.path, entry]))

/** 只归一化扩展自身地址和历史本地根路径，用户外部地址不参与资源重写。 */
function resourcePath(input: string): string {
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
  return typeof location !== 'undefined' && /^(chrome|moz)-extension:$/.test(location.protocol) && entries.has(resourcePath(input))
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
function stored(mode: IDBTransactionMode, key: string, blob?: Blob): Promise<Blob | undefined> {
  return new Promise((resolve, reject) => {
    let expired = false
    let db: IDBDatabase | undefined
    const timer = setTimeout(() => {
      expired = true
      db?.close()
      reject(Error('资源存储超时'))
    }, 2000)
    const finish = (error?: unknown, result?: Blob) => {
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
          const query = blob ? transaction.objectStore('files').put(blob, key) : transaction.objectStore('files').get(key)
          transaction.oncomplete = () => finish(undefined, blob || query.result)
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

/** 创建页面级解析器：相同摘要合并、下载最多四路，缓存内容经校验后才能显示。 */
export function createMediaResolver(deps: Dependencies): (input: string) => Promise<string> {
  const urls = new Map<string, string>()
  const pending = new Map<string, Promise<string>>()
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
  const matches = async (blob: Blob, asset: (typeof catalog.assets)[number]) => {
    if (blob.size !== asset.size) return false
    const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
    return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('') === asset.sha256
  }
  return async (input) => {
    if (!deps.extension()) return input
    const asset = entries.get(resourcePath(input))
    if (!asset) return input
    const key = asset.sha256
    if (urls.has(key)) return urls.get(key)!
    if (pending.has(key)) return pending.get(key)!
    const operation = (async () => {
      await acquire()
      try {
        let blob = await bounded(deps.read(key), 2200).catch(() => undefined)
        if (!(blob instanceof Blob) || !(await matches(blob, asset))) {
          const controller = new AbortController()
          try {
            blob = await bounded(
              (async () => {
                const response = await deps.fetch(catalog.base + asset.url, {
                  credentials: 'omit',
                  redirect: 'error',
                  signal: controller.signal,
                })
                const mime = response.headers.get('content-type')?.split(';')[0]?.trim()
                if (!response.ok || (mime !== asset.type && !(asset.type === 'image/x-icon' && mime === 'image/vnd.microsoft.icon')))
                  throw Error('资源响应无效')
                // 流式限制实际响应大小，错误页或超大响应不得进入内存缓存。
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
          } finally {
            controller.abort()
          }
          // 配额不足不影响本次显示，但不能宣称已获得持久离线缓存。
          await bounded(deps.write(key, blob), 2200).catch(() => undefined)
        }
        const url = deps.objectUrl(blob)
        urls.set(key, url)
        return url
      } catch {
        return ''
      } finally {
        release()
      }
    })()
    pending.set(key, operation)
    try {
      return await operation
    } finally {
      pending.delete(key)
    }
  }
}

/** 持久缓存适配器独立于环境识别，便于浏览器中验证真实 IndexedDB 生命周期。 */
export const mediaStorage = {
  read: (key) => stored('readonly', key),
  write: async (key, blob) => {
    await stored('readwrite', key, blob)
  },
} satisfies Pick<Dependencies, 'read' | 'write'>

export const resolveMediaAsset = createMediaResolver({
  extension: () => typeof location !== 'undefined' && /^(chrome|moz)-extension:$/.test(location.protocol),
  ...mediaStorage,
  fetch: (input, init) => fetch(input, init),
  objectUrl: (blob) => URL.createObjectURL(blob),
})
