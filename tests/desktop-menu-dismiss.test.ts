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
async function mountMenu(
  items: Record<string, any>[] = [
    { key: 'edit', label: '编辑' },
    { key: 'layout', label: '尺寸' },
  ],
) {
  const documentEvents = new EventTarget()
  vi.stubGlobal('document', documentEvents)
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
    select = vi.fn(),
    resize = vi.fn()
  const app = renderer.createApp(DesktopMenu, {
    x: 20,
    y: 30,
    items,
    size: { cols: 1, rows: 1, maxCols: 4, maxRows: 4 },
    onClose: close,
    onSelect: select,
    onResize: resize,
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
  return { close, select, resize, dispatch, nodes: all(host), outside: node('desktop'), unmount: () => unmounts.pop()!() }
}

it('框选取消兼容 mousedown 后，桌面单击仍关闭右键菜单', async () => {
  const view = await mountMenu()
  view.dispatch('click', view.outside)
  expect(view.close).toHaveBeenCalledTimes(1)
})

it('尺寸滑块内的点击保持菜单打开，菜单项仍可选择', async () => {
  const view = await mountMenu()
  const slider = view.nodes.find((el) => el.tag === 'input')!
  view.dispatch('mousedown', slider)
  slider.props.onInput({ target: { value: '3' } })
  view.dispatch('click', slider)
  expect(view.resize).toHaveBeenCalledWith('cols', 3)
  expect(view.close).not.toHaveBeenCalled()
  const item = view.nodes.find((el) => el.tag === 'li')!
  item.props.onClick()
  view.dispatch('click', item)
  expect(view.select).toHaveBeenCalledWith('edit')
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

it('禁用项保留展示但不响应选择，分隔线不参与菜单项', async () => {
  const view = await mountMenu([
    { key: 'cut', label: '剪切', disabled: true },
    { key: 'search-new', label: '新窗口打开', divider: true },
  ])
  const items = view.nodes.filter((el) => el.tag === 'li' && el.props.onClick)
  expect(items).toHaveLength(2)
  expect(items[0].props.class).toContain('disabled')
  items[0].props.onClick()
  expect(view.select).not.toHaveBeenCalled()
  items[1].props.onClick()
  expect(view.select).toHaveBeenCalledExactlyOnceWith('search-new')
  expect(view.nodes.some((el) => el.tag === 'li' && el.props.class === 'd-contextmenu-divider')).toBe(true)
})
