import { afterEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { installDesktopSelection } from '../src/desktop/selection.js'

/** 仅替代浏览器事件、动画与矩形测量，选择和拖动生命周期执行真实模块。 */
function harness(trackPreview = false) {
  const bus = () => {
    const handlers = new Map<string, Function>()
    return {
      addEventListener: (type: string, handler: Function) => handlers.set(type, handler),
      removeEventListener: (type: string) => handlers.delete(type),
      emit: (type: string, event: object) => handlers.get(type)?.(event),
    }
  }
  const element = () => {
    const classes = new Set<string>()
    const style: Record<string, any> = {
      setProperty: (key: string, value: string) => (style[key] = value),
      removeProperty: (key: string) => delete style[key],
    }
    return {
      style,
      className: '',
      classList: {
        add: (name: string) => classes.add(name),
        remove: (name: string) => classes.delete(name),
        contains: (name: string) => classes.has(name),
      },
      children: [] as any[],
      append(child: any) {
        this.children.push(child)
      },
      replaceChildren() {
        this.children = []
      },
      setAttribute: vi.fn(),
      remove: vi.fn(),
    }
  }
  const items = ['a', 'b'].map((id, index) => ({
    ...element(),
    dataset: { dragid: id },
    left: 20 + index * 80,
    settledPreview: 0,
    animations: [] as { playState: string; transitionProperty: string }[],
    getAnimations() {
      return this.animations
    },
    getBoundingClientRect() {
      // 浏览器只在样式结算时更新已禁用过渡的 transform；恢复过渡会从上次结算值开始动画。
      if (trackPreview && this.classList.contains('is-multi-dragging'))
        this.settledPreview = parseFloat(this.style['--multi-drag-x'] || '0')
      const left = this.left + (trackPreview ? this.settledPreview : 0)
      return { left, top: 20, right: left + 60, bottom: 80 }
    },
    closest(selector: string): any {
      return selector === '.app-item[data-dragid]' ? this : null
    },
  }))
  const root = {
    id: 'app-grid_group',
    scrollTop: 0,
    contains: (target: unknown) => target === root || items.includes(target as (typeof items)[number]),
    querySelectorAll: () => items,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 800, bottom: 600 }),
    closest: (selector: string): any => (selector === '.icon-grid-scroll' ? root : null),
    setPointerCapture: vi.fn(),
    releasePointerCapture: vi.fn(),
    hasPointerCapture: () => true,
  }
  const body = element(),
    doc = {
      ...bus(),
      body,
      createElement: element,
      querySelector: () => root,
      querySelectorAll: () => [root],
    }
  const frames = new Map<number, FrameRequestCallback>()
  let frameId = 0
  vi.stubGlobal('document', doc)
  vi.stubGlobal('window', bus())
  vi.stubGlobal('innerHeight', 600)
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '18px' }))
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++frameId, callback)
    return frameId
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  const controller = installDesktopSelection({
    nav: ref([{ id: 'group', children: items.map((item) => ({ id: item.dataset.dragid })) }]),
    active: ref('group'),
    save: vi.fn(),
    context: {
      mode: () => 'dense',
      grid: () => ({ cell: 60, gap: 20, rowGap: 20 }),
      item: (id) => ({
        point: { x: id === 'a' ? 20 : 100, y: 20 },
        size: { width: 60, height: 60 },
        canvas: { width: 800, height: 600 },
        cell: { x: id === 'a' ? 1 : 2, y: 1, w: 1, h: 1 },
      }),
    },
    dropGroup: () => {
      if (trackPreview) {
        for (const item of items) item.left += 80
        return
      }
      // 松手后的第一帧仍有预览位移，过渡结束后才回到保存的落点。
      for (const item of items) {
        item.left += 160
        item.animations = [{ playState: 'running', transitionProperty: 'transform' }]
      }
    },
  })
  const pointer = (target: unknown, x: number, y: number) => ({
    target,
    pointerId: 1,
    button: 0,
    clientX: x,
    clientY: y,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    stopImmediatePropagation: vi.fn(),
  })
  const frame = () => {
    const callbacks = [...frames.values()]
    frames.clear()
    callbacks.forEach((callback) => callback(0))
  }
  doc.emit('pointerdown', pointer(root, 0, 0))
  doc.emit('pointermove', pointer(root, 170, 90))
  doc.emit('pointerup', pointer(root, 170, 90))
  frame()
  const startDrag = () => {
    doc.emit('pointerdown', pointer(items[0], 30, 30))
    doc.emit('pointermove', pointer(items[0], 110, 30))
  }
  const outlines = () =>
    body.children[0].children.filter((child: any) => child.className === 'xtab-selection-outline').map((child: any) => child.style.left)
  return { items, doc, controller, frames, frame, startDrag, outlines, drop: () => doc.emit('pointerup', pointer(items[0], 110, 30)) }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('整组落下后选中框跟随过渡直到最终落点，动画结束后停止刷新', () => {
  vi.useFakeTimers()
  const h = harness()
  h.startDrag()
  h.drop()
  h.frame()
  expect(h.outlines()).toEqual(['180px', '260px'])
  h.items.forEach((item) => {
    item.left -= 40
  })
  h.frame()
  expect(h.outlines()).toEqual(['140px', '220px'])
  h.items.forEach((item) => {
    item.left -= 40
    item.animations = []
  })
  h.frame()
  expect(h.outlines()).toEqual(['100px', '180px'])
  expect(h.frames.size).toBe(0)
  h.controller()
})

it('拖动时选中框跟随当前位置，卸载时清理待执行的刷新', () => {
  vi.useFakeTimers()
  const h = harness()
  h.startDrag()
  h.items.forEach((item) => {
    item.left += 80
  })
  h.frame()
  expect(h.outlines()).toEqual(['100px', '180px'])
  h.drop()
  h.frame()
  h.controller()
  expect(h.frames.size).toBe(0)
})

it.each(['drop', 'pointercancel'] as const)('整组 %s 在恢复过渡前结算零位移，首帧不叠加旧预览', (action) => {
  vi.useFakeTimers()
  const h = harness(true)
  h.startDrag()
  h.frame()
  expect(h.outlines()).toEqual(['100px', '180px'])
  if (action === 'drop') h.drop()
  else h.doc.emit('pointercancel', {})
  h.frame()
  expect(h.outlines()).toEqual(action === 'drop' ? ['100px', '180px'] : ['20px', '100px'])
  expect(h.items.every((item) => !item.classList.contains('is-multi-dragging'))).toBe(true)
  h.controller()
})
