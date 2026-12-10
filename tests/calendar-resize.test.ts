import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { expect, it, vi } from 'vitest'

/** 执行实际日历适配器，模拟 Vue 每次渲染重新调用同一元素 ref 的行为。 */
function calendar() {
  const observers: { callback: () => void; observe: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }[] = []
  const cleanup: (() => void)[] = []
  const scope = vm.createContext({
    h: (tag: unknown, props: unknown) => ({ tag, props }),
    ref: (value: unknown) => ({ value }),
    asyncComponent: () => 'calendar',
    contentSize: () => '2x4',
    WidgetMoveHandle: 'handle',
    unmounted: (fn: () => void) => cleanup.push(fn),
    window: { addEventListener: vi.fn(), removeEventListener: vi.fn() },
    ResizeObserver: class {
      observe = vi.fn()
      disconnect = vi.fn()
      constructor(public callback: () => void) {
        observers.push(this)
      }
    },
  })
  vm.runInContext(
    readFileSync('native/itab-calendar.js', 'utf8')
      .replace(/^import .*;\r?\n/gm, '')
      .replace('export default', 'globalThis.component='),
    scope,
  )
  const render = scope.component.setup({ data: { id: 'calendar', size: '2x4' }, preview: true })
  return { render, observers, cleanup }
}

it('日历尺寸改变和悬浮重绘后，同一元素不重新观察，避免初始通知循环', () => {
  const c = calendar(),
    element = { clientHeight: 136 }
  c.render().props.ref(element)
  c.observers[0].callback()
  expect(c.render().props.style.fontSize).toBe('20px')
  // 字号更新、鼠标移入和后续布局变化都会让 Vue 再次调用 ref。
  c.render().props.ref(element)
  element.clientHeight = 204
  c.observers[0].callback()
  c.render().props.ref(element)
  expect(c.render().props.style.fontSize).toBe('30px')
  expect(c.observers).toHaveLength(1)
  expect(c.observers[0].observe).toHaveBeenCalledTimes(1)
  expect(c.observers[0].disconnect).not.toHaveBeenCalled()
})

it('更换日历节点才释放旧监听，卸载后不再观察节点', () => {
  const c = calendar()
  c.render().props.ref({ clientHeight: 136 })
  c.render().props.ref({ clientHeight: 204 })
  expect(c.observers).toHaveLength(2)
  expect(c.observers[0].disconnect).toHaveBeenCalledOnce()
  c.cleanup.forEach((fn) => fn())
  expect(c.observers[1].disconnect).toHaveBeenCalledOnce()
})
