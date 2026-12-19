/** 原版桌面滚轮所需的实时状态，避免复制宿主快照或绑定参考包全局变量。 */
export interface DesktopGridScrollOptions {
  main: HTMLElement
  active: () => string
  groups: () => { id: string }[]
  config: () => {
    layout?: { view?: unknown }
    sidebar?: { mouseGroup?: unknown }
    icon?: { iconSize?: unknown }
  }
  blocked?: () => boolean
  /** 弹窗或浮层打开时锁住桌面滚轮；与忙碌状态分开，锁定时连原生滚动一并阻止。 */
  scrollLocked?: () => boolean
  /** 滚轮触发切组时附带方向，供宿主保持循环切组的视觉方向一致。 */
  switchGroup: (id: string, direction?: 'next' | 'prev') => void
}

/** 安装桌面滚轮，并返回切组重置和卸载释放入口。 */
export function installDesktopGridScroll(options: DesktopGridScrollOptions) {
  let frame: number | null = null
  let targetTop = 0,
    lastMotion = 0
  let horizontal = 0,
    peak = 0,
    accepted = false,
    direction = '',
    lastTrackpad = 0,
    lastMouse = 0
  let samples: number[] = []
  let gestureTimer: ReturnType<typeof setTimeout> | undefined
  let resetTimer: ReturnType<typeof setTimeout> | undefined
  const switchTimers = new Set<ReturnType<typeof setTimeout>>()
  let disposed = false
  /** 触屏或组件内转发的手势在边界继续移动的距离；达到后切换分组。 */
  const SWITCH_DISTANCE = 56
  let panAccum = 0
  let panSwitched = false
  let touchEdge: '' | 'top' | 'bottom' | 'both' = ''
  let touchStartY = 0
  let touchStartX = 0
  let touchSwitched = false

  /** 监听范围保持 #app-main；搜索框和作为兄弟节点的弹层保留自身滚动。 */
  function currentGrid() {
    const box = options.main.querySelector<HTMLElement>(`#app-grid_${options.active()}`)
    return { box, content: box?.querySelector<HTMLElement>('.app-grid') }
  }

  /** 原版用横向增量识别触控板，80ms 间歇与五帧峰值过滤惯性连切。 */
  function ignoreGesture(event: WheelEvent, nextDirection: string) {
    if (direction !== nextDirection) {
      peak = 0
      accepted = false
      samples = []
      direction = nextDirection
    }
    clearTimeout(gestureTimer)
    gestureTimer = setTimeout(() => {
      horizontal = 0
      samples = []
      peak = 0
      lastTrackpad = 0
      lastMouse = 0
    }, 80)
    samples.unshift(Math.abs(event.deltaX))
    if (samples.length > 5) samples.length = 5
    if (!horizontal) horizontal = Math.abs(event.deltaX)
    if (!horizontal) {
      const ignore = event.timeStamp - lastMouse <= 100
      lastMouse = event.timeStamp
      return ignore
    }
    const average = samples.reduce((sum, value) => sum + value, 0) / samples.length
    if (samples.length < 5) return true
    if (peak < average) {
      peak = average
      if (!accepted || event.timeStamp - lastTrackpad >= 300) {
        accepted = true
        return false
      }
      lastTrackpad = event.timeStamp
      // 参考包此分支返回 undefined，仍交由外层 350ms 节流裁决。
      return false
    }
    samples = []
    accepted = false
    return true
  }

  /** 与参考包一致：每次滚轮移动半个图标，逐帧逼近目标后准确落点。 */
  function finishScroll(box: HTMLElement) {
    box.scrollTop = targetTop
    targetTop = box.scrollTop
    frame = null
  }
  /** 滚动受浏览器限界时立即收尾，避免无法抵达目标导致帧循环不退出。 */
  function animate() {
    const { box } = currentGrid()
    if (!box) {
      frame = null
      return
    }
    const remaining = targetTop - box.scrollTop
    if (Math.abs(remaining) <= 2) {
      finishScroll(box)
      return
    }
    const step = (Number(options.config().icon?.iconSize) || 60) / 2
    const before = box.scrollTop
    box.scrollTop += Math.abs(remaining) <= step ? remaining * 0.5 : step * (remaining < 0 ? -1 : 1) * 0.5
    if (Math.abs(box.scrollTop - before) < 0.01) finishScroll(box)
    else {
      lastMotion = Date.now()
      frame = requestAnimationFrame(animate)
    }
  }

  /** 原版的首尾分组循环与 mouseGroup 配置，只在网格边界触发。 */
  function moveGroup(up: boolean, force = false) {
    if (!force && options.config().sidebar?.mouseGroup === false) return
    const groups = options.groups()
    if (!groups.length) return
    let index = groups.findIndex((group) => group.id === options.active()) + (up ? -1 : 1)
    if (index < 0) index = groups.length - 1
    if (index >= groups.length) index = 0
    options.switchGroup(groups[index].id, up ? 'prev' : 'next')
    const timer = setTimeout(() => {
      switchTimers.delete(timer)
      lastMotion = Date.now()
    }, 200)
    switchTimers.add(timer)
  }

  /** 锁定（弹窗打开、忙碌）时立即收尾未完成的平滑滚动，避免桌面在弹层打开后继续移动。 */
  function stopScroll() {
    if (frame !== null) cancelAnimationFrame(frame)
    frame = null
    const { box } = currentGrid()
    if (box) targetTop = box.scrollTop
  }
  /** 弹窗/浮层打开时锁定桌面：不滚动、不切组，并阻止滚轮继续交给桌面原生滚动。 */
  function overlayLocked(event: WheelEvent) {
    if (!options.scrollLocked?.()) return false
    stopScroll()
    if (event.cancelable) event.preventDefault()
    return true
  }
  /** 保留参考包 wheelDelta 优先级和 deltaY/detail 兼容分支，不改写滚轮方向。 */
  function wheel(event: WheelEvent) {
    if (disposed || options.blocked?.()) {
      stopScroll()
      return
    }
    if (overlayLocked(event)) return
    const search = options.main.querySelector('.app-search-box')
    if (search?.contains(event.target as Node)) return
    const delta = -(event as WheelEvent & { wheelDelta?: number }).wheelDelta! || -event.deltaY || 40 * event.detail
    if (Math.abs(delta) <= 5) return
    const up = delta < 0
    const { box, content } = currentGrid()
    if (!box || !content) return
    if (frame === null) targetTop = box.scrollTop
    if (
      box.clientHeight >= box.scrollHeight ||
      (!up && box.scrollTop + box.clientHeight + 1.5 >= box.scrollHeight) ||
      (up && box.scrollTop <= 0)
    ) {
      if (ignoreGesture(event, up ? 'up' : 'down')) return
      if (Date.now() - lastMotion > 350 && frame === null) {
        lastMotion = Date.now()
        moveGroup(up)
        event.preventDefault()
      }
      return
    }
    const step = (Number(options.config().icon?.iconSize) || 60) / 2
    targetTop = up ? Math.max(0, targetTop - step) : Math.min(box.scrollHeight - box.clientHeight, targetTop + step)
    ignoreGesture(event, up ? 'up' : 'down')
    event.preventDefault()
    if (frame === null) animate()
  }

  /** 组件沙箱内到达边界后转发的滚轮增量：与桌面滚轮共用滚动和切组规则，忽略触控板过滤。 */
  function forwardedWheel(delta: number) {
    if (disposed || options.blocked?.() || options.scrollLocked?.()) {
      stopScroll()
      return
    }
    const up = delta < 0
    const { box, content } = currentGrid()
    if (!box || !content) return
    if (frame === null) targetTop = box.scrollTop
    if (
      box.clientHeight >= box.scrollHeight ||
      (!up && box.scrollTop + box.clientHeight + 1.5 >= box.scrollHeight) ||
      (up && box.scrollTop <= 0)
    ) {
      if (Date.now() - lastMotion > 350 && frame === null) {
        lastMotion = Date.now()
        moveGroup(up)
      }
      return
    }
    const step = (Number(options.config().icon?.iconSize) || 60) / 2
    targetTop = up ? Math.max(0, targetTop - step) : Math.min(box.scrollHeight - box.clientHeight, targetTop + step)
    if (frame === null) animate()
  }

  /** 触屏或组件内转发的手势直接按像素平移网格，到达边界后累计距离并切换分组。 */
  function panBy(delta: number, phase: 'start' | 'move' | 'end') {
    if (phase === 'start' || phase === 'end') {
      panAccum = 0
      panSwitched = false
      if (phase === 'end') return
    }
    if (disposed || options.blocked?.() || options.scrollLocked?.() || !Number.isFinite(delta) || delta === 0) return
    stopScroll()
    const { box, content } = currentGrid()
    if (!box || !content) return
    const max = Math.max(0, box.scrollHeight - box.clientHeight)
    if (max > 0) {
      const before = box.scrollTop
      box.scrollTop = Math.min(max, Math.max(0, before + delta))
      if (Math.abs(box.scrollTop - before) > 0.01) {
        panAccum = 0
        return
      }
    }
    if (panSwitched) return
    // 方向反转时重新累计，避免来回摆动的残余位移误触发切组。
    if (panAccum !== 0 && Math.sign(panAccum) !== Math.sign(delta)) panAccum = 0
    panAccum += delta
    if (Math.abs(panAccum) < SWITCH_DISTANCE) return
    panSwitched = true
    panAccum = 0
    moveGroup(delta < 0, true)
  }

  /** 手势在宿主页面上起手时让浏览器原生滚动，只在顶部/底部继续滑动时切组。 */
  function touchStart(event: TouchEvent) {
    if (disposed || options.blocked?.() || options.scrollLocked?.() || event.touches.length !== 1) return
    const { box, content } = currentGrid()
    if (!box || !content) return
    const atTop = box.scrollTop <= 0.5
    const atBottom = box.scrollTop + box.clientHeight >= box.scrollHeight - 1.5
    touchEdge = box.scrollHeight <= box.clientHeight + 1 ? 'both' : atBottom ? 'bottom' : atTop ? 'top' : ''
    touchStartY = event.touches[0]!.clientY
    touchStartX = event.touches[0]!.clientX
    touchSwitched = false
  }
  function touchMove(event: TouchEvent) {
    if (!touchEdge || touchSwitched || event.touches.length !== 1) return
    if (options.blocked?.() || options.scrollLocked?.()) return
    const delta = touchStartY - event.touches[0]!.clientY
    // 横向拖动交给组件和页面本身，避免轮播或滑块被当成切组手势。
    if (Math.abs(delta) < Math.abs(touchStartX - event.touches[0]!.clientX)) return
    if ((touchEdge === 'bottom' && delta <= 0) || (touchEdge === 'top' && delta >= 0)) return
    if (touchEdge === 'both' && delta === 0) return
    if (Math.abs(delta) < SWITCH_DISTANCE) return
    touchSwitched = true
    moveGroup(delta < 0, true)
  }
  function touchEnd() {
    touchEdge = ''
    touchSwitched = false
  }

  /** 组件沙箱转发滚轮与触屏增量；事件由 ScriptWidget 在窗口上派发。 */
  function forwardedGesture(event: Event) {
    const detail = (event as CustomEvent<{ kind?: string; phase?: string; deltaY?: number }>).detail
    if (!detail || disposed) return
    if (detail.kind === 'pan') {
      const phase = detail.phase === 'start' || detail.phase === 'end' ? detail.phase : 'move'
      panBy(Number(detail.deltaY) || 0, phase)
      return
    }
    const delta = Number(detail.deltaY)
    if (Number.isFinite(delta)) forwardedWheel(delta)
  }

  /** 分组 DOM 更新后回到新分组顶部，并取消前一分组尚未结束的动画。 */
  function reset() {
    if (disposed) return
    clearTimeout(resetTimer)
    resetTimer = setTimeout(() => {
      if (frame !== null) cancelAnimationFrame(frame)
      frame = null
      targetTop = 0
      const { box } = currentGrid()
      if (box) box.scrollTop = 0
    }, 0)
  }
  /** 自有页面可反复挂载，必须释放原版全局模块没有提供的生命周期资源。 */
  function dispose() {
    disposed = true
    options.main.removeEventListener('wheel', wheel)
    options.main.removeEventListener('touchstart', touchStart)
    options.main.removeEventListener('touchmove', touchMove)
    options.main.removeEventListener('touchend', touchEnd)
    options.main.removeEventListener('touchcancel', touchEnd)
    if (typeof window !== 'undefined') window.removeEventListener('xtab:desktop-gesture', forwardedGesture)
    if (frame !== null) cancelAnimationFrame(frame)
    frame = null
    clearTimeout(gestureTimer)
    clearTimeout(resetTimer)
    switchTimers.forEach(clearTimeout)
    switchTimers.clear()
  }
  options.main.addEventListener('wheel', wheel, { passive: false })
  // 触屏让浏览器原生滚动；这里只观察顶部/底部的继续滑动，不拦截 normal 手势。
  options.main.addEventListener('touchstart', touchStart, { passive: true })
  options.main.addEventListener('touchmove', touchMove, { passive: true })
  options.main.addEventListener('touchend', touchEnd, { passive: true })
  options.main.addEventListener('touchcancel', touchEnd, { passive: true })
  if (typeof window !== 'undefined') window.addEventListener('xtab:desktop-gesture', forwardedGesture)
  return { reset, dispose }
}
