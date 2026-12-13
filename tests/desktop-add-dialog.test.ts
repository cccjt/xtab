import { afterEach, expect, it, vi } from 'vitest'
import { createRenderer, nextTick, ssrContextKey } from 'vue'
import DesktopAddDialog from '../src/desktop/DesktopAddDialog.vue'
import { createNativeWidgetEntry } from '../src/desktop/native-widgets'
import type { Desktop } from '../src/native-model'
// 分享协议沿用无 Vue 依赖的 JavaScript 模块。
import * as share from '../native/script-share.js'

// 只隔离本机调试传输与编辑器滚动条；组件 setup、响应式状态、分享解码和保存逻辑均真实执行。
vi.mock('../src/desktop/add-dialog-debug.js', () => ({
  createDebugSession: () => ({ start() {}, stop() {}, publish() {} }),
  scriptDebugPrompt: () => '',
}))
vi.mock('../native/code-scrollbars.js', () => ({ attachCodeScrollbars: () => ({ update() {}, destroy() {} }) }))
// 自定义渲染器在 SSR 编译下拿不到 .vue 的 render，这里隔离菜单与确认框，只验证弹窗的动作分发。
vi.mock('../src/desktop/DesktopMenu.vue', async () => {
  const { h } = await import('vue')
  return {
    default: {
      name: 'DesktopMenu',
      props: ['x', 'y', 'items'],
      emits: ['select', 'close'],
      render() {
        return h(
          'ul',
          { class: 'd-contextmenu' },
          ((this as any).items || []).map((item: any) =>
            h('li', { class: 'd-contextmenu-item', onClick: () => (this as any).$emit('select', item.key) }, item.label),
          ),
        )
      },
    },
  }
})
vi.mock('../src/desktop/DesktopConfirm.vue', async () => {
  const { h } = await import('vue')
  return {
    default: {
      name: 'DesktopConfirm',
      props: ['title', 'message', 'confirmText'],
      emits: ['cancel', 'confirm'],
      render() {
        return h('div', { class: 'el-message-box' }, [
          h('p', null, (this as any).message),
          h('button', { onClick: () => (this as any).$emit('confirm') }, (this as any).confirmText),
        ])
      },
    },
  }
})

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
afterEach(async () => {
  for (const unmount of unmounts.splice(0)) unmount()
  // 执行器卸载后异步撤销消息监听，等清理结束再恢复浏览器测试环境。
  await new Promise((resolve) => setImmediate(resolve))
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
async function mount(
  data: Desktop,
  pendingShare?: string,
  editingEntry?: Record<string, any>,
  owned: Record<string, any>[] = [],
  store?: { catalog: Record<string, any>[]; list: Record<string, any>[] },
) {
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
      : { list: params.action === 'mine' ? owned : store?.list || [], plugins: [] },
  )
  const root = node(),
    app = renderer.createApp(DesktopAddDialog, {
      desktop: data,
      active: 'home',
      panel: store ? 'store' : 'library',
      catalog: store?.catalog || [],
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

/** 展开虚拟节点树；卡片定位与卡片内按钮点击共用。 */
function flattenNodes(el: Node): Node[] {
  return [el, ...el.children.flatMap(flattenNodes)]
}

/** 按标题定位商城/我的组件卡片，避免多张卡片共用同一按钮文案时点错。 */
function storeCard(view: { nodes: () => Node[] }, title: string): Node {
  const card = view
    .nodes()
    .find(
      (el) => el.tag === 'article' && flattenNodes(el).some((child) => child.props.class === 'xtab-store-title' && child.text === title),
    )
  expect(card, `卡片 ${title} 应存在`).toBeTruthy()
  return card!
}

/** 读取卡片底部的操作按钮文案，忽略顶部尺寸切换按钮。 */
function cardButtonLabels(card: Node): string[] {
  return flattenNodes(card)
    .filter((el) => {
      if (el.tag !== 'button') return false
      const cls = String(el.props.class || '')
      return cls.includes('xtab-store-install') || cls.includes('xtab-store-ghost')
    })
    .map((el) => el.text + el.children.map((child) => child.text).join(''))
}

// 模拟旧初始化缓存仍含四个已外置的模板，商城必须以实际组件列表为准。
const legacyCatalog = ['calendar', 'weather', 'topsearch', 'notes'].map((id) => ({
  id,
  component: id,
  name: id,
  description: '已外置的旧组件',
  category: '工具',
  size: '2x2',
  kind: id,
}))

it('商城接口为空时仍固定展示两个内置组件，不注入旧内置目录', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const view = await mount(initial, undefined, undefined, [], { catalog: legacyCatalog, list: [] })
  await vi.waitFor(() => expect(view.nodes().some((el) => el.props.class === 'xtab-store-state')).toBe(false))
  expect(view.nodes().filter((el) => el.tag === 'article')).toHaveLength(2)
  const titles = view
    .nodes()
    .filter((el) => el.props.class === 'xtab-store-title')
    .map((el) => el.text)
    .filter(Boolean)
  expect(titles).toEqual(['时钟', '搜索框'])
  expect(view.nodes().some((el) => el.props.class === 'xtab-store-empty')).toBe(false)
  expect(view.nodes().some((el) => el.text === '添加到桌面')).toBe(true)
  expect(view.change).not.toHaveBeenCalled()
  expect(view.errors).toEqual([])
})

it('商城仍显示实际上架的外置组件，不混入旧目录卡片', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const view = await mount(initial, undefined, undefined, [], {
    catalog: legacyCatalog,
    list: [{ id: 'external123', name: '外置天气', description: '独立组件包', category: '工具', size: '2x2', published: true, source }],
  })
  await vi.waitFor(() => expect(view.nodes().some((el) => el.props.class === 'xtab-store-state')).toBe(false))
  // 两个固定内置组件在前，外置组件随后；旧目录卡片仍不出现。
  expect(view.nodes().filter((el) => el.tag === 'article')).toHaveLength(3)
  expect(view.nodes().some((el) => el.props.class === 'xtab-store-title' && el.text === '外置天气')).toBe(true)
  expect(view.nodes().some((el) => el.props.class === 'xtab-store-title' && el.text === '天气')).toBe(false)
  expect(view.nodes().some((el) => el.tag === 'iframe' && el.props.src === '/sandbox/widget.html')).toBe(true)
  view.button('添加到桌面')
  expect(view.errors).toEqual([])
})

it('默认时钟与搜索按固定 scriptUid 识别为已安装，不再重复生成市场卡片', async () => {
  const initial = desktop()
  initial.navConfig[0].children = [createNativeWidgetEntry('native-clock'), createNativeWidgetEntry('native-search')]
  const view = await mount(initial, undefined, undefined, [], { catalog: legacyCatalog, list: [] })
  await vi.waitFor(() => expect(view.nodes().some((el) => el.props.class === 'xtab-store-state')).toBe(false))
  // 两个内置组件已安装：商城只保留两张内置卡片，不能再从“我创建的”重复列出。
  expect(view.nodes().filter((el) => el.tag === 'article')).toHaveLength(2)
  expect(cardButtonLabels(storeCard(view, '时钟'))).toEqual(['从桌面移除'])
  expect(cardButtonLabels(storeCard(view, '搜索框'))).toEqual(['从桌面移除'])

  const remove = flattenNodes(storeCard(view, '时钟')).find(
    (el) => el.tag === 'button' && el.text + el.children.map((child) => child.text).join('') === '从桌面移除',
  )!
  remove.props.onClick({ stopPropagation() {} })
  await vi.waitFor(() => expect(view.change).toHaveBeenCalled())
  const saved = view.change.mock.calls.at(-1)![0] as Desktop
  const children = saved.navConfig[0].children as Record<string, any>[]
  // 只移除时钟实例，搜索框仍在桌面；内置组件不走市场卸载接口。
  expect(children.some((item) => item.config?.scriptUid === 'xtab-open-clock')).toBe(false)
  expect(children.some((item) => item.config?.scriptUid === 'xtab-open-search')).toBe(true)
  expect(view.service.mock.calls.some(([, params]) => params.action === 'uninstall')).toBe(false)
  await nextTick()
  expect(cardButtonLabels(storeCard(view, '时钟'))).toEqual(['添加到桌面'])
  expect(view.errors).toEqual([])
})

it('时钟「添加到桌面」只生成一张实例，并按已安装状态切回移除按钮', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const view = await mount(initial, undefined, undefined, [], { catalog: legacyCatalog, list: [] })
  await vi.waitFor(() => expect(view.nodes().some((el) => el.props.class === 'xtab-store-state')).toBe(false))
  expect(cardButtonLabels(storeCard(view, '时钟'))).toEqual(['添加到桌面'])
  const add = flattenNodes(storeCard(view, '时钟')).find(
    (el) => el.tag === 'button' && el.text + el.children.map((child) => child.text).join('') === '添加到桌面',
  )!
  add.props.onClick({ stopPropagation() {} })
  await vi.waitFor(() => expect(view.change).toHaveBeenCalled())
  const saved = view.change.mock.calls.at(-1)![0] as Desktop
  const clocks = (saved.navConfig[0].children as Record<string, any>[]).filter((item) => item.config?.scriptUid === 'xtab-open-clock')
  expect(clocks).toHaveLength(1)
  expect(clocks[0]).toMatchObject({ id: 'native-clock', component: 'xtabScript' })
  await nextTick()
  // 加入后同一张内置卡片立即切换为「从桌面移除」，不会继续显示「添加到桌面」而诱导重复添加。
  expect(view.nodes().filter((el) => el.tag === 'article')).toHaveLength(2)
  expect(cardButtonLabels(storeCard(view, '时钟'))).toEqual(['从桌面移除'])
  expect(view.errors).toEqual([])
})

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

it('创建页用「添加到桌面」替代分享，闭源草稿仍可从详情页分享且不泄露源码', async () => {
  const initial = desktop()
  const entry = (initial.navConfig[0].children as Record<string, any>[])[1]
  entry.config.pluginOpenSource = false
  const author = await mount(initial, undefined, entry)
  // 创建页不再提供分享入口；已在桌面的组件直接显示为已添加且不可重复添加。
  const labels = author
    .nodes()
    .filter((el) => el.tag === 'button')
    .map((el) => el.children.map((child) => child.text).join(''))
  expect(labels).toContain('已添加到桌面')
  expect(labels).not.toContain('分享组件')
  expect(author.button('已添加到桌面').props.disabled).toBe(true)
  // 闭源草稿的分享入口保留在「我的组件」详情页。
  const library = await mount(initial)
  library
    .nodes()
    .find((el) => el.props.class === 'xtab-store-card xtab-lib-card')!
    .props.onClick()
  await nextTick()
  library.button('分享组件').props.onClick()
  let link = ''
  await vi.waitFor(() => {
    link = library.nodes().find((el) => el.props['aria-label'] === '分享链接')?.props.value || ''
    expect(link).toContain('#s=')
  })
  const payload = share.parsePageUrl(link).share
  expect(await share.decodeShare(payload)).toMatchObject({ openSource: false })
  const receiver = await mount(desktop(), payload)
  await vi.waitFor(() => expect(receiver.change).toHaveBeenCalledTimes(1))
  const saved = receiver.change.mock.calls[0][0] as Desktop
  const received = (saved.navConfig[0].children as Record<string, any>[])[2]
  expect(received.config).toMatchObject({ pluginOpenSource: false, scriptShared: true })
  const detail = await mount(saved, undefined, received)
  expect(detail.nodes().some((el) => el.tag === 'textarea')).toBe(false)
  expect(detail.nodes().some((el) => el.text === '作者未开放源码')).toBe(true)
  expect(detail.nodes().some((el) => el.text === '复制代码')).toBe(false)
  detail.button('分享组件').props.onClick()
  await vi.waitFor(() => expect(detail.nodes().find((el) => el.props['aria-label'] === '分享链接')?.props.value).toContain('#s='))
  expect([...author.errors, ...library.errors, ...receiver.errors, ...detail.errors]).toEqual([])
})

it('市场闭源组件从桌面编辑入口进入详情，不展示源码', async () => {
  const initial = desktop()
  const entry = (initial.navConfig[0].children as Record<string, any>[])[1]
  entry.config.pluginOpenSource = false
  entry.config.pluginId = 'marketClosed123'
  const view = await mount(initial, undefined, entry)
  await nextTick()
  expect(view.nodes().some((el) => el.tag === 'textarea')).toBe(false)
  expect(view.nodes().some((el) => el.text === '作者未开放源码')).toBe(true)
  expect(view.errors).toEqual([])
})

it('确认市场闭源组件为本人作品后允许编辑源码', async () => {
  const initial = desktop()
  const entry = (initial.navConfig[0].children as Record<string, any>[])[1]
  entry.config.pluginOpenSource = false
  entry.config.pluginId = 'ownedClosed123'
  const view = await mount(initial, undefined, entry, [
    {
      id: 'ownedClosed123',
      name: entry.name,
      source,
      openSource: false,
      published: true,
    },
  ])
  await vi.waitFor(() => expect(view.nodes().some((el) => el.tag === 'textarea' && el.props.value.includes('@name 原名称'))).toBe(true))
  expect(view.button('已添加到桌面').props.disabled).toBe(true)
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

it('创建页「添加到桌面」先保存记录，再生成卡片并关闭商城', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const view = await mount(initial)
  view.button('创建组件').props.onClick()
  await nextTick()
  view.button('添加到桌面').props.onClick()
  await vi.waitFor(() => expect(view.close).toHaveBeenCalledTimes(1))
  const actions = view.service.mock.calls.map(([, params]) => params.action)
  expect(actions).toContain('save')
  const saved = view.change.mock.calls.at(-1)?.[0] as Desktop
  const added = (saved.navConfig[0].children as Record<string, any>[]).at(-1)!
  expect(added).toMatchObject({ component: 'xtabScript', config: { pluginId: 'local-draft', scriptEnabled: true } })
  expect(added.config.sourceScript).toContain('// ==/UserScript==')
  expect(view.errors).toEqual([])
})

it('提交审核先保存记录再提交，顺序固定', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const view = await mount(initial)
  view.button('创建组件').props.onClick()
  await nextTick()
  view.button('提交审核').props.onClick()
  await vi.waitFor(() => expect(view.service.mock.calls.some(([, params]) => params.action === 'publish')).toBe(true))
  const actions = view.service.mock.calls.map(([, params]) => params.action)
  expect(actions.indexOf('save')).toBeGreaterThanOrEqual(0)
  expect(actions.indexOf('save')).toBeLessThan(actions.indexOf('publish'))
  expect(view.errors).toEqual([])
})

it('我的组件卡片右键按所有权与审核状态给出操作，删除需二次确认', async () => {
  const view = await mount(desktop())
  await vi.waitFor(() => expect(view.nodes().some((el) => String(el.props.class || '').includes('xtab-lib-card'))).toBe(true))
  const card = view.nodes().find((el) => el.tag === 'article' && String(el.props.class || '').includes('xtab-lib-card'))!
  card.props.onContextmenu({ clientX: 120, clientY: 80, preventDefault() {} })
  await nextTick()
  const menuLabels = () =>
    view
      .nodes()
      .filter((el) => el.tag === 'li' && String(el.props.class || '').includes('d-contextmenu-item'))
      .map((el) => (el.text + el.children.map((child) => child.text).join('')).trim())
  expect(menuLabels()).toEqual(['编辑', '删除', '详情', '提交审核'])

  view.button('删除').props.onClick({ stopPropagation() {} })
  await nextTick()
  expect(view.nodes().some((el) => String(el.props.class || '').includes('el-message-box'))).toBe(true)
  const confirm = view
    .nodes()
    .find((el) => el.tag === 'button' && (el.text + el.children.map((child) => child.text).join('')).includes('确认删除'))!
  expect(confirm).toBeTruthy()
  confirm.props.onClick()
  await vi.waitFor(() => expect(view.service.mock.calls.some(([, params]) => params.action === 'delete')).toBe(true))
  expect(view.errors).toEqual([])
})

it('商城他人的组件右键只提供详情，没有编辑删除与审核操作', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const view = await mount(initial, undefined, undefined, [], {
    catalog: legacyCatalog,
    list: [{ id: 'external123', name: '外置天气', description: '独立组件包', category: '工具', size: '2x2', published: true, source }],
  })
  await vi.waitFor(() => expect(view.nodes().filter((el) => el.tag === 'article')).toHaveLength(3))
  // 内置卡片置顶，外置组件是最后一张；只验证他人外置组件的菜单。
  const card = view.nodes().filter((el) => el.tag === 'article')[2]
  card.props.onContextmenu({ clientX: 40, clientY: 60, preventDefault() {} })
  await nextTick()
  const labels = view
    .nodes()
    .filter((el) => el.tag === 'li' && String(el.props.class || '').includes('d-contextmenu-item'))
    .map((el) => (el.text + el.children.map((child) => child.text).join('')).trim())
  expect(labels).toEqual(['详情'])
  expect(view.nodes().some((el) => el.tag === 'button' && el.text + el.children.map((child) => child.text).join('') === '删除')).toBe(false)
  expect(view.errors).toEqual([])
})
