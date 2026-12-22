import { afterEach, expect, it, vi } from 'vitest'
import { installPixelDrag } from '../src/desktop/pixel-drag'

/** 只模拟 DOM 事件表面，坐标、阈值、取消和保存都执行真实指针控制器。 */
function harness(enabled: () => boolean = () => true) {
  const bus = () => {
    const handlers = new Map<string, Function>()
    return {
      addEventListener: (type: string, handler: Function) => handlers.set(type, handler),
      removeEventListener: (type: string) => handlers.delete(type),
      emit: (type: string, event = {}) => handlers.get(type)?.(event),
      handlers,
    }
  }
  const doc = bus(),
    win = bus(),
    root = { ...bus(), classList: { add: vi.fn(), remove: vi.fn() } }
  const scroll = { scrollTop: 0 }
  const element = {
    dataset: { dragid: 'one' },
    style: { left: '100px', top: '50px' },
    classList: { add: vi.fn(), remove: vi.fn() },
    closest: (selector: string) => (selector === '[data-dragroot]' ? { getAttribute: () => 'a' } : scroll),
  }
  const target = { closest: (selector: string) => (selector === '.app-item' ? element : null) }
  vi.stubGlobal('document', doc)
  vi.stubGlobal('window', win)
  const save = vi.fn(),
    state = vi.fn()
  const controller = installPixelDrag({
    root: root as unknown as HTMLElement,
    enabled,
    active: () => 'a',
    start: () => ({ point: { x: 100, y: 50 }, canvas: { width: 1000, height: 700 }, size: { width: 60, height: 60 } }),
    save,
    state,
  })
  const event = (x: number, y: number, pointerId = 1) => ({ target, button: 0, pointerId, clientX: x, clientY: y, preventDefault: vi.fn() })
  return { doc, win, root, element, scroll, save, state, controller, event }
}
afterEach(() => vi.unstubAllGlobals())

it('指针偏移逐像素提交，首个页面也能移动，无网格吸附', () => {
  const h = harness()
  h.root.emit('pointerdown', h.event(120, 70))
  h.doc.emit('pointermove', h.event(157, 103))
  expect(h.element.style).toEqual({ left: '137px', top: '83px' })
  h.doc.emit('pointerup', h.event(157, 103))
  expect(h.save).toHaveBeenCalledExactlyOnceWith('one', { x: 137, y: 83 }, { width: 1000, height: 700 }, { width: 60, height: 60 })
  expect(h.doc.handlers.size).toBe(0)
  h.controller.dispose()
})

it('点击和其他指针不会误移动，失焦取消恢复原位置', () => {
  const h = harness()
  h.root.emit('pointerdown', h.event(120, 70))
  h.doc.emit('pointermove', h.event(121, 71))
  h.doc.emit('pointermove', h.event(500, 500, 2))
  expect(h.element.style.left).toBe('100px')
  h.doc.emit('pointermove', h.event(157, 103))
  h.win.emit('blur')
  expect(h.save).not.toHaveBeenCalled()
  expect(h.element.style).toEqual({ left: '100px', top: '50px' })
  expect(h.doc.handlers.size).toBe(0)
  h.controller.dispose()
})

it('布局锁定等禁用状态下按下不启动会话、不提交位置', () => {
  const h = harness(() => false)
  h.root.emit('pointerdown', h.event(120, 70))
  h.doc.emit('pointermove', h.event(157, 103))
  expect(h.element.style).toEqual({ left: '100px', top: '50px' })
  h.doc.emit('pointerup', h.event(157, 103))
  expect(h.save).not.toHaveBeenCalled()
  expect(h.state).not.toHaveBeenCalled()
  expect(h.doc.handlers.size).toBe(0)
  h.controller.dispose()
})
