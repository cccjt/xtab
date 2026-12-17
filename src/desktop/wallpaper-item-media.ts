import type { WallpaperItem } from './wallpaper-picker'
import { resolveWallpaperPreview } from './wallpaper-preview'

/** 同一抖音作品的备用 CDN 依次下载，成功后返回可保存原地址与本地显示地址。 */
export async function resolveWallpaperItem(item: WallpaperItem, owner: string, resolve = resolveWallpaperPreview) {
  const candidates = [...new Set([item.localPath || item.src, ...(item.source === 'douyin' ? item.urls || [] : [])])].slice(0, 6)
  let failure: unknown = Error('壁纸暂不可用，请刷新列表后重试')
  for (const src of candidates) {
    try {
      const media = await resolve({ ...item, src, thumb: item.localThumb || item.thumb }, false, undefined, owner)
      // 网页端一般图片允许直链回退；抖音必须确实下载成功，才能缓存和保存选择。
      if (item.source === 'douyin' && !media.src.startsWith('blob:')) throw Error('抖音壁纸下载失败，请刷新列表后重试')
      return { item: { ...item, src }, media }
    } catch (error) {
      failure = error
    }
  }
  throw failure
}
