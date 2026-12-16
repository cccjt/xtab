import { wallpaperService } from '../wallpaper-service'
import { assetPath } from './layout'
import { resolvePickerWallpaper } from './wallpaper-local'
import { hasCachedRemoteMedia, resolvedRemoteMediaMime, rememberOfficialMediaAlias } from '../remote-media-cache'

export interface WallpaperPreview {
  src: string
  thumb: string
  type: number
}
type Wallpaper = { src?: unknown; thumb?: unknown; type?: unknown }

/** 旧快照中可能保存旧版 /app/xtab 前缀，进入解析前统一改写成新版 /xtab 路径。 */
function normalizeMediaUrl(value: string): string {
  return value.replace(
    /^(https:\/\/api\.ycwlsoft\.com)?\/app\/(xtab\/wallpapers\/)/,
    (_match, origin: string, rest: string) => (origin || '') + '/' + rest,
  )
}

/** API 媒体路径不能走旧静态资源的 /xtab → /media 迁移；运行时只使用新版 /xtab 路径。 */
function mediaPath(value: string): string {
  const normalized = normalizeMediaUrl(value)
  return normalized.startsWith('/xtab/wallpapers/') ? 'https://api.ycwlsoft.com' + normalized : assetPath(normalized)
}

/** 只匹配本站官方媒体，避免把用户自定义地址误当成续期接口参数；仅校验新版 /xtab 地址。 */
export function officialPreviewId(src: string): string {
  return (
    normalizeMediaUrl(src).match(/^(?:https:\/\/api\.ycwlsoft\.com)?\/xtab\/wallpapers\/official\/media\/([0-9a-f]{32})(?:\?|$)/)?.[1] || ''
  )
}

/** 视频本身不能作为 poster；兼容旧数据把 thumb 保存成媒体地址的情况。 */
export function previewPoster(src: string, thumb: string, type: number): string {
  if (type !== 2) return thumb || src
  return thumb === src || /\.mp4(?:[?#]|$)/i.test(thumb) || !!officialPreviewId(thumb) ? '' : thumb
}

/** 配置地址是显示依据；普通渲染不单独取配置，只有显式下载操作可申请新签名。 */
export async function resolveWallpaperPreview(
  wallpaper: Wallpaper,
  forceRenew = false,
  request: typeof wallpaperService = wallpaperService,
  owner?: string,
  cacheOnly = false,
): Promise<WallpaperPreview> {
  let src = mediaPath(String(wallpaper.src || '')),
    thumb = mediaPath(String(wallpaper.thumb || ''))
  let type = Number(wallpaper.type) || 1
  const originalSrc = src
  const originalThumb = thumb
  let renewedSrc = '',
    renewedThumb = ''
  const id = officialPreviewId(src)
  const cached = !cacheOnly && forceRenew && id && (await hasCachedRemoteMedia(src, owner))
  /** 类型跟随本次返回的Blob，后台版本更新不能让旧快照把视频当图片解码。 */
  const resolve = async () => {
    const original = src
    const media = await (cacheOnly ? resolvePickerWallpaper({ src, thumb }, owner, true) : resolvePickerWallpaper({ src, thumb }, owner))
    const mime = await resolvedRemoteMediaMime(original, owner)
    if (mime.startsWith('video/')) type = 2
    else if (mime.startsWith('image/')) type = 1
    src = media.src
    thumb = media.thumb
  }
  const renew = async () => {
    const renewed = (await request({ action: 'officialResolve', id })) as { url?: string; thumb?: string; type?: number }
    if (!renewed?.url) throw Error('壁纸地址刷新失败')
    src = renewed.url
    renewedSrc = src
    thumb = renewed.thumb || ''
    renewedThumb = thumb
    type = Number(renewed.type) || type
  }
  if (!cacheOnly && forceRenew && id && !cached) {
    await renew()
  }
  // 缺失、过期或403都不自动续期；保留配置，等待统一配置更新或用户主动选择。
  await resolve()
  // 续期结果落盘后把旧快照地址关联过去，避免下次刷新再次领票和下载。
  if (renewedSrc && owner) {
    await rememberOfficialMediaAlias(originalSrc, renewedSrc, owner).catch(() => {})
    if (originalThumb && renewedThumb) await rememberOfficialMediaAlias(originalThumb, renewedThumb, owner).catch(() => {})
  }
  return { src, thumb: previewPoster(src, thumb, type), type }
}
