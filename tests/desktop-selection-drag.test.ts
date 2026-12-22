import { afterEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { installDesktopSelection } from '../src/desktop/selection.js'

/** 仅替代浏览器事件、动画与矩形测量，选择和拖动生命周期执行真实模块。 */
function harness(trackPreview = false, resizeEdge?: (event: any, id: string, edge: string) => void, locked?: () => boolean) {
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
    const attrs: Record<string, string> = {}
    const style: Record<string, any> = {
      setProperty: (key: string, value: string) => (style[key] = value),
      removeProperty: (key: string) => delete style[key],
    }
    const listeners = new Map<string, Set<(event: any) => void>>()
    return {
      style,
      attrs,
      dataset: {} as Record<string, string>,
      className: '',
      classList: {
        add: (name: string) => classes.add(name),
        remove: (name: string) => classes.delete(name),
        contains: (name: string) => classes.has(name),
        toggle: (name: string, force: boolean) => (force ? classes.add(name) : classes.delete(name)),
      },
      children: [] as any[],
      append(child: any) {
        child.parent = this
        this.children.push(child)
      },
      closest(selector: string) {
        const names = selector.split(',').map((part) => part.trim().replace(/^\./, ''))
        const walk = (node: any): any => {
          if (!node) return null
          return names.some((name) => String(node.className).split(' ').includes(name)) ? node : walk(node.parent)
        }
        return walk(this)
      },
      replaceChildren() {
        this.children = []
      },
      addEventListener(type: string, fn: (event: any) => void) {
        if (!listeners.has(type)) listeners.set(type, new Set())
        listeners.get(type)!.add(fn)
      },
      removeEventListener(type: string, fn: (event: any) => void) {
        listeners.get(type)?.delete(fn)
      },
      fire(type: string, event: any) {
        for (const fn of listeners.get(type) || []) fn(event)
      },
      querySelectorAll(selector: string) {
        const name = selector.replace(/^\./, '')
        return this.children.filter((child: any) => String(child.className).split(' ').includes(name))
      },
      querySelector: () => null,
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 }),
      setAttribute: vi.fn((name: string, value: string) => {
        attrs[name] = value
      }),
      getAttribute: (name: string) => attrs[name] ?? null,
      hasAttribute: (name: string) => name in attrs,
      removeAttribute: vi.fn((name: string) => {
        delete attrs[name]
      }),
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
      return selector === '.app-item[data-dragid]' || selector === '[data-dragid]' ? this : null
    },
    querySelector(selector: string): any {
      return selector === '.xtab-script-widget' ? {} : null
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
  let clone: any = null
  const body = element(),
    doc = {
      ...bus(),
      body,
      createElement: element,
      querySelector: (selector: string) => (selector === '.drag-cloned' ? clone : root),
      querySelectorAll: (selector: string) =>
        selector === '.icon-grid-scroll' ? [root] : items.filter((item) => item.hasAttribute('data-xtab-selected')),
    }
  const frames = new Map<number, FrameRequestCallback>()
  let frameId = 0
  vi.stubGlobal('document', doc)
  vi.stubGlobal('window', bus())
  vi.stubGlobal('innerWidth', 800)
  vi.stubGlobal('innerHeight', 600)
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '18px' }))
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++frameId, callback)
    return frameId
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  const controller = installDesktopSelection({
    resizeEdge,
    locked,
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
  return {
    items,
    doc,
    body,
    controller,
    frames,
    frame,
    root,
    pointer,
    startDrag,
    outlines,
    setClone: (value: any) => (clone = value),
    drop: () => doc.emit('pointerup', pointer(items[0], 110, 30)),
  }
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

it('框选后给卡片写入可拖动标记，取消选择时清理', () => {
  const h = harness()
  expect(h.items.map((item) => item.attrs['data-xtab-selected'])).toEqual(['true', 'true'])
  h.controller.clear()
  expect(h.items.map((item) => item.attrs['data-xtab-selected'])).toEqual([undefined, undefined])
})

it('卸载时清除卡片上的可拖动标记', () => {
  const h = harness()
  h.controller()
  expect(h.items.map((item) => item.attrs['data-xtab-selected'])).toEqual([undefined, undefined])
})

it('单项拖动时选中框跟随拖动克隆，落下后回到卡片真实位置', () => {
  vi.useFakeTimers()
  const h = harness()
  const clone = { getBoundingClientRect: () => ({ left: 300, top: 20, right: 360, bottom: 80 }) }
  h.setClone(clone)
  h.controller.setDragging('a')
  h.frame()
  expect(h.outlines()).toEqual(['300px', '100px'])
  // 原卡片被网格引擎移出可视区时，仍按克隆补画选中框。
  ;(h.items[0].dataset as Record<string, string>).draggable = 'false'
  h.controller.setDragging('a')
  h.frame()
  expect(h.outlines()).toEqual(['100px', '300px'])
  delete (h.items[0].dataset as Record<string, string>).draggable
  // 克隆移除后按卡片新位置重画，避免松手后选中框停在原占位。
  h.setClone(null)
  h.items[0].left = 220
  h.controller.setDragging('')
  h.frame()
  expect(h.outlines()).toEqual(['220px', '100px'])
  h.controller()
})

it('单个组件卡片单击退出选择，拖动后保留选择以便继续调整', () => {
  const h = harness()
  const selectFirst = () => {
    h.doc.emit('pointerdown', h.pointer(h.root, 0, 0))
    h.doc.emit('pointermove', h.pointer(h.root, 90, 90))
    h.doc.emit('pointerup', h.pointer(h.root, 90, 90))
  }
  h.controller.clear()
  selectFirst()
  expect(h.items[0].attrs['data-xtab-selected']).toBe('true')
  // 单击卡片：取消选择，组件 iframe 恢复交互。
  h.doc.emit('pointerdown', h.pointer(h.items[0], 30, 30))
  h.doc.emit('pointerup', h.pointer(h.items[0], 30, 30))
  expect(h.items[0].attrs['data-xtab-selected']).toBeUndefined()
  // 选中后拖动：保留选择，可以直接再次拖动。
  selectFirst()
  h.doc.emit('pointerdown', h.pointer(h.items[0], 30, 30))
  h.doc.emit('pointermove', h.pointer(h.items[0], 110, 30))
  h.doc.emit('pointerup', h.pointer(h.items[0], 110, 30))
  expect(h.items[0].attrs['data-xtab-selected']).toBe('true')
  h.controller()
})

it('直接选中单张卡片显示四边尺寸手柄，多选时不显示', () => {
  const resizeEdge = vi.fn()
  const h = harness(false, resizeEdge)
  h.controller.clear()
  h.controller.select(['a'])
  h.frame()
  expect(h.items[0].attrs['data-xtab-selected']).toBe('true')
  const outline = h.body.children[0].children.find((child: any) => child.className === 'xtab-selection-outline')
  expect(outline.children.map((child: any) => child.dataset.edge)).toEqual(['top', 'right', 'bottom', 'left'])
  // 多选只用于整体拖动，不提供改尺寸手柄。
  h.controller.select(['a', 'b'])
  h.frame()
  const outlines = h.body.children[0].children.filter((child: any) => child.className === 'xtab-selection-outline')
  expect(outlines).toHaveLength(2)
  expect(outlines.every((child: any) => child.children.length === 0)).toBe(true)
  h.controller()
})

it('只选中一项时右键图标不拦截事件，交由单项菜单并保留选中框', () => {
  const h = harness()
  h.controller.clear()
  h.controller.select(['a'])
  h.frame()
  const event = {
    target: h.items[0],
    clientX: 40,
    clientY: 40,
    preventDefault: vi.fn(),
    stopImmediatePropagation: vi.fn(),
  }
  h.doc.emit('contextmenu', event)
  expect(event.preventDefault).not.toHaveBeenCalled()
  expect(event.stopImmediatePropagation).not.toHaveBeenCalled()
  expect(h.body.children.some((child: any) => child.className === 'xtab-selection-menu')).toBe(false)
  expect(h.items[0].attrs['data-xtab-selected']).toBe('true')
  h.controller()
})

it('只选中一项时右键桌面空白回到空白菜单并取消选择', () => {
  const h = harness()
  h.controller.clear()
  h.controller.select(['a'])
  h.frame()
  const event = {
    target: h.root,
    clientX: 40,
    clientY: 40,
    preventDefault: vi.fn(),
    stopImmediatePropagation: vi.fn(),
  }
  h.doc.emit('contextmenu', event)
  expect(event.preventDefault).not.toHaveBeenCalled()
  expect(h.items[0].attrs['data-xtab-selected']).toBeUndefined()
  h.controller()
})

it('多选时右键仍拦截事件并显示批量菜单', () => {
  const h = harness()
  h.controller.clear()
  h.controller.select(['a', 'b'])
  h.frame()
  const event = {
    target: h.items[0],
    clientX: 40,
    clientY: 40,
    preventDefault: vi.fn(),
    stopImmediatePropagation: vi.fn(),
  }
  h.doc.emit('contextmenu', event)
  expect(event.preventDefault).toHaveBeenCalled()
  expect(h.body.children.some((child: any) => child.className === 'xtab-selection-menu')).toBe(true)
  h.controller()
})

it('按下框选框手柄回调宿主且不清空选中，预览刷新只改几何不重建手柄', () => {
  const resizeEdge = vi.fn()
  const h = harness(false, resizeEdge)
  h.controller.clear()
  h.controller.select(['a'])
  h.frame()
  const outline = h.body.children[0].children.find((child: any) => child.className === 'xtab-selection-outline')
  const handle = outline.children.find((child: any) => child.dataset.edge === 'right')
  handle.fire('pointerdown', h.pointer(handle, 40, 40))
  expect(resizeEdge).toHaveBeenCalledWith(expect.objectContaining({ clientX: 40 }), 'a', 'right')
  expect(h.items[0].attrs['data-xtab-selected']).toBe('true')
  // 浮层自身的按下不应被当作桌面空白点击而清空选择。
  h.doc.emit('pointerdown', h.pointer(h.body.children[0], 400, 400))
  expect(h.items[0].attrs['data-xtab-selected']).toBe('true')
  // 尺寸预览只更新轮廓位置，保持同一手柄节点以免丢失指针捕获。
  h.items[0].left += 80
  h.controller.refresh()
  expect(outline.style.left).toBe('100px')
  expect(outline.children).toContain(handle)
  h.controller()
})

it('布局锁定时不生成尺寸手柄、整组不可拖动且批量合并被禁用', () => {
  const resizeEdge = vi.fn()
  const h = harness(false, resizeEdge, () => true)
  h.controller.clear()
  h.controller.select(['a'])
  h.frame()
  expect(h.items[0].attrs['data-xtab-selected']).toBe('true')
  const outline = h.body.children[0].children.find((child: any) => child.className === 'xtab-selection-outline')
  expect(outline.children).toHaveLength(0)
  expect(resizeEdge).not.toHaveBeenCalled()
  // 多选后按住图标拖动不产生预览位移，也不触发落下提交。
  h.controller.select(['a', 'b'])
  h.startDrag()
  h.drop()
  expect(h.items.map((item) => item.left)).toEqual([20, 100])
  expect(h.items.every((item) => !item.classList.contains('is-multi-dragging'))).toBe(true)
  // 批量菜单仍可删除，但合并到文件夹被禁用并说明原因。
  const event = {
    target: h.items[0],
    clientX: 40,
    clientY: 40,
    preventDefault: vi.fn(),
    stopImmediatePropagation: vi.fn(),
  }
  h.doc.emit('contextmenu', event)
  const menu = h.body.children.find((child: any) => child.className === 'xtab-selection-menu')
  expect(menu).toBeTruthy()
  // 测试替身的 append 只保留首个图标子节点，用合并图标定位按钮。
  const merge = menu.children.find((button: any) => button.children?.[0]?.textContent === '▣')
  expect(merge.disabled).toBe(true)
  expect(merge.title).toContain('布局已锁定')
  h.controller()
})
