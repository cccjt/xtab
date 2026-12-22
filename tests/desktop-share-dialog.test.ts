import { afterEach, expect, it, vi } from 'vitest'
import { createRenderer, markRaw, nextTick, ssrContextKey } from 'vue'
import * as Vue from 'vue'
import { compileScript, compileTemplate, parse } from 'vue/compiler-sfc'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import DesktopShareDialog from '../src/desktop/DesktopShareDialog.vue'

// Vitest 默认生成 SSR 模板；补客户端模板后执行真实组件模板与事件。
const source = readFileSync(new URL('../src/desktop/DesktopShareDialog.vue', import.meta.url), 'utf8')
const filename = new URL('../src/desktop/DesktopShareDialog.vue', import.meta.url).pathname
const { descriptor } = parse(source)
const script = compileScript(descriptor, { id: 'DesktopShareDialog' })
const template = compileTemplate({
  source: descriptor.template!.content,
  filename,
  id: 'DesktopShareDialog',
  compilerOptions: { mode: 'function', bindingMetadata: script.bindings, hoistStatic: false },
})
;(DesktopShareDialog as any).render = new Function(
  'Vue',
  ts.transpileModule(template.code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText,
)(Vue)

type TestNode = {
  tag: string
  text: string
  children: TestNode[]
  props: Record<string, any>
  parent?: TestNode
  focus(): void
  select(): void
}
const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach((fn) => fn())
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** 挂载真实分享弹窗，隔离剪贴板与全局键盘监听。 */
async function mountShareDialog(props: { name: string; url: string; version?: string }) {
  const listeners = new Map<string, (event: any) => void>()
  const created: any[] = []
  const appended: any[] = []
  vi.stubGlobal('HTMLElement', class {})
  vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } })
  vi.stubGlobal('document', {
    activeElement: null,
    addEventListener: (name: string, fn: (event: any) => void) => listeners.set(name, fn),
    removeEventListener: (name: string) => listeners.delete(name),
    createElement: () => {
      const area = {
        value: '',
        style: { cssText: '' },
        setAttribute() {},
        select() {},
        remove() {},
      }
      created.push(area)
      return area
    },
    body: { append: (node: any) => appended.push(node) },
    execCommand: vi.fn(() => true),
  })
  const node = (tag = '', text = ''): TestNode =>
    markRaw({
      tag,
      text,
      children: [],
      props: {},
      focus() {},
      select() {},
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
  const copied = vi.fn()
  const closed = vi.fn()
  const root = node()
  const app = renderer.createApp(DesktopShareDialog, { ...props, onCopied: copied, onClose: closed })
  app.provide(ssrContextKey, { modules: new Set() })
  app.mount(root)
  cleanups.push(() => app.unmount())
  const nodes = (): TestNode[] => {
    const flatten = (el: TestNode): TestNode[] => [el, ...el.children.flatMap(flatten)]
    return flatten(root)
  }
  const textOf = (el: TestNode): string => el.text + el.children.map(textOf).join('')
  const button = (label: string) => nodes().find((el) => el.tag === 'button' && textOf(el).trim() === label)
  await nextTick()
  return { nodes, textOf, button, copied, closed, listeners, created, appended }
}

it('分享弹窗展示专用链接，点击复制写入剪贴板并给出已复制反馈', async () => {
  const url = 'https://xtab.ycwlsoft.com/plugin.html#/detail/p-demo'
  const view = await mountShareDialog({ name: '天气', version: '1.3.17', url })
  const input = view.nodes().find((el) => el.tag === 'input')
  expect(input?.props.value).toBe(url)
  expect(view.nodes().some((el) => el.tag === 'h2' && view.textOf(el) === '分享组件')).toBe(true)
  expect(view.textOf(view.nodes().find((el) => el.props.class === 'own-share-target')!)).toContain('天气')
  expect(view.textOf(view.nodes().find((el) => el.props.class === 'own-share-target')!)).toContain('v1.3.17')
  view.button('复制')!.props.onClick()
  await Promise.resolve()
  await nextTick()
  expect(navigator.clipboard.writeText).toHaveBeenCalledWith(url)
  expect(view.copied).toHaveBeenCalledTimes(1)
  expect(view.button('已复制')).toBeTruthy()
})

it('分享弹窗剪贴板被拒绝时退回文本框复制，Esc 和关闭按钮均可关闭', async () => {
  const url = 'https://xtab.ycwlsoft.com/plugin.html#/detail/p-demo'
  const view = await mountShareDialog({ name: '天气', url })
  vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(Error('denied')) } })
  view.button('复制')!.props.onClick()
  await Promise.resolve()
  await nextTick()
  expect(view.created[0]?.value).toBe(url)
  expect(view.appended).toHaveLength(1)
  expect(view.copied).toHaveBeenCalledTimes(1)

  const preventDefault = vi.fn()
  const stopImmediatePropagation = vi.fn()
  view.listeners.get('keydown')?.({ key: 'Escape', preventDefault, stopImmediatePropagation })
  expect(preventDefault).toHaveBeenCalled()
  expect(stopImmediatePropagation).toHaveBeenCalled()
  expect(view.closed).toHaveBeenCalledTimes(1)
  view.button('关闭')!.props.onClick()
  expect(view.closed).toHaveBeenCalledTimes(2)
})
