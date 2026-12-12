import { afterEach, expect, it, vi } from 'vitest'
import { createRenderer, nextTick, ssrContextKey } from 'vue'
import DesktopAddDialog from '../src/desktop/DesktopAddDialog.vue'
import type { Desktop } from '../src/native-model'
// 分享协议沿用无 Vue 依赖的 JavaScript 模块。
import * as share from '../native/script-share.js'

// 只隔离本机调试传输与编辑器滚动条；组件 setup、响应式状态、分享解码和保存逻辑均真实执行。
vi.mock('../src/desktop/add-dialog-debug.js', () => ({
  createDebugSession: () => ({ start() {}, stop() {}, publish() {} }),
  scriptDebugPrompt: () => '',
}))
vi.mock('../native/code-scrollbars.js', () => ({ attachCodeScrollbars: () => ({ update() {}, destroy() {} }) }))

type Node = {
  tag: string
  text: string
  children: Node[]
  props: Record<string, any>
  parent?: Node
  innerHTML: string
  focus(): void
}
const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const source = [
  '// ==UserScript==',
  '// @name 原名称',
  '// @description 保留私有数据',
  '// @category 工具',
  '// @size 2x2',
  '// ==/UserScript==',
  'GM_setHtml("hello")',
].join('\n')

/** 同时保留两种列宽的位置与实例私有存储，保存时不能丢失这些已有数据。 */
function desktop(): Desktop {
  return {
    schemaVersion: 2,
    baseConfig: {},
    navConfig: [
      {
        id: 'home',
        name: '主页',
        children: [
          { id: 'link', type: 'icon', name: '网址', url: 'https://example.com', size: '1x1', pos: '4:1,1;8:7,5' },
          {
            id: 'script',
            type: 'component',
            component: 'xtabScript',
            name: '原名称',
            size: '2x2',
            pos: '4:2,1;8:3,4',
            config: { sourceScript: source, scriptStorage: { secret: '保留' }, scriptData: { count: 7 } },
          },
        ],
      },
    ],
    storage: { privateData: { keep: 9 } },
    notes: [],
  }
}

/** 使用 Vue 自定义渲染器点击真实渲染事件，不读取或改写组件私有函数。 */
async function mount(data: Desktop, pendingShare?: string, editingEntry?: Record<string, any>) {
  vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {}, innerWidth: 1200 })
  vi.stubGlobal('document', {
    body: { style: { overflow: '' } },
    activeElement: { isConnected: false },
    addEventListener() {},
    removeEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
  })
  vi.stubGlobal('location', { origin: 'https://example.test', href: 'https://example.test/newtab.html' })
  const node = (tag = '', text = ''): Node => ({ tag, text, children: [], props: {}, innerHTML: '', focus() {} })
  const renderer = createRenderer<Node, Node>({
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
  const change = vi.fn(),
    close = vi.fn(),
    shareConsumed = vi.fn(),
    errors: unknown[] = []
  const service = vi.fn(async (_name: string, params: Record<string, unknown>) =>
    params.action === 'save'
      ? { plugin: { id: 'local-draft', version: '1', local: true, source: params.source } }
      : { list: [], plugins: [] },
  )
  const root = node(),
    app = renderer.createApp(DesktopAddDialog, {
      desktop: data,
      active: 'home',
      panel: 'library',
      catalog: [],
      grid: { size: 60, x: 20, y: 20, column: 4 },
      pendingShare,
      editingEntry,
      service,
      onChange: change,
      onClose: close,
      onShareConsumed: shareConsumed,
    })
  app.config.errorHandler = (error) => errors.push(error)
  // Vite 的 SSR 编译只要求收集模块名；仍使用客户端自定义渲染器执行完整生命周期。
  app.provide(ssrContextKey, { modules: new Set() })
  app.mount(root)
  let mounted = true
  const unmount = () => {
    if (mounted) {
      mounted = false
      app.unmount()
    }
  }
  unmounts.push(unmount)
  const nodes = (): Node[] => {
    const flatten = (el: Node): Node[] => [el, ...el.children.flatMap(flatten)]
    return flatten(root)
  }
  const content = (el: Node): string => el.text + el.children.map(content).join('')
  const button = (text: string) => {
    const found = nodes().find((el) => el.tag === 'button' && content(el) === text)
    expect(found, `按钮 ${text} 应存在`).toBeTruthy()
    return found!
  }
  await nextTick()
  return { nodes, button, change, close, shareConsumed, service, errors, unmount }
}

it('编辑已安装脚本经真实表单保存，不突变入参并保留私有存储和其他列宽坐标', async () => {
  const initial = desktop(),
    before = structuredClone(initial),
    view = await mount(initial)
  view.button('编辑').props.onClick({ stopPropagation() {} })
  await nextTick()
  view
    .nodes()
    .find((el) => el.props.placeholder === '例如：喝水提醒')!
    .props.onInput({ target: { value: '更新名称' } })
  await nextTick()
  view.button('保存').props.onClick()
  await vi.waitFor(() => expect(view.change).toHaveBeenCalledTimes(1))
  const saved = view.change.mock.calls[0][0] as Desktop
  expect(initial).toEqual(before)
  expect(saved).not.toBe(initial)
  expect(saved.storage).toEqual(before.storage)
  const item = (saved.navConfig[0].children as Record<string, any>[]).find((item) => item.id === 'script')!
  expect(item.name).toBe('更新名称')
  expect(item.config.sourceScript).toContain('@name 更新名称')
  expect(item.config.scriptStorage).toEqual({ secret: '保留' })
  expect(item.config.scriptData).toEqual({ count: 7 })
  expect(item.pos).toContain('8:3,4')
  expect(view.service.mock.calls.some(([, params]) => params.action === 'save')).toBe(false)
  expect(view.errors).toEqual([])
})

it('pendingShare 真实解码并只消费一次，保留原桌面数据，成功后关闭', async () => {
  const initial = desktop(),
    before = structuredClone(initial)
  const pendingShare = await share.encodeShare({ uid: 'shared123', source, name: '分享组件', size: '2x2', category: '工具' })
  const view = await mount(initial, pendingShare)
  await vi.waitFor(() => expect(view.close).toHaveBeenCalledTimes(1))
  expect(view.change).toHaveBeenCalledTimes(1)
  expect(view.shareConsumed).toHaveBeenCalledTimes(1)
  expect(view.change.mock.invocationCallOrder[0]).toBeLessThan(view.shareConsumed.mock.invocationCallOrder[0])
  const saved = view.change.mock.calls[0][0] as Desktop,
    items = saved.navConfig[0].children as Record<string, any>[]
  expect(initial).toEqual(before)
  expect(saved.storage).toEqual(before.storage)
  expect(items.slice(0, 2)).toEqual(before.navConfig[0].children)
  expect(items[2]).toMatchObject({ name: '原名称', size: '2x2', config: { sourceScript: source, scriptUid: 'shared123' } })
  expect(items[2].pos).toMatch(/^4:\d+,\d+$/)
  await nextTick()
  expect(view.change).toHaveBeenCalledTimes(1)
  expect(view.errors).toEqual([])
})

it('外部脚本编辑入口直接进入代码编辑器，保存回同一实例而非创建市场草稿', async () => {
  const initial = desktop(),
    before = structuredClone(initial)
  const entry = (initial.navConfig[0].children as Record<string, any>[])[1]
  const view = await mount(initial, undefined, entry)
  const input = view.nodes().find((el) => el.props.placeholder === '例如：喝水提醒')
  expect(input?.props.value).toBe('原名称')
  input!.props.onInput({ target: { value: '从桌面编辑' } })
  await nextTick()
  view.button('保存').props.onClick()
  await vi.waitFor(() => expect(view.change).toHaveBeenCalledTimes(1))
  const saved = view.change.mock.calls[0][0] as Desktop
  const items = saved.navConfig[0].children as Record<string, any>[]
  expect(items).toHaveLength(2)
  expect(items[1]).toMatchObject({ id: 'script', name: '从桌面编辑', config: { scriptStorage: { secret: '保留' } } })
  expect(initial).toEqual(before)
  expect(view.service.mock.calls.some(([, params]) => params.action === 'save')).toBe(false)
  expect(view.errors).toEqual([])
})

it('无效 pendingShare 留在商城显示失败，不保存或关闭', async () => {
  const view = await mount(desktop(), 'invalid-payload')
  await vi.waitFor(() => expect(view.nodes().some((el) => el.text.includes('导入分享组件失败'))).toBe(true))
  expect(view.change).not.toHaveBeenCalled()
  expect(view.close).not.toHaveBeenCalled()
  expect(view.shareConsumed).not.toHaveBeenCalled()
  expect(view.errors).toEqual([])
})

it('卸载后迟到的分享解码结果不保存、不消费，也不关闭新宿主', async () => {
  let resolve!: (value: share.ShareComponent) => void
  vi.spyOn(share, 'decodeShare').mockReturnValueOnce(
    new Promise((done) => {
      resolve = done
    }),
  )
  const view = await mount(desktop(), 'pending-payload')
  view.unmount()
  resolve({ uid: 'late123', name: '迟到组件', source, size: '2x2' })
  await nextTick()
  await nextTick()
  expect(view.change).not.toHaveBeenCalled()
  expect(view.shareConsumed).not.toHaveBeenCalled()
  expect(view.close).not.toHaveBeenCalled()
  expect(view.errors).toEqual([])
})
