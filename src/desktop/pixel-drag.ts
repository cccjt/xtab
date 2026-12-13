import type { CanvasPoint, CanvasSize } from './canvas-layout'

interface PixelDragOptions {
  root: HTMLElement
  enabled: () => boolean
  active: () => string
  start: (id: string) => { point: CanvasPoint; canvas: CanvasSize; size: CanvasSize } | undefined
  save: (id: string, point: CanvasPoint, canvas: CanvasSize, size: CanvasSize) => void
  state: (id: string, moved: boolean) => void
}

/** 自由布局使用独立指针会话，不进入网格排序、碰撞或吸附算法。 */
export function installPixelDrag(options: PixelDragOptions) {
  let session:
    | {
        id: string
        pointer: number
        element: HTMLElement
        scroll: HTMLElement
        startX: number
        startY: number
        scrollTop: number
        point: CanvasPoint
        initial: CanvasPoint
        canvas: CanvasSize
        size: CanvasSize
        left: string
        top: string
        moved: boolean
      }
    | undefined

  /** 取消和结束都释放监听与临时样式，避免失焦后图标仍跟随鼠标。 */
  function finish(save = false) {
    const current = session
    if (!current) return
    session = undefined
    document.removeEventListener('pointermove', move, true)
    document.removeEventListener('pointerup', up, true)
    document.removeEventListener('pointercancel', cancel, true)
    window.removeEventListener('blur', cancel)
    current.element.style.left = current.left
    current.element.style.top = current.top
    current.element.classList.remove('is-pixel-dragging')
    options.root.classList.remove('is-pixel-dragging')
    if (save && current.moved) options.save(current.id, current.point, current.canvas, current.size)
    options.state('', current.moved)
  }
  /** 保持起点到指针的偏移，只按 1px 取整，不改变其他条目的位置。 */
  function move(event: PointerEvent) {
    const current = session
    if (!current || event.pointerId !== current.pointer) return
    const dx = event.clientX - current.startX
    const dy = event.clientY - current.startY + current.scroll.scrollTop - current.scrollTop
    if (!current.moved && Math.hypot(dx, dy) < 4) return
    if (!current.moved) {
      current.moved = true
      current.element.classList.add('is-pixel-dragging')
      options.root.classList.add('is-pixel-dragging')
      options.state(current.id, false)
    }
    event.preventDefault()
    current.point = {
      x: Math.round(Math.max(0, Math.min(current.initial.x + dx, Math.max(0, current.canvas.width - current.size.width)))),
      y: Math.round(Math.max(0, Math.min(current.initial.y + dy, Math.max(0, current.canvas.height - current.size.height)))),
    }
    current.element.style.left = current.point.x + 'px'
    current.element.style.top = current.point.y + 'px'
  }
  /** 仅同一指针释放时提交，取消事件不保存临时坐标。 */
  function up(event: PointerEvent) {
    if (session?.pointer === event.pointerId) finish(true)
  }
  function cancel() {
    finish(false)
  }

  /** 桌面顶层可拖动；组件 iframe 保留内部操作，通过标题或移动手柄拖动。 */
  function down(event: PointerEvent) {
    if (!options.enabled() || event.button !== 0 || event.isPrimary === false || session) return
    const target = event.target as HTMLElement
    const element = target.closest<HTMLElement>('.app-item')
    if (
      !element ||
      element.dataset.draggable === 'false' ||
      element.closest('[data-dragroot]')?.getAttribute('data-dragroot') !== options.active()
    )
      return
    if (target.closest('input,textarea,select,a,[contenteditable=true],button:not(.desktop-move-handle)')) return
    const id = element.dataset.dragid!
    const initial = options.start(id)
    const scroll = element.closest<HTMLElement>('.icon-grid-scroll')
    if (!initial || !scroll) return
    session = {
      id,
      pointer: event.pointerId,
      element,
      scroll,
      startX: event.clientX,
      startY: event.clientY,
      scrollTop: scroll.scrollTop,
      ...initial,
      initial: initial.point,
      left: element.style.left,
      top: element.style.top,
      moved: false,
    }
    document.addEventListener('pointermove', move, { capture: true, passive: false })
    document.addEventListener('pointerup', up, true)
    document.addEventListener('pointercancel', cancel, true)
    window.addEventListener('blur', cancel)
  }
  options.root.addEventListener('pointerdown', down)
  return {
    cancel,
    dispose() {
      cancel()
      options.root.removeEventListener('pointerdown', down)
    },
  }
}
