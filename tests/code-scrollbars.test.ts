import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

// 仅替换 DOM 尺寸与事件边界，执行实际滚动条控制逻辑。
class Node {
  style: Record<string, string> = {}
  attrs: Record<string, string> = {}
  events: Record<string, Function> = {}
  children: Node[] = []
  className = ''
  hidden = false
  scrollTop = 0
  scrollLeft = 0
  clientHeight = 200
  clientWidth = 400
  scrollHeight = 1000
  scrollWidth = 1600
  parentElement?: Node
  previousElementSibling?: { firstElementChild: Node }
  captured = new Set<number>()
  querySelector: (selector: string) => Node | null = () => null
  append(...nodes: Node[]) {
    this.children.push(...nodes)
  }
  remove() {
    this.hidden = true
  }
  setAttribute(key: string, value: string) {
    this.attrs[key] = String(value)
  }
  addEventListener(key: string, fn: Function) {
    this.events[key] = fn
  }
  removeEventListener(key: string) {
    delete this.events[key]
  }
  getBoundingClientRect() {
    return { left: 10, top: 20, width: this.clientWidth, height: this.clientHeight }
  }
  setPointerCapture(id: number) {
    this.captured.add(id)
  }
  hasPointerCapture(id: number) {
    return this.captured.has(id)
  }
  releasePointerCapture(id: number) {
    this.captured.delete(id)
  }
}

// 独立记录 observer 的释放，避免误关弹窗留下后台监听。
function setup() {
  const area = new Node(),
    host = new Node(),
    gutter = new Node(),
    highlight = new Node()
  area.parentElement = host
  area.previousElementSibling = { firstElementChild: gutter }
  host.querySelector = (selector) =>
    selector === '.xtab-code-gutter pre' ? gutter : selector === '.xtab-code-highlight' ? highlight : null
  let resized!: () => void
  let disconnected = false
  const context = vm.createContext({
    document: { createElement: () => new Node() },
    ResizeObserver: class {
      constructor(callback: () => void) {
        resized = callback
      }
      observe() {}
      disconnect() {
        disconnected = true
      }
    },
  })
  vm.runInContext(readFileSync('native/code-scrollbars.js', 'utf8').replace('export function', 'function'), context)
  const controller = context.attachCodeScrollbars(area)
  return { area, host, gutter, highlight, controller, resized: () => resized(), disconnected: () => disconnected }
}
const event = (extra = {}) => ({ button: 0, pointerId: 1, clientX: 10, clientY: 20, preventDefault() {}, stopPropagation() {}, ...extra })

it('双向滑块随范围与滚动更新，短内容隐藏，尺寸变化重新计算', () => {
  const ui = setup()
  const [vertical, horizontal] = ui.host.children
  expect(vertical.hidden).toBe(false)
  expect(horizontal.hidden).toBe(false)
  expect(vertical.attrs['aria-valuemax']).toBe('800')
  ui.area.scrollTop = 800
  ui.area.scrollLeft = 1200
  ui.area.events.scroll()
  expect(ui.gutter.style.transform).toBe('translateY(-800px)')
  expect(ui.highlight.style.transform).toBe('translate(-1200px, -800px)')
  expect(vertical.attrs['aria-valuenow']).toBe('800')
  expect(horizontal.attrs['aria-valuenow']).toBe('1200')
  expect(vertical.children[0].style.transform).toBe('translateY(160px)')
  expect(horizontal.children[0].style.transform).toBe('translateX(300px)')
  ui.area.clientHeight = 1000
  ui.area.clientWidth = 1600
  ui.resized()
  expect(vertical.hidden).toBe(true)
  expect(horizontal.hidden).toBe(true)
})

it('拖动与轨道点击使用真实滚动范围，支持键盘并释放拖动监听', () => {
  const ui = setup()
  const [vertical, horizontal] = ui.host.children
  vertical.events.pointerdown(event({ target: vertical.children[0] }))
  vertical.events.pointermove(event({ clientY: 60 }))
  expect(ui.area.scrollTop).toBe(200)
  vertical.events.pointerup(event())
  vertical.events.pointermove(event({ clientY: 80 }))
  expect(ui.area.scrollTop).toBe(200)
  horizontal.events.pointerdown(event({ target: horizontal, clientX: 360 }))
  expect(ui.area.scrollLeft).toBe(1200)
  horizontal.events.pointerup(event())
  horizontal.events.keydown(event({ key: 'Home' }))
  expect(ui.area.scrollLeft).toBe(0)
  vertical.events.keydown(event({ key: 'End' }))
  expect(ui.area.scrollTop).toBe(800)
  vertical.events.keydown(event({ key: 'PageUp' }))
  expect(ui.area.scrollTop).toBe(600)
  ui.controller.destroy()
  expect(ui.disconnected()).toBe(true)
  expect(ui.area.events.scroll).toBeUndefined()
  expect(ui.area.events.input).toBeUndefined()
  expect(vertical.events.pointerdown).toBeUndefined()
})
