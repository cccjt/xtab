/** 自定义 MP4 可能没有独立封面，视频地址不能作为图片或 poster 使用。 */
export function wallpaperPoster(wallpaper) {
  const thumb = String(wallpaper.thumb || '')
  return Number(wallpaper.type) === 2 && thumb === wallpaper.src ? '' : thumb
}

/** 应用视频以首帧可解码为准，不再把封面图片能否加载作为视频播放的前提。 */
export function preloadWallpaper(wallpaper) {
  return new Promise((resolve, reject) => {
    const video = Number(wallpaper.type) === 2
    const media = video ? document.createElement('video') : new Image()
    const event = video ? 'loadeddata' : 'load'
    let settled = false
    const finish = (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      media.removeEventListener(event, ready)
      media.removeEventListener('error', failed)
      // 探测节点不进入 DOM，完成后停止继续下载；实际播放交给桌面视频元素。
      media.removeAttribute('src')
      if (video) media.load()
      if (error) reject(error)
      else resolve()
    }
    const ready = () => finish()
    const failed = () => finish(new Error(video ? '视频无法播放' : '图片无法加载'))
    const timer = setTimeout(failed, 30000)
    media.addEventListener(event, ready)
    media.addEventListener('error', failed)
    if (video) {
      media.preload = 'auto'
      media.muted = true
      media.playsInline = true
    }
    media.src = wallpaper.src
  })
}
