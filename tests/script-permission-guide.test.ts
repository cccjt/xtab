import { afterEach, expect, it, vi } from 'vitest'
import { createRenderer, nextTick } from 'vue'
import * as Vue from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const env = vi.hoisted(() => ({ extension: true }))
// Vitest 默认走 SSR 模板；显式编译客户端模板，才能验证真实点击与生命周期。
const descriptor = parse(readFileSync('src/components/ScriptPermissionGuide.vue', 'utf8')).descriptor
const compiled = compileScript(descriptor, { id: 'permission-guide', inlineTemplate: true }).content
const code = ts.transpileModule(compiled, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
const exports: Record<string, any> = {}
new Function('require', 'exports', code)(
  (name: string) =>
    name === 'vue'
      ? Vue
      : {
          get isExtension() {
            return env.extension
          },
        },
  exports,
)
const ScriptPermissionGuide = exports.default
type Node = { text: string; props: Record<string, any>; children: Node[]; parent?: Node }
let cleanup = () => {}
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  env.extension = true
})

/** 真实 Vue 组件配合内存渲染器，覆盖权限检测及用户操作，不访问真实扩展。 */
async function mount(available = false) {
  const sendMessage = vi.fn(async () => ({ ok: true, data: { capability: { available } } }))
  const create = vi.fn(async () => ({}))
  const listeners = new Map<string, () => void>()
  vi.stubGlobal('chrome', { runtime: { id: 'xtab-id', sendMessage }, tabs: { create } })
  vi.stubGlobal('navigator', { userAgent: 'Chrome/145.0' })
  vi.stubGlobal('window', {
    addEventListener: (n: string, f: () => void) => listeners.set(n, f),
    removeEventListener: (n: string) => listeners.delete(n),
  })
  const node = (text = ''): Node => ({ text, props: {}, children: [] })
  const insert = (el: Node, parent: Node) => {
    el.parent = parent
    parent.children.push(el)
  }
  const renderer = createRenderer<Node, Node>({
    createElement: () => node(),
    createText: node,
    createComment: () => node(),
    setText: (n, text) => {
      n.text = text
    },
    setElementText: (n, text) => {
      n.text = text
      n.children = []
    },
    patchProp: (n, k, _old, value) => {
      n.props[k] = value
    },
    parentNode: (n) => n.parent || null,
    nextSibling: () => null,
    insert,
    remove: (n) => {
      if (n.parent) n.parent.children.splice(n.parent.children.indexOf(n), 1)
    },
    setScopeId() {},
    insertStaticContent: (html, parent) => {
      const el = node(html)
      insert(el, parent)
      return [el, el]
    },
  })
  const root = node(),
    app = renderer.createApp(ScriptPermissionGuide)
  app.mount(root)
  cleanup = () => app.unmount()
  const flush = async () => {
    for (let i = 0; i < 5; i++) {
      await Promise.resolve()
      await nextTick()
    }
  }
  await flush()
  const nodes = (n: Node = root): Node[] => [n, ...n.children.flatMap((child) => nodes(child))]
  return {
    sendMessage,
    create,
    listeners,
    nodes,
    flush,
    text: () =>
      nodes()
        .map((n) => n.text)
        .join(' '),
    button: (text: string) => nodes().find((n) => n.text === text)!,
  }
}

it('缺少权限显示设置步骤，能打开当前扩展详情并重新检测恢复注册', async () => {
  const ui = await mount()
  expect(ui.text()).toContain('开启网页脚本权限')
  expect(ui.text()).toContain('允许用户脚本')
  await ui.button('打开扩展设置').props.onClick()
  expect(ui.create).toHaveBeenCalledWith({ url: 'chrome://extensions/?id=xtab-id' })
  ui.sendMessage.mockResolvedValue({ ok: true, data: { capability: { available: true } } })
  await ui.button('重新检测').props.onClick()
  await ui.flush()
  expect(ui.sendMessage).toHaveBeenLastCalledWith({ type: 'pagePlugin', action: 'retryRegistration' })
  expect(ui.text()).not.toContain('开启网页脚本权限')
})

it('已授权或网页版不显示权限提示，网页版不调用扩展接口', async () => {
  const allowed = await mount(true)
  expect(allowed.text()).not.toContain('开启网页脚本权限')
  cleanup()
  env.extension = false
  const web = await mount()
  expect(web.sendMessage).not.toHaveBeenCalled()
  expect(web.text()).not.toContain('开启网页脚本权限')
})

it('返回页面自动检测；检测失败保留提示，关闭后焦点变化不反复弹出', async () => {
  const ui = await mount()
  ui.sendMessage.mockRejectedValue(Error('background unavailable'))
  ui.listeners.get('focus')?.()
  await ui.flush()
  expect(ui.text()).toContain('暂时无法检测')
  ui.nodes()
    .find((n) => n.props['aria-label'] === '暂时关闭脚本权限引导')!
    .props.onClick()
  await ui.flush()
  const calls = ui.sendMessage.mock.calls.length
  ui.listeners.get('focus')?.()
  await ui.flush()
  expect(ui.sendMessage).toHaveBeenCalledTimes(calls)
  expect(ui.text()).not.toContain('开启网页脚本权限')
  cleanup()
  expect(ui.listeners.has('focus')).toBe(false)
})

it('网站仅由卡片使用指引主动打开步骤，关闭后可重新打开，不请求扩展权限', async () => {
  env.extension = false
  const ui = await mount()
  expect(ui.text()).not.toContain('当前是 xTab 网站')
  ui.listeners.get('xtab:script-permission-help')?.()
  await ui.flush()
  expect(ui.text()).toContain('当前是 xTab 网站')
  expect(ui.text()).toContain('请打开浏览器新标签页')
  expect(ui.text()).not.toContain('重新检测')
  expect(ui.sendMessage).not.toHaveBeenCalled()
  ui.button('知道了').props.onClick()
  await ui.flush()
  expect(ui.text()).not.toContain('当前是 xTab 网站')
  ui.listeners.get('xtab:script-permission-help')?.()
  await ui.flush()
  expect(ui.text()).toContain('当前是 xTab 网站')
})
