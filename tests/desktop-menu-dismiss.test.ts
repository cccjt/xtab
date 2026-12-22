import { afterEach, expect, it, vi } from 'vitest'
import { createRenderer, markRaw, nextTick, ssrContextKey } from 'vue'
import DesktopMenu from '../src/desktop/DesktopMenu.vue'
import * as Vue from 'vue'
import { compileScript, compileTemplate, parse } from 'vue/compiler-sfc'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

// Vitest 默认生成 SSR 模板；补客户端模板以执行真实菜单节点和事件。
const filename = new URL('../src/desktop/DesktopMenu.vue', import.meta.url)
const { descriptor } = parse(readFileSync(filename, 'utf8'))
const script = compileScript(descriptor, { id: 'DesktopMenu' })
const template = compileTemplate({
  source: descriptor.template!.content,
  filename: filename.pathname,
  id: 'DesktopMenu',
  compilerOptions: { mode: 'function', bindingMetadata: script.bindings, hoistStatic: false },
})
;(DesktopMenu as any).render = new Function(
  'Vue',
  ts.transpileModule(template.code, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText,
)(Vue)

type MenuNode = {
  tag: string
  text: string
  children: MenuNode[]
  parent?: MenuNode
  props: Record<string, any>
  contains(target: MenuNode): boolean
}
const unmounts: (() => void)[] = []
afterEach(() => {
  unmounts.splice(0).forEach((unmount) => unmount())
  vi.unstubAllGlobals()
})

/** 真实 Vue 组件接收浏览器事件边界；不用源码字符串断言事件类型。 */
async function mountMenu(items: Record<string, any>[] = [{ key: 'edit', label: '编辑' }]) {
  const documentEvents = new EventTarget()
  const windowEvents = new EventTarget()
  vi.stubGlobal('document', documentEvents)
  vi.stubGlobal('window', windowEvents)
  vi.stubGlobal('innerWidth', 1200)
  vi.stubGlobal('innerHeight', 900)
  const node = (tag = '', text = ''): MenuNode =>
    markRaw({
      tag,
      text,
      children: [],
      props: {},
      contains(target) {
        return target === this || this.children.some((child) => child.contains(target))
      },
    })
  const renderer = createRenderer<MenuNode, MenuNode>({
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
  const close = vi.fn(),
    select = vi.fn()
  const app = renderer.createApp(DesktopMenu, {
    x: 20,
    y: 30,
    items,
    onClose: close,
    onSelect: select,
  })
  const host = node('host')
  app.provide(ssrContextKey, {})
  app.mount(host)
  unmounts.push(() => app.unmount())
  await nextTick()
  const all = (el: MenuNode): MenuNode[] => [el, ...el.children.flatMap(all)]
  /** 模拟浏览器已生成的事件，不伪造框选被取消后不会出现的 mousedown。 */
  const dispatch = (type: string, target: MenuNode, key?: string) => {
    const event = new Event(type, { bubbles: true, cancelable: true })
    Object.defineProperties(event, { target: { value: target }, key: { value: key } })
    documentEvents.dispatchEvent(event)
  }
  /** 浏览器中 window 捕获阶段先于 document 执行，测试里按同一路径单独派发。 */
  const dispatchWindow = (target: MenuNode) => {
    const event = new Event('pointerdown', { bubbles: true, cancelable: true })
    Object.defineProperties(event, { target: { value: target } })
    windowEvents.dispatchEvent(event)
  }
  return {
    close,
    select,
    dispatch,
    dispatchWindow,
    nodes: all(host),
    outside: node('desktop'),
    windowEvents,
    unmount: () => unmounts.pop()!(),
  }
}

it('框选取消兼容 mousedown 后，桌面单击仍关闭右键菜单', async () => {
  const view = await mountMenu()
  view.dispatch('click', view.outside)
  expect(view.close).toHaveBeenCalledTimes(1)
})

it('任意位置按下立即关闭菜单，后续 click 不会重复通知', async () => {
  const view = await mountMenu()
  view.dispatchWindow(view.outside)
  view.dispatch('click', view.outside)
  expect(view.close).toHaveBeenCalledTimes(1)
})

it('菜单内部按下不触发关闭', async () => {
  const view = await mountMenu()
  view.dispatchWindow(view.nodes.find((el) => el.tag === 'li')!)
  expect(view.close).not.toHaveBeenCalled()
})

it('组件 iframe 内按下由沙箱转发后关闭菜单', async () => {
  const view = await mountMenu()
  view.dispatch('xtab:widget-pointerdown', view.outside)
  expect(view.close).toHaveBeenCalledTimes(1)
})

it('窗口失焦关闭菜单', async () => {
  const view = await mountMenu()
  view.windowEvents.dispatchEvent(new Event('blur'))
  expect(view.close).toHaveBeenCalledTimes(1)
})

it('卸载后按下、组件通知与窗口失焦都不再响应', async () => {
  const view = await mountMenu()
  view.unmount()
  view.dispatchWindow(view.outside)
  view.dispatch('pointerdown', view.outside)
  view.dispatch('xtab:widget-pointerdown', view.outside)
  view.windowEvents.dispatchEvent(new Event('blur'))
  expect(view.close).not.toHaveBeenCalled()
})

it('尺寸菜单项改为右下角拖拽后，只保留普通点击回调且不渲染滑块', async () => {
  const view = await mountMenu([{ key: 'layout', label: '尺寸' }])
  expect(view.nodes.some((el) => el.tag === 'input')).toBe(false)
  const item = view.nodes.find((el) => el.tag === 'li')!
  item.props.onClick()
  view.dispatch('click', item)
  expect(view.select).toHaveBeenCalledExactlyOnceWith('layout')
  expect(view.close).not.toHaveBeenCalled()
})

it('Esc 关闭菜单，卸载后不再响应外部单击或键盘事件', async () => {
  const view = await mountMenu()
  view.dispatch('keydown', view.outside, 'Escape')
  expect(view.close).toHaveBeenCalledTimes(1)
  view.unmount()
  view.dispatch('click', view.outside)
  view.dispatch('mousedown', view.outside)
  view.dispatch('keydown', view.outside, 'Escape')
  expect(view.close).toHaveBeenCalledTimes(1)
})

it('内置菜单项各有专属图标，未登记图标回退到中性省略号', async () => {
  const keys = ['move', 'open', 'edit', 'share', 'resize', 'properties', 'remove', 'release', 'open-original']
  const view = await mountMenu([...keys.map((key) => ({ key, label: key })), { key: 'custom-action', label: '自定义' }])
  const shapeOf = (li: MenuNode): string => {
    const collect = (el: MenuNode): string[] =>
      [el.tag === 'path' ? String(el.props.d) : '', ...el.children.flatMap(collect)].filter(Boolean)
    return collect(li).join('|')
  }
  const shapes = view.nodes.filter((el) => el.tag === 'li' && el.props.onClick).map(shapeOf)
  expect(shapes).toHaveLength(keys.length + 1)
  expect(shapes.slice(0, keys.length).every(Boolean)).toBe(true)
  expect(new Set(shapes).size).toBe(keys.length + 1)
})

it('禁用项保留展示但不响应选择，分隔线不参与菜单项', async () => {
  const view = await mountMenu([
    { key: 'disabled-action', label: '不可用操作', disabled: true },
    { key: 'primary-action', label: '主要操作', divider: true },
  ])
  const items = view.nodes.filter((el) => el.tag === 'li' && el.props.onClick)
  expect(items).toHaveLength(2)
  expect(items[0].props.class).toContain('disabled')
  items[0].props.onClick()
  expect(view.select).not.toHaveBeenCalled()
  items[1].props.onClick()
  expect(view.select).toHaveBeenCalledExactlyOnceWith('primary-action')
  expect(view.nodes.some((el) => el.tag === 'li' && el.props.class === 'd-contextmenu-divider')).toBe(true)
})
