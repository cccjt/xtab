import type { WallpaperItem } from './wallpaper-picker'
import { resolveMediaAsset } from '../media-assets'
import { resolveRemoteMedia } from '../remote-media-cache'

export const LOCAL_WALLPAPER_LIMIT = 7
interface LocalMeta {
  id: string
  kind: 'image' | 'video'
  name: string
  mime: string
  updatedAt: number
  remote?: { id: string; url: string; thumb: string }
}
const urls = new Map<string, { src: string; thumb: string }>()
let queue: Promise<unknown> = Promise.resolve()

/** 同设备分区内串行修改清单，避免同时上传时超过原版七张限制。 */
function exclusive<T>(action: () => Promise<T>): Promise<T> {
  const task = queue.then(action, action)
  queue = task.catch(() => {})
  return task
}
/** 沿用原版 OPFS 目录名称，宿主传入 encodeURIComponent(state.key)。 */
async function root(namespace: string, create = false): Promise<FileSystemDirectoryHandle> {
  if (!namespace || /[\\/]/.test(namespace)) throw Error('壁纸设备分区无效')
  if (!navigator.storage?.getDirectory) throw Error('当前浏览器不支持本地文件')
  return (await navigator.storage.getDirectory()).getDirectoryHandle('xtab-wallpaper-' + namespace, { create })
}
/** 清单不存在表示首次使用；损坏清单不覆盖，避免丢失已有文件。 */
async function manifest(directory: FileSystemDirectoryHandle): Promise<LocalMeta[]> {
  let file: File
  try {
    file = await (await directory.getFileHandle('manifest.json')).getFile()
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') return []
    throw error
  }
  let value: any
  try {
    value = JSON.parse(await file.text())
  } catch {
    throw Error('本地壁纸清单已损坏')
  }
  if (!Array.isArray(value?.items)) throw Error('本地壁纸清单已损坏')
  return value.items
}
/** 完成写入后才确认持久化，文件流始终关闭。 */
async function write(directory: FileSystemDirectoryHandle, name: string, data: Blob) {
  const writer = await (await directory.getFileHandle(name, { create: true })).createWritable()
  try {
    await writer.write(data)
  } finally {
    await writer.close()
  }
}
async function writeManifest(directory: FileSystemDirectoryHandle, items: LocalMeta[]) {
  await write(directory, 'manifest.json', new Blob([JSON.stringify({ items })], { type: 'application/json' }))
}
/** 二进制地址仅驻留当前窗口，快照仍保存 opfs: 稳定地址。 */
async function mediaUrls(directory: FileSystemDirectoryHandle, key: string, meta: LocalMeta): Promise<{ src: string; thumb: string }> {
  const cached = urls.get(key)
  if (cached) return cached
  const item = await (await directory.getDirectoryHandle('items')).getDirectoryHandle(meta.id)
  const file = await (await item.getFileHandle('file')).getFile()
  const poster = await (await item.getFileHandle('poster.jpg')).getFile()
  const value = {
    src: URL.createObjectURL(file.type ? file : new Blob([file], { type: meta.mime })),
    thumb: URL.createObjectURL(poster.type ? poster : new Blob([poster], { type: 'image/jpeg' })),
  }
  urls.set(key, value)
  return value
}
/** 读取原版和自有版本共用清单，单张文件损坏时报告而不伪造卡片。 */
export async function listLocalWallpapers(namespace: string): Promise<WallpaperItem[]> {
  let directory: FileSystemDirectoryHandle
  try {
    directory = await root(namespace)
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') return []
    throw error
  }
  const items = await manifest(directory)
  return Promise.all(
    items.map(async (meta) => {
      const path = `opfs:xtab-wallpaper-${namespace}/${meta.id}`
      const media = await mediaUrls(directory, path, meta)
      return {
        id: meta.id,
        src: media.src,
        thumb: media.thumb,
        name: meta.name,
        type: meta.kind === 'video' ? 2 : 1,
        source: meta.kind === 'video' ? 'local-video' : 'local-image',
        localPath: path,
        localThumb: path + '/poster',
        remoteId: meta.remote?.id,
      }
    }),
  )
}

/** 将当前图片或视频缩成原版 960px 封面，视频取首个可解码帧。 */
async function cover(file: File, video: boolean): Promise<Blob> {
  const url = URL.createObjectURL(file)
  const media = video ? document.createElement('video') : new Image()
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => finish(Error('当前浏览器无法显示这个文件')), 10000)
      const finish = (error?: Error) => {
        clearTimeout(timer)
        media.removeEventListener(video ? 'loadeddata' : 'load', ready)
        media.removeEventListener('error', failed)
        if (error) reject(error)
        else resolve()
      }
      const ready = () => finish()
      const failed = () => finish(Error('当前浏览器无法显示这个文件'))
      media.addEventListener(video ? 'loadeddata' : 'load', ready)
      media.addEventListener('error', failed)
      if (media instanceof HTMLVideoElement) {
        media.preload = 'auto'
        media.muted = true
        media.playsInline = true
      }
      media.src = url
    })
    const width = media instanceof HTMLVideoElement ? media.videoWidth : media.naturalWidth
    const height = media instanceof HTMLVideoElement ? media.videoHeight : media.naturalHeight
    if (!width || !height) throw Error('无法生成壁纸封面')
    const scale = Math.min(1, 960 / width),
      canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw Error('无法生成壁纸封面')
    context.drawImage(media, 0, 0, canvas.width, canvas.height)
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error('无法生成壁纸封面'))), 'image/jpeg', 0.85),
    )
  } finally {
    URL.revokeObjectURL(url)
    media.removeAttribute('src')
    if (media instanceof HTMLVideoElement) media.load()
  }
}

/** 本地上传原子加入清单；沿用原版图片 30MB、视频 200MB、最多七张。 */
export function saveLocalWallpaper(namespace: string, file: File): Promise<WallpaperItem> {
  return exclusive(async () => {
    const video = file.type.startsWith('video/') || /\.(mp4|webm|ogg|ogv|mov|m4v)$/i.test(file.name)
    if (!video && !file.type.startsWith('image/') && !/\.(jpe?g|png|gif|webp|bmp|avif|jfif)$/i.test(file.name))
      throw Error('请选择图片或视频')
    if (file.size <= 0 || file.size > (video ? 200 : 30) * 1024 * 1024) throw Error(video ? '视频不能超过 200MB' : '图片不能超过 30MB')
    const directory = await root(namespace, true),
      items = await manifest(directory)
    if (items.length >= LOCAL_WALLPAPER_LIMIT) throw Error(`最多保存 ${LOCAL_WALLPAPER_LIMIT} 个`)
    const poster = await cover(file, video)
    const mime = file.type || (video ? 'video/mp4' : 'image/jpeg')
    const meta: LocalMeta = {
      id: crypto.randomUUID().replaceAll('-', ''),
      kind: video ? 'video' : 'image',
      name: file.name || '本地壁纸',
      mime,
      updatedAt: Date.now(),
    }
    const container = await directory.getDirectoryHandle('items', { create: true })
    const entry = await container.getDirectoryHandle(meta.id, { create: true })
    try {
      await write(entry, 'file', file)
      await write(entry, 'poster.jpg', poster)
      await writeManifest(directory, [meta, ...items])
    } catch (error) {
      await container.removeEntry(meta.id, { recursive: true }).catch(() => {})
      throw error
    }
    try {
      await navigator.storage.persist?.()
    } catch {
      /* 不能持久保护时，仍保留已成功落盘的文件。 */
    }
    return (await listLocalWallpapers(namespace)).find((item) => item.id === meta.id)!
  })
}

/** 删除先更新清单，再释放指定记录；不清理其他账号或目录。 */
export function removeLocalWallpaper(namespace: string, id: string): Promise<void> {
  return exclusive(async () => {
    const directory = await root(namespace),
      items = await manifest(directory)
    if (!items.some((item) => item.id === id)) return
    await writeManifest(
      directory,
      items.filter((item) => item.id !== id),
    )
    await (await directory.getDirectoryHandle('items')).removeEntry(id, { recursive: true })
    releasePickerWallpaperUrls(`opfs:xtab-wallpaper-${namespace}/${id}`)
  })
}

/** 渲染时解析稳定地址；外置素材失败使用内置背景，不改写用户的壁纸配置。 */
export async function resolvePickerWallpaper(
  wallpaper: { src?: unknown; thumb?: unknown },
  owner?: string,
  cacheOnly = false,
): Promise<{ src: string; thumb: string }> {
  const src = String(wallpaper.src || ''),
    thumb = String(wallpaper.thumb || '')
  if (!src.startsWith('opfs:')) {
    // 网页跨域图片可能只能直接展示；扩展下载失败必须抛给宿主保留画面/续期。
    const resolve = async (input: string) => {
      if (!input.startsWith('https://') || typeof window === 'undefined')
        return cacheOnly ? resolveMediaAsset(input, true) : resolveMediaAsset(input)
      try {
        return await (cacheOnly ? resolveRemoteMedia(input, owner, true) : resolveRemoteMedia(input, owner))
      } catch (error) {
        if (cacheOnly) return ''
        if (
          typeof location !== 'undefined' &&
          /^https?:$/.test(location.protocol) &&
          !/^https:\/\/api\.ycwlsoft\.com\/xtab\/wallpapers\/official\//.test(input)
        )
          return input
        throw error
      }
    }
    const resolved = await resolve(src)
    // 封面失败不应挡住已缓存的主媒体，更不能让视频把自身当作 poster。
    const preview = thumb === src ? resolved : await resolve(thumb).catch(() => '')
    // 只读未命中显式返回空，由桌面保留当前画面并在后台补齐，不回退到远程URL。
    return { src: resolved || (!cacheOnly && src ? '/media/assets/startup-wallpaper.svg' : ''), thumb: preview }
  }
  const match = src.match(/^opfs:xtab-wallpaper-([^/]+)\/([^/?]+)(?:\?.*)?$/)
  if (!match) throw Error('本地壁纸地址无效')
  const [, namespace, id] = match
  const directory = await root(namespace!)
  const meta = (await manifest(directory)).find((entry) => entry.id === id)
  if (!meta) throw Error('本地壁纸文件不存在')
  return mediaUrls(directory, `opfs:xtab-wallpaper-${namespace}/${id}`, meta)
}

/** 账号切换或宿主卸载时释放；可选 path 只释放刚删除的一张。 */
export function releasePickerWallpaperUrls(path?: string) {
  for (const [key, media] of urls)
    if (!path || key === path) {
      URL.revokeObjectURL(media.src)
      URL.revokeObjectURL(media.thumb)
      urls.delete(key)
    }
}
