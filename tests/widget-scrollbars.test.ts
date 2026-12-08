import { expect, it } from 'vitest'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'

// 执行真实覆盖层脚本，验证滚动比例、拖动和内容不溢出时的隐藏行为。
class Node {
  style: any = {}
  children: Node[] = []
  events: Record<string, Function> = {}
  parentElement: Node | null = null
  isConnected = true
  clientWidth = 100
  clientHeight = 100
  scrollWidth = 100
  scrollHeight = 400
  scrollTop = 150
  scrollLeft = 0
  clientLeft = 0
  clientTop = 0
  shadow?: Node
  classList = { add() {}, remove() {} }
  append(...nodes: Node[]) {
    this.children.push(...nodes)
  }
  setAttribute() {}
  setPointerCapture() {}
  attachShadow() {
    return (this.shadow = new Node())
  }
  addEventListener(name: string, fn: Function) {
    this.events[name] = fn
  }
  getBoundingClientRect() {
    return { left: 10, top: 20, right: 110, bottom: 120 }
  }
}
function setup() {
  const html = new Node(),
    head = new Node(),
    target = new Node(),
    events: Record<string, Function> = {},
    frames: Function[] = []
  const document = {
    head,
    documentElement: html,
    scrollingElement: new Node(),
    createElement: () => new Node(),
    addEventListener: (name: string, fn: Function) => (events[name] = fn),
  }
  const context = vm.createContext({
    document,
    Element: Node,
    window: { addEventListener() {} },
    innerWidth: 500,
    innerHeight: 500,
    getComputedStyle: () => ({ overflowX: 'auto', overflowY: 'auto' }),
    requestAnimationFrame: (fn: Function) => {
      frames.push(fn)
      return frames.length
    },
    setTimeout: () => 1,
    clearTimeout() {},
  })
  vm.runInContext(readFileSync('native/widget-scrollbars.js', 'utf8'), context)
  const flush = () => {
    while (frames.length) frames.shift()!()
  }
  const thumbs = html.children[0].shadow!.children.slice(1)
  return { target, events, thumbs, flush }
}
it('浮动滑块随容器滚动更新，不插入或修改组件内容', () => {
  const { target, events, thumbs, flush } = setup()
  events.scroll({ target })
  flush()
  expect(thumbs[0].style).toMatchObject({ width: '3px', height: '24px', top: '58px', left: '105px', opacity: '1' })
  expect(thumbs[1].style.display).toBe('none')
  expect(target.children).toHaveLength(0)
  expect(target.style).toEqual({})
  target.scrollTop = 300
  events.scroll({ target })
  flush()
  expect(thumbs[0].style.top).toBe('94px')
  target.scrollHeight = 100
  events.pointerover({ target })
  expect(thumbs[0].style.opacity).toBe('0')
})
it('拖动浮动滑块按真实滚动范围移动内容', () => {
  const { target, events, thumbs, flush } = setup()
  events.scroll({ target })
  flush()
  thumbs[0].events.pointerdown({ button: 0, clientY: 60, pointerId: 1, preventDefault() {}, stopPropagation() {} })
  thumbs[0].events.pointermove({ clientY: 84 })
  flush()
  expect(target.scrollTop).toBe(250)
  thumbs[0].events.pointerup()
  flush()
  expect(thumbs[0].style.opacity).toBe('1')
})
