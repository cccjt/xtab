import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installDesktopGridScroll } from '../src/desktop/grid-scroll'

/** Node 环境没有布局引擎，仅替代 DOM 尺寸和浏览器帧调度，真实执行滚轮处理器。 */
class Box extends EventTarget {
  parentElement: Box | null = null
  children: Box[] = []
  clientHeight = 400
  scrollHeight = 400
  overflowY = 'visible'
  position = 0
  constructor(
    public id = '',
    public className = '',
  ) {
    super()
  }
  get scrollTop() {
    return this.position
  }
  set scrollTop(value: number) {
    this.position = Math.max(0, Math.min(this.scrollHeight - this.clientHeight, value))
  }
  append(child: Box) {
    child.parentElement = this
    this.children.push(child)
    return child
  }
  contains(child: Box | null): boolean {
    return child === this || this.children.some((node) => node.contains(child))
  }
  querySelector(selector: string): Box | null {
    return (
      this.children
        .flatMap((child) => [child, ...child.descendants()])
        .find((child) =>
          selector.startsWith('#') ? child.id === selector.slice(1) : child.className.split(' ').includes(selector.slice(1)),
        ) || null
    )
  }
  descendants(): Box[] {
    return this.children.flatMap((child) => [child, ...child.descendants()])
  }
}

/** 生成双分组桌面，滚动位置按浏览器规则限界，不虚构事件处理结果。 */
function fixture(height = 400) {
  const main = new Box('app-main'),
    search = main.append(new Box('', 'app-search-box'))
  const boxes = ['a', 'b'].map((id) => {
    const box = main.append(new Box(`app-grid_${id}`))
    box.scrollHeight = height
    box.append(new Box('', 'app-grid')).clientHeight = height
    return box
  })
  let active = 'a',
    blocked = false,
    locked = false
  const config = { layout: { view: 'widget' }, sidebar: { mouseGroup: true }, icon: { iconSize: 60 } }
  const switches: string[] = []
  const directions: string[] = []
  const controller = installDesktopGridScroll({
    main: main as unknown as HTMLElement,
    active: () => active,
    groups: () => [{ id: 'a' }, { id: 'b' }],
    config: () => config,
    blocked: () => blocked,
    scrollLocked: () => locked,
    switchGroup: (id, direction) => {
      active = id
      switches.push(id)
      if (direction) directions.push(direction)
      controller.reset()
    },
  })
  disposers.push(controller.dispose)
  function wheel(delta = 120, target = main, deltaX = 0, standardOnly = false) {
    const event = new Event('wheel', { cancelable: true })
    Object.defineProperties(event, {
      target: { value: target },
      wheelDelta: { value: standardOnly ? undefined : -delta },
      deltaY: { value: delta },
      deltaX: { value: deltaX },
      timeStamp: { value: Date.now() },
    })
    main.dispatchEvent(event)
    return event
  }
  return {
    main,
    search,
    boxes,
    wheel,
    switches,
    directions,
    config,
    controller,
    block: () => {
      blocked = true
    },
    unblock: () => {
      blocked = false
    },
    lock: () => {
      locked = true
    },
    unlock: () => {
      locked = false
    },
  }
}
const disposers: (() => void)[] = []
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(10000)
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => setTimeout(callback, 16))
  vi.stubGlobal('cancelAnimationFrame', clearTimeout)
  vi.stubGlobal('getComputedStyle', (box: Box) => ({ overflowY: box.overflowY }))
})
afterEach(() => {
  disposers.splice(0).forEach((dispose) => dispose())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('满屏以下的分组向下切换，首尾按原版循环且连续滚轮节流', () => {
  const f = fixture()
  expect(f.wheel().defaultPrevented).toBe(true)
  expect(f.switches).toEqual(['b'])
  expect(f.directions).toEqual(['next'])
  vi.advanceTimersByTime(100)
  f.wheel()
  expect(f.switches).toEqual(['b'])
  vi.advanceTimersByTime(451)
  f.wheel()
  expect(f.switches).toEqual(['b', 'a'])
  expect(f.directions).toEqual(['next', 'next'])
  vi.advanceTimersByTime(551)
  f.wheel(-120)
  expect(f.switches).toEqual(['b', 'a', 'b'])
  expect(f.directions).toEqual(['next', 'next', 'prev'])
})
it('长分组按半个图标累加平滑滚动，未到末尾不会切组', () => {
  const f = fixture(1000)
  expect(f.wheel().defaultPrevented).toBe(true)
  expect(f.boxes[0].scrollTop).toBe(15)
  f.wheel()
  vi.advanceTimersByTime(500)
  expect(f.boxes[0].scrollTop).toBe(60)
  expect(f.switches).toEqual([])
  f.boxes[0].scrollTop = 600
  f.wheel()
  expect(f.switches).toEqual(['b'])
})
it('禁用鼠标切组仍滚动长列表，边界不改当前分组', () => {
  const f = fixture(1000)
  f.config.sidebar.mouseGroup = false
  f.wheel()
  vi.advanceTimersByTime(500)
  expect(f.boxes[0].scrollTop).toBe(30)
  f.boxes[0].scrollTop = 600
  f.wheel()
  expect(f.switches).toEqual([])
})
it('搜索区域、忙碌状态与微小滚轮均不吞事件', () => {
  const f = fixture()
  expect(f.wheel(120, f.search).defaultPrevented).toBe(false)
  expect(f.wheel(5).defaultPrevented).toBe(false)
  f.block()
  expect(f.wheel().defaultPrevented).toBe(false)
  expect(f.switches).toEqual([])
})
it('锁定后停止进行中的平滑滚动，解锁后从当前位置继续', () => {
  const f = fixture(1000)
  f.wheel()
  vi.advanceTimersByTime(64)
  const stopped = f.boxes[0].scrollTop
  expect(stopped).toBeGreaterThan(0)
  f.block()
  f.wheel()
  vi.advanceTimersByTime(500)
  expect(f.boxes[0].scrollTop).toBe(stopped)
  f.unblock()
  f.wheel()
  vi.advanceTimersByTime(500)
  expect(f.boxes[0].scrollTop).toBeGreaterThan(stopped)
})
it('弹窗打开时锁定桌面滚动并阻止原生滚动，关闭后恢复', () => {
  const f = fixture(1000)
  f.lock()
  expect(f.wheel().defaultPrevented).toBe(true)
  vi.advanceTimersByTime(500)
  expect(f.boxes[0].scrollTop).toBe(0)
  expect(f.switches).toEqual([])
  const g = fixture()
  g.lock()
  expect(g.wheel().defaultPrevented).toBe(true)
  vi.advanceTimersByTime(500)
  expect(g.switches).toEqual([])
  f.unlock()
  expect(f.wheel().defaultPrevented).toBe(true)
  vi.advanceTimersByTime(500)
  expect(f.boxes[0].scrollTop).toBe(30)
})
it('分组变化重置新分组滚动且取消旧组动画，卸载后不响应', () => {
  const f = fixture(1000)
  f.wheel()
  expect(f.boxes[0].scrollTop).toBe(15)
  f.controller.reset()
  vi.advanceTimersByTime(500)
  expect(f.boxes[0].scrollTop).toBe(0)
  f.controller.dispose()
  f.wheel()
  vi.advanceTimersByTime(500)
  expect(f.boxes[0].scrollTop).toBe(0)
  expect(f.switches).toEqual([])
})
it('触控板横向分量须累积五帧，衰减惯性不反复切换', () => {
  const f = fixture()
  for (const delta of [1, 2, 3, 4]) {
    f.wheel(120, f.main, delta)
    vi.advanceTimersByTime(16)
  }
  expect(f.switches).toEqual([])
  f.wheel(120, f.main, 5)
  expect(f.switches).toEqual(['b'])
  for (const delta of [4, 3, 2, 1]) {
    vi.advanceTimersByTime(16)
    f.wheel(120, f.main, delta)
  }
  expect(f.switches).toEqual(['b'])
})
it('无旧式 wheelDelta 时仍保留原版 deltaY 兼容方向', () => {
  const f = fixture(1000)
  f.boxes[0].scrollTop = 100
  f.wheel(120, f.main, 0, true)
  vi.advanceTimersByTime(500)
  expect(f.boxes[0].scrollTop).toBe(70)
})
