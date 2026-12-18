export interface RenderedWallpaper {
  src: string
  type: number
  thumb: string
}
export interface WallpaperColors {
  bg: string
  text: string
}
export interface WallpaperFailure {
  wallpaper: RenderedWallpaper
  previous: RenderedWallpaper | null
  error: Error
  local: boolean
}
export interface WallpaperSwitchEnd {
  wallpaper: RenderedWallpaper
  status: 'applied' | 'failed' | 'cancelled'
}

/** 当前参考 getMainColor 已禁用远程取色；纯色使用 an 分支的独立默认色。 */
export function wallpaperColors(type: number): WallpaperColors {
  return { bg: type === 3 ? '0,0,0' : '34,34,34', text: '#fff' }
}

/** 停止解码并断开媒体源；已展示、取消和迟到的视频使用同一释放路径。 */
export function releaseWallpaperVideo(video: HTMLVideoElement) {
  video.onloadeddata = null
  video.pause()
  video.removeAttribute('src')
  video.removeAttribute('poster')
  video.load()
}

/** 沿用 wallpaper-media 的解码标准，并支持取消被后续切换取代的探测。 */
export function preloadDesktopWallpaper(
  wallpaper: RenderedWallpaper,
  signal: AbortSignal,
  onDecoded?: (media?: HTMLImageElement | HTMLVideoElement) => void,
): Promise<HTMLVideoElement | undefined> {
  if (signal.aborted) return Promise.reject(new DOMException('壁纸切换已取消', 'AbortError'))
  if (wallpaper.type === 3) {
    onDecoded?.()
    return Promise.resolve(undefined)
  }
  return new Promise((resolve, reject) => {
    const video = wallpaper.type === 2
    const media = video ? document.createElement('video') : new Image()
    const event = video ? 'loadeddata' : 'load'
    let settled = false
    /** 成功的视频转交播放层；其他出口释放媒体源，所有出口都移除监听与超时。 */
    const finish = (error?: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      media.removeEventListener(event, ready)
      media.removeEventListener('error', failed)
      signal.removeEventListener('abort', abort)
      if (video && error) releaseWallpaperVideo(media as HTMLVideoElement)
      else if (!video) media.removeAttribute('src')
      if (error) reject(error)
      else resolve(video ? (media as HTMLVideoElement) : undefined)
    }
    // 释放媒体地址之前复用已解码像素生成首屏预览，避免第二次读取或下载。
    const ready = () => {
      if (settled) return
      try {
        onDecoded?.(media)
        finish()
      } catch (error) {
        finish(error instanceof Error ? error : Error('壁纸首帧处理失败'))
      }
    }
    const failed = () => finish(Error(video ? '视频无法播放' : '图片无法加载'))
    const abort = () => finish(new DOMException('壁纸切换已取消', 'AbortError'))
    const timer = setTimeout(failed, 30000)
    media.addEventListener(event, ready)
    media.addEventListener('error', failed)
    signal.addEventListener('abort', abort, { once: true })
    if (video) {
      const element = media as HTMLVideoElement
      element.preload = 'auto'
      element.muted = true
      element.playsInline = true
    }
    media.src = wallpaper.src
  })
}
