import { wallpaperService } from '../wallpaper-service'
import { assetPath } from './layout'
import { resolvePickerWallpaper } from './wallpaper-local'

export interface WallpaperPreview {
  src: string
  thumb: string
  type: number
}
type Wallpaper = { src?: unknown; thumb?: unknown; type?: unknown }

/** API 媒体路径不能走旧静态资源的 /xtab → /media 迁移。 */
function mediaPath(value: string): string {
  return value.startsWith('/xtab/wallpapers/') ? 'https://api.ycwlsoft.com' + value : assetPath(value)
}

/** 只匹配本站官方媒体，避免把用户自定义地址误当成续期接口参数。 */
export function officialPreviewId(src: string): string {
  return src.match(/^(?:https:\/\/api\.ycwlsoft\.com)?\/xtab\/wallpapers\/official\/media\/([0-9a-f]{32})(?:\?|$)/)?.[1] || ''
}

/** 视频本身不能作为 poster；兼容旧数据把 thumb 保存成媒体地址的情况。 */
export function previewPoster(src: string, thumb: string, type: number): string {
  if (type !== 2) return thumb || src
  return thumb === src || /\.mp4(?:[?#]|$)/i.test(thumb) || !!officialPreviewId(thumb) ? '' : thumb
}

/** 只解析显示地址，不修改快照；过期官方地址通过原续期服务重新签发。 */
export async function resolveWallpaperPreview(
  wallpaper: Wallpaper,
  forceRenew = false,
  request: typeof wallpaperService = wallpaperService,
): Promise<WallpaperPreview> {
  let { src, thumb } = await resolvePickerWallpaper(wallpaper)
  let type = Number(wallpaper.type) || 1
  const id = officialPreviewId(src)
  const expires = id ? Number(new URL(src, 'https://api.ycwlsoft.com').searchParams.get('e')) : 0
  if (id && (forceRenew || !expires || expires * 1000 <= Date.now() + 60000)) {
    const renewed = (await request({ action: 'officialResolve', id })) as { url?: string; thumb?: string; type?: number }
    if (!renewed?.url) throw Error('壁纸地址刷新失败')
    src = renewed.url
    thumb = renewed.thumb || ''
    type = Number(renewed.type) || type
  }
  src = mediaPath(src)
  thumb = mediaPath(thumb)
  return { src, thumb: previewPoster(src, thumb, type), type }
}
