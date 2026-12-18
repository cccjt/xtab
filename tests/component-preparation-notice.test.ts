import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as Vue from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

// 编译真实提示组件，只替换宿主桥接与存储；验证权限引导与重试的显示条件和点击行为。
const REASON = '请在 xTab 扩展详情页开启“允许用户脚本”；Chrome 138 之前的版本需在扩展管理页开启“开发者模式”。'
const env = vi.hoisted(() => ({
  extension: true,
  status: null as any,
  requestWidget: vi.fn(),
  readStore: vi.fn(),
  watchStore: vi.fn(() => () => {}),
}))
const descriptor = parse(readFileSync('src/components/ComponentPreparationNotice.vue', 'utf8')).descriptor
const code = ts.transpileModule(compileScript(descriptor, { id: 'preparation-notice', inlineTemplate: true }).content, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
const compiled: Record<string, any> = {}
new Function('require', 'exports', code)((name: string) => {
  if (name === 'vue') return Vue
  if (name === '../bridge')
    return {
      get isExtension() {
        return env.extension
      },
      requestWidget: env.requestWidget,
    }
  if (name === '../storage') return { readStore: env.readStore, watchStore: env.watchStore }
  if (name === '../component-preparation')
    return { PREPARATION_KEY: 'componentPreparation', prepareInstalledComponents: vi.fn() }
  if (name === '../page-plugins/register') return { PERMISSION_REASON: REASON }
  throw Error('未知依赖：' + name)
}, compiled)

type Node = { text: string; props: Record<string, any>; children: Node[]; parent?: Node }
let cleanup = () => {}
beforeEach(() => {
  env.extension = true
  env.requestWidget.mockReset()
  env.readStore.mockReset()
  env.readStore.mockImplementation(async () => structuredClone(env.status))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/** 内存渲染真实提示，覆盖挂载读取、按钮点击和返回页面后的自动检测。 */
function mount() {
  const listeners = new Map<string, () => void>()
  const create = vi.fn(async () => ({}))
  vi.stubGlobal('window', {
    addEventListener: (name: string, fn: () => void) => listeners.set(name, fn),
    removeEventListener: (name: string) => listeners.delete(name),
  })
  vi.stubGlobal('navigator', { userAgent: 'Chrome/145.0' })
  vi.stubGlobal('chrome', { runtime: { id: 'xtab-id' }, tabs: { create } })
  const node = (text = ''): Node => ({ text, props: {}, children: [] })
  const insert = (el: Node, parent: Node) => {
    el.parent = parent
    parent.children.push(el)
  }
  const renderer = Vue.createRenderer<Node, Node>({
    createElement: () => node(),
    createText: node,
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
    nextSibling: () => null,
    insert,
    remove: (el) => {
      if (el.parent) el.parent.children.splice(el.parent.children.indexOf(el), 1)
    },
    setScopeId() {},
    insertStaticContent: (html, parent) => {
      const el = node(html)
      insert(el, parent)
      return [el, el]
    },
  })
  const root = node()
  const app = renderer.createApp(compiled.default)
  app.mount(root)
  cleanup = () => app.unmount()
  const flush = async () => {
    for (let i = 0; i < 5; i++) {
      await Promise.resolve()
      await Vue.nextTick()
    }
  }
  const nodes = (el: Node = root): Node[] => [el, ...el.children.flatMap((child) => nodes(child))]
  return {
    listeners,
    create,
    flush,
    text: () =>
      nodes()
        .map((el) => el.text)
        .join(' '),
    button: (label: string) =>
      nodes().find(
        (el) => typeof el.props.onClick === 'function' && (el.text === label || el.children.some((child) => child.text === label)),
      ),
  }
}

it('未授权用户脚本时只提供去打开，点击打开当前扩展详情页而不是重试', async () => {
  env.status = { errors: [], reason: REASON }
  const ui = mount()
  await ui.flush()
  expect(ui.text()).toContain('部分组件尚未准备好')
  expect(ui.text()).toContain(REASON)
  expect(ui.button('重试')).toBeUndefined()
  await ui.button('去打开')!.props.onClick()
  expect(ui.create).toHaveBeenCalledWith({ url: 'chrome://extensions/?id=xtab-id' })
})

it('组件资源加载失败时保留重试，重试成功后提示消失', async () => {
  env.status = { errors: [{ id: 'a', name: '网页增强', message: '网络不可用' }], reason: '' }
  env.requestWidget.mockImplementationOnce(async () => {
    env.status = { errors: [], reason: '' }
  })
  const ui = mount()
  await ui.flush()
  expect(ui.button('去打开')).toBeUndefined()
  await ui.button('重试')!.props.onClick()
  await ui.flush()
  expect(env.requestWidget).toHaveBeenCalledWith({
    type: 'widgetService',
    key: 'guest',
    service: 'pagePlugin',
    params: { action: 'retryRegistration' },
  })
  expect(ui.text()).not.toContain('部分组件尚未准备好')
})

it('权限未开启时返回页面自动检测，暂时关闭后焦点变化不再请求', async () => {
  env.status = { errors: [], reason: REASON }
  const ui = mount()
  await ui.flush()
  ui.listeners.get('focus')?.()
  await ui.flush()
  expect(env.requestWidget).toHaveBeenCalledOnce()
  await ui.button('暂时关闭')!.props.onClick()
  await ui.flush()
  const calls = env.requestWidget.mock.calls.length
  ui.listeners.get('focus')?.()
  await ui.flush()
  expect(env.requestWidget).toHaveBeenCalledTimes(calls)
})
