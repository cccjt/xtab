/** 静态骨架跨越 Vue 挂载，桌面与壁纸首帧完成后只退出一次。 */
export function installStartupScreen(doc: Document = document, events: EventTarget = window) {
  let desktopReady = false
  let wallpaperReady = false
  let finished = false
  let waitTimer: ReturnType<typeof setTimeout> | undefined
  let removeTimer: ReturnType<typeof setTimeout> | undefined
  const screen = doc.getElementById('xtab-startup')

  /** 清除启动监听，避免后续切换壁纸再次触发首屏动画。 */
  function unlisten() {
    clearTimeout(waitTimer)
    events.removeEventListener('xtab-desktop-ready', desktop)
    events.removeEventListener('xtab-wallpaper-settled', wallpaper)
    events.removeEventListener('xtab-startup-error', reveal)
  }
  /** 同时淡入桌面、淡出遮罩；保留遮罩至 CSS 过渡结束。 */
  function reveal() {
    if (finished) return
    finished = true
    unlisten()
    doc.documentElement.classList.remove('xtab-starting')
    removeTimer = setTimeout(() => screen?.remove(), 320)
  }
  /** 弱网下只限制壁纸等待，不让用户一直停在不可操作的骨架。 */
  function desktop() {
    if (desktopReady) return
    desktopReady = true
    if (wallpaperReady) reveal()
    else waitTimer = setTimeout(reveal, 1800)
  }
  /** 缓存壁纸可能先于桌面初始化完成，记录结果后等待两者汇合。 */
  function wallpaper() {
    wallpaperReady = true
    if (desktopReady) reveal()
  }
  events.addEventListener('xtab-desktop-ready', desktop)
  events.addEventListener('xtab-wallpaper-settled', wallpaper)
  events.addEventListener('xtab-startup-error', reveal)
  // 热更新或宿主卸载时恢复可见性并释放全部资源。
  return () => {
    finished = true
    unlisten()
    clearTimeout(removeTimer)
    doc.documentElement.classList.remove('xtab-starting')
    screen?.remove()
  }
}
