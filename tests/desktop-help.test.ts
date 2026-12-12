import { afterEach, expect, it, vi } from 'vitest'
import { createRenderer, nextTick, ssrContextKey, type Component } from 'vue'
import DesktopGuide from '../src/desktop/DesktopGuide.vue'
import DesktopLayoutTips from '../src/desktop/DesktopLayoutTips.vue'
import DesktopHelpDialog from '../src/desktop/DesktopHelpDialog.vue'
import * as Vue from 'vue'
import { compileScript, compileTemplate, parse } from 'vue/compiler-sfc'
import { readFileSync } from 'node:fs'

// Vitest 默认走 SSR 编译；补客户端模板后仍执行真实 setup 与子组件生命周期。
for (const [name, component] of Object.entries({ DesktopGuide, DesktopLayoutTips, DesktopHelpDialog })) {
  const filename = new URL(`../src/desktop/${name}.vue`, import.meta.url).pathname
  const { descriptor } = parse(readFileSync(new URL(`../src/desktop/${name}.vue`, import.meta.url), 'utf8'))
  const script = compileScript(descriptor, { id: name })
  const template = compileTemplate({
    source: descriptor.template!.content,
    filename,
    id: name,
    compilerOptions: { mode: 'function', bindingMetadata: script.bindings, hoistStatic: false },
  })
  ;(component as any).render = new Function('Vue', template.code)(Vue)
}

type TestNode = {
  tag: string
  text: string
  props: Record<string, any>
  children: TestNode[]
  parent?: TestNode
  focus(): void
  querySelector(): null
  querySelectorAll(): TestNode[]
  style: { setProperty(): void }
}
const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach((fn) => fn())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** 执行真实 Vue 生命周期与点击事件，隔离浏览器宿主 API。 */
async function mount(component: Component, props: Record<string, unknown> = {}) {
  vi.useFakeTimers()
  const listeners = new Map<string, (event: any) => void>()
  vi.stubGlobal('document', {
    activeElement: null,
    body: { style: { overflow: '' } },
    addEventListener: (name: string, fn: any) => listeners.set(name, fn),
    removeEventListener: (name: string) => listeners.delete(name),
  })
  const node = (tag = '', text = ''): TestNode => ({
    tag,
    text,
    props: {},
    children: [],
    focus() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    style: { setProperty() {} },
  })
  const renderer = createRenderer<TestNode, TestNode>({
    createElement: (tag) => node(tag),
    createText: (text) => node('', text),
    createComment: () => node(),
    setText: (el, text) => {
      el.text = text
    },
    setElementText: (el, text) => {
      el.text = text
      el.children = []
    },
    patchProp: (el, key, _old, value) => {
      el.props[key] = value
    },
    parentNode: (el) => el.parent || null,
    nextSibling: (el) => el.parent?.children[el.parent.children.indexOf(el) + 1] || null,
    insert(el, parent, anchor) {
      el.parent = parent
      const index = anchor ? parent.children.indexOf(anchor) : -1
      if (index < 0) parent.children.push(el)
      else parent.children.splice(index, 0, el)
    },
    remove(el) {
      if (el.parent) el.parent.children.splice(el.parent.children.indexOf(el), 1)
    },
    insertStaticContent(text, parent) {
      const el = node('', text)
      el.parent = parent
      parent.children.push(el)
      return [el, el]
    },
  })
  const root = node(),
    close = vi.fn(),
    app = renderer.createApp(component, { ...props, onClose: close })
  app.provide(ssrContextKey, { modules: new Set() })
  app.mount(root)
  const unmount = () => app.unmount()
  cleanups.push(unmount)
  const flatten = (el: TestNode): TestNode[] => [el, ...el.children.flatMap(flatten)]
  await nextTick()
  return { nodes: () => flatten(root), close, listeners, unmount }
}

it('指南保留七个分类与实际离线媒体，分类可切换且 Escape 关闭', async () => {
  const view = await mount(DesktopGuide)
  const tabs = view.nodes().filter((el) => el.tag === 'li')
  expect(tabs).toHaveLength(7)
  const overlay = view.nodes().find((el) => el.props.role === 'dialog')!
  expect(view.nodes().some((el) => el.props.id === overlay.props['aria-describedby'])).toBe(true)
  expect(view.nodes().some((el) => el.props.id === overlay.props['aria-labelledby'] && el.props.role === 'heading')).toBe(true)
  expect(view.nodes().find((el) => el.tag === 'video')?.props.src).toBe('/media/offline/unavailable.svg')
  tabs[2]!.props.onClick()
  await nextTick()
  expect(tabs[2]!.props.class).toContain('active')
  expect(tabs[0]!.props.class).not.toContain('active')
  view.listeners.get('keydown')?.({ key: 'Escape', preventDefault() {}, stopImmediatePropagation() {} })
  await vi.advanceTimersByTimeAsync(300)
  expect(view.close).toHaveBeenCalledTimes(1)
})

it.each([
  ['00', '12'],
  ['13', '01'],
  ['12', '12'],
])('提示将传入 %s 小时规范为原版的 %s 小时', async (input, expected) => {
  const view = await mount(DesktopLayoutTips, { time: { h: input, mm: '26' } })
  expect(view.nodes().find((el) => el.tag === 'time')?.text).toBe(`${expected}:26`)
})

it('首次提示禁止遮罩与 Escape 关闭，按原时序演示并清理全部计时器', async () => {
  const view = await mount(DesktopLayoutTips)
  const overlay = view.nodes().find((el) => el.props.role === 'dialog')!
  overlay.props.onMousedown({ target: overlay, currentTarget: overlay })
  overlay.props.onMouseup({ target: overlay, currentTarget: overlay })
  overlay.props.onClick({ target: overlay, currentTarget: overlay })
  view.listeners.get('keydown')?.({ key: 'Escape', preventDefault() {}, stopImmediatePropagation() {} })
  expect(view.close).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1700)
  expect(view.nodes().find((el) => el.tag === 'time')?.props.class).toContain('mt-7.5')
  const confirm = view.nodes().find((el) => el.tag === 'button' && String(el.props.class).includes('d-button'))!
  confirm.props.onClick()
  await vi.advanceTimersByTimeAsync(300)
  expect(view.close).toHaveBeenCalledTimes(1)
  view.unmount()
  expect(vi.getTimerCount()).toBe(0)
})
