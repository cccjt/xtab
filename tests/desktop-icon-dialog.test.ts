import { afterEach, expect, it, vi } from 'vitest'
import { createRenderer, markRaw, nextTick, ssrContextKey } from 'vue'
import DesktopIconDialog from '../src/desktop/DesktopIconDialog.vue'

// 文字图标预览依赖 ResizeObserver，本测试只验证弹窗遮罩点击行为。
vi.mock('../src/desktop/DesktopTextIcon.vue', async () => {
  const { h } = await import('vue')
  return { default: { name: 'DesktopTextIcon', props: ['text', 'background'], render: () => h('span') } }
})

type TestNode = {
  tag: string
  text: string
  children: TestNode[]
  props: Record<string, any>
  parent?: TestNode
  querySelector(): null
}

const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach((fn) => fn())
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** 挂载真实图标弹窗，使用自定义渲染器验证点击遮罩与 Esc 的关闭行为。 */
async function mountIconDialog(item?: Record<string, any>) {
  const listeners = new Map<string, (event: any) => void>()
  vi.stubGlobal('window', {
    addEventListener: (name: string, fn: (event: any) => void) => listeners.set(name, fn),
    removeEventListener: (name: string) => listeners.delete(name),
  })
  vi.stubGlobal('document', { activeElement: null })
  const node = (tag = '', text = ''): TestNode => markRaw({ tag, text, children: [], props: {}, querySelector: () => null })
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
      if (el.parent) el.parent.children.splice(el.parent.children.indexOf(el), 1)
      el.parent = parent
      const index = anchor ? parent.children.indexOf(anchor) : -1
      if (index < 0) parent.children.push(el)
      else parent.children.splice(index, 0, el)
    },
    remove(el) {
      if (el.parent) el.parent.children.splice(el.parent.children.indexOf(el), 1)
    },
    querySelector: () => null,
    insertStaticContent(text, parent) {
      const el = node('', text)
      el.parent = parent
      parent.children.push(el)
      return [el, el]
    },
  })
  const closed = vi.fn()
  const root = node()
  const app = renderer.createApp(DesktopIconDialog, {
    item,
    groups: [{ id: 'main', name: '主页', children: [] }],
    active: 'main',
    saveIcon: vi.fn(),
    loggedIn: false,
    sizeLocked: false,
    onClose: closed,
  })
  app.provide(ssrContextKey, { modules: new Set() })
  app.mount(root)
  cleanups.push(() => app.unmount())
  const nodes = (): TestNode[] => {
    const flatten = (el: TestNode): TestNode[] => [el, ...el.children.flatMap(flatten)]
    return flatten(root)
  }
  await nextTick()
  const overlay = () => nodes().find((el) => el.props.class === 'xtab-library-overlay')!
  const section = () => nodes().find((el) => el.props.class === 'xtab-library xtab-url-dialog')!
  return { nodes, overlay, section, closed, listeners }
}

it('新增图标时点击遮罩可关闭，点击弹窗内部不关闭', async () => {
  const view = await mountIconDialog()
  view.overlay().props.onClick({ target: view.section(), currentTarget: view.overlay() })
  expect(view.closed).toHaveBeenCalledTimes(0)
  view.overlay().props.onClick({ target: view.overlay(), currentTarget: view.overlay() })
  expect(view.closed).toHaveBeenCalledTimes(1)
})

it('编辑已有图标时点击遮罩不关闭，Esc 与关闭按钮仍可关闭', async () => {
  const view = await mountIconDialog({ id: 'existing', url: 'https://example.com/', name: '示例', type: 'text' })
  view.overlay().props.onClick({ target: view.overlay(), currentTarget: view.overlay() })
  expect(view.closed).toHaveBeenCalledTimes(0)
  view.listeners.get('keydown')?.({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
  expect(view.closed).toHaveBeenCalledTimes(1)
  const close = view.nodes().find((el) => el.tag === 'button' && el.props['aria-label'] === '关闭添加图标')!
  close.props.onClick()
  expect(view.closed).toHaveBeenCalledTimes(2)
})
