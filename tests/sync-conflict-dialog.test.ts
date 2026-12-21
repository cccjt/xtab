import { afterEach, expect, it, vi } from 'vitest'
import * as Vue from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { friendlyError } from '../src/friendly-error'

// 编译真实冲突弹窗，只替换宿主桥接与图标；验证必须选择、无关闭入口与按类型展示文案。
const bridge = { request: vi.fn() }
const source = readFileSync('src/components/SyncConflictDialog.vue', 'utf8')
const descriptor = parse(source).descriptor
const code = ts.transpileModule(compileScript(descriptor, { id: 'sync-conflict-dialog', inlineTemplate: true }).content, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
const compiled: Record<string, any> = {}
new Function('require', 'exports', code)((name: string) => {
  if (name === 'vue') return Vue
  if (name === '../bridge') return bridge
  if (name === '../friendly-error') return { friendlyError }
  if (name === 'lucide-vue-next') return { Download: { render: () => null } }
  throw Error('未知依赖：' + name)
}, compiled)

type Node = { text: string; props: Record<string, any>; children: Node[]; parent?: Node; focus: () => void }
const listeners = new Map<string, (event: any) => void>()
const cleanups: (() => void)[] = []
// 组件在挂载时注册窗口级键盘守卫；测试只记录监听器，由用例手动触发。
;(globalThis as any).window = {
  addEventListener: (type: string, handler: (event: any) => void) => listeners.set(type, handler),
  removeEventListener: (type: string) => listeners.delete(type),
}
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  listeners.clear()
  vi.clearAllMocks()
})

/** 内存渲染真实弹窗，不产生浏览器绘制与下载副作用。 */
function mount(state: Record<string, any>, prepare = vi.fn(async () => undefined)) {
  const node = (text = ''): Node => ({ text, props: {}, children: [], focus: vi.fn() })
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
  const events = { state: vi.fn(), export: vi.fn() }
  const root = node()
  const app = renderer.createApp(compiled.default, { state, prepare, onState: events.state, onExport: events.export })
  app.mount(root)
  cleanups.push(() => app.unmount())
  const nodes = (el: Node = root): Node[] => [el, ...el.children.flatMap((child) => nodes(child))]
  const text = (el: Node = root): string => el.text + el.children.map((child) => text(child)).join('')
  const button = (label: string) => nodes().find((el) => text(el) === label)!
  return { text, button, events, prepare }
}

const desktopState = {
  key: 'user:42',
  profile: { userId: '42' },
  conflictSource: 'desktop',
  document: {
    snapshot: {},
    version: 7,
    baseRevision: 1,
    dirty: true,
    conflict: { revision: 2, schemaVersion: 2, snapshot: {}, updatedAt: null },
  },
}

const notesState = {
  ...desktopState,
  conflictSource: 'notes',
  document: { ...desktopState.document, conflict: { ...desktopState.document.conflict } },
}

it('桌面冲突必须选择本机或云端，且不提供关闭入口', async () => {
  const resolved = { ...desktopState, document: { ...desktopState.document, conflict: undefined } }
  bridge.request.mockResolvedValue(resolved)
  const view = mount(desktopState)
  expect(view.text()).toContain('两端都有更新')
  expect(view.text()).toContain('选择保留哪一份桌面')
  expect(view.text()).toContain('使用本机')
  expect(view.text()).toContain('使用云端')
  expect(view.text()).toContain('先导出本机备份')
  // 没有关闭按钮或关闭文案，Esc 也不会关闭。
  expect(view.text()).not.toContain('关闭')
  const guard = listeners.get('keydown')!
  const event = { key: 'Escape', preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() }
  guard(event)
  expect(event.preventDefault).toHaveBeenCalledOnce()
  expect(event.stopImmediatePropagation).toHaveBeenCalledOnce()

  await view.button('使用本机').props.onClick()
  expect(view.prepare).toHaveBeenCalledOnce()
  expect(bridge.request).toHaveBeenCalledWith({ type: 'resolve', key: 'user:42', version: 7, choice: 'local' })
  expect(view.events.state).toHaveBeenCalledWith(resolved)
  expect(view.events.export).not.toHaveBeenCalled()
})

it('备忘录冲突使用同一弹窗，隐藏不包含备忘录的桌面备份入口', async () => {
  bridge.request.mockResolvedValue(notesState)
  const view = mount(notesState)
  expect(view.text()).toContain('两端都有更新')
  expect(view.text()).toContain('备忘录')
  expect(view.text()).not.toContain('先导出本机备份')
  await view.button('使用云端').props.onClick()
  expect(bridge.request).toHaveBeenCalledWith({ type: 'resolve', key: 'user:42', version: 7, choice: 'cloud' })
})

it('冲突统一由宿主阻塞弹窗处理，设置页不再内嵌冲突区块', () => {
  const panel = readFileSync('src/components/AccountPanel.vue', 'utf8')
  const app = readFileSync('src/App.vue', 'utf8')
  expect(panel).not.toContain('conflict-box')
  expect(panel).not.toContain("resolve('local')")
  expect(app).toContain('SyncConflictDialog')
  expect(app).toContain('v-if="state && conflictOpen"')
  expect(app).toContain('conflictOpen')
})
