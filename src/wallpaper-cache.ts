type Wallpaper = { src?: unknown; thumb?: unknown; type?: unknown }
export interface WallpaperRecord {
  key: string
  media: Blob
  cover: Blob
}
export interface WallpaperStore {
  select(key: string): Promise<WallpaperRecord | undefined>
  commit(record: WallpaperRecord): Promise<boolean>
}
const official = /^https:\/\/api\.ycwlsoft\.com\/xtab\/wallpapers\/official\/(?:media|cover)\/[0-9a-f]{32}(?=[?#]|$)/
/** 官方签名不属于壁纸身份；其他图片保留查询参数，账号互不复用私有文件。 */
export function wallpaperIdentity(owner: string, wallpaper: Wallpaper): string {
  const strip = (value: unknown) => String(value || '').match(official)?.[0] || String(value || '')
  return JSON.stringify([owner, String(wallpaper.type), strip(wallpaper.src), strip(wallpaper.thumb)])
}
/** 只缓存可下载的图片或视频；渐变、随包资源及已有本地文件沿用原存储。 */
function downloadable(wallpaper: Wallpaper): boolean {
  return ['0', '1', '2', '4'].includes(String(wallpaper.type)) && /^https:\/\//.test(String(wallpaper.src || ''))
}
let database: Promise<IDBDatabase> | undefined
/** 一个二进制槽位和一个选择标记，事务保证跨标签页迟到下载不会覆盖新选择。 */
function openDatabase(): Promise<IDBDatabase> {
  return (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('xtab-wallpaper-v1', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('wallpaper')
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close()
        database = undefined
      }
      resolve(request.result)
    }
    request.onerror = () => reject(request.error)
  }).catch((error) => {
    database = undefined
    throw error
  }))
}
const persistentStore: WallpaperStore = {
  /** 选择变化只改标记，下载失败仍保留上次成功的完整文件。 */
  async select(key) {
    const db = await openDatabase()
    return new Promise((resolve, reject) => {
      const tx = db.transaction('wallpaper', 'readwrite'),
        store = tx.objectStore('wallpaper')
      store.put(key, 'wanted')
      const request = store.get('current')
      tx.oncomplete = () => resolve(request.result?.key === key ? request.result : undefined)
      tx.onabort = () => reject(tx.error || Error('壁纸缓存读取失败'))
    })
  },
  /** 媒体和封面同一事务覆盖，磁盘始终只有当前一份壁纸。 */
  async commit(record) {
    const db = await openDatabase()
    return new Promise((resolve, reject) => {
      const tx = db.transaction('wallpaper', 'readwrite'),
        store = tx.objectStore('wallpaper')
      let written = false
      const request = store.get('wanted')
      request.onsuccess = () => {
        if (request.result === record.key) {
          store.put(record, 'current')
          written = true
        }
      }
      tx.oncomplete = () => resolve(written)
      tx.onabort = () => reject(tx.error || Error('壁纸缓存写入失败'))
    })
  },
}
const objectUrls = new Set<string>()
/** iframe 重建或宿主关闭时释放本页对象地址，IndexedDB 文件仍然保留。 */
export function releaseWallpaperUrls() {
  for (const url of objectUrls) URL.revokeObjectURL(url)
  objectUrls.clear()
}
/** 可信宿主下载二进制；桥接只回传对象地址，避免大视频经过 JSON/Base64 消息。 */
export function createWallpaperCache(store: WallpaperStore, fetcher: typeof fetch = fetch) {
  const pending = new Map<string, Promise<unknown>>()
  return async (owner: string, params: { action?: unknown; wallpaper?: Wallpaper }) => {
    const wallpaper = params.wallpaper || {},
      key = wallpaperIdentity(owner, wallpaper)
    if (params.action === 'read') {
      const record = await store.select(key)
      if (!record || !downloadable(wallpaper)) return null
      const src = URL.createObjectURL(record.media),
        thumb = record.cover === record.media ? src : URL.createObjectURL(record.cover)
      objectUrls.add(src)
      objectUrls.add(thumb)
      return { src, thumb }
    }
    if (params.action !== 'save' || !downloadable(wallpaper)) return null
    if (pending.has(key)) return pending.get(key)
    // 下载不阻塞首屏；中途失败、无空间或超时均不清除旧文件。
    const task = (async () => {
      const controller = new AbortController(),
        timer = setTimeout(() => controller.abort(), 120000)
      try {
        const download = async (url: string) => {
          if (!/^https:\/\//.test(url)) throw Error('壁纸地址无效')
          const response = await fetcher(url, { credentials: 'omit', signal: controller.signal, referrerPolicy: 'no-referrer' })
          if (!response.ok) throw Error(`壁纸下载失败 (${response.status})`)
          const blob = await response.blob()
          if (!blob.size || !/^(image|video)\//.test(blob.type)) throw Error('壁纸内容无效')
          return blob
        }
        const src = String(wallpaper.src),
          thumb = String(wallpaper.thumb || src)
        const media = await download(src),
          cover = thumb === src ? media : await download(thumb)
        return await store.commit({ key, media, cover })
      } finally {
        clearTimeout(timer)
      }
    })().finally(() => pending.delete(key))
    pending.set(key, task)
    return task
  }
}
export const wallpaperCache = createWallpaperCache(persistentStore)
