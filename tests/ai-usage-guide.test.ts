import { afterEach, expect, it, vi } from 'vitest'
import * as Vue from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

// 编译真实引导组件，只替换宿主桥接与图标；验证首次弹出、显示条件与按钮行为。
const store = {
  settings: Vue.ref<any>(),
  update: vi.fn(async (patch: Record<string, unknown>) => {
    store.settings.value = { ...store.settings.value, ...patch }
  }),
}
const bridge = { isExtension: true }
const descriptor = parse(readFileSync('src/components/AiUsageGuide.vue', 'utf8')).descriptor
const code = ts.transpileModule(compileScript(descriptor, { id: 'ai-usage-guide', inlineTemplate: true }).content, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
const compiled: Record<string, any> = {}
new Function('require', 'exports', code)((name: string) => {
  if (name === 'vue') return Vue
  if (name === '../ai-ui') return { useAiBridgeStore: () => store }
  if (name === '../bridge') return bridge
  if (name === 'lucide-vue-next') return { X: { render: () => null }, Sparkles: { render: () => null } }
  throw Error('未知依赖：' + name)
}, compiled)

type Node = { text: string; props: Record<string, any>; children: Node[]; parent?: Node }
const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  vi.clearAllMocks()
})

/** 内存渲染真实引导卡片，无浏览器存储与设置写入副作用。 */
function mount(settings: Record<string, any> = {}, listener?: () => void) {
  store.settings.value = { enabled: false, paired: false, guideSeen: false, ...settings }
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
  const app = renderer.createApp(compiled.default, listener ? { onOpenSettingsPage: listener } : {})
  app.mount(root)
  cleanups.push(() => app.unmount())
  const nodes = (el: Node = root): Node[] => [el, ...el.children.flatMap((child) => nodes(child))]
  const text = (el: Node = root): string => el.text + el.children.map((child) => text(child)).join('')
  const button = (label: string) => nodes().find((el) => el.props['aria-label'] === label)
  return { text, close: () => button('关闭使用说明')!, action: () => nodes().find((el) => text(el) === '打开 AI 连接')! }
}

it('扩展首次打开且未开启 AI 连接时显示使用说明，关闭后写入已读并隐藏', async () => {
  bridge.isExtension = true
  const view = mount()
  expect(view.text()).toContain('使用说明')
  expect(view.text()).toContain('在「AI 连接」中打开「允许 AI 连接」')
  expect(view.text()).toContain('AI 就能自己修改桌面配置、创建组件并添加到桌面')
  await view.close().props.onClick()
  expect(store.update).toHaveBeenCalledWith({ guideSeen: true })
  await Vue.nextTick()
  expect(view.text()).not.toContain('使用说明')
})

it('已开启、已配对、已读或网页版都不显示使用说明', async () => {
  bridge.isExtension = true
  for (const settings of [{ enabled: true }, { paired: true }, { guideSeen: true }]) {
    const view = mount(settings)
    expect(view.text()).not.toContain('使用说明')
  }
  bridge.isExtension = false
  const web = mount()
  expect(web.text()).not.toContain('使用说明')
  bridge.isExtension = true
})

it('点击「打开 AI 连接」记录已读并通知宿主打开设置面板的 AI 连接页', async () => {
  bridge.isExtension = true
  const listener = vi.fn()
  const view = mount({}, listener)
  await view.action().props.onClick()
  expect(store.update).toHaveBeenCalledWith({ guideSeen: true })
  expect(listener).toHaveBeenCalledOnce()
  await Vue.nextTick()
  expect(view.text()).not.toContain('使用说明')
})
