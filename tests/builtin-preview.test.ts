import { expect, it } from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'

// 执行真实宿主，替换 Vue 挂载边界以检查预览定位、尺寸消息和生命周期。
function host(preview = true) {
  const mounted: Function[] = [],
    cleanup: Function[] = [],
    intervals: Function[] = [],
    resize: any[] = [],
    intersection: any[] = [],
    messages: any[] = []
  const refs: any[] = [],
    listeners = new Map<string, Function>(),
    cleared: number[] = []
  const document = {
    body: {},
    hidden: false,
    addEventListener: (name: string, fn: Function) => listeners.set(name, fn),
    removeEventListener: (name: string) => listeners.delete(name),
  }
  const scope = vm.createContext({
    h: (type: any, props: any, children: any) => ({ type, props, children }),
    Teleport: 'teleport',
    ref: (value: any) => {
      const r = { value }
      refs.push(r)
      return r
    },
    onMounted: (fn: Function) => mounted.push(fn),
    unmounted: (fn: Function) => cleanup.push(fn),
    crypto: { randomUUID: () => 'run' },
    location: { origin: 'https://local.test' },
    window: { addEventListener() {}, removeEventListener() {} },
    setInterval: (fn: Function) => {
      intervals.push(fn)
      return intervals.length
    },
    clearInterval: (id: number) => cleared.push(id),
    clearTimeout() {},
    ResizeObserver: class {
      disconnected = false
      constructor(public callback: Function) {
        resize.push(this)
      }
      observe() {}
      disconnect() {
        this.disconnected = true
      }
    },
    IntersectionObserver: class {
      disconnected = false
      constructor(public callback: Function) {
        intersection.push(this)
      }
      observe() {}
      disconnect() {
        this.disconnected = true
      }
    },
    nativeKind: () => 'clock',
    initialNativeStorage: () => ({}),
    WidgetMoveHandle: 'move',
    widgetLayer: () => 5,
    innerWidth: 1280,
    innerHeight: 720,
    document,
    getComputedStyle: () => ({ overflow: 'visible' }),
  })
  vm.runInContext(
    fs
      .readFileSync('native/builtin-widget.js', 'utf8')
      .replace(/^import .*;\r?\n/gm, '')
      .replace('export default', 'globalThis.component='),
    scope,
  )
  const render = scope.component.setup({ preview, data: { id: 'clock', name: '时钟', config: { builtinTemplate: 'clock' } } })
  const anchor = {
    clientWidth: 330,
    clientHeight: 150,
    parentElement: null,
    getBoundingClientRect: () => ({ left: 260, top: 240, right: 590, bottom: 390, width: 330, height: 150 }),
    getClientRects: () => [{}],
  }
  refs[0].value = anchor
  refs[1].value = { contentWindow: { postMessage: (value: any) => messages.push(value) } }
  mounted.forEach((fn) => fn())
  return { render, anchor, messages, intervals, resize, intersection, cleanup, refs, document, listeners, cleared }
}

it('目录预览随卡片原生滚动，不使用浮层或位置轮询，初始化使用卡片内部坐标', () => {
  const r = host()
  expect(r.intervals).toHaveLength(0)
  expect(r.render().children[0]).toBeNull()
  r.intersection[0].callback([{ isIntersecting: true }])
  const frame = r.render().children[0]
  expect(frame.type).toBe('iframe')
  expect(frame.props.style).toMatchObject({ position: 'absolute', width: '100%', height: '100%' })
  frame.props.onLoad()
  expect(r.messages.at(-1)).toMatchObject({ type: 'xtab-builtin:init', preview: true, bounds: { x: 0, y: 0, width: 330, height: 150 } })
  expect(r.intersection[0].disconnected).toBe(false)
})

it('隐藏桌面停止布局轮询并暂停原生组件，返回恢复位置，卸载释放监听', () => {
  const r = host(false)
  r.intervals[0]()
  r.render().children[0].children[0].props.onLoad()
  r.messages.length = 0
  r.document.hidden = true
  r.listeners.get('visibilitychange')?.()
  expect(r.cleared).toContain(1)
  expect(r.messages.at(-1)).toMatchObject({ type: 'xtab-builtin:active', value: false })
  r.document.hidden = false
  r.listeners.get('visibilitychange')?.()
  expect(r.intervals).toHaveLength(2)
  expect(r.messages.at(-1)).toMatchObject({ type: 'xtab-builtin:active', value: true })
  r.cleanup.forEach((fn) => fn())
  expect(r.listeners.size).toBe(0)
  expect(r.cleared).toContain(2)
})

it('离屏预览保留实例但暂停组件，重新进入可视区恢复', () => {
  const r = host()
  r.intersection[0].callback([{ isIntersecting: true }])
  r.render().children[0].props.onLoad()
  r.messages.length = 0
  r.intersection[0].callback([{ isIntersecting: false }])
  expect(r.render().children[0].type).toBe('iframe')
  expect(r.messages.at(-1)).toMatchObject({ type: 'xtab-builtin:active', value: false })
  r.intersection[0].callback([{ isIntersecting: true }])
  expect(r.messages.at(-1)).toMatchObject({ type: 'xtab-builtin:active', value: true })
})

it('目录预览只同步尺寸，滚动不发送位置消息，离屏保留实例并在卸载时清理观察器', () => {
  const r = host()
  expect(r.resize).toHaveLength(1)
  expect(r.intersection).toHaveLength(1)
  r.intersection[0].callback([{ isIntersecting: true }])
  r.render().children[0].props.onLoad()
  r.messages.length = 0
  r.anchor.getBoundingClientRect = () => ({ left: 260, top: 40, right: 590, bottom: 190, width: 330, height: 150 })
  r.resize[0].callback()
  expect(r.messages).toHaveLength(0)
  r.anchor.clientWidth = 240
  r.resize[0].callback()
  expect(r.messages).toHaveLength(1)
  expect(r.messages[0]).toMatchObject({ type: 'xtab-builtin:layout', bounds: { x: 0, y: 0, width: 240, height: 150 } })
  r.intersection[0].callback([{ isIntersecting: false }])
  expect(r.render().children[0].type).toBe('iframe')
  r.cleanup.forEach((fn) => fn())
  expect(r.resize[0].disconnected).toBe(true)
})

it('桌面组件保留全屏浮层与页面坐标，详情能力不受目录优化影响', () => {
  const r = host(false)
  expect(r.intervals).toHaveLength(1)
  r.intervals[0]()
  const layer = r.render().children[0]
  expect(layer.type).toBe('teleport')
  layer.children[0].props.onLoad()
  expect(r.messages.at(-1).bounds).toEqual({ x: 260, y: 240, width: 330, height: 150 })
})
