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

const request = { requestId: 'request-1', client: { id: 'chat', name: 'Codex', model: 'model-a' } }

/** 内存渲染真实弹窗，无浏览器配置或配对凭据副作用。 */
function mount(pairingRequest: any = request, extra: Record<string, any> = {}) {
  store.settings.value = { enabled: true, port: 17333, ...(extra.settings || {}) }
  store.state.value = {
    enabled: true,
    status: pairingRequest ? 'pairing' : 'waiting',
    browser: { id: 'browser', label: 'Chrome', version: '159' },
    bridge: { bridgeId: 'bridge', pairId: '1234', name: 'xTab AI Bridge', pairingRequest, pairingRequests: pairingRequest ? [pairingRequest] : [] },
    ...extra.state,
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
  return { text, allow: () => nodes().find((el) => text(el) === '允许连接' && el.props.onClick) }
}

it('展示申请连接的客户端与模型，确认时提交同一份申请快照', async () => {
  const view = mount()
  expect(view.text()).toContain('允许 AI 连接 xTab？')
  expect(view.text()).toContain('Codex / model-a')
  // 弹窗只展示配对信息，不再出现已删除的权限说明段落。
  expect(view.text()).not.toContain('本机 AI 桥接服务请求连接')
  expect(view.text()).toContain('如果这不是你刚刚启动的 AI 服务，请拒绝。')
  // 配对码为 4 位纯数字，不再截取长 UUID。
  expect(view.text()).toContain('1234（4 位数字，与 AI 终端输出一致）')
  const allow = view.allow()!
  expect(allow.props.disabled).toBe(false)
  await allow.props.onClick()
  expect(store.pair).toHaveBeenCalledOnce()
  expect(store.pair).toHaveBeenCalledWith({ bridgeId: 'bridge', pairId: '1234', browserId: 'browser', requestId: 'request-1' })
})

it('没有 AI 连接申请时不弹窗，申请到达后自动展示并允许确认', async () => {
  const view = mount(null)
  expect(view.text()).not.toContain('允许 AI 连接 xTab？')
  expect(view.allow()).toBeUndefined()
  store.state.value = {
    ...store.state.value,
    status: 'pairing',
    bridge: { ...store.state.value.bridge, pairingRequest: request, pairingRequests: [request] },
  }
  await Vue.nextTick()
  expect(view.text()).toContain('Codex / model-a')
  expect(view.allow()?.props.disabled).toBe(false)
})

it('已连接时仍显示其他客户端的申请队列与操作声明', () => {
  const second = { requestId: 'request-2', browserId: 'browser', client: { id: 'chat-b', name: 'Cursor', model: 'model-b' } }
  const view = mount(request, {
    settings: { paired: true },
    state: {
      status: 'connected',
      browsers: [
        {
          id: 'browser',
          clients: [{ id: 'chat-a', name: 'Codex', model: 'model-a' }],
          intents: [
            {
              clientId: 'chat-a',
              clientName: 'Codex',
              kind: 'widget',
              target: 'item-1',
              summary: '重构来源',
              updatedAt: Date.now(),
            },
          ],
        },
      ],
      bridge: {
        bridgeId: 'bridge',
        pairId: '1234',
        name: 'xTab AI Bridge',
        pairingRequest: request,
        pairingRequests: [request, second],
      },
    },
  })
  // 已配对后仍需逐个确认新客户端，并展示操作声明。
  expect(view.text()).toContain('允许 AI 连接 xTab？')
  expect(view.text()).toContain('第 1 / 2 个申请')
  expect(view.text()).toContain('确认后继续处理下一个客户端申请。')
  // 每个客户端一行，声明缩进在对应客户端下面，不重复客户端名称。
  expect(view.text()).toContain('Codex / model-a')
  expect(view.text()).toContain('正在修改：组件 item-1（重构来源）')
  expect(view.allow()?.props.disabled).toBe(false)
})
