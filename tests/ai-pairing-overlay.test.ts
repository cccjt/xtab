import { afterEach, expect, it, vi } from 'vitest'
import * as Vue from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import * as protocol from '../src/ai-protocol'

// 编译真实客户端模板，只替换宿主传输；验证配对弹窗展示和确认按钮。
const store = { settings: Vue.ref<any>(), state: Vue.ref<any>(), error: Vue.ref(''), pair: vi.fn(), rejectPairing: vi.fn() }
const descriptor = parse(readFileSync('src/components/AiBridgeOverlay.vue', 'utf8')).descriptor
const code = ts.transpileModule(compileScript(descriptor, { id: 'ai-pairing', inlineTemplate: true }).content, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
const compiled: Record<string, any> = {}
new Function('require', 'exports', code)((name: string) => {
  if (name === 'vue') return Vue
  if (name === '../ai-protocol') return protocol
  if (name === '../ai-ui') return { useAiBridgeStore: () => store }
  throw Error('未知依赖：' + name)
}, compiled)

type Node = { text: string; props: Record<string, any>; children: Node[]; parent?: Node }
let cleanup = () => {}
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

/** 内存渲染真实弹窗，无浏览器配置或配对凭据副作用。 */
function mount(clients: any[], pairingRevision = 'revision') {
  store.settings.value = { enabled: true, port: 17333 }
  store.state.value = {
    enabled: true,
    status: 'pairing',
    browser: { id: 'browser', label: 'Chrome', version: '159' },
    bridge: { bridgeId: 'bridge', pairId: 'pair-code', name: 'xTab AI Bridge', pairingClients: clients, pairingRevision },
  }
  const node = (text = ''): Node => ({ text, props: {}, children: [] })
  const insert = (el: Node, parent: Node, anchor: Node | null = null) => {
    el.parent = parent
    const index = anchor ? parent.children.indexOf(anchor) : -1
    if (index < 0) parent.children.push(el)
    else parent.children.splice(index, 0, el)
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
    nextSibling: (el) => el.parent?.children[el.parent.children.indexOf(el) + 1] || null,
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
  const nodes = (el: Node = root): Node[] => [el, ...el.children.flatMap((child) => nodes(child))]
  const text = (el: Node = root): string => el.text + el.children.map((child) => text(child)).join('')
  return { text, allow: () => nodes().find((el) => text(el) === '允许连接' && el.props.onClick)! }
}

it('配对确认前展示每个请求客户端及模型，完整身份才允许点击', async () => {
  const view = mount([
    { id: 'a', name: 'Codex', model: 'model-a' },
    { id: 'b', name: 'Cursor', model: 'model-b' },
  ])
  expect(view.text()).toContain('Codex / model-a')
  expect(view.text()).toContain('Cursor / model-b')
  expect(view.allow().props.disabled).toBe(false)
  await view.allow().props.onClick()
  expect(store.pair).toHaveBeenCalledOnce()
  expect(store.pair).toHaveBeenCalledWith({ bridgeId: 'bridge', pairId: 'pair-code', browserId: 'browser', pairingRevision: 'revision' })
})

it('未收到配对身份时显示等待说明并禁止确认，身份到达后自动更新', async () => {
  const view = mount([], '')
  expect(view.text()).toContain('等待 AI 上报客户端和模型')
  expect(view.allow().props.disabled).toBe(true)
  await view.allow().props.onClick()
  expect(store.pair).not.toHaveBeenCalled()
  store.state.value.bridge = {
    ...store.state.value.bridge,
    pairingClients: [{ id: 'a', name: 'Codex', model: 'model-a' }],
    pairingRevision: 'new',
  }
  await Vue.nextTick()
  expect(view.text()).toContain('Codex / model-a')
  expect(view.allow().props.disabled).toBe(false)
})
