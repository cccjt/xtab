import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRenderer, nextTick, reactive, ssrContextKey } from 'vue'
import * as scriptDraftStore from '../src/script-draft-store'
import DesktopAddDialog from '../src/desktop/DesktopAddDialog.vue'
import { createOfficialWidgetEntry } from '../src/desktop/official-widgets'
import { OFFICIAL_CLOUD_PLUGIN_IDS } from '../src/desktop/official-cloud-plugin-ids'
import type { Desktop } from '../src/native-model'
import * as draftStore from '../src/script-draft-store'
import * as resourceStore from '../src/script-resource-store'
import * as packageStore from '../native/plugin-package-store.js'
import { parsePluginPackage } from '../native/plugin-package.js'
import { scriptMetadata } from '../native/script-model.js'
import * as introductionAssets from '../src/plugin-introduction-assets'
import { buildPluginPackageZip } from '../src/desktop/plugin-package-export'
import * as localBackup from '../src/local-component-backup'

// 自定义渲染器没有 iframe 文档，不能产生 ready；队列限额由真实队列及浏览器测试覆盖。
vi.mock('../native/card-activation.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../native/card-activation.js')>()
  return { ...actual, cardActivationQueue: actual.createCardActivationQueue({ startupLimit: 100 }) }
})

// 备份目录由用户手势选择，测试里只验证提示时机，不真正访问文件系统。
vi.mock('../src/local-component-backup', () => ({
  chooseLocalBackupDirectory: vi.fn(),
  localBackupDirectoryStatus: vi.fn(),
  localBackupSupported: vi.fn(() => false),
  requestLocalBackupPermission: vi.fn(),
  writeLocalComponentBackup: vi.fn(),
}))

// 只隔离本机调试传输与编辑器滚动条；组件 setup、响应式状态和保存逻辑均真实执行。
vi.mock('../src/desktop/add-dialog-debug.js', () => ({
  createDebugSession: () => ({ start() {}, stop() {}, publish() {} }),
  scriptDebugPrompt: () => '开发组件\n当前调试会话：{"port":17321,"token":"debug-token","origin":"https://example.test"}',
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
          h('button', { onClick: () => (this as any).$emit('cancel') }, '取消'),
          h('button', { onClick: () => (this as any).$emit('confirm') }, (this as any).confirmText),
        ])
      },
    },
  }
})
// SSR 编译下拿不到共享消息组件的 render，按项目统一的 Element 消息类名模拟节点。
vi.mock('../src/desktop/DesktopMessage.vue', async () => {
  const { h } = await import('vue')
  return {
    default: {
      name: 'DesktopMessage',
      props: ['message', 'type', 'duration', 'showClose', 'offset', 'zIndex'],
      emits: ['close'],
      render() {
        return h(
          'div',
          { class: ['el-message', 'is-center', 'el-message--' + ((this as any).type || 'info')], role: 'alert' },
          (this as any).message,
        )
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
beforeEach(() => {
  vi.spyOn(draftStore, 'readScriptDraft').mockImplementation(async (id: string) =>
    id === 'test-script' ? ({ ...fixtureDraft } as any) : null,
  )
  vi.mocked(localBackup.localBackupSupported).mockReturnValue(false)
  vi.mocked(localBackup.localBackupDirectoryStatus).mockReset()
  vi.mocked(localBackup.chooseLocalBackupDirectory).mockReset()
  vi.mocked(localBackup.requestLocalBackupPermission).mockReset()
  vi.mocked(localBackup.writeLocalComponentBackup).mockReset()
})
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

const fixtureDraft = {
  id: 'test-script',
  name: '原名称',
  description: '保留私有数据',
  category: '工具',
  size: '2x2',
  source,
  version: '1.0.0',
  openSource: true,
  pluginId: '',
  createdAt: 1,
  updatedAt: 2,
}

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
            config: { scriptUid: 'test-script', scriptStorage: { secret: '保留' }, scriptData: { count: 7 } },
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
  editingEntry?: Record<string, any>,
  owned: Record<string, any>[] = [],
  store?: { list: Record<string, any>[] },
  detailEntry?: Record<string, any>,
  pagePlugins: Record<string, any>[] = [],
) {
  const keydowns: ((event: any) => void)[] = []
  vi.stubGlobal('window', {
    addEventListener(type: string, listener: any) {
      if (type === 'keydown') keydowns.push(listener)
    },
    removeEventListener(type: string, listener: any) {
      if (type === 'keydown') {
        const index = keydowns.indexOf(listener)
        if (index >= 0) keydowns.splice(index, 1)
      }
    },
    innerWidth: 1200,
  })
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
    share = vi.fn(),
    errors: unknown[] = []
  const service = vi.fn(async (_name: string, params: Record<string, unknown>) =>
    params.action === 'save'
      ? { plugin: { id: 'local-draft', version: '1', local: true, source: params.source } }
      : params.action === 'detail'
        ? { plugin: owned.find((item) => item.id === params.id) || store?.list.find((item) => item.id === params.id) }
        : { list: params.action === 'mine' ? owned : store?.list || [], plugins: pagePlugins },
  )
  const root = node(),
    app = renderer.createApp(DesktopAddDialog, {
      desktop: data,
      active: 'home',
      panel: store ? 'store' : 'library',
      grid: { size: 60, x: 20, y: 20, column: 4 },
      editingEntry,
      detailEntry,
      service,
      onChange: change,
      onClose: close,
      onShare: share,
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
  return { nodes, button, change, close, share, service, errors, unmount, keydowns }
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

it('组件帮助复制保留调试会话，并向当前宿主读取目标识别码', async () => {
  const initial = desktop()
  const view = await mount(initial, (initial.navConfig[0].children as Record<string, any>[])[1])
  vi.stubGlobal('innerWidth', 1200)
  vi.stubGlobal('innerHeight', 900)
  await view.button('帮助').props.onClick({ currentTarget: { getBoundingClientRect: () => ({ bottom: 50, right: 600, top: 20 }) } })
  await nextTick()
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  view.service.mockResolvedValueOnce({ state: { browser: { id: 'editor-browser' }, browsers: [{ id: 'another-browser' }] } } as any)
  const copy = view.nodes().find((el) => el.props['aria-label'] === '复制 AI 提示词')!
  await copy.props.onClick()
  expect(view.service).toHaveBeenLastCalledWith('aiBridge.get', {})
  expect(writeText).toHaveBeenCalledWith(expect.stringContaining('当前 xTab 识别码（browserId）：editor-browser'))
  expect(writeText.mock.calls[0][0]).toContain('"token":"debug-token"')
  expect(writeText.mock.calls[0][0]).not.toContain('another-browser')
  view.service.mockResolvedValueOnce({ state: { browser: { id: '' } } } as any)
  await copy.props.onClick()
  expect(writeText).toHaveBeenCalledTimes(1)
})

it('商城接口为空时仍固定展示两个内置组件，不注入旧内置目录', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const view = await mount(initial, undefined, [], { list: [] })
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

it('官方内置组件按普通闭源组件展示，详情不展示源码、下载与编辑', async () => {
  for (const title of ['时钟', '搜索框']) {
    const initial = desktop()
    initial.navConfig[0].children = []
    const view = await mount(initial, undefined, [], { list: [] })
    await vi.waitFor(() => expect(view.nodes().some((el) => el.props.class === 'xtab-store-state')).toBe(false))
    const card = storeCard(view, title)
    expect(flattenNodes(card).some((el) => el.props.class === 'xtab-official-open')).toBe(false)
    card.props.onClick()
    await nextTick()
    expect(view.nodes().some((el) => el.text === '闭源')).toBe(true)
    expect(view.nodes().some((el) => el.text === '闭源组件')).toBe(true)
    expect(view.nodes().some((el) => el.text === '作者未开放源码')).toBe(true)
    expect(view.nodes().some((el) => el.props.class === 'xtab-code-text')).toBe(false)
    expect(view.nodes().some((el) => el.tag === 'button' && ['复制代码', '下载 zip', '编辑'].includes(nodeText(el)))).toBe(false)
    expect(view.errors).toEqual([])
    view.unmount()
  }
})

it('商城仍显示实际上架的外置组件，不混入旧目录卡片', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const view = await mount(initial, undefined, [], {
    list: [{ id: 'external123', name: '外置天气', description: '独立组件包', category: '工具', size: '2x2', published: true, source }],
  })
  await vi.waitFor(() => expect(view.nodes().some((el) => el.props.class === 'xtab-store-state')).toBe(false))
  // 两个固定内置组件在前，外置组件随后；旧目录卡片仍不出现。
  expect(view.nodes().filter((el) => el.tag === 'article')).toHaveLength(3)
  expect(view.nodes().some((el) => el.props.class === 'xtab-store-title' && el.text === '外置天气')).toBe(true)
  expect(view.nodes().some((el) => el.props.class === 'xtab-store-title' && el.text === '天气')).toBe(false)
  expect(flattenNodes(storeCard(view, '外置天气')).some((el) => el.props.class === 'xtab-card-open-source' && el.text === '开源')).toBe(
    true,
  )
  expect(view.nodes().some((el) => el.tag === 'iframe' && /^\/sandbox\/widget\.html(?:\?v=[^&]+)?$/.test(el.props.src))).toBe(true)
  view.button('添加到桌面')
  expect(view.errors).toEqual([])
})

it('列表未返回源码时，天气与日历直接下载运行包并启动预览', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const entries = [
    { id: OFFICIAL_CLOUD_PLUGIN_IDS.weather, name: '天气' },
    { id: OFFICIAL_CLOUD_PLUGIN_IDS.calendar, name: '日历' },
  ]
  const view = await mount(initial, undefined, [], {
    list: entries.map((item) => ({ ...item, size: '2x2', version: '1.0.0', hasPackage: true, published: true })),
  })
  await vi.waitFor(() => expect(view.nodes().some((el) => el.props.class === 'xtab-store-state')).toBe(false))
  const runtime = vi.fn(async (_service: string, params: any) => (params?.action === 'runtimeCached' ? null : { source, version: '1.0.0' }))
  ;(window as any).__XTAB_SERVICE = runtime
  for (const item of entries) {
    const frame = flattenNodes(storeCard(view, item.name)).find((el) => el.tag === 'iframe')
    expect(frame, item.name + '列表卡片应启动沙箱加载运行包').toBeTruthy()
    const messages: any[] = []
    ;(frame as any).contentWindow = { postMessage: (message: any) => messages.push(message) }
    await frame!.props.onLoad()
    // 挂载先读本地缓存，缓存缺失才回退网络下载运行包。
    expect(runtime).toHaveBeenCalledWith('pluginPackage', { action: 'runtimeCached', id: item.id })
    expect(runtime).toHaveBeenCalledWith('pluginPackage', {
      action: 'runtime',
      id: item.id,
      version: '1.0.0',
      openSource: true,
    })
    expect(messages.find((message) => message.type === 'xtab-script:init')).toMatchObject({ code: source, preview: true })
  }
  expect(view.change).not.toHaveBeenCalled()
  expect(view.errors).toEqual([])
})

it('云端官方开源组件列表仅显示开源标记并允许下载', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const view = await mount(initial, undefined, [], {
    list: [
      {
        id: OFFICIAL_CLOUD_PLUGIN_IDS.weather,
        name: '天气',
        description: '城市查询、自动定位、逐小时与七日预报，卡片与详情一体。',
        category: '生活',
        size: '2x4',
        author: 'xTab 官方',
        version: '1.3.3',
        published: true,
        status: 1,
        openSource: true,
        official: OFFICIAL_CLOUD_PLUGIN_IDS.weather,
        hasPackage: true,
        packageSize: 87274,
        source,
      },
    ],
  })
  await vi.waitFor(() => expect(view.nodes().some((el) => el.props.class === 'xtab-store-state')).toBe(false))
  const card = storeCard(view, '天气')
  expect(flattenNodes(card).some((el) => el.props.class === 'xtab-card-open-source' && el.text === '开源')).toBe(true)
  expect(nodeText(card)).not.toContain('官方')
  card.props.onClick()
  await nextTick()
  expect(view.nodes().some((el) => el.props.class === 'xtab-official-open' && el.text === '官方开源')).toBe(true)
  expect(view.nodes().some((el) => el.tag === 'button' && nodeText(el) === '下载 zip')).toBe(true)
  expect(view.errors).toEqual([])
  view.unmount()
})

it('我的组件只展示我创建的组件，官方内置时钟与搜索不再混入', async () => {
  const initial = desktop()
  initial.navConfig[0].children = [createOfficialWidgetEntry('native-clock'), createOfficialWidgetEntry('native-search')]
  const view = await mount(initial)
  await vi.waitFor(() => expect(view.nodes().some((el) => el.props.class === 'xtab-store-state')).toBe(false))
  // 未创建组件时展示空状态；官方内置只留在商城，不进入「我的组件」。
  expect(view.nodes().some((el) => el.text === '还没有创建组件')).toBe(true)
  expect(view.nodes().some((el) => el.props.class === 'xtab-lib-card')).toBe(false)
  expect(view.nodes().some((el) => el.text === '时钟' || el.text === '搜索框')).toBe(false)
  expect(view.errors).toEqual([])
  view.unmount()
})

it('默认时钟与搜索按固定 scriptUid 识别为已安装，商城不重复生成卡片', async () => {
  const initial = desktop()
  initial.navConfig[0].children = [createOfficialWidgetEntry('native-clock'), createOfficialWidgetEntry('native-search')]
  const view = await mount(initial, undefined, [], { list: [] })
  await vi.waitFor(() => expect(view.nodes().some((el) => el.props.class === 'xtab-store-state')).toBe(false))
  // 两个内置组件已安装：商城只保留两张内置卡片，不能再从“我创建的”重复列出。
  expect(view.nodes().filter((el) => el.tag === 'article')).toHaveLength(2)
  // 已安装的组件照样可以再添加实例，卡片不再出现「从桌面移除」。
  expect(cardButtonLabels(storeCard(view, '时钟'))).toEqual(['添加到桌面'])
  expect(cardButtonLabels(storeCard(view, '搜索框'))).toEqual(['添加到桌面'])
  expect(view.nodes().some((el) => el.text === '从桌面移除')).toBe(false)
  expect(view.errors).toEqual([])
})

it('独立安装的本机网页组件作为本机组件出现在我的组件', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const view = await mount(initial, undefined, [], undefined, undefined, [
    {
      id: 'page-only',
      name: 'B站优化版 · 画中画',
      version: '1.0.41',
      matches: ['https://www.bilibili.com/*'],
      enabled: true,
      siteDisabled: [],
      source,
    },
  ])
  await vi.waitFor(() => expect(view.nodes().some((el) => el.props.class === 'xtab-owned-section')).toBe(true))
  const card = storeCard(view, 'B站优化版 · 画中画')
  expect(nodeText(card)).toContain('本机组件')
  expect(nodeText(card)).toContain('v1.0.41')
  card.props.onClick()
  await nextTick()
  // 源码随组件记录返回，详情可直接查看与编辑。
  expect(view.nodes().some((el) => el.props.class === 'xtab-code-text')).toBe(true)
  expect(view.errors).toEqual([])
  view.unmount()
})

it('同一草稿的多个桌面副本归并到同一张我的组件卡片', async () => {
  const initial = desktop()
  initial.navConfig[0].children = [
    {
      id: 'copy-1',
      type: 'component',
      component: 'xtabScript',
      name: '云盘',
      size: '2x2',
      config: { scriptUid: 'my-draft', localDraft: true, scriptEnabled: true },
    },
    {
      id: 'copy-2',
      type: 'component',
      component: 'xtabScript',
      name: '云盘',
      size: '2x2',
      config: { scriptUid: 'my-draft', localDraft: true, scriptEnabled: true },
    },
  ]
  const draft = { ...fixtureDraft, id: 'my-draft', name: '云盘', pluginId: 'p-cloud', updatedAt: 3 }
  vi.spyOn(draftStore, 'listScriptDrafts').mockResolvedValue([draft as any])
  const view = await mount(initial)
  await vi.waitFor(() => expect(storeCard(view, '云盘')).toBeTruthy())
  expect(view.nodes().filter((el) => el.tag === 'article')).toHaveLength(1)
  expect(nodeText(storeCard(view, '云盘'))).toContain('2 个实例')
  expect(nodeText(storeCard(view, '云盘'))).not.toContain('script:copy')
  expect(view.errors).toEqual([])
})

it('我的组件卡片保留添加到桌面按钮，点击后生成新的草稿预览实例', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const draft = { ...fixtureDraft, id: 'my-draft', name: '我的草稿', pluginId: '', updatedAt: 3 }
  vi.spyOn(draftStore, 'listScriptDrafts').mockResolvedValue([draft as any])
  const view = await mount(initial)
  await vi.waitFor(() => expect(storeCard(view, '我的草稿')).toBeTruthy())
  const card = storeCard(view, '我的草稿')
  expect(cardButtonLabels(card)).toEqual(['添加到桌面'])
  const add = flattenNodes(card).find((el) => el.tag === 'button' && nodeText(el) === '添加到桌面')!
  expect(add.props.title).toBe('添加到桌面')
  expect(add.props['aria-label']).toBe('添加到桌面')
  add.props.onClick({ stopPropagation() {} })
  await vi.waitFor(() => expect(view.change).toHaveBeenCalledTimes(1))
  const next = view.change.mock.calls[0][0] as Desktop
  const added = (next.navConfig[0].children as Record<string, any>[]).filter((item) => item.component === 'xtabScript')
  expect(added).toHaveLength(1)
  expect(added[0].config).toMatchObject({ scriptUid: 'my-draft', localDraft: true, scriptEnabled: true })
  expect(view.errors).toEqual([])
})

it('同标识的本机插件记录与脚本草稿在我的组件只显示一张卡片', async () => {
  const local = {
    id: 'local-same',
    name: '智美魔镜',
    description: '由静态站点构建产物生成的 Web 应用',
    category: '工具',
    size: '1x1',
    version: '1.0.0',
    source,
    local: true,
    status: 0,
    published: false,
  }
  const draft = { ...fixtureDraft, id: 'local-same', name: '智美魔镜', size: '1x1', pluginId: '', updatedAt: 5 }
  vi.spyOn(scriptDraftStore, 'listScriptDrafts').mockResolvedValue([draft as any])
  const initial = desktop()
  initial.navConfig[0].children = []
  const view = await mount(initial, undefined, [local as any])
  await vi.waitFor(() => expect(storeCard(view, '智美魔镜')).toBeTruthy())
  // 脚本草稿优先展示，同 id 的本机插件记录不再生成第二张草稿卡片。
  expect(view.nodes().filter((el) => el.tag === 'article')).toHaveLength(1)
  expect(nodeText(storeCard(view, '智美魔镜'))).toContain('草稿')
  expect(view.errors).toEqual([])
})

it('编辑我的组件中的本机草稿沿用 local-* 键，不写入 local-editor-local-* 或删除原草稿', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const draft = { ...fixtureDraft, id: 'local-9bee', name: '纸牌接龙', pluginId: 'local-9bee', updatedAt: 3 }
  vi.spyOn(scriptDraftStore, 'listScriptDrafts').mockResolvedValue([draft as any])
  vi.spyOn(scriptDraftStore, 'readScriptDraft').mockResolvedValue(draft as any)
  const saved = vi.spyOn(scriptDraftStore, 'saveScriptDraft').mockImplementation(async (input: any) => ({
    ...input,
    createdAt: 1,
    updatedAt: 2,
  }))
  const remove = vi.spyOn(scriptDraftStore, 'deleteScriptDraft').mockResolvedValue()
  const view = await mount(initial)
  await vi.waitFor(() => expect(storeCard(view, '纸牌接龙')).toBeTruthy())
  expect(cardButtonLabels(storeCard(view, '纸牌接龙'))).not.toContain('编辑')
  storeCard(view, '纸牌接龙').props.onClick()
  await nextTick()
  view.button('编辑').props.onClick()
  await vi.waitFor(() => expect(view.nodes().some((el) => el.tag === 'textarea')).toBe(true))
  view.button('保存').props.onClick()
  await vi.waitFor(() => expect(saved).toHaveBeenCalled())
  expect(saved.mock.calls.at(-1)![0]).toMatchObject({ id: 'local-9bee', pluginId: 'local-9bee' })
  expect(remove).not.toHaveBeenCalled()
  expect(view.errors).toEqual([])
})

it('商城卡片右上角只给仅支持扩展端的组件标注「只支持插件」', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const pageSource = [
    '// ==UserScript==',
    '// @name 页面助手',
    '// @description 在匹配的网页中运行',
    '// @match https://example.com/*',
    '// ==/UserScript==',
    'root.textContent = "1"',
  ].join('\n')
  const view = await mount(initial, undefined, [], {
    list: [
      {
        id: 'pluginonly01',
        name: '页面助手',
        description: '仅扩展端可用',
        category: '工具',
        size: '1x1',
        published: true,
        extensionOnly: true,
        source: pageSource,
      },
      {
        id: 'universal01',
        name: '通用组件',
        description: '网页与扩展端通用',
        category: '工具',
        size: '1x1',
        published: true,
        extensionOnly: false,
        source,
      },
    ],
  })
  await vi.waitFor(() => expect(view.nodes().some((el) => el.props.class === 'xtab-store-state')).toBe(false))
  const pluginOnlyArt = flattenNodes(storeCard(view, '页面助手')).find((el) => el.props.class === 'xtab-store-art')!
  const badge = flattenNodes(pluginOnlyArt).find((el) => el.props.class === 'xtab-plugin-only')
  expect(badge).toBeTruthy()
  expect(nodeText(badge!)).toBe('只支持插件')
  const universalArt = flattenNodes(storeCard(view, '通用组件')).find((el) => el.props.class === 'xtab-store-art')!
  expect(flattenNodes(universalArt).some((el) => el.props.class === 'xtab-plugin-only')).toBe(false)
  expect(view.errors).toEqual([])
  view.unmount()
})

it('我的组件草稿按源码匹配规则仅在右上角标注「只支持插件」', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const pageDraft = {
    ...fixtureDraft,
    id: 'page-draft',
    name: '页面草稿',
    source: [
      '// ==UserScript==',
      '// @name 页面草稿',
      '// @description 在匹配的网页中运行',
      '// @match https://example.com/*',
      '// ==/UserScript==',
      'root.textContent = "1"',
    ].join('\n'),
    updatedAt: 4,
  }
  const universalDraft = { ...fixtureDraft, id: 'universal-draft', name: '通用草稿', updatedAt: 3 }
  vi.spyOn(scriptDraftStore, 'listScriptDrafts').mockResolvedValue([pageDraft, universalDraft] as any)
  const view = await mount(initial)
  await vi.waitFor(() => expect(storeCard(view, '页面草稿')).toBeTruthy())
  const pageArt = flattenNodes(storeCard(view, '页面草稿')).find((el) => el.props.class === 'xtab-store-art')!
  const pageBadge = flattenNodes(pageArt).find((el) => el.props.class === 'xtab-plugin-only')
  expect(pageBadge).toBeTruthy()
  expect(nodeText(pageBadge!)).toBe('只支持插件')
  const universalArt = flattenNodes(storeCard(view, '通用草稿')).find((el) => el.props.class === 'xtab-store-art')!
  expect(flattenNodes(universalArt).some((el) => el.props.class === 'xtab-plugin-only')).toBe(false)
  expect(view.errors).toEqual([])
  view.unmount()
})

it('发布后待审核云端组件与旧本机插件记录只显示一张卡片', async () => {
  const pending = {
    ...pendingPlugin(),
    id: 'p-published-new',
    name: '智美魔镜',
    status: 2,
    updatedAt: '2026-12-22T13:44:22.000Z',
  }
  const legacy = {
    id: 'local-same',
    name: '智美魔镜',
    description: '旧本机记录',
    category: '工具',
    size: '1x1',
    version: '1.0.0',
    source,
    local: true,
    status: 0,
    published: false,
  }
  const draft = {
    ...fixtureDraft,
    id: 'local-same',
    name: '智美魔镜',
    size: '1x1',
    pluginId: pending.id,
    submitted: true,
    updatedAt: 1797947062293,
  }
  vi.spyOn(scriptDraftStore, 'listScriptDrafts').mockResolvedValue([draft as any])
  const initial = desktop()
  initial.navConfig[0].children = []
  const view = await mount(initial, undefined, [pending as any, legacy as any])
  await vi.waitFor(() => expect(view.nodes().some((el) => el.tag === 'article' && nodeText(el).includes('智美魔镜'))).toBe(true))
  expect(view.nodes().filter((el) => el.tag === 'article')).toHaveLength(1)
  expect(nodeText(storeCard(view, '智美魔镜'))).toContain('已提交待审核')
  expect(view.errors).toEqual([])
})

it('AI 新建组件的脚本草稿与本机插件记录不同键时只显示一张卡片', async () => {
  const local = {
    ...pendingPlugin(),
    id: 'local-ai-created',
    name: '2048',
    status: 0,
    published: false,
    local: true,
    updatedAt: '',
  }
  // AI 早期创建的草稿：脚本草稿键（scriptUid）与本机插件记录标识不一致，只有 pluginId 关联。
  const draft = { ...fixtureDraft, id: 'script-key-2048', name: '2048', pluginId: local.id, updatedAt: 10 }
  vi.spyOn(scriptDraftStore, 'listScriptDrafts').mockResolvedValue([draft as any])
  const initial = desktop()
  initial.navConfig[0].children = []
  const view = await mount(initial, undefined, [local as any])
  await vi.waitFor(() => expect(view.nodes().filter((el) => el.tag === 'article')).toHaveLength(1))
  expect(nodeText(storeCard(view, '2048'))).toContain('草稿')
  expect(view.errors).toEqual([])
})

it('已发布作品存在未提交工作草稿时只显示草稿卡片', async () => {
  const cloud = {
    ...pendingPlugin(),
    id: 'p-cloud-published',
    name: '云盘',
    status: 1,
    published: true,
    local: false,
    updatedAt: '2026-12-20T00:00:00.000Z',
  }
  const working = {
    ...pendingPlugin(),
    id: 'local-work-cloud',
    name: '云盘',
    status: 0,
    published: false,
    local: true,
    pluginId: cloud.id,
    updatedAt: '',
  }
  const draft = { ...fixtureDraft, id: 'work-script-cloud', name: '云盘', pluginId: working.id, updatedAt: 20 }
  vi.spyOn(scriptDraftStore, 'listScriptDrafts').mockResolvedValue([draft as any])
  const initial = desktop()
  initial.navConfig[0].children = []
  const view = await mount(initial, undefined, [cloud as any, working as any])
  await vi.waitFor(() => expect(view.nodes().filter((el) => el.tag === 'article')).toHaveLength(1))
  expect(nodeText(storeCard(view, '云盘'))).toContain('未提交修改')
  expect(view.errors).toEqual([])
})

it('本机工作副本与脚本草稿同关联云端作品时只显示一张卡片并统计实例', async () => {
  const cloud = {
    ...pendingPlugin(),
    id: 'p-cloud-published',
    name: '云盘',
    status: 1,
    published: true,
    local: false,
    updatedAt: '2026-12-20T00:00:00.000Z',
  }
  const working = {
    ...pendingPlugin(),
    id: 'local-work-cloud',
    name: '云盘',
    status: 0,
    published: false,
    local: true,
    pluginId: cloud.id,
    updatedAt: '2026-12-25T12:23:45.572Z',
  }
  const draft = {
    ...fixtureDraft,
    id: 'work-script-cloud',
    name: '云盘',
    pluginId: working.id,
    updatedAt: 20,
  }
  vi.spyOn(scriptDraftStore, 'listScriptDrafts').mockResolvedValue([draft as any])
  const initial = desktop()
  initial.navConfig[0].children = [
    {
      id: 'cloud-copy',
      type: 'component',
      component: 'xtabScript',
      name: '云盘',
      size: '2x2',
      config: { pluginId: working.id, scriptUid: draft.id, localDraft: true, scriptEnabled: true },
    },
  ]
  const view = await mount(initial, undefined, [cloud as any, working as any])
  await vi.waitFor(() => expect(storeCard(view, '云盘')).toBeTruthy())
  expect(view.nodes().filter((el) => el.tag === 'article')).toHaveLength(1)
  const text = nodeText(storeCard(view, '云盘'))
  expect(text).toContain('未提交修改')
  expect(text).toContain('1 个实例')
  expect(text).not.toContain('副本')
  expect(view.errors).toEqual([])
})

it('旧数据里工作副本与脚本草稿都指向云端标识时仍合并为一张卡片', async () => {
  const cloud = {
    ...pendingPlugin(),
    id: 'p-cloud-published',
    name: '云盘',
    status: 1,
    published: true,
    local: false,
    updatedAt: '2026-12-20T00:00:00.000Z',
  }
  const working = {
    ...pendingPlugin(),
    id: 'local-work-cloud',
    name: '云盘',
    status: 0,
    published: false,
    local: true,
    pluginId: cloud.id,
    updatedAt: '2026-12-25T12:23:45.572Z',
  }
  // 旧保存逻辑把脚本草稿的 pluginId 写成了云端标识，而不是本机工作副本标识。
  const draft = {
    ...fixtureDraft,
    id: 'work-script-cloud',
    name: '云盘',
    pluginId: cloud.id,
    updatedAt: 20,
  }
  vi.spyOn(scriptDraftStore, 'listScriptDrafts').mockResolvedValue([draft as any])
  const initial = desktop()
  initial.navConfig[0].children = [
    {
      id: 'cloud-copy',
      type: 'component',
      component: 'xtabScript',
      name: '云盘',
      size: '2x2',
      config: { pluginId: working.id, scriptUid: draft.id, localDraft: true, scriptEnabled: true },
    },
  ]
  const view = await mount(initial, undefined, [cloud as any, working as any])
  await vi.waitFor(() => expect(storeCard(view, '云盘')).toBeTruthy())
  expect(view.nodes().filter((el) => el.tag === 'article')).toHaveLength(1)
  expect(nodeText(storeCard(view, '云盘'))).toContain('1 个实例')
  expect(view.errors).toEqual([])
})

it('保存工作副本脚本草稿时关联保持指向本机工作副本', async () => {
  const cloud = {
    ...pendingPlugin(),
    id: 'p-cloud-published',
    name: '云盘',
    status: 1,
    published: true,
    local: false,
    updatedAt: '2026-12-20T00:00:00.000Z',
  }
  const working = {
    ...pendingPlugin(),
    id: 'local-work-cloud',
    name: '云盘',
    status: 0,
    published: false,
    local: true,
    pluginId: cloud.id,
    updatedAt: '2026-12-25T12:23:45.572Z',
  }
  const draft = {
    ...fixtureDraft,
    id: 'work-script-cloud',
    name: '云盘',
    pluginId: working.id,
    updatedAt: 20,
  }
  vi.spyOn(scriptDraftStore, 'listScriptDrafts').mockResolvedValue([draft as any])
  vi.spyOn(scriptDraftStore, 'readScriptDraft').mockResolvedValue(draft as any)
  const saved = vi.spyOn(scriptDraftStore, 'saveScriptDraft').mockImplementation(async (input: any) => ({
    ...input,
    createdAt: 1,
    updatedAt: 2,
  }))
  const initial = desktop()
  initial.navConfig[0].children = []
  const view = await mount(initial, undefined, [cloud as any, working as any])
  await vi.waitFor(() => expect(storeCard(view, '云盘')).toBeTruthy())
  storeCard(view, '云盘').props.onClick()
  await nextTick()
  view.button('编辑').props.onClick()
  await vi.waitFor(() => expect(view.nodes().some((el) => el.tag === 'textarea')).toBe(true))
  view.button('保存').props.onClick()
  await vi.waitFor(() => expect(saved).toHaveBeenCalled())
  expect(saved.mock.calls.at(-1)![0]).toMatchObject({ id: draft.id, pluginId: working.id })
  expect(view.errors).toEqual([])
})

it('从桌面编辑本机工作副本时沿用实例的脚本草稿键', async () => {
  const cloud = {
    ...pendingPlugin(),
    id: 'p-cloud-published',
    name: '云盘',
    status: 1,
    published: true,
    local: false,
    updatedAt: '2026-12-20T00:00:00.000Z',
  }
  const working = {
    ...pendingPlugin(),
    id: 'local-work-cloud',
    name: '云盘',
    status: 0,
    published: false,
    local: true,
    pluginId: cloud.id,
    updatedAt: '2026-12-25T12:23:45.572Z',
  }
  const draft = {
    ...fixtureDraft,
    id: 'work-script-cloud',
    name: '云盘',
    pluginId: working.id,
    updatedAt: 20,
  }
  vi.spyOn(scriptDraftStore, 'listScriptDrafts').mockResolvedValue([draft as any])
  vi.spyOn(scriptDraftStore, 'readScriptDraft').mockResolvedValue(draft as any)
  const saved = vi.spyOn(scriptDraftStore, 'saveScriptDraft').mockImplementation(async (input: any) => ({
    ...input,
    createdAt: 1,
    updatedAt: 2,
  }))
  const initial = desktop()
  const entry = {
    id: 'cloud-copy',
    type: 'component',
    component: 'xtabScript',
    name: '云盘',
    size: '2x2',
    config: { pluginId: working.id, scriptUid: draft.id, localDraft: true, scriptEnabled: true },
  }
  initial.navConfig[0].children = [entry]
  const view = await mount(initial, entry, [cloud as any, working as any])
  await vi.waitFor(() => expect(view.nodes().some((el) => el.tag === 'textarea')).toBe(true))
  view.button('保存').props.onClick()
  await vi.waitFor(() => expect(saved).toHaveBeenCalled())
  expect(saved.mock.calls.at(-1)![0]).toMatchObject({ id: draft.id, pluginId: working.id })
  expect(view.errors).toEqual([])
})

it('AI 送审后经本机工作副本关联待审核作品，只显示待审核卡片', async () => {
  const pending = { ...pendingPlugin(), id: 'p-ai-pending', name: '日历', status: 2, updatedAt: '2026-12-22T00:00:00.000Z' }
  const working = {
    ...pendingPlugin(),
    id: 'local-ai-working',
    name: '日历',
    status: 0,
    published: false,
    local: true,
    pluginId: pending.id,
    updatedAt: '',
  }
  const draft = { ...fixtureDraft, id: 'local-ai-working', name: '日历', pluginId: 'local-ai-working', submitted: true, updatedAt: 30 }
  vi.spyOn(scriptDraftStore, 'listScriptDrafts').mockResolvedValue([draft as any])
  const initial = desktop()
  initial.navConfig[0].children = []
  const view = await mount(initial, undefined, [pending as any, working as any])
  await vi.waitFor(() => expect(view.nodes().some((el) => el.tag === 'article' && nodeText(el).includes('日历'))).toBe(true))
  expect(view.nodes().filter((el) => el.tag === 'article')).toHaveLength(1)
  expect(nodeText(storeCard(view, '日历'))).toContain('已提交待审核')
  expect(view.errors).toEqual([])
})

it('我创建的按修改时间倒序展示最近修改的组件', async () => {
  const mineOld = { ...pendingPlugin(), id: 'cloud-old', name: '旧云端', status: 0, published: false, updatedAt: '2026-12-19T00:00:00.000Z' }
  const mineNew = { ...pendingPlugin(), id: 'cloud-new', name: '新云端', status: 0, published: false, updatedAt: '2026-12-22T00:00:00.000Z' }
  const draftOld = { ...fixtureDraft, id: 'draft-old', name: '旧草稿', pluginId: '', updatedAt: Date.parse('2026-12-21T00:00:00.000Z') }
  const draftNew = { ...fixtureDraft, id: 'draft-new', name: '新草稿', pluginId: '', updatedAt: Date.parse('2026-12-23T00:00:00.000Z') }
  vi.spyOn(scriptDraftStore, 'listScriptDrafts').mockResolvedValue([draftOld as any, draftNew as any])
  const initial = desktop()
  initial.navConfig[0].children = []
  const view = await mount(initial, undefined, [mineOld as any, mineNew as any])
  await vi.waitFor(() => expect(view.nodes().filter((el) => el.tag === 'article')).toHaveLength(4))
  const titles = view
    .nodes()
    .filter((el) => el.tag === 'article')
    .map((card) => flattenNodes(card).find((el) => el.props.class === 'xtab-store-title')?.text)
  expect(titles).toEqual(['新草稿', '新云端', '旧草稿', '旧云端'])
  expect(view.errors).toEqual([])
})

it('本机插件记录添加到桌面时复用同一草稿标识，不新增草稿', async () => {
  const local = {
    id: 'local-same',
    name: '智美魔镜',
    description: '由静态站点构建产物生成的 Web 应用',
    category: '工具',
    size: '1x1',
    version: '1.0.0',
    source,
    local: true,
    status: 0,
    published: false,
    hasPackage: false,
  }
  const saved = vi.spyOn(scriptDraftStore, 'saveScriptDraft').mockImplementation(async (input: any) => ({ ...input, createdAt: 1, updatedAt: 2 }))
  const view = await mount(desktop(), undefined, [local as any])
  await vi.waitFor(() => expect(storeCard(view, '智美魔镜')).toBeTruthy())
  const add = flattenNodes(storeCard(view, '智美魔镜')).find(
    (el) => el.tag === 'button' && nodeText(el) === '添加到桌面',
  )!
  add.props.onClick({ stopPropagation() {} })
  await vi.waitFor(() => expect(view.change).toHaveBeenCalledTimes(1))
  expect(saved).toHaveBeenCalledWith(expect.objectContaining({ id: 'local-same' }))
  const next = view.change.mock.calls[0][0] as Desktop
  const added = (next.navConfig[0].children as Record<string, any>[]).filter(
    (item) => item.component === 'xtabScript' && item.config?.localDraft,
  )
  expect(added).toHaveLength(1)
  expect(added[0].config.scriptUid).toBe('local-same')
  expect(view.errors).toEqual([])
})

it('删除同标识脚本草稿时清理本机插件记录，避免残留卡片重新出现', async () => {
  const owned: Record<string, any>[] = [
    {
      id: 'local-same',
      name: '智美魔镜',
      description: '由静态站点构建产物生成的 Web 应用',
      category: '工具',
      size: '1x1',
      version: '1.0.0',
      source,
      local: true,
      status: 0,
      published: false,
    },
  ]
  const draft = { ...fixtureDraft, id: 'local-same', name: '智美魔镜', size: '1x1', pluginId: '', updatedAt: 5 }
  const rows = [draft as any]
  vi.spyOn(scriptDraftStore, 'listScriptDrafts').mockImplementation(async () => rows.slice())
  vi.spyOn(scriptDraftStore, 'deleteScriptDraft').mockImplementation(async () => {
    rows.length = 0
  })
  const view = await mount(desktop(), undefined, owned)
  await vi.waitFor(() => expect(storeCard(view, '智美魔镜')).toBeTruthy())
  const base = view.service.getMockImplementation()!
  view.service.mockImplementation((async (name: string, params: Record<string, any>) => {
    if (params.action === 'delete') {
      owned.length = 0
      return { id: params.id }
    }
    return base(name, params)
  }) as any)
  storeCard(view, '智美魔镜').props.onClick()
  await nextTick()
  view.button('删除').props.onClick()
  await nextTick()
  view.button('确认删除').props.onClick()
  await vi.waitFor(() => expect(scriptDraftStore.deleteScriptDraft).toHaveBeenCalledWith('local-same'))
  await vi.waitFor(() => expect(view.service).toHaveBeenCalledWith('plugin', { action: 'delete', id: 'local-same' }))
  await vi.waitFor(() => expect(view.nodes().some((el) => el.tag === 'article' && nodeText(el).includes('智美魔镜'))).toBe(false))
  expect(view.errors).toEqual([])
})

it('已安装筛选展示桌面非内置实例，我的组件只列我创建的组件', async () => {
  const initial = desktop()
  initial.navConfig[0].children = [
    {
      id: 'installed-script',
      type: 'component',
      component: 'xtabScript',
      name: '桌面脚本',
      size: '1x2',
      config: { pluginId: 'p-installed' },
    },
    createOfficialWidgetEntry('native-clock'),
  ]
  const view = await mount(initial, undefined, [], { list: [] })
  await vi.waitFor(() => expect(view.nodes().some((el) => el.props.class === 'xtab-store-state')).toBe(false))
  const installedChip = view
    .nodes()
    .find((el) => el.tag === 'button' && String(el.props.class || '').includes('xtab-fchip') && nodeText(el).startsWith('已安装'))!
  expect(installedChip).toBeTruthy()
  installedChip.props.onClick()
  await nextTick()
  // 官方内置不计入已安装筛选，只展示桌面上的非内置实例。
  expect(view.nodes().filter((el) => el.tag === 'article')).toHaveLength(1)
  const card = storeCard(view, '桌面脚本')
  expect(nodeText(card)).toContain('1 个实例')
  expect(cardButtonLabels(card)).toEqual([])
  expect(view.errors).toEqual([])
  view.unmount()
})

it('时钟「添加到桌面」每点一次新增一个实例，按钮始终保持添加态', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const view = await mount(initial, undefined, [], { list: [] })
  await vi.waitFor(() => expect(view.nodes().some((el) => el.props.class === 'xtab-store-state')).toBe(false))
  expect(cardButtonLabels(storeCard(view, '时钟'))).toEqual(['添加到桌面'])
  // 每次点击都读取最新渲染的按钮，验证界面不会切换成移除入口。
  const clickAdd = () => {
    const add = flattenNodes(storeCard(view, '时钟')).find(
      (el) => el.tag === 'button' && el.text + el.children.map((child) => child.text).join('') === '添加到桌面',
    )!
    expect(add.props['aria-label']).toBe('添加到桌面')
    expect(add.props.title).toBe('添加到桌面')
    expect(add.children.some((child) => child.tag === 'svg')).toBe(true)
    add.props.onClick({ stopPropagation() {} })
  }
  clickAdd()
  await vi.waitFor(() => expect(view.change).toHaveBeenCalledTimes(1))
  const first = view.change.mock.calls[0][0] as Desktop
  let clocks = (first.navConfig[0].children as Record<string, any>[]).filter((item) => item.config?.scriptUid === 'xtab-open-clock')
  expect(clocks).toHaveLength(1)
  expect(clocks[0]).toMatchObject({ id: 'native-clock', component: 'xtabScript', name: '', config: { pluginOpenSource: false } })
  await nextTick()
  // 加入后同一张内置卡片仍是「添加到桌面」，再点一次会添加第二个实例。
  expect(cardButtonLabels(storeCard(view, '时钟'))).toEqual(['添加到桌面'])
  clickAdd()
  await vi.waitFor(() => expect(view.change).toHaveBeenCalledTimes(2))
  const second = view.change.mock.calls.at(-1)![0] as Desktop
  clocks = (second.navConfig[0].children as Record<string, any>[]).filter((item) => item.config?.scriptUid === 'xtab-open-clock')
  expect(clocks).toHaveLength(2)
  expect(new Set(clocks.map((item) => item.id)).size).toBe(2)
  expect(view.errors).toEqual([])
})

it('编辑已安装脚本经真实表单保存，不突变入参并保留私有存储和其他列宽坐标', async () => {
  const initial = desktop(),
    before = structuredClone(initial),
    view = await mount(initial)
  await vi.waitFor(() => expect(storeCard(view, '原名称')).toBeTruthy())
  storeCard(view, '原名称').props.onClick()
  await nextTick()
  view.button('编辑').props.onClick()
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
  expect('sourceScript' in item.config).toBe(false)
  expect(item.config.scriptStorage).toEqual({ secret: '保留' })
  expect(item.config.scriptData).toEqual({ count: 7 })
  expect(item.pos).toContain('8:3,4')
  expect(view.service.mock.calls.some(([, params]) => params.action === 'save')).toBe(false)
  expect(view.errors).toEqual([])
})

it('外部脚本编辑入口直接进入代码编辑器，保存回同一实例而非创建市场草稿', async () => {
  const initial = desktop(),
    before = structuredClone(initial)
  const entry = (initial.navConfig[0].children as Record<string, any>[])[1]
  const view = await mount(initial, entry)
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

it('点击编辑不再弹出本机备份目录，手动保存时才提示选择', async () => {
  vi.mocked(localBackup.localBackupSupported).mockReturnValue(true)
  vi.mocked(localBackup.localBackupDirectoryStatus).mockResolvedValue({
    supported: true,
    configured: false,
    name: '',
    permission: 'prompt',
  })
  vi.mocked(localBackup.chooseLocalBackupDirectory).mockResolvedValue({ name: '备份' } as any)
  vi.mocked(localBackup.writeLocalComponentBackup).mockResolvedValue({ at: 1, count: 0, name: '备份' })
  const saved = vi.spyOn(draftStore, 'saveScriptDraft')
  const initial = desktop()
  const view = await mount(initial, (initial.navConfig[0].children as Record<string, any>[])[1])
  // 进入编辑器不再检查目录，也不再打断编辑。
  expect(localBackup.localBackupDirectoryStatus).not.toHaveBeenCalled()
  expect(localBackup.chooseLocalBackupDirectory).not.toHaveBeenCalled()
  view.button('保存').props.onClick()
  await vi.waitFor(() => expect(localBackup.chooseLocalBackupDirectory).toHaveBeenCalledTimes(1))
  await vi.waitFor(() => expect(view.change).toHaveBeenCalledTimes(1))
  expect(localBackup.writeLocalComponentBackup).toHaveBeenCalledTimes(1)
  expect(saved.mock.calls.at(-1)?.[0].aiManaged).toBeUndefined()
  expect(view.errors).toEqual([])
})

it('AI 创建的组件保存时不再提示本机备份目录并保留 aiManaged', async () => {
  vi.mocked(localBackup.localBackupSupported).mockReturnValue(true)
  vi.mocked(localBackup.localBackupDirectoryStatus).mockResolvedValue({
    supported: true,
    configured: false,
    name: '',
    permission: 'prompt',
  })
  const saved = vi.spyOn(draftStore, 'saveScriptDraft')
  const initial = desktop()
  const entry = (initial.navConfig[0].children as Record<string, any>[])[1]
  entry.config.aiManaged = true
  const view = await mount(initial, entry)
  view.button('保存').props.onClick()
  await vi.waitFor(() => expect(view.change).toHaveBeenCalledTimes(1))
  expect(localBackup.localBackupDirectoryStatus).not.toHaveBeenCalled()
  expect(localBackup.chooseLocalBackupDirectory).not.toHaveBeenCalled()
  expect(saved.mock.calls.at(-1)?.[0]).toMatchObject({ aiManaged: true })
  expect(view.errors).toEqual([])
})

it('市场闭源组件从桌面编辑入口进入详情，不展示源码', async () => {
  const initial = desktop()
  const entry = (initial.navConfig[0].children as Record<string, any>[])[1]
  entry.config.pluginOpenSource = false
  entry.config.pluginId = 'marketClosed123'
  const view = await mount(initial, entry)
  await nextTick()
  expect(view.nodes().some((el) => el.tag === 'textarea')).toBe(false)
  expect(view.nodes().some((el) => el.text === '作者未开放源码')).toBe(true)
  expect(view.errors).toEqual([])
})

it('确认市场闭源组件为本人作品后仅可查看已发布源码', async () => {
  const initial = desktop()
  const entry = (initial.navConfig[0].children as Record<string, any>[])[1]
  entry.config.pluginOpenSource = false
  entry.config.pluginId = 'ownedClosed123'
  const view = await mount(initial, entry, [
    {
      id: 'ownedClosed123',
      name: entry.name,
      source,
      openSource: false,
      published: true,
    },
  ])
  await vi.waitFor(() => expect(view.nodes().some((el) => el.tag === 'textarea' && el.props.value.includes('@name 原名称'))).toBe(true))
  expect(view.nodes().find((node) => node.props.id === 'xtab-script-code')?.props.readOnly).toBe(true)
  expect(view.button('保存').props.disabled).toBe(true)
  expect(view.errors).toEqual([])
})

it('编辑他人桌面组件自动建立独立副本，原实例和云作品关联不变', async () => {
  const initial = desktop()
  const entry = (initial.navConfig[0].children as any[])[1]
  entry.config.pluginId = 'other-author'
  entry.config.pluginOpenSource = true
  const before = structuredClone(initial)
  const saved = vi.spyOn(draftStore, 'saveScriptDraft')
  const view = await mount(initial, entry, [], { list: [{ id: 'other-author', name: '原名称', source, openSource: true }] })
  await vi.waitFor(() => expect(saved).toHaveBeenCalled())
  expect(saved.mock.calls[0]![0]).toMatchObject({ pluginId: '', name: '原名称（副本）' })
  expect(saved.mock.calls[0]![0].id).not.toBe('other-author')
  expect(initial).toEqual(before)
  expect(view.change).not.toHaveBeenCalled()
  expect(view.errors).toEqual([])
})

it('原作者重新编辑已发布作品时恢复本机较新源码，保存和送审沿用原作品关联', async () => {
  const initial = desktop()
  const entry = (initial.navConfig[0].children as any[])[1]
  entry.config.pluginId = 'author-work'
  const working = { id: 'local-working', pluginId: 'author-work', source: source + '\n// latest edit', updatedAt: Date.now() }
  vi.spyOn(draftStore, 'listScriptDrafts').mockResolvedValue([working as any])
  const saved = vi.spyOn(draftStore, 'saveScriptDraft')
  const view = await mount(initial, entry, [{ id: 'author-work', name: '原名称', source, published: true, status: 1, size: '2x2' }])
  await vi.waitFor(() => expect(view.nodes().find((node) => node.props.id === 'xtab-script-code')?.props.value).toContain('// latest edit'))
  view.button('保存').props.onClick()
  await vi.waitFor(() => expect(saved).toHaveBeenCalled())
  expect(saved.mock.calls.at(-1)![0]).toMatchObject({ id: 'local-working', pluginId: 'author-work', source: working.source })
  expect(view.errors).toEqual([])
})

it('创建页「提交审核发布」只请求 publish，草稿同步保存在本机', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const view = await mount(initial)
  view.button('创建组件').props.onClick()
  await nextTick()
  expect(view.nodes().some((node) => node.tag === 'button' && nodeText(node) === '添加到桌面')).toBe(false)
  view.button('提交审核发布').props.onClick()
  await confirmStorePublish(view, '提交审核发布')
  await vi.waitFor(() => expect(view.service.mock.calls.some(([, params]) => params.action === 'publish')).toBe(true))
  const actions = view.service.mock.calls.map(([, params]) => params.action)
  expect(actions).not.toContain('save')
  expect(view.errors).toEqual([])
})

it('新建组件未提交前不显示审核中只读提示，首次提交成功后不再弹出该提示', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const pending = pendingPlugin()
  const view = await mount(initial)
  view.service.mockImplementation(async (_name, params) => {
    if (params.action === 'publish') return { plugin: pending } as any
    return { list: params.action === 'mine' ? [pending] : [], plugins: [] } as any
  })
  view.button('创建组件').props.onClick()
  await nextTick()
  expect(view.nodes().some((node) => node.props.class === 'xtab-locked-notice')).toBe(false)
  expect(view.nodes().some((node) => node.props.class === 'xtab-create-page' && nodeText(node).includes('不能继续编辑'))).toBe(false)
  view.button('提交审核发布').props.onClick()
  await confirmStorePublish(view, '提交审核发布')
  await vi.waitFor(() => expect(view.nodes().some((node) => nodeText(node).includes('已提交待审核'))).toBe(true))
  expect(view.nodes().some((node) => String(node.props.class || '').includes('xtab-submit-reason'))).toBe(false)
  expect(view.nodes().some((node) => node.props.class === 'xtab-locked-notice')).toBe(false)
  expect(view.nodes().some((node) => node.tag === 'button' && nodeText(node) === '取消审核发布')).toBe(true)
  expect(view.errors).toEqual([])
})

it('打开审核中的旧版本仍显示只读提示', async () => {
  const initial = desktop()
  const entry = (initial.navConfig[0].children as any[])[1]
  entry.config.pluginId = 'locked-original'
  const owned = { ...pendingPlugin(), id: 'locked-original', status: 2, published: false }
  const view = await mount(initial, entry, [owned])
  await vi.waitFor(() => expect(view.nodes().find((node) => node.props.id === 'xtab-script-code')).toBeTruthy())
  expect(view.nodes().some((node) => node.props.class === 'xtab-locked-notice')).toBe(true)
  expect(nodeText(view.nodes().find((node) => node.props.class === 'xtab-locked-notice')!)).toContain('审核中的版本不能继续编辑')
})

it('桌面自建组件删除需确认，确认后从桌面移除实例并删除', async () => {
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
  expect(menuLabels()).toEqual(['编辑', '删除', '详情', '发布到商店'])

  view
    .nodes()
    .find((el) => el.tag === 'li' && nodeText(el) === '删除')!
    .props.onClick()
  await nextTick()
  const confirmation = view.nodes().find((el) => el.props.class === 'el-message-box')!
  expect(nodeText(confirmation)).toContain('已添加到桌面（共 1 个实例）')
  expect(nodeText(confirmation)).toContain('是否从桌面移除并删除组件')
  view.button('取消').props.onClick()
  await nextTick()
  expect(view.nodes().some((el) => el.props.class === 'el-message-box')).toBe(false)
  expect(view.change).not.toHaveBeenCalled()
  expect(view.nodes().some((el) => String(el.props.class || '').includes('xtab-lib-card'))).toBe(true)

  card.props.onContextmenu({ clientX: 120, clientY: 80, preventDefault() {} })
  await nextTick()
  view
    .nodes()
    .find((el) => el.tag === 'li' && nodeText(el) === '删除')!
    .props.onClick()
  await nextTick()
  view.button('移除并删除').props.onClick()
  await vi.waitFor(() => expect(view.change).toHaveBeenCalledTimes(1))
  const next = view.change.mock.calls[0][0] as Desktop
  expect(JSON.stringify(next.navConfig[0].children)).not.toContain('"id":"script"')
  expect(view.change.mock.calls[0][0]).not.toBe(desktop())
  expect(view.service.mock.calls.some(([, params]) => params.action === 'delete')).toBe(false)
  await vi.waitFor(() => expect(view.nodes().some((el) => String(el.props.class || '').includes('xtab-lib-card'))).toBe(false))
  expect(view.errors).toEqual([])
})

it.each([false, true])('未添加的云端组件确认后才删除且不修改桌面（失败=%s）', async (fail) => {
  const initial = desktop()
  const owned = [
    {
      id: 'legacy-draft',
      name: '旧云端草稿',
      description: '未提交审核',
      category: '工具',
      author: '我',
      version: '1.0.0',
      size: '2x2',
      installs: 0,
      rating: 0,
      published: false,
      status: 0,
      updatedAt: '',
      source,
    },
  ]
  const view = await mount(initial, undefined, owned)
  await vi.waitFor(() => expect(view.nodes().some((el) => el.text === '旧云端草稿')).toBe(true))
  view.service.mockImplementation(async (_name, params) => {
    if (params.action === 'delete') {
      if (fail) throw Error('删除失败，请稍后重试')
      owned.splice(0)
      return { id: params.id } as any
    }
    // 模拟真实接口每次返回新的数组，避免直接修改旧响应绕过 Vue 响应式。
    return { list: params.action === 'mine' ? [...owned] : [], plugins: [] }
  })
  const card = storeCard(view, '旧云端草稿')
  card.props.onClick()
  await nextTick()
  view.button('删除').props.onClick()
  await nextTick()
  expect(view.service.mock.calls.some(([, params]) => params.action === 'delete')).toBe(false)
  const confirmation = view.nodes().find((el) => el.props.class === 'el-message-box')!
  expect(nodeText(confirmation)).toContain('是否删除组件「旧云端草稿」')
  expect(nodeText(confirmation)).not.toContain('桌面实例')
  view.button('取消').props.onClick()
  await nextTick()
  expect(view.nodes().some((el) => el.props.class === 'el-message-box')).toBe(false)
  expect(view.service.mock.calls.some(([, params]) => params.action === 'delete')).toBe(false)
  view.button('删除').props.onClick({ stopPropagation() {} })
  await nextTick()
  view.button('确认删除').props.onClick()
  await vi.waitFor(() => expect(view.service).toHaveBeenCalledWith('plugin', { action: 'delete', id: 'legacy-draft' }))
  if (fail) {
    await vi.waitFor(() => expect(view.nodes().some((el) => nodeText(el).includes('删除失败，请稍后重试'))).toBe(true))
    expect(view.nodes().some((el) => el.text === '旧云端草稿')).toBe(true)
    expect(view.change).not.toHaveBeenCalled()
  } else {
    await vi.waitFor(() => expect(view.nodes().some((el) => el.text === '旧云端草稿')).toBe(false))
  }
  expect(view.change).not.toHaveBeenCalled()
  expect(view.errors).toEqual([])
})

it.each(['cloud', 'draft-uid', 'draft-plugin'])('其他分组文件夹内的组件实例确认后一并移除并删除（%s）', async (kind) => {
  const initial = desktop()
  const instance = (initial.navConfig[0].children as Record<string, any>[]).pop()!
  instance.config = { ...instance.config, ...(kind === 'draft-uid' ? { scriptUid: 'draft-one' } : { pluginId: 'cloud-one' }) }
  initial.navConfig.push({
    id: 'other',
    name: '其他',
    children: [{ id: 'folder', type: 'folder', name: '文件夹', children: [instance] }],
  } as any)
  const component = { id: 'cloud-one', name: '待删除组件', source, size: '2x2', status: 0, version: '1.0.0' }
  if (kind !== 'cloud') {
    vi.spyOn(scriptDraftStore, 'listScriptDrafts').mockResolvedValue([
      { ...component, id: 'draft-one', pluginId: kind === 'draft-plugin' ? 'cloud-one' : '', openSource: true, updatedAt: 1 } as any,
    ])
    vi.spyOn(scriptDraftStore, 'deleteScriptDraft').mockResolvedValue()
  }
  const view = await mount(initial, undefined, kind === 'cloud' ? [component] : [])
  if (kind === 'cloud') view.service.mockImplementation(async (_name, params) => ({ id: params.id, list: [], plugins: [] }))
  const displayName = '待删除组件'
  await vi.waitFor(() => expect(view.nodes().some((el) => el.text === displayName)).toBe(true))
  const card = storeCard(view, displayName)
  card.props.onContextmenu({ clientX: 120, clientY: 80, preventDefault() {} })
  await nextTick()
  view
    .nodes()
    .find((el) => el.tag === 'li' && nodeText(el) === '删除')!
    .props.onClick()
  await nextTick()
  const confirmation = view.nodes().find((el) => el.props.class === 'el-message-box')!
  expect(nodeText(confirmation)).toContain('已添加到桌面（共 1 个实例）')
  expect(nodeText(confirmation)).toContain('是否从桌面移除并删除组件')
  view.button('移除并删除').props.onClick()
  await vi.waitFor(() => expect(view.change).toHaveBeenCalledTimes(1))
  const next = view.change.mock.calls[0][0] as Desktop
  expect((next.navConfig[1] as any).children?.[0]?.children).toEqual([])
  if (kind === 'cloud') {
    await vi.waitFor(() => expect(view.service).toHaveBeenCalledWith('plugin', { action: 'delete', id: 'cloud-one' }))
  } else {
    await vi.waitFor(() => expect(scriptDraftStore.deleteScriptDraft).toHaveBeenCalledWith('draft-one'))
  }
})

it('确认框打开后新增桌面实例，确认时中止并提示重新确认', async () => {
  const initial = reactive<any>(desktop()) as Desktop
  const component = { id: 'cloud-one', name: '待删除组件', source, size: '2x2', status: 0, version: '1.0.0' }
  const view = await mount(initial, undefined, [component])
  await vi.waitFor(() => expect(view.nodes().some((el) => el.text === '待删除组件')).toBe(true))
  storeCard(view, '待删除组件').props.onClick()
  await nextTick()
  view.button('删除').props.onClick()
  await nextTick()
  const instance = (initial.navConfig[0].children as Record<string, any>[])[1]!
  instance.config.pluginId = 'cloud-one'
  await nextTick()
  view.button('确认删除').props.onClick()
  await nextTick()
  expect(view.nodes().some((el) => nodeText(el).includes('桌面上的组件实例已变化，请重新确认删除'))).toBe(true)
  expect(view.service.mock.calls.some(([, params]) => params.action === 'delete')).toBe(false)
  expect(view.change).not.toHaveBeenCalled()
})

it('已添加到桌面的云端组件删除失败时不移除桌面实例', async () => {
  const initial = desktop()
  const instance = (initial.navConfig[0].children as Record<string, any>[])[1]!
  instance.config = { ...instance.config, pluginId: 'cloud-one' }
  const component = { id: 'cloud-one', name: '待删除组件', source, size: '2x2', status: 0, version: '1.0.0' }
  const view = await mount(initial, undefined, [component])
  await vi.waitFor(() => expect(view.nodes().some((el) => el.text === '待删除组件')).toBe(true))
  view.service.mockImplementation(async (_name, params) => {
    if (params.action === 'delete') throw Error('删除失败，请稍后重试')
    return { list: [component], plugins: [] }
  })
  storeCard(view, '待删除组件').props.onClick()
  await nextTick()
  view.button('删除').props.onClick()
  await nextTick()
  expect(nodeText(view.nodes().find((el) => el.props.class === 'el-message-box')!)).toContain('已添加到桌面（共 1 个实例）')
  view.button('移除并删除').props.onClick()
  await vi.waitFor(() => expect(view.nodes().some((el) => nodeText(el).includes('删除失败，请稍后重试'))).toBe(true))
  expect(view.change).not.toHaveBeenCalled()
  expect(view.nodes().some((el) => el.text === '待删除组件')).toBe(true)
  expect(view.errors).toEqual([])
})

it('已提交审核的组件不展示删除入口，快捷删除只提示原因不弹确认框', async () => {
  const pending = {
    id: 'p-pending',
    name: '待审组件',
    description: '正在审核',
    category: '工具',
    author: '我',
    version: '1.0.0',
    size: '2x2',
    installs: 0,
    rating: 0,
    published: false,
    status: 2,
    openSource: true,
    updatedAt: '',
    source,
  }
  const view = await mount(desktop(), undefined, [pending])
  await vi.waitFor(() =>
    expect(view.nodes().some((el) => el.tag === 'article' && flattenNodes(el).some((child) => child.text === '待审组件'))).toBe(true),
  )
  const card = storeCard(view, '待审组件')
  card.props.onContextmenu({ clientX: 100, clientY: 80, preventDefault() {} })
  await nextTick()
  const menuLabels = () =>
    view
      .nodes()
      .filter((el) => el.tag === 'li' && String(el.props.class || '').includes('d-contextmenu-item'))
      .map((el) => (el.text + el.children.map((child) => child.text).join('')).trim())
  expect(menuLabels()).not.toContain('删除')
  // 详情底栏承接删除入口，待审核组件点击后只给出顶部提示，不进入二次确认。
  expect(cardButtonLabels(card)).not.toContain('删除')
  card.props.onClick()
  await nextTick()
  view.button('删除').props.onClick()
  await nextTick()
  // 错误提示复用项目统一的 Element 消息样式，顶部居中显示原因。
  expect(
    view
      .nodes()
      .some((el) => String(el.props.class || '').includes('el-message--error') && nodeText(el).includes('已提交审核的组件不能删除')),
  ).toBe(true)
  expect(view.nodes().some((el) => String(el.props.class || '').includes('el-message-box'))).toBe(false)
  expect(view.errors).toEqual([])
})

it('商城他人的组件右键只提供详情，没有编辑删除与审核操作', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const view = await mount(initial, undefined, [], {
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

/** 汇总按钮内文本节点，忽略没有文字的图标节点。 */
function nodeText(el: Node): string {
  return flattenNodes(el)
    .map((child) => child.text)
    .join('')
}

/** 审核场景只替换服务回执，按钮及状态切换使用真实页面逻辑。 */
function pendingPlugin() {
  return {
    id: 'p-pending-button',
    openSource: true,
    name: '待审核作品',
    description: '等待审核',
    category: '工具',
    author: '我',
    version: '1.0.0',
    size: '2x2',
    installs: 0,
    rating: 0,
    published: false,
    status: 2,
    updatedAt: '',
    source,
  }
}

async function confirmStorePublish(view: Awaited<ReturnType<typeof mount>>, label = '发布到商店') {
  await nextTick()
  const dialog = view.nodes().find((node) => node.props.class === 'el-message-box')
  expect(dialog, '发布前应说明锁定与审核规则').toBeTruthy()
  expect(nodeText(dialog!)).toContain('审核期间不能继续编辑')
  expect(nodeText(dialog!)).toContain('审核通过后上架')
  flattenNodes(dialog!)
    .find((node) => node.tag === 'button' && nodeText(node) === label)!
    .props.onClick()
  await nextTick()
}

it.each(['detail', 'editor', 'menu'])('提交审核发布统一确认且取消不提交：%s', async (surface) => {
  const label = surface === 'menu' ? '发布到商店' : '提交审核发布'
  const initial = desktop()
  const entry = (initial.navConfig[0].children as any[])[1]
  const view = await mount(initial, surface === 'editor' ? entry : undefined, [], undefined, surface === 'detail' ? entry : undefined)
  if (surface === 'menu') {
    await vi.waitFor(() => expect(view.nodes().some((node) => node.tag === 'article')).toBe(true))
    storeCard(view, '原名称').props.onContextmenu({ clientX: 10, clientY: 10, preventDefault() {} })
    await nextTick()
    view
      .nodes()
      .find((node) => node.tag === 'li' && nodeText(node) === label)!
      .props.onClick()
  } else {
    const publish = view.button(label)
    if (surface === 'detail') {
      expect(String(publish.props.class)).toContain('xtab-store-primary')
      expect(view.nodes().some((node) => node.tag === 'button' && nodeText(node) === '添加到桌面')).toBe(false)
      expect(view.button('复制为副本')).toBeTruthy()
    }
    if (surface === 'editor') expect(view.nodes().some((node) => node.tag === 'button' && nodeText(node) === '添加到桌面')).toBe(false)
    publish.props.onClick()
  }
  await nextTick()
  expect(view.service.mock.calls.some(([, params]) => params.action === 'publish')).toBe(false)
  const dialog = view.nodes().find((node) => node.props.class === 'el-message-box')
  expect(dialog).toBeTruthy()
  expect(flattenNodes(dialog!).some((node) => node.tag === 'button' && nodeText(node) === label)).toBe(true)
  view.button('取消').props.onClick()
  await nextTick()
  expect(view.nodes().some((node) => node.props.class === 'el-message-box')).toBe(false)
  expect(view.service.mock.calls.some(([, params]) => params.action === 'publish')).toBe(false)
  expect(view.change).not.toHaveBeenCalled()
})

it('提交审核发布失败保留编辑，重试仅确认一次且成功后锁定', async () => {
  const view = await mount(desktop(), (desktop().navConfig[0].children as any[])[1])
  let fail = true
  view.service.mockImplementation(async (_name, params) => {
    if (params.action === 'publish') {
      if (fail) throw Error('发布网络失败')
      return { plugin: pendingPlugin() } as any
    }
    return { list: [], plugins: [] }
  })
  const code = view.nodes().find((node) => node.props.id === 'xtab-script-code')!
  code.props.onInput({ target: { value: source + '\n// 编辑保留' } })
  view.button('提交审核发布').props.onClick()
  await confirmStorePublish(view, '提交审核发布')
  await vi.waitFor(() => expect(view.nodes().some((node) => nodeText(node).includes('发布网络失败'))).toBe(true))
  expect(code.props.readOnly).toBe(false)
  expect(code.props.value).toContain('// 编辑保留')
  fail = false
  view.button('提交审核发布').props.onClick()
  await confirmStorePublish(view, '提交审核发布')
  await vi.waitFor(() => expect(view.service.mock.calls.filter(([, params]) => params.action === 'publish')).toHaveLength(2))
  await vi.waitFor(() => expect(view.nodes().some((node) => nodeText(node).includes('已提交待审核'))).toBe(true))
  expect(code.props.readOnly).toBe(true)
  expect(view.nodes().some((node) => node.props.class === 'el-message-box')).toBe(false)
})

it.each(['editor', 'menu'])('提交审核期间显示居中 loading 且阻止误关：%s', async (surface) => {
  const initial = desktop()
  const entry = (initial.navConfig[0].children as any[])[1]
  const view = await mount(initial, surface === 'editor' ? entry : undefined)
  let finishPublish!: (value: any) => void,
    releaseLists!: () => void
  let holdLists = false
  const listsHeld = new Promise<void>((resolve) => (releaseLists = resolve))
  view.service.mockImplementation(async (_name: string, params: Record<string, unknown>) => {
    if (params.action === 'publish') return new Promise((resolve) => (finishPublish = resolve))
    if (params.action === 'save') return { plugin: { id: 'local-draft', version: '1', local: true, source: params.source } } as any
    if (holdLists && (params.action === 'list' || params.action === 'mine')) await listsHeld
    return { list: [], plugins: [] } as any
  })
  if (surface === 'menu') {
    await vi.waitFor(() => expect(view.nodes().some((node) => node.tag === 'article')).toBe(true))
    storeCard(view, '原名称').props.onContextmenu({ clientX: 10, clientY: 10, preventDefault() {} })
    await nextTick()
    view.nodes().find((node) => node.tag === 'li' && nodeText(node) === '发布到商店')!.props.onClick()
  } else {
    view.button('提交审核发布').props.onClick()
  }
  await confirmStorePublish(view, surface === 'menu' ? '发布到商店' : '提交审核发布')
  await vi.waitFor(() => expect(view.nodes().some((node) => node.props.class === 'xtab-submit-overlay')).toBe(true))
  const overlay = view.nodes().find((node) => node.props.class === 'xtab-submit-overlay')!
  expect(overlay.props.role).toBe('status')
  expect(flattenNodes(overlay).some((node) => node.props.class === 'xtab-spinner')).toBe(true)
  expect(nodeText(overlay)).toContain('正在提交审核，请勿关闭')

  // 关闭按钮、点击遮罩与 Esc 均不能中断正在进行的送审。
  view.nodes().find((node) => node.props['aria-label'] === '关闭组件编辑')!.props.onClick()
  const backdrop = view.nodes().find((node) => String(node.props.class || '').includes('xtab-editor-overlay'))!
  backdrop.props.onClick?.({ target: backdrop, currentTarget: backdrop })
  const esc = { key: 'Escape', preventDefault: vi.fn(), stopPropagation: vi.fn() }
  for (const listener of view.keydowns) listener(esc)
  expect(esc.preventDefault).toHaveBeenCalled()
  expect(esc.stopPropagation).toHaveBeenCalled()
  expect(view.close).not.toHaveBeenCalled()
  expect(view.nodes().some((node) => String(node.props.class || '').includes('xtab-library'))).toBe(true)
  expect(view.nodes().some((node) => node.props.class === 'xtab-submit-overlay')).toBe(true)

  await vi.waitFor(() => expect(finishPublish).toBeTypeOf('function'))
  holdLists = true
  finishPublish({ plugin: pendingPlugin() })
  // 提交成功后进入审核中只读，但不显示「审核中的版本不能继续编辑」提示，避免新组件首次送审被误认为报错。
  await vi.waitFor(() => expect(view.nodes().some((node) => node.props.class === 'xtab-submit-overlay')).toBe(true))
  expect(view.nodes().some((node) => String(node.props.class || '').includes('xtab-submit-reason'))).toBe(false)
  const overlayAfterPublish = view.nodes().find((node) => node.props.class === 'xtab-submit-overlay')!
  const stack = flattenNodes(overlayAfterPublish).find((node) => node.props.class === 'xtab-submit-stack')!
  expect(stack.children.map((child) => child.props.class || child.tag)).toEqual(['xtab-submit-card'])
  releaseLists()
  await vi.waitFor(() => expect(view.nodes().some((node) => node.props.class === 'xtab-submit-overlay')).toBe(false))
  expect(view.nodes().some((node) => node.props.class === 'xtab-locked-notice')).toBe(false)
  await vi.waitFor(() => expect(view.nodes().some((node) => node.tag === 'button' && nodeText(node) === '取消审核发布')).toBe(true))
  view.nodes().find((node) => node.props['aria-label'] === '关闭组件编辑')!.props.onClick()
  await nextTick()
  if (surface === 'menu') {
    // 从商城/我的组件进入编辑时，关闭编辑弹窗先回到下层商城，不直接关闭整个商城。
    expect(view.close).not.toHaveBeenCalled()
    expect(view.nodes().some((node) => String(node.props.class || '').includes('xtab-editor-overlay'))).toBe(false)
    expect(view.nodes().some((node) => String(node.props.class || '').includes('xtab-store-overlay'))).toBe(true)
    view.nodes().find((node) => node.props['aria-label'] === '关闭组件商城')!.props.onClick()
    await nextTick()
  }
  expect(view.close).toHaveBeenCalledTimes(1)
})

it('编辑页原版本审核中只读，显示取消审核发布且取消前不能修改或再次送审', async () => {
  const initial = desktop()
  const entry = (initial.navConfig[0].children as any[])[1]
  entry.config.pluginId = 'locked-original'
  const owned = { ...pendingPlugin(), id: 'locked-original', status: 2, published: false }
  const view = await mount(initial, entry, [owned])
  await vi.waitFor(() => expect(view.nodes().find((node) => node.props.id === 'xtab-script-code')).toBeTruthy())
  const code = view.nodes().find((node) => node.props.id === 'xtab-script-code')!
  expect(code.props.readOnly).toBe(true)
  code.props.onInput({ target: { value: '不应写入' } })
  expect(code.props.value).toContain('@name 原名称')
  expect(view.button('保存').props.disabled).toBe(true)
  expect(view.button('取消审核发布').props.disabled).toBe(false)
  expect(view.nodes().some((node) => node.tag === 'button' && nodeText(node) === '提交审核发布')).toBe(false)
})

it.each([1, 2, 3])('已发布作品不再显示副本草稿，审核中锁定，驳回后恢复编辑：状态 %s', async (status) => {
  const cloud = { ...pendingPlugin(), id: 'submitted-cloud', status, published: status === 1 }
  const draft = { ...cloud, id: 'local-submitted', pluginId: cloud.id, submitted: true, createdAt: 1, updatedAt: 2 }
  vi.spyOn(draftStore, 'listScriptDrafts').mockResolvedValue([draft])
  vi.spyOn(draftStore, 'readScriptDraft').mockResolvedValue(draft)
  const view = await mount(desktop(), undefined, [cloud, { ...draft, local: true, status: 0, published: false }])
  if (status === 2) {
    // 待审核时只显示云端待审卡片，同标识的脚本草稿与本机备份记录不再重复出现。
    await vi.waitFor(() => expect(view.nodes().some((node) => node.tag === 'article' && nodeText(node).includes('已提交待审核'))).toBe(true))
    const cards = view.nodes().filter((node) => node.tag === 'article').map(nodeText)
    expect(cards.filter((text) => text.includes('待审核作品'))).toHaveLength(1)
    expect(cards.some((text) => text.includes('副本'))).toBe(false)
    return
  }
  if (status === 1) {
    // 已发布作品展示云端卡片（已发布），已送审备份不再作为「副本」草稿卡片出现。
    await vi.waitFor(() => expect(view.nodes().some((node) => node.tag === 'article' && nodeText(node).includes('已发布'))).toBe(true))
    const cards = view.nodes().filter((node) => node.tag === 'article').map(nodeText)
    expect(cards.filter((text) => text.includes('待审核作品'))).toHaveLength(1)
    expect(cards.some((text) => text.includes('副本'))).toBe(false)
    const card = view.nodes().find((node) => node.tag === 'article' && nodeText(node).includes('已发布'))!
    card.props.onClick()
    await nextTick()
    view.button('编辑').props.onClick()
    await vi.waitFor(() => expect(view.nodes().find((node) => node.props.id === 'xtab-script-code')?.props.value).toContain('@name 原名称'))
    const code = view.nodes().find((node) => node.props.id === 'xtab-script-code')!
    expect(code.props.readOnly).toBe(false)
    expect(view.button('保存').props.disabled).toBe(false)
    // 已发布且未修改时提交按钮置灰，修改源码后才恢复可点击。
    expect(view.button('提交审核发布').props.disabled).toBe(true)
    code.props.onInput({ target: { value: source + '\n// 修改已发布内容' } })
    await nextTick()
    expect(view.button('提交审核发布').props.disabled).toBe(false)
    return
  }
  await vi.waitFor(() => expect(view.nodes().some((node) => node.tag === 'article' && nodeText(node).includes('审核被驳回'))).toBe(true))
  const card = view.nodes().find((node) => node.tag === 'article' && nodeText(node).includes('审核被驳回'))!
  card.props.onClick()
  await nextTick()
  view.button('编辑').props.onClick()
  await vi.waitFor(() => expect(view.nodes().find((node) => node.props.id === 'xtab-script-code')?.props.value).toContain('@name 原名称'))
  expect(view.nodes().find((node) => node.props.id === 'xtab-script-code')?.props.readOnly).toBe(false)
  expect(view.button('提交审核发布').props.disabled).toBe(false)
})

it('待审核云端组件不被已送审备份与同名本机记录当作可编辑工作副本', async () => {
  const initial = desktop()
  const entry = (initial.navConfig[0].children as any[])[1]
  entry.config.pluginId = 'submitted-cloud'
  const cloud = { ...pendingPlugin(), id: 'submitted-cloud', status: 2, published: false }
  const draft = { ...cloud, id: 'local-submitted', pluginId: cloud.id, submitted: true, createdAt: 1, updatedAt: 2 }
  vi.spyOn(draftStore, 'listScriptDrafts').mockResolvedValue([draft])
  const view = await mount(initial, entry, [cloud, { ...draft, submitted: undefined, local: true, status: 0, published: false }])
  await vi.waitFor(() => expect(view.nodes().find((node) => node.props.id === 'xtab-script-code')).toBeTruthy())
  expect(view.nodes().find((node) => node.props.id === 'xtab-script-code')?.props.readOnly).toBe(true)
})

it('作者已发布组件可直接编辑为草稿并再次发布审核，无需复制副本', async () => {
  const published = { ...pendingPlugin(), id: 'cloud-own', status: 1, published: true, version: '1.0.0' }
  const backup = {
    ...published,
    id: 'local-editor-cloud-own',
    pluginId: published.id,
    submitted: true,
    version: published.version,
    createdAt: 1,
    updatedAt: 2,
  }
  vi.spyOn(draftStore, 'listScriptDrafts').mockResolvedValue([backup])
  const saved = vi.spyOn(draftStore, 'saveScriptDraft')
  const view = await mount(desktop(), undefined, [published])
  await vi.waitFor(() => expect(view.nodes().some((node) => node.text === published.name)).toBe(true))
  storeCard(view, published.name).props.onClick()
  await nextTick()
  const footer = flattenNodes(view.nodes().find((el) => el.tag === 'footer')!)
  expect(footer.some((el) => el.tag === 'button' && nodeText(el) === '编辑')).toBe(true)
  expect(footer.some((el) => el.tag === 'button' && nodeText(el) === '复制为副本')).toBe(true)
  view.button('编辑').props.onClick()
  await vi.waitFor(() => expect(view.nodes().some((el) => el.tag === 'textarea')).toBe(true))
  const code = view.nodes().find((node) => node.props.id === 'xtab-script-code')!
  expect(code.props.readOnly).toBe(false)
  expect(view.nodes().some((el) => el.tag === 'p' && nodeText(el).includes('不能继续编辑'))).toBe(false)
  code.props.onInput({ target: { value: source + '\n// 直接修改已发布组件' } })
  view.button('保存').props.onClick()
  await vi.waitFor(() =>
    expect(saved).toHaveBeenCalledWith(
      expect.objectContaining({ id: backup.id, pluginId: published.id, submitted: false }),
    ),
  )
  expect(saved.mock.calls.at(-1)![0].source).toContain('// 直接修改已发布组件')
  view.service.mockImplementation(async (_name, params) =>
    params.action === 'publish'
      ? ({ plugin: { ...published, status: 2, published: false, version: '1.0.1', source: params.source } } as any)
      : { list: params.action === 'mine' ? [{ ...published, status: 2, published: false }] : [], plugins: [] },
  )
  await vi.waitFor(() => expect(view.button('提交审核发布').props.disabled).toBe(false))
  view.button('提交审核发布').props.onClick()
  await confirmStorePublish(view, '提交审核发布')
  await vi.waitFor(() => expect(view.nodes().some((node) => nodeText(node).includes('已提交待审核'))).toBe(true))
  expect(view.button('保存').props.disabled).toBe(true)
  expect(view.service.mock.calls.find(([, params]) => params.action === 'publish')![1].id).toBe(published.id)
  expect(view.errors).toEqual([])
})

it('详情内的本机草稿直接提交审核，不跳转编辑页', async () => {
  const introduction = '[{"type":"text","text":"详情内的说明"}]'
  const draft = {
    ...fixtureDraft,
    id: 'local-detail-direct',
    name: '详情直提组件',
    pluginId: '',
    introduction,
    updatedAt: 3,
  }
  vi.spyOn(draftStore, 'listScriptDrafts').mockResolvedValue([draft as any])
  vi.spyOn(draftStore, 'readScriptDraft').mockImplementation(async (id) => (id === draft.id ? (draft as any) : null))
  const saved = vi.spyOn(draftStore, 'saveScriptDraft').mockImplementation(async (value) => ({ ...value, createdAt: 1, updatedAt: 4 }) as any)
  const submitted = {
    ...pendingPlugin(),
    id: 'cloud-detail-direct',
    name: draft.name,
    version: '1.0.1',
    status: 2,
    published: false,
    source,
  }
  const view = await mount(desktop())
  await vi.waitFor(() => expect(storeCard(view, '详情直提组件')).toBeTruthy())
  view.service.mockImplementation(async (_name, params) =>
    params.action === 'publish'
      ? ({ plugin: submitted } as any)
      : { list: params.action === 'mine' ? [submitted] : [], plugins: [] },
  )
  storeCard(view, '详情直提组件').props.onClick()
  await nextTick()
  expect(view.nodes().some((node) => node.props.class === 'xtab-detail-page')).toBe(true)
  view.button('提交审核').props.onClick()
  await confirmStorePublish(view)
  await vi.waitFor(() => expect(view.nodes().some((node) => nodeText(node).includes('已提交待审核'))).toBe(true))
  const publications = view.service.mock.calls.filter(([, params]) => params.action === 'publish')
  expect(publications).toHaveLength(1)
  expect(publications[0]![1]).toMatchObject({
    name: draft.name,
    description: draft.description,
    introduction,
    category: '工具',
    size: '2x2',
    source,
    openSource: true,
  })
  expect(publications[0]![1].id).toBeUndefined()
  expect(publications[0]![1].packageFile).toBeInstanceOf(Blob)
  // 送审全程停留在详情弹窗，不打开编辑弹窗或源码输入框。
  expect(layerBy(view, 'xtab-detail-overlay')).toBeTruthy()
  expect(layerBy(view, 'xtab-editor-overlay')).toBeUndefined()
  expect(view.nodes().some((node) => node.props.id === 'xtab-script-code')).toBe(false)
  expect(saved).toHaveBeenLastCalledWith(
    expect.objectContaining({
      id: draft.id,
      pluginId: submitted.id,
      submitted: true,
      version: submitted.version,
      source,
      introduction,
      openSource: true,
    }),
    expect.objectContaining({ id: draft.id, source, submitted: false }),
  )
  await vi.waitFor(() => expect(view.nodes().some((node) => node.tag === 'button' && nodeText(node) === '取消审核')).toBe(true))
  expect(view.errors).toEqual([])
})

it.each(['detail', 'menu'])('本人未发布云端组件从 %s 确认后真实送审且只请求一次', async (surface) => {
  let owned = { ...pendingPlugin(), status: 0 }
  const view = await mount(desktop(), undefined, [owned])
  await vi.waitFor(() => expect(view.nodes().some((node) => node.text === owned.name)).toBe(true))
  const card = storeCard(view, owned.name)
  view.service.mockImplementation(async (_name, params) => {
    if (params.action === 'publish') {
      owned = { ...owned, status: 2 }
      return { plugin: owned }
    }
    return { list: params.action === 'mine' ? [owned] : [], plugins: [] }
  })
  if (surface === 'detail') {
    card.props.onClick()
    await nextTick()
    view.button('提交审核').props.onClick()
  } else {
    card.props.onContextmenu({ clientX: 10, clientY: 10, preventDefault() {} })
    await nextTick()
    view
      .nodes()
      .find((node) => node.tag === 'li' && nodeText(node) === '发布到商店')!
      .props.onClick()
  }
  await confirmStorePublish(view)
  await vi.waitFor(() => expect(view.nodes().some((node) => nodeText(node).includes('已提交待审核'))).toBe(true))
  const publications = view.service.mock.calls.filter(([, params]) => params.action === 'publish')
  expect(publications).toHaveLength(1)
  expect(publications[0]![1]).toMatchObject({ id: owned.id, source })
  expect(view.nodes().some((node) => node.props.class === 'el-message-box')).toBe(false)
  expect(view.change).not.toHaveBeenCalled()
  if (surface === 'detail') expect(view.button('取消审核').props.disabled).toBe(false)
})

it.each(['detail', 'editor'])('待审核组件在 %s 显示取消审核发布入口，回执同步状态且不重复提交', async (surface) => {
  const owned = [pendingPlugin()]
  const cancelLabel = surface === 'editor' ? '取消审核发布' : '取消审核'
  const view = await mount(desktop(), undefined, owned)
  await vi.waitFor(() => expect(view.nodes().some((el) => el.text === '待审核作品')).toBe(true))
  const card = storeCard(view, '待审核作品')
  expect(flattenNodes(card).some((el) => el.tag === 'button' && nodeText(el) === cancelLabel)).toBe(false)
  card.props.onClick()
  await nextTick()
  if (surface === 'editor') view.button('编辑').props.onClick()
  await nextTick()
  await vi.waitFor(() => expect(view.nodes().some((el) => el.tag === 'button' && nodeText(el) === cancelLabel)).toBe(true))
  if (surface === 'editor')
    expect(view.nodes().some((el) => el.tag === 'button' && nodeText(el) === '提交审核发布')).toBe(false)
  const cancel = view.button(cancelLabel)
  let resolveCancel!: (value: any) => void
  view.service.mockImplementation(async (_name, params) => {
    if (params.action === 'cancelAudit')
      return new Promise((resolve) => {
        resolveCancel = resolve
      })
    return { list: params.action === 'mine' ? owned : [], plugins: [] }
  })
  const event = { stopPropagation: vi.fn() }
  cancel.props.onClick(event)
  cancel.props.onClick(event)
  await nextTick()
  await vi.waitFor(() => expect(view.service.mock.calls.filter(([, p]) => p.action === 'cancelAudit')).toHaveLength(1))
  expect(view.button(cancelLabel).props.disabled).toBe(true)
  owned[0] = { ...owned[0], status: 0 }
  resolveCancel({ plugin: owned[0] })
  await vi.waitFor(() => expect(view.nodes().some((el) => el.tag === 'button' && nodeText(el) === cancelLabel)).toBe(false))
  expect(view.nodes().some((el) => nodeText(el).includes('草稿'))).toBe(true)
  if (surface === 'editor') expect(view.button('提交审核发布')).toBeTruthy()
  expect(view.change).not.toHaveBeenCalled()
  expect(view.errors).toEqual([])
})

it('取消审核失败保留待审核状态与重试按钮', async () => {
  const view = await mount(desktop(), undefined, [pendingPlugin()])
  await vi.waitFor(() => expect(view.nodes().some((el) => el.text === '待审核作品')).toBe(true))
  storeCard(view, '待审核作品').props.onClick()
  await nextTick()
  view.service.mockImplementation(async (_name, params) => {
    if (params.action === 'cancelAudit') throw Error('取消审核失败，请检查网络后重试')
    return { list: [], plugins: [] }
  })
  view.button('取消审核').props.onClick({ stopPropagation() {} })
  await vi.waitFor(() => expect(view.nodes().some((el) => nodeText(el).includes('取消审核失败，请检查网络后重试'))).toBe(true))
  expect(view.button('取消审核').props.disabled).toBe(false)
  expect(view.nodes().some((el) => nodeText(el).includes('已提交待审核'))).toBe(true)
  expect(view.change).not.toHaveBeenCalled()
})

it('取消审核保留既有独立工作副本，不用待审源码覆盖新编辑', async () => {
  const pending = pendingPlugin()
  const working = {
    ...pending,
    id: 'local-editor-' + pending.id,
    pluginId: pending.id,
    source: source + '\n// 新编辑',
    createdAt: 1,
    updatedAt: 2,
  }
  vi.spyOn(draftStore, 'listScriptDrafts').mockResolvedValue([working])
  const save = vi.spyOn(draftStore, 'saveScriptDraft')
  const remove = vi.spyOn(draftStore, 'deleteScriptDraft')
  const view = await mount(desktop(), undefined, [pending])
  await vi.waitFor(() => expect(view.nodes().some((node) => node.text === pending.name)).toBe(true))
  storeCard(view, pending.name).props.onClick()
  await nextTick()
  view.service.mockImplementation(async (_name, params) =>
    params.action === 'cancelAudit' ? ({ id: pending.id, removed: true } as any) : { list: [], plugins: [] },
  )
  view.button('取消审核').props.onClick({ stopPropagation() {} })
  await vi.waitFor(() => expect(save.mock.calls.some(([record]) => record.pluginId === '')).toBe(true))
  expect(save.mock.calls.some(([record]) => record.id === working.id)).toBe(false)
  expect(remove).not.toHaveBeenCalledWith(working.id)
})

it.each([0, 1, 3])('状态 %s 的本人组件不显示取消审核按钮', async (status) => {
  const view = await mount(desktop(), undefined, [{ ...pendingPlugin(), status, published: status === 1 }])
  await vi.waitFor(() => expect(view.nodes().some((el) => el.text === '待审核作品')).toBe(true))
  expect(view.nodes().some((el) => el.tag === 'button' && nodeText(el) === '取消审核')).toBe(false)
})

it('详情页顶栏右侧图标区为已发布组件提供分享入口，本地草稿不显示', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const published = {
    id: 'publishedOne',
    name: '已发布组件',
    description: '',
    category: '工具',
    size: '1x1',
    version: '2.1.0',
    published: true,
    status: 1,
    source,
  }
  const view = await mount(initial, undefined, [], { list: [published] })
  await vi.waitFor(() => expect(view.nodes().some((el) => el.props.class === 'xtab-store-state')).toBe(false))
  storeCard(view, '已发布组件').props.onClick()
  await nextTick()
  const actions = view.nodes().find((el) => el.props.class === 'xtab-store-actions')!
  const shareButton = flattenNodes(actions).find(
    (el) => el.tag === 'button' && String(el.props.class).includes('xtab-store-share'),
  )!
  expect(shareButton.props.title).toBe('分享')
  expect(shareButton.props['aria-label']).toBe('分享组件')
  expect(flattenNodes(shareButton).some((el) => el.tag === 'svg' && el.innerHTML.includes('<circle'))).toBe(true)
  shareButton.props.onClick()
  expect(view.share).toHaveBeenCalledExactlyOnceWith({ pluginId: 'publishedOne', name: '已发布组件', version: '2.1.0' })
  // 顶栏顺序为 分享、最大化、关闭，分享位于右侧图标区最前。
  const buttons = flattenNodes(actions).filter((el) => el.tag === 'button')
  expect(buttons.map((el) => el.props.title)).toEqual(['分享', '最大化', '关闭'])
  expect(view.errors).toEqual([])
  view.unmount()

  // 桌面组件「属性」进入同一详情页，已发布实例可分享，名称与版本取自当前实例。
  const desktopPublished = desktop()
  const publishedEntry = structuredClone((desktopPublished.navConfig[0].children as Record<string, any>[])[1])
  publishedEntry.name = '已发布组件'
  publishedEntry.config = { ...publishedEntry.config, pluginId: 'publishedOne', pluginVersion: '2.1.0' }
  ;(desktopPublished.navConfig[0].children as Record<string, any>[])[1] = publishedEntry
  const publishedView = await mount(desktopPublished, undefined, [], undefined, publishedEntry)
  await nextTick()
  const publishedActions = publishedView.nodes().find((el) => el.props.class === 'xtab-store-actions')!
  const publishedShare = flattenNodes(publishedActions).find(
    (el) => el.tag === 'button' && String(el.props.class).includes('xtab-store-share'),
  )!
  publishedShare.props.onClick()
  expect(publishedView.share).toHaveBeenCalledExactlyOnceWith({
    pluginId: 'publishedOne',
    name: '已发布组件',
    version: '2.1.0',
  })
  expect(publishedView.errors).toEqual([])
  publishedView.unmount()

  const localDesktop = desktop()
  const localEntry = structuredClone((localDesktop.navConfig[0].children as Record<string, any>[])[1])
  localEntry.name = '本机草稿组件'
  localEntry.config = { scriptUid: 'local-only-1', scriptEnabled: true }
  ;(localDesktop.navConfig[0].children as Record<string, any>[])[1] = localEntry
  const localView = await mount(localDesktop, undefined, [], undefined, localEntry)
  await nextTick()
  const localActions = localView.nodes().find((el) => el.props.class === 'xtab-store-actions')!
  expect(flattenNodes(localActions).some((el) => String(el.props.class).includes('xtab-store-share'))).toBe(false)
  expect(flattenNodes(localActions).filter((el) => el.tag === 'button').map((el) => el.props.title)).toEqual(['最大化', '关闭'])
  // 仅分享导入副本与未关联商城的本机组件同样不显示分享。
  const imported = structuredClone(localEntry)
  imported.config = { scriptUid: 'shared-1', scriptEnabled: true, pluginId: 'publishedOne', scriptShared: true }
  ;(localDesktop.navConfig[0].children as Record<string, any>[])[1] = imported
  const importView = await mount(localDesktop, undefined, [], undefined, imported)
  await nextTick()
  const importActions = importView.nodes().find((el) => el.props.class === 'xtab-store-actions')!
  expect(flattenNodes(importActions).some((el) => String(el.props.class).includes('xtab-store-share'))).toBe(false)
  expect(localView.errors).toEqual([])
  expect(importView.errors).toEqual([])
})

it('桌面组件属性复用详情页：开源组件显示编辑并可进入代码编辑器', async () => {
  const initial = desktop()
  const entry = structuredClone((initial.navConfig[0].children as Record<string, any>[])[1])
  entry.config.pluginOpenSource = true
  ;(initial.navConfig[0].children as Record<string, any>[])[1] = entry
  const view = await mount(initial, undefined, [], undefined, entry)
  await nextTick()
  expect(view.nodes().some((el) => el.props.class === 'xtab-code-text' && el.text.includes('@name 原名称'))).toBe(true)
  expect(view.nodes().some((el) => el.tag === 'button' && nodeText(el) === '编辑')).toBe(true)
  view.button('编辑').props.onClick()
  await vi.waitFor(() => expect(view.nodes().some((el) => el.tag === 'textarea' && el.props.value.includes('@name 原名称'))).toBe(true))
  expect(view.errors).toEqual([])
})

/** 构造桌面属性入口：指定组件实例与插件绑定标识。 */
function propertyEntry(pluginId: string, name = '云枢副本') {
  const initial = desktop()
  const entry = structuredClone((initial.navConfig[0].children as Record<string, any>[])[1])
  entry.name = name
  entry.config = { scriptUid: pluginId, pluginId, scriptEnabled: true, pluginOpenSource: true }
  ;(initial.navConfig[0].children as Record<string, any>[])[1] = entry
  return { initial, entry }
}

it('桌面组件属性把添加到桌面改为提交审核发布，提交后切换取消审核发布并可撤回', async () => {
  const { initial, entry } = propertyEntry('local-yunshu')
  const localDraft = { ...pendingPlugin(), id: 'local-yunshu', name: '云枢副本', status: 0, published: false, local: true }
  const view = await mount(initial, undefined, [localDraft], undefined, entry)
  await vi.waitFor(() => expect(view.nodes().some((el) => el.props.class === 'xtab-code-text' && el.text.includes('@name 原名称'))).toBe(true))
  expect(view.nodes().some((el) => el.tag === 'button' && nodeText(el) === '提交审核发布')).toBe(true)
  expect(view.nodes().some((el) => el.tag === 'button' && ['添加到桌面', '取消审核', '取消审核发布'].includes(nodeText(el)))).toBe(false)
  expect(view.button('提交审核发布').props.disabled).toBe(false)

  const submitted = { ...pendingPlugin(), id: 'cloud-yunshu', name: '云枢副本', status: 2, published: false }
  view.service.mockImplementation(async (_name, params) => {
    if (params.action === 'publish') return { plugin: submitted } as any
    if (params.action === 'cancelAudit') return { plugin: { ...submitted, status: 0, published: false } } as any
    return { list: params.action === 'mine' ? [submitted] : [], plugins: [] }
  })
  view.button('提交审核发布').props.onClick()
  await nextTick()
  const dialog = view.nodes().find((node) => node.props.class === 'el-message-box')!
  expect(nodeText(dialog)).toContain('审核期间不能继续编辑')
  flattenNodes(dialog)
    .find((node) => node.tag === 'button' && nodeText(node) === '提交审核发布')!
    .props.onClick()
  await vi.waitFor(() => expect(view.nodes().some((el) => el.tag === 'button' && nodeText(el) === '取消审核发布')).toBe(true))
  expect(view.nodes().some((el) => el.tag === 'button' && nodeText(el) === '提交审核发布')).toBe(false)
  expect(view.button('取消审核发布').props.disabled).toBe(false)

  view.button('取消审核发布').props.onClick({ stopPropagation() {} })
  await vi.waitFor(() => expect(view.nodes().some((el) => el.tag === 'button' && nodeText(el) === '提交审核发布')).toBe(true))
  expect(view.button('提交审核发布').props.disabled).toBe(false)
  expect(view.nodes().some((el) => el.tag === 'button' && nodeText(el) === '取消审核发布')).toBe(false)
  expect(view.errors).toEqual([])
})

it('桌面组件属性已发布且无未提交改动时提交审核发布置灰，出现本机工作副本后恢复可点', async () => {
  const published = { ...pendingPlugin(), id: 'cloud-published', name: '已发布作品', status: 1, published: true }
  const first = propertyEntry('cloud-published', '已发布作品')
  const clean = await mount(first.initial, undefined, [published], undefined, first.entry)
  await vi.waitFor(() => expect(clean.nodes().some((el) => el.tag === 'button' && nodeText(el) === '提交审核发布')).toBe(true))
  expect(clean.button('提交审核发布').props.disabled).toBe(true)
  expect(clean.nodes().some((el) => el.tag === 'button' && ['添加到桌面', '取消审核'].includes(nodeText(el)))).toBe(false)
  clean.unmount()

  vi.spyOn(draftStore, 'listScriptDrafts').mockResolvedValue([
    {
      ...published,
      id: 'local-editor-cloud-published',
      pluginId: published.id,
      submitted: false,
      source: source + '\n// 本机改动',
      createdAt: 1,
      updatedAt: 2,
    } as any,
  ])
  const second = propertyEntry('cloud-published', '已发布作品')
  const modified = await mount(second.initial, undefined, [published], undefined, second.entry)
  await vi.waitFor(() =>
    expect(
      modified.nodes().some((el) => el.tag === 'button' && nodeText(el) === '提交审核发布' && el.props.disabled === false),
    ).toBe(true),
  )
  expect(modified.errors).toEqual([])
})

it('桌面组件属性已发布且有本机改动时提交工作副本送审并切换为取消审核发布', async () => {
  const published = { ...pendingPlugin(), id: 'cloud-modified', name: '已发布改动', status: 1, published: true }
  const working = {
    ...published,
    id: 'local-editor-cloud-modified',
    pluginId: published.id,
    submitted: false,
    source: source + '\n// 本机改动',
    createdAt: 1,
    updatedAt: 2,
  }
  vi.spyOn(draftStore, 'listScriptDrafts').mockResolvedValue([working as any])
  vi.spyOn(draftStore, 'readScriptDraft').mockImplementation(async (id) => (id === working.id ? (working as any) : null))
  const saved = vi.spyOn(draftStore, 'saveScriptDraft')
  const { initial, entry } = propertyEntry('cloud-modified', '已发布改动')
  const view = await mount(initial, undefined, [published], undefined, entry)
  await vi.waitFor(() =>
    expect(
      view.nodes().some((el) => el.tag === 'button' && nodeText(el) === '提交审核发布' && el.props.disabled === false),
    ).toBe(true),
  )
  view.service.mockImplementation(async (_name, params) => {
    if (params.action === 'publish')
      return { plugin: { ...published, status: 2, published: false, source: params.source } } as any
    return { list: params.action === 'mine' ? [published] : [], plugins: [] }
  })
  view.button('提交审核发布').props.onClick()
  await nextTick()
  const dialog = view.nodes().find((node) => node.props.class === 'el-message-box')!
  flattenNodes(dialog)
    .find((node) => node.tag === 'button' && nodeText(node) === '提交审核发布')!
    .props.onClick()
  await vi.waitFor(() => expect(view.service.mock.calls.some(([, params]) => params.action === 'publish')).toBe(true))
  const request = view.service.mock.calls.find(([, params]) => params.action === 'publish')![1]
  expect(request.source).toContain('// 本机改动')
  expect(request.id).toBe('cloud-modified')
  await vi.waitFor(() => expect(view.nodes().some((el) => el.tag === 'button' && nodeText(el) === '取消审核发布')).toBe(true))
  expect(saved).toHaveBeenCalled()
  expect(view.errors).toEqual([])
})

it('详情底栏的闭源组件均不显示编辑或复制，包括作者和本地脚本', async () => {
  const closed = desktop()
  const entry = structuredClone((closed.navConfig[0].children as Record<string, any>[])[1])
  entry.config = { ...entry.config, pluginOpenSource: false, pluginId: 'closedMarket123', scriptShared: true }
  ;(closed.navConfig[0].children as Record<string, any>[])[1] = entry
  const closedView = await mount(closed, undefined, [], undefined, entry)
  await nextTick()
  expect(closedView.nodes().some((el) => el.text === '作者未开放源码')).toBe(true)
  expect(closedView.nodes().some((el) => el.tag === 'button' && nodeText(el) === '编辑')).toBe(false)
  expect(closedView.errors).toEqual([])

  const ownedDesktop = desktop()
  const ownedEntry = structuredClone((ownedDesktop.navConfig[0].children as Record<string, any>[])[1])
  ownedEntry.config = { ...ownedEntry.config, pluginOpenSource: false, pluginId: 'ownedClosed123' }
  ;(ownedDesktop.navConfig[0].children as Record<string, any>[])[1] = ownedEntry
  const authorView = await mount(
    ownedDesktop,
    undefined,
    [{ id: 'ownedClosed123', name: ownedEntry.name, source, openSource: false, published: true }],
    undefined,
    ownedEntry,
  )
  await nextTick()
  expect(authorView.nodes().some((el) => el.tag === 'button' && ['编辑', '复制为副本'].includes(nodeText(el)))).toBe(false)
  expect(authorView.errors).toEqual([])

  const localDesktop = desktop()
  const localEntry = structuredClone((localDesktop.navConfig[0].children as Record<string, any>[])[1])
  localEntry.config = { ...localEntry.config, pluginOpenSource: false }
  delete localEntry.config.pluginId
  ;(localDesktop.navConfig[0].children as Record<string, any>[])[1] = localEntry
  const localView = await mount(localDesktop, undefined, [], undefined, localEntry)
  await nextTick()
  expect(localView.nodes().some((el) => el.tag === 'button' && ['编辑', '复制为副本'].includes(nodeText(el)))).toBe(false)
  expect(localView.errors).toEqual([])
})

it('桌面组件属性打开旧内置组件详情，不显示脚本编辑', async () => {
  const initial = desktop()
  const legacy = {
    id: 'legacy-weather',
    type: 'component',
    component: 'xtabBuiltin',
    name: '天气',
    size: '2x4',
    config: { builtinTemplate: 'weather' },
  }
  initial.navConfig[0].children = [legacy]
  const view = await mount(initial, undefined, [], undefined, structuredClone(legacy))
  await nextTick()
  expect(view.nodes().some((el) => el.tag === 'div' && el.props.class === 'xtab-detail-page')).toBe(true)
  expect(view.nodes().some((el) => el.tag === 'button' && nodeText(el) === '编辑')).toBe(false)
  expect(view.errors).toEqual([])
})

it('编辑脚本时提供资源弹窗入口，资源列表只描述本机缓存', async () => {
  const initial = desktop()
  const entry = structuredClone((initial.navConfig[0].children as Record<string, any>[])[1])
  entry.config.pluginOpenSource = true
  ;(initial.navConfig[0].children as Record<string, any>[])[1] = entry
  const view = await mount(initial, undefined, [], undefined, entry)
  await vi.waitFor(() => expect(view.nodes().some((el) => el.tag === 'button' && nodeText(el) === '编辑')).toBe(true))
  view.button('编辑').props.onClick()
  await vi.waitFor(() => expect(view.nodes().some((el) => el.tag === 'textarea' && el.props.value.includes('@name 原名称'))).toBe(true))
  const entryButton = view.button('资源文件')
  expect(entryButton.props.type).toBe('button')
  entryButton.props.onClick()
  await nextTick()
  expect(view.nodes().some((el) => el.props.class === 'xtab-resource-dialog')).toBe(true)
  expect(view.nodes().some((el) => el.text === '暂无资源，点击「上传资源」选择文件')).toBe(true)
  expect(view.errors).toEqual([])
})

it('详情将状态和资料放入首卡、作者置底，作者说明本机保存后随审核发送', async () => {
  const initial = desktop()
  const entry = structuredClone((initial.navConfig[0].children as Record<string, any>[])[1]) as Record<string, any>
  const view = await mount(initial, undefined, [], undefined, entry)
  await nextTick()
  const hero = view.nodes().find((node) => node.props.class === 'xtab-detail-hero')!
  const introduction = flattenNodes(hero).find((node) => node.props.class === 'xtab-introduction-content')!
  expect(introduction).toBeTruthy()
  expect(flattenNodes(hero).some((node) => node.tag === 'h3' && nodeText(node) === '介绍')).toBe(false)
  expect(hero.children[0]!.children.some((node) => node.tag === 'p')).toBe(false)
  expect(nodeText(hero)).toContain('版本')
  const heading = flattenNodes(hero).find((node) => node.tag === 'h2')!
  expect(nodeText(heading)).toContain('草稿')
  const footer = view.nodes().find((node) => node.tag === 'footer')!
  expect(nodeText(footer)).not.toContain('独立沙箱')
  expect(flattenNodes(footer).some((node) => node.props.class === 'xtab-detail-meta')).toBe(true)
  view.button('编辑说明').props.onClick()
  await nextTick()
  const input = view.nodes().find((node) => node.props['aria-label'] === '说明文字')!
  input.props.onInput({
    target: {
      childNodes: [
        { nodeType: 1, tagName: 'STRONG', style: {}, childNodes: [{ nodeType: 3, textContent: '第一段说明' }] },
        { nodeType: 3, textContent: '\n第二行文字' },
      ],
    },
  })
  view.button('保存说明').props.onClick()
  await vi.waitFor(() => expect(view.nodes().some((node) => node.tag === 'p' && nodeText(node) === '第一段说明\n第二行文字')).toBe(true))
  expect(view.service.mock.calls.some(([, params]) => params.action === 'publish' || params.action === 'save')).toBe(false)
  view.service.mockImplementation(async (_name, params) =>
    params.action === 'publish'
      ? ({ plugin: { ...params, id: 'p-cloud', version: '1.0.0', status: 2 } } as any)
      : { list: [], plugins: [] },
  )
  view.button('提交审核发布').props.onClick()
  await confirmStorePublish(view, '提交审核发布')
  await vi.waitFor(() => expect(view.service.mock.calls.some(([, params]) => params.action === 'publish')).toBe(true))
  const request = view.service.mock.calls.find(([, params]) => params.action === 'publish')![1]
  expect(JSON.parse(request.introduction as string)).toEqual([
    { type: 'text', text: '第一段说明\n第二行文字', runs: [{ text: '第一段说明', bold: true }, { text: '\n第二行文字' }] },
  ])
  expect(request.id).toBeUndefined()
  expect(view.errors).toEqual([])
})

it('他人开源组件可以看图文但不能编辑说明', async () => {
  const initial = desktop()
  const entry = structuredClone((initial.navConfig[0].children as Record<string, any>[])[1]) as Record<string, any>
  entry.config.pluginId = 'other-author'
  entry.config.scriptShared = true
  const view = await mount(initial, undefined, [], undefined, entry)
  await nextTick()
  expect(view.nodes().some((node) => node.tag === 'button' && nodeText(node) === '编辑说明')).toBe(false)
  expect(view.errors).toEqual([])
})

it('说明保存保留同一组件较新的源码草稿，直接审核也保存正在编辑的说明', async () => {
  const initial = desktop()
  const entry = structuredClone((initial.navConfig[0].children as Record<string, any>[])[1])
  const previous = {
    id: 'test-script',
    name: '原名称',
    description: '保留私有数据',
    source: source + '\n// 最新本机代码',
    category: '开发',
    size: '2x2',
    version: '1.2.0',
    openSource: true,
    pluginId: '',
    createdAt: 1,
    updatedAt: 2,
    introduction: JSON.stringify([{ type: 'text', text: '本机说明' }]),
  }
  vi.spyOn(draftStore, 'readScriptDraft').mockImplementation(async (id) => (id === previous.id ? previous : null))
  const save = vi.spyOn(draftStore, 'saveScriptDraft').mockImplementation(async (draft) => Object.assign(previous, draft, { updatedAt: 3 }))
  const view = await mount(initial, undefined, [], undefined, entry)
  await vi.waitFor(() => expect(view.nodes().some((node) => node.tag === 'p' && node.text === '本机说明')).toBe(true))
  view.service.mockImplementation(async (_name, params) =>
    params.action === 'publish' ? ({ plugin: { ...params, id: 'p-cloud', status: 2 } } as any) : { list: [], plugins: [] },
  )
  view.button('编辑说明').props.onClick()
  await nextTick()
  view
    .nodes()
    .find((node) => node.props['aria-label'] === '说明文字')!
    .props.onInput({ target: { childNodes: [{ nodeType: 3, textContent: '未手动保存的新说明' }] } })
  view.button('提交审核发布').props.onClick()
  await confirmStorePublish(view, '提交审核发布')
  await vi.waitFor(() => expect(view.service.mock.calls.some(([, params]) => params.action === 'publish')).toBe(true))
  expect(save.mock.calls[0]![0]).toMatchObject({ source: previous.source, version: '1.2.0', category: '开发' })
  const request = view.service.mock.calls.find(([, params]) => params.action === 'publish')![1]
  expect(request.source).toContain('// 最新本机代码')
  expect(JSON.parse(request.introduction as string)).toEqual([{ type: 'text', text: '未手动保存的新说明' }])
  expect(request.id).toBeUndefined()
  expect(view.errors).toEqual([])
})

it('未编辑说明的纯本机桌面详情直接审核不发送虚拟组件 ID', async () => {
  const initial = desktop()
  const entry = structuredClone((initial.navConfig[0].children as Record<string, any>[])[1])
  const view = await mount(initial, undefined, [], undefined, entry)
  view.service.mockImplementation(async (_name, params) =>
    params.action === 'publish' ? ({ plugin: { ...params, id: 'p-cloud', status: 2 } } as any) : { list: [], plugins: [] },
  )
  view.button('提交审核发布').props.onClick()
  await confirmStorePublish(view, '提交审核发布')
  await vi.waitFor(() => expect(view.service.mock.calls.some(([, params]) => params.action === 'publish')).toBe(true))
  expect(view.service.mock.calls.find(([, params]) => params.action === 'publish')![1].id).toBeUndefined()
  expect(view.errors).toEqual([])
})

it('刷新后直接编辑桌面组件时审核恢复未加载列表中的本机说明', async () => {
  const initial = desktop()
  const entry = structuredClone((initial.navConfig[0].children as Record<string, any>[])[1])
  const introduction = JSON.stringify([{ type: 'text', text: '重开后保留的说明' }])
  vi.spyOn(draftStore, 'readScriptDraft').mockResolvedValue({
    id: 'test-script',
    name: entry.name,
    description: '保留私有数据',
    source,
    category: '工具',
    size: '2x2',
    version: '1.0.0',
    openSource: true,
    pluginId: '',
    createdAt: 1,
    updatedAt: 2,
    introduction,
  })
  const view = await mount(initial, entry)
  view.service.mockImplementation(async (_name, params) =>
    params.action === 'publish' ? ({ plugin: { ...params, id: 'p-cloud', status: 2 } } as any) : { list: [], plugins: [] },
  )
  view.button('提交审核发布').props.onClick()
  await confirmStorePublish(view, '提交审核发布')
  await vi.waitFor(() => expect(view.service.mock.calls.some(([, params]) => params.action === 'publish')).toBe(true))
  expect(view.service.mock.calls.find(([, params]) => params.action === 'publish')![1].introduction).toBe(introduction)
  expect(view.errors).toEqual([])
})

it('已安装未发布云端作品将旧说明迁入独立本机草稿并保留较新的源码', async () => {
  const initial = desktop()
  const entry = structuredClone((initial.navConfig[0].children as Record<string, any>[])[1])
  entry.config.pluginId = 'cloud-p'
  entry.config.scriptUid = 'instance-u'
  const previous = {
    id: 'cloud-p',
    name: entry.name,
    description: '保留私有数据',
    source: source + '\n// 本机新版',
    category: '工具',
    size: '2x2',
    version: '1.1.0',
    openSource: true,
    pluginId: 'cloud-p',
    createdAt: 1,
    updatedAt: 2,
    introduction: JSON.stringify([{ type: 'text', text: '本机新说明' }]),
  }
  vi.spyOn(draftStore, 'readScriptDraft').mockImplementation(async (id) => (id === 'cloud-p' ? previous : null))
  const save = vi.spyOn(draftStore, 'saveScriptDraft').mockImplementation(async (draft) => Object.assign(previous, draft, { updatedAt: 3 }))
  const view = await mount(initial, undefined, [{ ...previous, introduction: '[]', status: 0, published: false }], undefined, entry)
  await vi.waitFor(() => expect(view.nodes().some((node) => node.tag === 'p' && node.text === '本机新说明')).toBe(true))
  view.button('编辑说明').props.onClick()
  await nextTick()
  view
    .nodes()
    .find((node) => node.props['aria-label'] === '说明文字')!
    .props.onInput({ target: { childNodes: [{ nodeType: 3, textContent: '再改说明' }] } })
  view.button('保存说明').props.onClick()
  await vi.waitFor(() => expect(save).toHaveBeenCalled())
  expect(save.mock.calls[0]![0]).toMatchObject({
    id: 'local-editor-cloud-p',
    pluginId: 'cloud-p',
    source: previous.source,
    introduction: JSON.stringify([{ type: 'text', text: '再改说明' }]),
  })
  expect(view.errors).toEqual([])
})

it('编辑器已读取旧云端说明时提交仍以本机图文草稿为准', async () => {
  const initial = desktop()
  const cloud = {
    id: 'cloud-p',
    name: '云端作品',
    description: '保留私有数据',
    source,
    category: '工具',
    size: '2x2',
    version: '1.0.0',
    openSource: true,
    status: 1,
    published: true,
    introduction: '[]',
  }
  const introduction = JSON.stringify([{ type: 'text', text: '尚未提交的新说明' }])
  vi.spyOn(draftStore, 'readScriptDraft').mockResolvedValue({ ...cloud, introduction, pluginId: 'cloud-p', createdAt: 1, updatedAt: 2 })
  const view = await mount(initial, undefined, [cloud])
  await vi.waitFor(() => expect(view.nodes().some((node) => node.text === '云端作品')).toBe(true))
  vi.spyOn(draftStore, 'listScriptDrafts').mockResolvedValue([
    { ...cloud, id: 'local-editor-cloud-p', pluginId: cloud.id, introduction, createdAt: 1, updatedAt: 2 },
  ])
  storeCard(view, '云端作品').props.onClick()
  await nextTick()
  view.button('编辑').props.onClick()
  await nextTick()
  await vi.waitFor(() => expect(view.nodes().some((el) => el.tag === 'button' && nodeText(el) === '提交审核发布')).toBe(true))
  view.service.mockImplementation(async (_name, params) =>
    params.action === 'publish' ? ({ plugin: { ...params, id: 'cloud-p', status: 2 } } as any) : { list: [cloud], plugins: [] },
  )
  view.button('提交审核发布').props.onClick()
  await confirmStorePublish(view, '提交审核发布')
  await vi.waitFor(() => expect(view.service.mock.calls.some(([, params]) => params.action === 'publish')).toBe(true))
  expect(view.service.mock.calls.find(([, params]) => params.action === 'publish')![1].introduction).toBe(introduction)
  expect(view.errors).toEqual([])
})

it('含说明包提交失败后重开本机草稿，重试仍一次发送完整包', async () => {
  const initial = desktop()
  const entry = structuredClone((initial.navConfig[0].children as Record<string, any>[])[1])
  let draft: any = {
    id: 'test-script',
    pluginId: '',
    name: '原名称',
    description: '保留私有数据',
    source,
    category: '工具',
    size: '2x2',
    version: '1.0.0',
    openSource: true,
    introduction: '[{"type":"text","text":"待上传的说明"}]',
    createdAt: 1,
    updatedAt: 1,
  }
  vi.spyOn(draftStore, 'readScriptDraft').mockImplementation(async (id) => (id === draft.id ? draft : null))
  vi.spyOn(draftStore, 'listScriptDrafts').mockImplementation(async () => [draft])
  vi.spyOn(draftStore, 'saveScriptDraft').mockImplementation(async (value) => (draft = { ...value, createdAt: 1, updatedAt: 2 }))
  const first = await mount(initial, undefined, [], undefined, entry)
  first.service.mockImplementation(async (name, params) => {
    if (name === 'plugin' && params.action === 'publish') throw Error('测试上传失败')
    return params.action === 'publish'
      ? ({ plugin: { ...params, id: 'cloud-retry', version: '1.0.1', status: 2, hasPackage: false } } as any)
      : { list: [], plugins: [] }
  })
  first.button('提交审核发布').props.onClick()
  await confirmStorePublish(first, '提交审核发布')
  await vi.waitFor(() => expect(first.nodes().some((node) => nodeText(node).includes('测试上传失败'))).toBe(true))
  expect(draft).toMatchObject({ id: 'test-script', pluginId: '', introduction: '[{"type":"text","text":"待上传的说明"}]' })
  first.unmount()
  const second = await mount(initial)
  await vi.waitFor(() =>
    expect(second.nodes().some((node) => node.props.class === 'xtab-store-title' && node.text === '原名称')).toBe(true),
  )
  storeCard(second, '原名称').props.onClick()
  await nextTick()
  second.button('编辑').props.onClick()
  await nextTick()
  second.service.mockImplementation(async (_name, params) =>
    params.action === 'publish'
      ? ({ plugin: { ...params, id: 'cloud-retry', version: '1.0.2', status: 2, hasPackage: false } } as any)
      : { list: [], plugins: [] },
  )
  second.button('提交审核发布').props.onClick()
  await confirmStorePublish(second, '提交审核发布')
  await vi.waitFor(() => expect(second.service.mock.calls.some(([, params]) => params.action === 'publish')).toBe(true))
  const submitted = second.service.mock.calls.find(([, params]) => params.action === 'publish')![1]
  expect(submitted.id).toBeUndefined()
  expect(submitted.packageFile).toBeInstanceOf(Blob)
  expect(second.service.mock.calls.some(([, params]) => params.action === 'upload')).toBe(false)
  expect(second.errors).toEqual([])
})

it('详情复制开源组件为独立本地草稿，名称、说明和资源保留，修改副本不影响原组件', async () => {
  const initial = desktop()
  const original = structuredClone(initial)
  const entry = structuredClone((initial.navConfig[0].children as Record<string, any>[])[1])
  const introduction = JSON.stringify([{ type: 'image', src: 'assets/shot.png', caption: '截图说明' }])
  vi.spyOn(draftStore, 'readScriptDraft').mockResolvedValue({ ...fixtureDraft, introduction } as any)
  vi.spyOn(resourceStore, 'readScriptResourceFiles').mockImplementation(async (owner) =>
    owner === 'test-script'
      ? new Map([
          ['assets/shot.png', new TextEncoder().encode('image')],
          ['assets/icons/logo.png', new TextEncoder().encode('logo')],
        ])
      : new Map(),
  )
  const packages = vi.spyOn(packageStore, 'savePluginPackage').mockResolvedValue({} as any)
  const saved = vi.spyOn(draftStore, 'saveScriptDraft')
  const view = await mount(initial, undefined, [], undefined, entry)
  await nextTick()
  view.button('复制为副本').props.onClick()
  await vi.waitFor(() => expect(saved).toHaveBeenCalled())
  const copy = saved.mock.calls[0]![0]
  expect(copy).toMatchObject({ name: '原名称（副本）', introduction, pluginId: '', openSource: true })
  expect(copy.id).not.toBe('test-script')
  expect(copy.source).toContain('@name 原名称（副本）')
  expect(packages.mock.calls[0]![0]).toBe(copy.id)
  const files = (await parsePluginPackage(packages.mock.calls[0]![1])).files
  expect(new TextDecoder().decode(files.get('assets/icons/logo.png'))).toBe('logo')
  expect(new TextDecoder().decode(files.get('assets/shot.png'))).toBe('image')
  await vi.waitFor(() => expect(view.nodes().some((el) => el.tag === 'textarea')).toBe(true))
  view
    .nodes()
    .find((el) => el.tag === 'textarea')!
    .props.onInput({ target: { value: copy.source + '\n// 副本修改' } })
  view.button('保存').props.onClick()
  await vi.waitFor(() => expect(saved.mock.calls.at(-1)![0].source).toContain('// 副本修改'))
  expect(saved.mock.calls.at(-1)![0].id).toBe(copy.id)
  expect(initial).toEqual(original)
  expect(view.change).not.toHaveBeenCalled()
  expect(view.service.mock.calls.some(([, params]) => ['save', 'publish'].includes(params.action as string))).toBe(false)
  expect(view.errors).toEqual([])
})

it('详情仅本机草稿提供删除，确认后退出已删除详情且不请求云端删除', async () => {
  const draft = {
    id: 'local-draft',
    name: '可删草稿',
    description: '',
    source,
    category: '工具',
    size: '2x2',
    version: '1.0.0',
    openSource: true,
    pluginId: '',
    createdAt: 1,
    updatedAt: 1,
  }
  const rows = [draft]
  vi.spyOn(draftStore, 'listScriptDrafts').mockImplementation(async () => rows)
  vi.spyOn(draftStore, 'deleteScriptDraft').mockImplementation(async () => {
    rows.length = 0
  })
  const view = await mount(desktop())
  await vi.waitFor(() => expect(view.nodes().some((el) => el.text === '可删草稿')).toBe(true))
  storeCard(view, '可删草稿').props.onClick()
  await nextTick()
  const footer = view.nodes().find((el) => el.tag === 'footer')!
  for (const name of ['编辑', '删除', '复制为副本'])
    expect(flattenNodes(footer).some((el) => el.tag === 'button' && nodeText(el) === name)).toBe(true)
  view.button('删除').props.onClick()
  await nextTick()
  expect(rows).toHaveLength(1)
  view.button('确认删除').props.onClick()
  await vi.waitFor(() => expect(view.nodes().some((el) => el.props.class === 'xtab-detail-page')).toBe(false))
  expect(rows).toHaveLength(0)
  expect(view.service.mock.calls.some(([, params]) => params.action === 'delete')).toBe(false)
})

it('他人已发布开源详情提供复制为副本和添加桌面，不提供编辑或发布', async () => {
  const cloud = {
    id: 'cloud-detail',
    name: '云端开源',
    source,
    openSource: true,
    published: true,
    status: 1,
    version: '1.0.0',
    size: '2x2',
  }
  const view = await mount(desktop(), undefined, [], { list: [cloud] })
  await vi.waitFor(() => expect(view.nodes().some((el) => el.text === '云端开源')).toBe(true))
  storeCard(view, '云端开源').props.onClick()
  await nextTick()
  const footer = flattenNodes(view.nodes().find((el) => el.tag === 'footer')!)
  expect(footer.some((el) => el.tag === 'button' && nodeText(el) === '编辑')).toBe(false)
  expect(footer.some((el) => el.tag === 'button' && nodeText(el) === '发布到商店')).toBe(false)
  expect(footer.some((el) => el.tag === 'button' && nodeText(el) === '添加到桌面')).toBe(true)
  expect(footer.some((el) => el.tag === 'button' && nodeText(el) === '复制为副本')).toBe(true)
  expect(footer.some((el) => el.tag === 'button' && nodeText(el) === '删除')).toBe(false)
})

it('复制时资源缺失保留原详情，不创建缺图副本', async () => {
  const initial = desktop()
  const entry = structuredClone((initial.navConfig[0].children as Record<string, any>[])[1])
  vi.spyOn(draftStore, 'readScriptDraft').mockResolvedValue({
    ...fixtureDraft,
    introduction: '[{"type":"image","src":"assets/missing.png","caption":""}]',
  } as any)
  const save = vi.spyOn(draftStore, 'saveScriptDraft')
  const view = await mount(initial, undefined, [], undefined, entry)
  await nextTick()
  view.button('复制为副本').props.onClick()
  await vi.waitFor(() => expect(view.nodes().some((el) => nodeText(el).includes('说明图片缺失'))).toBe(true))
  expect(save).not.toHaveBeenCalled()
  expect(view.nodes().some((el) => el.props.class === 'xtab-detail-page')).toBe(true)
  expect(view.change).not.toHaveBeenCalled()
})

it('作者从已发布详情复制时使用公开资源包，不混入自己的待审资源', async () => {
  const cloud = {
    id: 'published-copy',
    name: '公开版',
    source,
    openSource: true,
    published: true,
    status: 1,
    version: '1.0.0',
    size: '2x2',
    hasPackage: true,
    packageSha256: 'public-digest',
  }
  const publicPack = buildPluginPackageZip([
    { path: 'main.js', content: source },
    { path: 'assets/logo.txt', content: 'public-assets' },
  ])
  const pendingPack = buildPluginPackageZip([
    { path: 'main.js', content: source },
    { path: 'assets/logo.txt', content: 'pending-assets' },
  ])
  let downloaded = false
  vi.spyOn(packageStore, 'readPluginPackageRecord').mockImplementation(async () =>
    downloaded ? ({ blob: new Blob([publicPack]), digest: 'public-digest' } as any) : null,
  )
  const privateDownload = vi.spyOn(introductionAssets, 'fetchAuthorIntroductionPackage').mockResolvedValue(pendingPack)
  const packages = vi.spyOn(packageStore, 'savePluginPackage').mockResolvedValue({} as any)
  const view = await mount(desktop(), undefined, [cloud])
  await vi.waitFor(() => expect(view.nodes().some((el) => el.text === '公开版')).toBe(true))
  storeCard(view, '公开版').props.onClick()
  await nextTick()
  view.service.mockImplementation(async (name, params) => {
    if (name === 'pluginPackage' && params.action === 'runtime') downloaded = true
    return {} as any
  })
  view.button('复制为副本').props.onClick()
  await vi.waitFor(() => expect(packages).toHaveBeenCalled())
  const files = (await parsePluginPackage(packages.mock.calls[0]![1])).files
  expect(new TextDecoder().decode(files.get('assets/logo.txt'))).toBe('public-assets')
  expect(privateDownload).not.toHaveBeenCalled()
})

it('最长名称的副本保留副本后缀且仍符合提交名称长度限制', async () => {
  const initial = desktop()
  const entry = structuredClone((initial.navConfig[0].children as Record<string, any>[])[1])
  entry.name = '字'.repeat(60)
  vi.spyOn(draftStore, 'readScriptDraft').mockImplementation(async (id: string) =>
    id === 'test-script' ? ({ ...fixtureDraft, name: entry.name, source: source.replace('原名称', entry.name) } as any) : null,
  )
  ;(initial.navConfig[0].children as Record<string, any>[])[1] = entry
  const save = vi.spyOn(draftStore, 'saveScriptDraft')
  const view = await mount(initial, undefined, [], undefined, entry)
  view.button('复制为副本').props.onClick()
  await vi.waitFor(() => expect(save).toHaveBeenCalled())
  const copied = save.mock.calls[0]![0]
  expect(copied.name).toBe('字'.repeat(56) + '（副本）')
  expect(copied.source).toContain('@name ' + copied.name + '\n')
})

// 本机草稿和公开运行实例独立：保存与送审都不能把未审核源码写回公开实例。
it('公开组件本机保存不改桌面，提交后锁定编辑且不覆盖公开运行包', async () => {
  const initial = desktop()
  const entry = (initial.navConfig[0].children as Record<string, any>[])[1]
  entry.config.pluginId = 'cloud-live'
  entry.config.pluginVersion = '1.0.0'
  const published = { ...pendingPlugin(), id: 'cloud-live', status: 1, published: true }
  vi.spyOn(draftStore, 'listScriptDrafts').mockResolvedValue([
    { ...published, id: 'local-editor-cloud-live', pluginId: published.id, createdAt: 1, updatedAt: 2 },
  ])
  const saved = vi.spyOn(draftStore, 'saveScriptDraft')
  const packages = vi.spyOn(packageStore, 'savePluginPackage')
  const view = await mount(initial, entry, [published])
  await vi.waitFor(() => expect(view.nodes().find((node) => node.props.id === 'xtab-script-code')).toBeTruthy())
  // 已发布组件存在未提交工作副本时按草稿展示，可直接编辑并再次送审。
  expect(view.nodes().some((node) => nodeText(node).includes('草稿'))).toBe(true)
  const code = view.nodes().find((node) => node.props.id === 'xtab-script-code')!
  code.props.onInput({ target: { value: source + '\n// 本机修改' } })
  view.button('保存').props.onClick()
  await vi.waitFor(() => expect(saved).toHaveBeenCalled())
  expect(view.change).not.toHaveBeenCalled()
  await vi.waitFor(() => expect(view.button('提交审核发布').props.disabled).toBe(false))
  view.service.mockImplementation(async (_name, params) =>
    params.action === 'publish'
      ? ({ plugin: { ...published, source: params.source, status: 2, published: false } } as any)
      : { list: params.action === 'mine' ? [{ ...published, status: 2, published: false }] : [], plugins: [] },
  )
  view.button('提交审核发布').props.onClick()
  await confirmStorePublish(view, '提交审核发布')
  await vi.waitFor(() => expect(view.nodes().some((node) => nodeText(node).includes('已提交待审核'))).toBe(true))
  expect(view.button('保存').props.disabled).toBe(true)
  expect(code.props.readOnly).toBe(true)
  code.props.onInput({ target: { value: '不允许继续修改' } })
  await nextTick()
  expect(code.props.value).toContain('// 本机修改')
  expect(view.change).not.toHaveBeenCalled()
  expect(packages).not.toHaveBeenCalled()
  expect(view.service.mock.calls.some(([, params]) => params.action === 'upload')).toBe(false)
  expect(view.errors).toEqual([])
})

it('首次审核撤回前先保存本机草稿，删除云记录后清除关联并可重新提交', async () => {
  const pending = pendingPlugin()
  const saved = vi.spyOn(draftStore, 'saveScriptDraft')
  const view = await mount(desktop(), undefined, [pending])
  await vi.waitFor(() => expect(view.nodes().some((node) => node.text === pending.name)).toBe(true))
  storeCard(view, pending.name).props.onClick()
  await nextTick()
  view.button('编辑').props.onClick()
  await nextTick()
  await vi.waitFor(() => expect(view.nodes().some((el) => el.tag === 'button' && nodeText(el) === '取消审核发布')).toBe(true))
  view.service.mockImplementation(async (_name, params) => {
    if (params.action === 'cancelAudit') {
      expect(saved).toHaveBeenCalledWith(expect.objectContaining({ source, pluginId: pending.id }))
      return { id: pending.id, removed: true } as any
    }
    return { list: [], plugins: [] }
  })
  view.button('取消审核发布').props.onClick({ stopPropagation() {} })
  await vi.waitFor(() => expect(saved).toHaveBeenLastCalledWith(expect.objectContaining({ source, pluginId: '' })))
  expect(view.button('保存').props.disabled).toBe(false)
  expect(view.button('提交审核发布').props.disabled).toBe(false)
  expect(view.errors).toEqual([])
})

// 上传静态 Web 应用：识别 Vite 产物、追加占位 main.js 重打包、以本机包键保存并直接生成图标入口。
it('上传静态 Web 应用可保存本机包并添加为桌面图标入口', async () => {
  const packages = vi.spyOn(packageStore, 'savePluginPackage').mockResolvedValue({} as any)
  const savedDrafts = vi.spyOn(draftStore, 'saveScriptDraft')
  const view = await mount(desktop(), undefined, [], { list: [] })
  view.service.mockImplementation(async (_name, params) => {
    if (params.action === 'save') return { plugin: { ...params, id: 'local-static-app', local: true, status: 0, version: '1.0.0' } } as any
    return { list: [], plugins: [] }
  })
  view.button('上传组件包').props.onClick()
  await nextTick()
  const zip = buildPluginPackageZip([
    {
      path: 'index.html',
      content: '<!doctype html><html><head><title>静态应用</title><script type="module" src="/assets/index-a.js"></script></head><body><div id="app"></div></body></html>',
    },
    { path: 'assets/index-a.js', content: 'document.querySelector("#app").textContent="ok"' },
  ])
  const file = new File([zip], 'dist.zip', { type: 'application/zip' })
  await view
    .nodes()
    .find((node) => node.props['aria-label'] === '选择组件包')!
    .props.onChange({ target: { files: [file], value: 'dist.zip' } })
  await vi.waitFor(() => expect(view.nodes().some((node) => nodeText(node).includes('静态 Web 应用已识别'))).toBe(true))
  view.button('添加到桌面').props.onClick()
  await vi.waitFor(() => expect(view.change).toHaveBeenCalled())
  const saved = view.service.mock.calls.find(([, params]) => params.action === 'save')?.[1]
  expect(saved).toMatchObject({ name: '静态应用', size: '1x1', sizes: [], source: expect.stringContaining('@runtime webapp') })
  expect(packages).toHaveBeenCalledWith('local-static-app', expect.any(ArrayBuffer), expect.objectContaining({ entry: 'main.js' }))
  const packed = packages.mock.calls[0]![1] as ArrayBuffer
  const parsed = await parsePluginPackage(packed)
  expect(parsed.entry).toBe('main.js')
  expect(parsed.files.has('index.html')).toBe(true)
  expect(parsed.files.has('assets/index-a.js')).toBe(true)
  expect(scriptMetadataOf(parsed.source).runtime).toBe('webapp')
  const added = view.change.mock.calls.at(-1)![0].navConfig[0].children.at(-1)
  expect(added).toMatchObject({
    type: 'component',
    component: 'xtabScript',
    name: '静态应用',
    size: '1x1',
    config: {
      scriptEnabled: true,
      scriptUid: 'local-static-app',
      pluginPackage: true,
      localDraft: true,
      webApp: true,
    },
  })
  expect(savedDrafts).toHaveBeenCalledWith(expect.objectContaining({ id: 'local-static-app', source: expect.stringContaining('@runtime webapp') }))
  expect(view.errors).toEqual([])
})

function scriptMetadataOf(source: string) {
  return (scriptMetadata as (value: string) => any)(source)
}

// 上传解压后的目录：浏览器目录选择得到相对路径文件列表，本地打包后按静态应用保存。
it('选择解压后的目录可导入静态应用并保存为本机组件包', async () => {
  const packages = vi.spyOn(packageStore, 'savePluginPackage').mockResolvedValue({} as any)
  const view = await mount(desktop(), undefined, [], { list: [] })
  view.service.mockImplementation(async (_name, params) => {
    if (params.action === 'save') return { plugin: { ...params, id: 'local-dir-app', local: true, status: 0, version: '1.0.0' } } as any
    return { list: [], plugins: [] }
  })
  view.button('上传组件包').props.onClick()
  await nextTick()
  const directoryFile = (path: string, content: string) => {
    const file = new File([content], path.split('/').pop() || 'file')
    Object.defineProperty(file, 'webkitRelativePath', { value: path })
    return file
  }
  const files = [
    directoryFile(
      'dist/index.html',
      '<!doctype html><html><head><title>目录应用</title><script type="module" src="/assets/index-a.js"></script></head><body><div id="app"></div></body></html>',
    ),
    directoryFile('dist/assets/index-a.js', 'document.querySelector("#app").textContent="ok"'),
  ]
  await view
    .nodes()
    .find((node) => node.props['aria-label'] === '选择解压后的目录')!
    .props.onChange({ target: { files, value: 'dist' } })
  await vi.waitFor(() => expect(view.nodes().some((node) => nodeText(node).includes('静态 Web 应用已识别'))).toBe(true))
  expect(view.nodes().some((node) => nodeText(node).includes('dist（解压后的目录）'))).toBe(true)
  view.button('保存').props.onClick()
  await vi.waitFor(() => expect(packages).toHaveBeenCalled())
  const saved = view.service.mock.calls.find(([, params]) => params.action === 'save')?.[1]
  expect(saved).toMatchObject({ name: '目录应用', source: expect.stringContaining('@runtime webapp') })
  const buffer = packages.mock.calls[0]![1] as ArrayBuffer
  const parsed = await parsePluginPackage(buffer)
  expect([...parsed.files.keys()].sort()).toEqual(['assets/index-a.js', 'index.html', 'main.js'])
  expect(view.errors).toEqual([])
})

// 上传页先可靠保存本机 ZIP，再把同一文件随元信息原子送审。
it('上传包提交先保存独立本机草稿，送审不写公开包且进入只读状态', async () => {
  const packages = vi.spyOn(packageStore, 'savePluginPackage').mockResolvedValue({} as any)
  const drafts = vi.spyOn(draftStore, 'saveScriptDraft')
  const view = await mount(desktop(), undefined, [], { list: [] })
  view.button('上传组件包').props.onClick()
  await nextTick()
  const file = new File([buildPluginPackageZip([{ path: 'main.js', content: source }])], 'widget.zip', { type: 'application/zip' })
  await view
    .nodes()
    .find((node) => node.props['aria-label'] === '选择组件包')!
    .props.onChange({ target: { files: [file], value: 'widget.zip' } })
  await nextTick()
  view.service.mockImplementation(async (_name, params) => {
    if (params.action === 'save') return { plugin: { ...params, id: 'local-zip-draft', local: true, status: 0, version: '1.0.0' } } as any
    if (params.action === 'publish') {
      expect(packages).toHaveBeenCalledWith('local-zip-draft', expect.any(ArrayBuffer), expect.any(Object))
      expect(params.packageFile).toBe(file)
      return { plugin: { ...pendingPlugin(), id: 'cloud-zip', hasPackage: true } } as any
    }
    return { list: [], plugins: [] }
  })
  view.button('发布到商店').props.onClick()
  await nextTick()
  expect(view.service.mock.calls.some(([, params]) => ['save', 'publish'].includes(String(params.action)))).toBe(false)
  view.button('取消').props.onClick()
  await nextTick()
  expect(view.service.mock.calls.some(([, params]) => params.action === 'publish')).toBe(false)
  view.button('发布到商店').props.onClick()
  await confirmStorePublish(view)
  await vi.waitFor(() => expect(view.nodes().some((node) => nodeText(node).includes('已提交待审核'))).toBe(true))
  expect(view.button('保存').props.disabled).toBe(true)
  expect(packages.mock.calls.map(([id]) => id)).toEqual(['local-zip-draft'])
  expect(drafts).toHaveBeenLastCalledWith(
    expect.objectContaining({ id: 'local-zip-draft', pluginId: 'cloud-zip', submitted: true, hasPackage: true }),
    null,
  )
  expect(view.service.mock.calls.some(([, params]) => params.action === 'upload')).toBe(false)
  expect(view.errors).toEqual([])
})

it('云端作品草稿资源写独立本机键，编辑页不再提供添加到桌面', async () => {
  const initial = desktop()
  const entry = (initial.navConfig[0].children as Record<string, any>[])[1]
  entry.config.pluginId = 'cloud-resource'
  const owned = { ...pendingPlugin(), id: 'cloud-resource', status: 1, published: true }
  vi.spyOn(draftStore, 'listScriptDrafts').mockResolvedValue([
    { ...owned, id: 'local-editor-cloud-resource', pluginId: owned.id, createdAt: 1, updatedAt: 2 },
  ])
  const migrate = vi.spyOn(resourceStore, 'migrateScriptResources').mockResolvedValue()
  const resource = vi.spyOn(resourceStore, 'saveScriptResource').mockResolvedValue({} as any)
  const view = await mount(initial, entry, [owned])
  await vi.waitFor(() => expect(migrate).toHaveBeenCalledWith('cloud-resource', 'local-editor-cloud-resource'))
  view.button('资源文件').props.onClick()
  await nextTick()
  const picker = view.nodes().find((node) => node.tag === 'input' && node.props.type === 'file')!
  await picker.props.onChange({ target: { files: [new File(['image'], 'test.png')], value: '' } })
  await vi.waitFor(() => expect(resource.mock.calls[0]?.[0]).toBe('local-editor-cloud-resource'))
  view.button('关闭').props.onClick()
  expect(view.nodes().some((node) => node.tag === 'button' && nodeText(node) === '添加到桌面')).toBe(false)
  expect(view.errors).toEqual([])
})

it('组件商城列表优先显示组件包内卡片截图，图片就绪后不启动预览沙箱', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const previewImage = 'data:image/webp;base64,UklGRg=='
  const readFile = vi.spyOn(packageStore, 'readPluginFile').mockImplementation(async (id, file) => {
    if (id === 'pic-component' && file === 'assets/preview.webp') return previewImage
    throw Error('插件包中不存在资源')
  })
  const view = await mount(initial, undefined, [], {
    list: [
      {
        id: 'pic-component',
        name: '图片组件',
        description: '使用包内截图',
        category: '工具',
        size: '2x2',
        version: '1.0.0',
        hasPackage: true,
        published: true,
        openSource: true,
      },
    ],
  })
  await vi.waitFor(() => expect(view.nodes().some((el) => el.text === '图片组件')).toBe(true))
  const card = storeCard(view, '图片组件')
  await vi.waitFor(() => expect(flattenNodes(card).some((el) => el.tag === 'img')).toBe(true))
  const preview = flattenNodes(card).find((el) => el.tag === 'img')!
  expect(preview.props).toMatchObject({ class: 'xtab-tile-image', src: previewImage })
  expect(flattenNodes(card).some((el) => el.tag === 'iframe')).toBe(false)
  expect(readFile).toHaveBeenCalledWith('pic-component', 'assets/preview.webp', 'dataurl')
  expect(view.errors).toEqual([])
})

it('商城卡片与详情为声明后台运行的组件显示标记，云端由服务端字段标记', async () => {
  const backgroundSource = [
    '// ==UserScript==',
    '// @name 后台组件',
    '// @description 关闭 xTab 继续运行',
    '// @category 工具',
    '// @size 2x2',
    '// @background',
    '// ==/UserScript==',
    'root.textContent="bg";',
  ].join('\n')
  const catalog = {
    list: [
      {
        id: 'bg-source',
        name: '后台组件',
        description: '按源码声明展示标记',
        category: '工具',
        author: '我',
        version: '1.0.0',
        size: '2x2',
        installs: 0,
        rating: 0,
        published: true,
        status: 1,
        updatedAt: '',
        source: backgroundSource,
      },
      {
        id: 'bg-cloud',
        name: '云端后台',
        description: '列表无源码时按服务端字段标记',
        category: '工具',
        author: '我',
        version: '1.0.0',
        size: '2x2',
        installs: 0,
        rating: 0,
        published: true,
        status: 1,
        updatedAt: '',
        background: true,
        openSource: false,
      },
      {
        id: 'bg-plain',
        name: '普通组件',
        description: '未声明后台运行',
        category: '工具',
        author: '我',
        version: '1.0.0',
        size: '2x2',
        installs: 0,
        rating: 0,
        published: true,
        status: 1,
        updatedAt: '',
        source,
      },
    ],
  }
  const view = await mount(desktop(), undefined, [], catalog)
  await vi.waitFor(() => expect(view.nodes().some((el) => el.text === '后台组件')).toBe(true))
  const badgeOf = (title: string) =>
    flattenNodes(storeCard(view, title)).filter((el) => el.props.class === 'xtab-background-only' && nodeText(el) === '后台运行')
  expect(badgeOf('后台组件')).toHaveLength(1)
  expect(badgeOf('云端后台')).toHaveLength(1)
  expect(badgeOf('普通组件')).toEqual([])
  expect(view.errors).toEqual([])
})

it.each(['云盘', '云盘（副本）'])('待审核作品与关联工作稿（%s）只显示一个管理入口', async (name) => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const cloud = { ...pendingPlugin(), name: '云盘' }
  const local = { ...cloud, id: 'local-cloud-copy', name, pluginId: cloud.id, local: true, status: 0 }
  const view = await mount(initial, undefined, [cloud, local])
  await vi.waitFor(() => expect(view.nodes().filter((el) => el.tag === 'article')).toHaveLength(1))
  const original = storeCard(view, '云盘')
  expect(nodeText(original)).toContain('已提交待审核')
  expect(nodeText(original)).not.toContain('副本')
  for (const card of [original]) {
    expect(flattenNodes(card).filter((el) => el.props['data-rec'] === 'true')).toHaveLength(1)
    expect(flattenNodes(card).some((el) => el.props.class === 'rec')).toBe(false)
  }
  expect(local.name).toBe(name)
  expect(view.errors).toEqual([])
})

it('卡片与详情都展示到秒的修改时间，便于区分副本和原件', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const plugin = { ...pendingPlugin(), id: 'p-updated', name: '带时间的组件', status: 0, updatedAt: '2026-12-22' }
  const view = await mount(initial, undefined, [plugin], { list: [] })
  await vi.waitFor(() => expect(storeCard(view, '带时间的组件')).toBeTruthy())
  const card = storeCard(view, '带时间的组件')
  expect(nodeText(card)).toContain('修改 2026-12-22 00:00:00')
  expect(nodeText(card)).not.toContain('评分')
  storeCard(view, '带时间的组件').props.onClick()
  await nextTick()
  const footer = view.nodes().find((node) => node.tag === 'footer')!
  expect(nodeText(footer)).toContain('修改时间 2026-12-22 00:00:00')
  expect(nodeText(footer)).not.toContain('评分')
  expect(view.errors).toEqual([])
})

it('我的组件把修改时间放到操作栏左侧，商城卡片仍保留在信息行', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const plugin = { ...pendingPlugin(), id: 'p-lib-updated', name: '我的定时组件', status: 2, updatedAt: '2026-12-22' }
  const library = await mount(initial, undefined, [plugin])
  await vi.waitFor(() => expect(library.nodes().some((el) => String(el.props.class || '').includes('xtab-lib-card'))).toBe(true))
  const libraryCard = storeCard(library, '我的定时组件')
  const libraryMeta = flattenNodes(libraryCard).find((el) => el.props.class === 'xtab-store-meta')!
  const libraryFoot = flattenNodes(libraryCard).find((el) => el.props.class === 'xtab-store-foot')!
  expect(nodeText(libraryMeta)).not.toContain('修改 2026-12-22 00:00:00')
  expect(nodeText(libraryFoot)).toContain('修改 2026-12-22 00:00:00')
  const updated = flattenNodes(libraryFoot).find((el) => String(el.props.class || '').includes('xtab-lib-updated'))!
  // 空间不足时只省略时间文案，完整时间保留在悬停提示里。
  expect(updated.props.title).toBe('修改 2026-12-22 00:00:00')
  expect(libraryFoot.children.indexOf(updated)).toBeLessThan(
    libraryFoot.children.findIndex((el) => String(el.props.class || '').includes('xtab-card-action')),
  )
  expect(library.errors).toEqual([])
  library.unmount()

  const store = await mount(initial, undefined, [], {
    list: [
      {
        id: 'p-store-updated',
        name: '商城带时间组件',
        description: '商城卡片',
        category: '工具',
        author: '作者',
        version: '1.0.0',
        size: '2x2',
        installs: 3,
        rating: 0,
        published: true,
        status: 1,
        updatedAt: '2026-12-22',
      },
    ],
  })
  await vi.waitFor(() => expect(store.nodes().some((el) => el.props.class === 'xtab-store-state')).toBe(false))
  const storeItemCard = storeCard(store, '商城带时间组件')
  const storeMeta = flattenNodes(storeItemCard).find((el) => el.props.class === 'xtab-store-meta')!
  const storeFoot = flattenNodes(storeItemCard).find((el) => el.props.class === 'xtab-store-foot')!
  expect(nodeText(storeMeta)).toContain('修改 2026-12-22 00:00:00')
  expect(nodeText(storeFoot)).not.toContain('修改 2026-12-22 00:00:00')
  expect(store.errors).toEqual([])
  store.unmount()
})

/** 定位状态筛选胶囊或右侧操作按钮，避免按钮文案与计数拼接时匹配失败。 */
function filterChip(view: { nodes: () => Node[] }, label: string): Node {
  const found = view
    .nodes()
    .find(
      (el) =>
        el.tag === 'button' &&
        String(el.props.class || '').includes('xtab-fchip') &&
        nodeText(el).startsWith(label),
    )
  expect(found, `筛选按钮 ${label} 应存在`).toBeTruthy()
  return found!
}

it('我的组件筛选栏与商城筛选栏同结构，按状态筛选并可返回全部组件', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const owned = [
    { ...pendingPlugin(), id: 'p-lib-pub', name: '已发布测试组件', status: 1, updatedAt: '2026-12-25' },
    { ...pendingPlugin(), id: 'p-lib-pending', name: '审核中测试组件', status: 2, updatedAt: '2026-12-24' },
    { ...pendingPlugin(), id: 'p-lib-draft', name: '草稿测试组件', status: 0, updatedAt: '2026-12-23' },
    { ...pendingPlugin(), id: 'p-lib-reject', name: '驳回测试组件', status: 3, updatedAt: '2026-12-22' },
  ]
  const view = await mount(initial, undefined, owned)
  await vi.waitFor(() => expect(storeCard(view, '已发布测试组件')).toBeTruthy())
  const head = view.nodes().find((el) => el.props.class === 'xtab-store-filters')!
  expect(head).toBeTruthy()
  expect(flattenNodes(head).some((el) => el.props.class === 'xtab-fchips')).toBe(true)
  expect(flattenNodes(head).some((el) => el.props.class === 'xtab-filter-right')).toBe(true)
  // 与商城筛选栏同层：弹窗主体直接子节点，位于顶部栏之后、滚动内容区之前。
  expect(String(head.parent?.props.class || '')).toContain('xtab-store-dialog')
  const siblings = head.parent!.children
  const body = siblings.find((el) => el.props.class === 'xtab-store-body')!
  expect(siblings.indexOf(head)).toBe(siblings.indexOf(body) - 1)
  expect(view.nodes().some((el) => el.props.class === 'xtab-view-head')).toBe(false)
  expect(nodeText(filterChip(view, '我的组件'))).toBe('我的组件4')
  expect(String(filterChip(view, '我的组件').props.class)).toContain('is-active')
  expect(nodeText(filterChip(view, '已发布'))).toBe('已发布1')
  expect(nodeText(filterChip(view, '审核中'))).toBe('审核中1')
  expect(nodeText(filterChip(view, '草稿'))).toBe('草稿1')
  expect(nodeText(filterChip(view, '已驳回'))).toBe('已驳回1')
  expect(nodeText(filterChip(view, '全部组件'))).toBe('全部组件')

  // 点击状态胶囊后仅展示对应状态的组件，选中态随之切换。
  filterChip(view, '已发布').props.onClick?.()
  await nextTick()
  expect(String(filterChip(view, '已发布').props.class)).toContain('is-active')
  expect(String(filterChip(view, '我的组件').props.class)).not.toContain('is-active')
  expect(view.nodes().some((el) => el.tag === 'article' && nodeText(el).includes('已发布测试组件'))).toBe(true)
  expect(view.nodes().some((el) => el.tag === 'article' && nodeText(el).includes('审核中测试组件'))).toBe(false)
  expect(view.nodes().some((el) => el.tag === 'article' && nodeText(el).includes('草稿测试组件'))).toBe(false)
  expect(view.nodes().some((el) => el.tag === 'article' && nodeText(el).includes('驳回测试组件'))).toBe(false)

  filterChip(view, '已驳回').props.onClick?.()
  await nextTick()
  expect(view.nodes().some((el) => el.tag === 'article' && nodeText(el).includes('驳回测试组件'))).toBe(true)
  expect(view.nodes().some((el) => el.tag === 'article' && nodeText(el).includes('已发布测试组件'))).toBe(false)

  filterChip(view, '我的组件').props.onClick?.()
  await nextTick()
  expect(storeCard(view, '已发布测试组件')).toBeTruthy()
  expect(storeCard(view, '驳回测试组件')).toBeTruthy()

  // 右侧「全部组件」按钮返回组件商城视图。
  filterChip(view, '全部组件').props.onClick?.()
  await nextTick()
  expect(String(filterChip(view, '全部组件').props.class)).toContain('is-active')
  expect(nodeText(filterChip(view, '我的组件'))).toBe('我的组件4')
  expect(view.errors).toEqual([])
  view.unmount()
})

it('我的组件没有驳回作品时不显示「已驳回」筛选标签', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const view = await mount(initial, undefined, [{ ...pendingPlugin(), id: 'p-lib-no-reject', status: 0 }])
  await vi.waitFor(() => expect(flattenNodes(view.nodes().find((el) => el.props.class === 'xtab-store-filters')!)).toBeTruthy())
  expect(view.nodes().some((el) => el.tag === 'button' && nodeText(el).startsWith('已驳回'))).toBe(false)
  expect(nodeText(filterChip(view, '草稿'))).toBe('草稿1')
  expect(view.errors).toEqual([])
  view.unmount()
})

it('商城列表已用左上角标记草稿时信息行不再重复本机草稿', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const draft = { ...pendingPlugin(), id: 'p-store-local-draft', name: '本机草稿组件', local: true, owned: true, draft: true, updatedAt: '2026-12-22' }
  const view = await mount(initial, undefined, [draft], { list: [] })
  await vi.waitFor(() => expect(storeCard(view, '本机草稿组件')).toBeTruthy())
  const card = storeCard(view, '本机草稿组件')
  // 左上角仍保留草稿状态标记，信息行只去掉重复的本机草稿标签。
  const badges = flattenNodes(card).filter((el) => String(el.props.class || '').includes('xtab-publication'))
  expect(badges.map((node) => nodeText(node))).toEqual(['草稿'])
  const meta = flattenNodes(card).find((el) => el.props.class === 'xtab-store-meta')!
  expect(nodeText(meta)).not.toContain('本机草稿')
  expect(nodeText(meta)).toContain('修改 2026-12-22 00:00:00')
  expect(view.errors).toEqual([])
  view.unmount()
})

it.each([
  ['native-clock', '时钟'],
  ['native-search', '搜索框'],
])('内置组件 %s 的卡片与详情不显示草稿和版本', async (official, name) => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const view = await mount(initial, undefined, [], { list: [] })
  await vi.waitFor(() => expect(storeCard(view, name)).toBeTruthy())
  const card = storeCard(view, name)
  expect(flattenNodes(card).some((el) => el.props.class === 'xtab-meta-version')).toBe(false)
  expect(flattenNodes(card).some((el) => String(el.props.class || '').includes('xtab-publication'))).toBe(false)
  card.props.onClick()
  await nextTick()
  const detail = view.nodes().find((el) => el.props.class === 'xtab-detail-page')!
  expect(detail).toBeTruthy()
  const detailText = nodeText(detail)
  expect(detailText).not.toContain('草稿')
  expect(detailText).not.toContain('版本')
  expect(flattenNodes(detail).some((el) => el.props.class === 'xtab-detail-versions')).toBe(false)
  expect(view.errors).toEqual([])
  view.unmount()
})

it('保存草稿先把响应式尺寸数组转成普通 JSON，避免 IndexedDB 克隆失败', async () => {
  const records = new Map<string, any>()
  vi.stubGlobal('indexedDB', {
    open: () => {
      const request: any = {
        result: {
          objectStoreNames: { contains: () => true },
          transaction: () => {
            const tx: any = {}
            tx.objectStore = () => ({
              get: (key: string) => {
                const read: any = {}
                queueMicrotask(() => {
                  read.result = records.get(key) || null
                  read.onsuccess?.()
                  queueMicrotask(() => tx.oncomplete?.())
                })
                return read
              },
              put: (value: any) => {
                records.set(value.id, structuredClone(value))
                queueMicrotask(() => tx.oncomplete?.())
              },
            })
            return tx
          },
        },
      }
      queueMicrotask(() => request.onsuccess?.())
      return request
    },
  })
  // 草稿库会缓存数据库连接；重新导入以使用本用例的模拟 IndexedDB。
  vi.resetModules()
  const fresh = await import('../src/script-draft-store')
  const sizes = reactive(['2x2', '3x3'])
  const saved = await fresh.saveScriptDraft({
    id: 'proxy-draft',
    name: '副本',
    description: '',
    category: '工具',
    size: '2x2',
    sizes: sizes as unknown as string[],
    source,
    version: '1.0.0',
    openSource: true,
    pluginId: '',
  })
  expect(saved.sizes).toEqual(['2x2', '3x3'])
  expect(records.get('proxy-draft').sizes).toEqual(['2x2', '3x3'])
})

it.each([
  [0, '提交审核', false],
  [1, '申请下架', true],
  [2, '取消审核', false],
  [3, '提交审核', false],
  [4, '取消审核', true],
  [5, '上架', false],
])('卡片不显示编辑删除，详情底栏按状态 %i 显示主按钮「%s」', async (status, label, published) => {
  const owned = [{ ...pendingPlugin(), status, published, openSource: true }]
  const view = await mount(desktop(), undefined, owned)
  await vi.waitFor(() => expect(storeCard(view, '待审核作品')).toBeTruthy())
  expect(cardButtonLabels(storeCard(view, '待审核作品'))).toEqual(['添加到桌面'])
  storeCard(view, '待审核作品').props.onClick()
  await nextTick()
  const footer = view.nodes().find((el) => el.tag === 'footer')!
  expect(flattenNodes(footer).some((el) => el.tag === 'button' && nodeText(el) === '编辑')).toBe(true)
  expect(flattenNodes(footer).some((el) => el.tag === 'button' && nodeText(el) === '删除')).toBe(true)
  expect(flattenNodes(footer).some((el) => el.tag === 'button' && nodeText(el) === label)).toBe(true)
  expect(view.errors).toEqual([])
})

it('详情底栏申请下架与取消下架审核按状态切换并同步服务端回执', async () => {
  const published = { ...pendingPlugin(), status: 1, published: true, openSource: true }
  const owned = [published]
  const view = await mount(desktop(), undefined, owned)
  await vi.waitFor(() => expect(storeCard(view, '待审核作品')).toBeTruthy())
  storeCard(view, '待审核作品').props.onClick()
  await nextTick()
  view.service.mockImplementation(async (_name, params) =>
    params.action === 'applyUnpublish'
      ? ({ plugin: { ...published, status: 4, published: true } } as any)
      : params.action === 'cancelAudit'
        ? ({ plugin: published } as any)
        : { list: params.action === 'mine' ? [{ ...published, status: 4, published: true }] : [], plugins: [] },
  )
  view.button('申请下架').props.onClick()
  await nextTick()
  expect(nodeText(view.nodes().find((el) => el.props.class === 'el-message-box')!)).toContain('下架审核')
  flattenNodes(view.nodes().find((el) => el.props.class === 'el-message-box')!)
    .find((el) => el.tag === 'button' && nodeText(el) === '申请下架')!
    .props.onClick()
  await vi.waitFor(() => expect(view.nodes().some((el) => el.tag === 'button' && nodeText(el) === '取消审核')).toBe(true))
  expect(view.nodes().some((el) => el.tag === 'button' && nodeText(el) === '申请下架')).toBe(false)
  view.button('取消审核').props.onClick({ stopPropagation() {} })
  await vi.waitFor(() => expect(view.nodes().some((el) => el.tag === 'button' && nodeText(el) === '申请下架')).toBe(true))
  expect(view.service.mock.calls.some(([, params]) => params.action === 'cancelAudit')).toBe(true)
  expect(view.errors).toEqual([])
})

it('待上架组件详情底栏点击「上架」后直接发布到商城，并提供分享入口', async () => {
  const offline = { ...pendingPlugin(), status: 5, published: false, shareable: true, openSource: true }
  const listed = { ...offline, status: 1, published: true, listed: true }
  const owned = [offline]
  const view = await mount(desktop(), undefined, owned)
  await vi.waitFor(() => expect(storeCard(view, '待审核作品')).toBeTruthy())
  storeCard(view, '待审核作品').props.onClick()
  await nextTick()
  expect(view.button('上架').props.disabled).toBe(false)
  // 待上架审核通过的组件允许分享给他人使用。
  expect(view.nodes().some((el) => el.props.class === 'xtab-icon-btn xtab-store-share')).toBe(true)
  view.service.mockImplementation(async (_name, params) =>
    params.action === 'applyPublish'
      ? ({ plugin: listed } as any)
      : { list: params.action === 'mine' ? [listed] : [], plugins: [] },
  )
  view.button('上架').props.onClick()
  await vi.waitFor(() => expect(view.nodes().some((el) => el.tag === 'button' && nodeText(el) === '申请下架')).toBe(true))
  expect(view.service.mock.calls.some(([, params]) => params.action === 'applyPublish')).toBe(true)
  expect(view.service.mock.calls.some(([, params]) => params.action === 'publish')).toBe(false)
  expect(view.errors).toEqual([])
})

/** 独立弹窗层节点：按类名区分商城底层与详情/上传/编辑器弹窗。 */
function dialogLayers(view: { nodes: () => Node[] }) {
  return view.nodes().filter((node) => String(node.props.class || '').includes('xtab-library-overlay'))
}
function layerBy(view: { nodes: () => Node[] }, name: string) {
  return dialogLayers(view).find((node) => String(node.props.class || '').includes(name))
}

it('详情、编辑与上传以独立弹窗叠在商城上方，关闭后回到原商城状态', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const draft = { ...fixtureDraft, id: 'local-layer', name: '层叠组件', pluginId: '', updatedAt: 3 }
  vi.spyOn(scriptDraftStore, 'readScriptDraft').mockImplementation(async (id: string) => (id === draft.id ? (draft as any) : null))
  const owned = { ...pendingPlugin(), id: draft.id, name: draft.name, pluginId: '', local: true, status: 0, published: false }
  const view = await mount(initial, undefined, [owned], { list: [] })
  await vi.waitFor(() => expect(storeCard(view, '层叠组件')).toBeTruthy())
  // 先输入搜索关键字，验证上层弹窗关闭后商城搜索与列表状态保留。
  view.nodes().find((node) => node.props['aria-label'] === '搜索组件')!.props.onInput({ target: { value: '层叠' } })
  await nextTick()
  storeCard(view, '层叠组件').props.onClick()
  await nextTick()
  const detailOverlay = layerBy(view, 'xtab-detail-overlay')!
  expect(detailOverlay).toBeTruthy()
  expect(dialogLayers(view)).toHaveLength(2)
  expect(layerBy(view, 'xtab-detail-overlay')).toBeTruthy()
  expect(view.nodes().find((node) => node.props['aria-label'] === '搜索组件')!.props.value).toBe('层叠')
  // 底层商城被上层弹窗标记 inert，详情顶栏只保留标题、最大化与关闭。
  const baseOverlay = dialogLayers(view).find((node) => !/xtab-(detail|upload|editor)-overlay/.test(String(node.props.class || '')))!
  expect(baseOverlay.props.inert).toBe(true)
  const detailHead = flattenNodes(detailOverlay).find((node) => node.props.class === 'xtab-store-head')!
  expect(flattenNodes(detailHead).some((node) => node.props['aria-label'] === '返回')).toBe(false)
  expect(flattenNodes(detailHead).map((node) => node.props.title).filter(Boolean)).toEqual(['最大化', '关闭'])

  // 详情点编辑：编辑弹窗叠在详情上方，关闭编辑回到详情。
  view.button('编辑').props.onClick()
  await vi.waitFor(() => expect(view.nodes().some((node) => node.props.id === 'xtab-script-code')).toBe(true))
  expect(dialogLayers(view)).toHaveLength(3)
  expect(layerBy(view, 'xtab-editor-overlay')).toBeTruthy()
  expect(layerBy(view, 'xtab-detail-overlay')!.props.inert).toBe(true)
  view.nodes().find((node) => node.props['aria-label'] === '关闭组件编辑')!.props.onClick()
  await nextTick()
  expect(layerBy(view, 'xtab-editor-overlay')).toBeUndefined()
  expect(layerBy(view, 'xtab-detail-overlay')).toBeTruthy()
  expect(view.close).not.toHaveBeenCalled()

  // 关闭详情回到原商城，搜索关键字保持不变。
  view.nodes().find((node) => node.props['aria-label'] === '关闭组件详情')!.props.onClick()
  await nextTick()
  expect(layerBy(view, 'xtab-detail-overlay')).toBeUndefined()
  expect(dialogLayers(view)).toHaveLength(1)
  expect(view.nodes().find((node) => node.props['aria-label'] === '搜索组件')!.props.value).toBe('层叠')
  expect(view.close).not.toHaveBeenCalled()

  // 上传组件包同样是独立弹窗，关闭后回到商城。
  view.button('上传组件包').props.onClick()
  await nextTick()
  expect(layerBy(view, 'xtab-upload-overlay')).toBeTruthy()
  expect(view.nodes().find((node) => node.props['aria-label'] === '关闭上传组件包')).toBeTruthy()
  view.nodes().find((node) => node.props['aria-label'] === '关闭上传组件包')!.props.onClick()
  await nextTick()
  expect(layerBy(view, 'xtab-upload-overlay')).toBeUndefined()
  expect(dialogLayers(view)).toHaveLength(1)
  expect(view.close).not.toHaveBeenCalled()

  view.nodes().find((node) => node.props['aria-label'] === '关闭组件商城')!.props.onClick()
  await nextTick()
  expect(view.close).toHaveBeenCalledTimes(1)
  expect(view.errors).toEqual([])
})

it('独立弹窗的 Esc 与遮罩只关闭当前顶层弹窗', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const draft = { ...fixtureDraft, id: 'local-esc', name: '层级组件', pluginId: '', updatedAt: 3 }
  vi.spyOn(scriptDraftStore, 'readScriptDraft').mockImplementation(async (id: string) => (id === draft.id ? (draft as any) : null))
  const owned = { ...pendingPlugin(), id: draft.id, name: draft.name, pluginId: '', local: true, status: 0, published: false }
  const view = await mount(initial, undefined, [owned], { list: [] })
  await vi.waitFor(() => expect(storeCard(view, '层级组件')).toBeTruthy())
  const press = (key: string) => {
    const event = { key, preventDefault: vi.fn(), stopPropagation: vi.fn() }
    for (const listener of view.keydowns) listener(event)
    return event
  }
  storeCard(view, '层级组件').props.onClick()
  await nextTick()
  expect(layerBy(view, 'xtab-detail-overlay')).toBeTruthy()
  press('Escape')
  await nextTick()
  expect(layerBy(view, 'xtab-detail-overlay')).toBeUndefined()
  expect(layerBy(view, 'xtab-store-overlay')).toBeTruthy()
  expect(view.close).not.toHaveBeenCalled()

  // 编辑弹窗禁止 Esc 关闭；关闭编辑后回到详情。
  storeCard(view, '层级组件').props.onClick()
  await nextTick()
  view.button('编辑').props.onClick()
  await vi.waitFor(() => expect(view.nodes().some((node) => node.props.id === 'xtab-script-code')).toBe(true))
  press('Escape')
  await nextTick()
  expect(layerBy(view, 'xtab-editor-overlay')).toBeTruthy()
  view.nodes().find((node) => node.props['aria-label'] === '关闭组件编辑')!.props.onClick()
  await nextTick()
  expect(layerBy(view, 'xtab-detail-overlay')).toBeTruthy()

  // 点击详情遮罩只关闭详情，商城底层保留。
  const detailOverlay = layerBy(view, 'xtab-detail-overlay')!
  detailOverlay.props.onClick({ target: detailOverlay, currentTarget: detailOverlay })
  await nextTick()
  expect(layerBy(view, 'xtab-detail-overlay')).toBeUndefined()
  expect(layerBy(view, 'xtab-store-overlay')).toBeTruthy()
  expect(view.close).not.toHaveBeenCalled()

  // 上传弹窗按 Esc 只回到商城。
  view.button('上传组件包').props.onClick()
  await nextTick()
  expect(layerBy(view, 'xtab-upload-overlay')).toBeTruthy()
  press('Escape')
  await nextTick()
  expect(layerBy(view, 'xtab-upload-overlay')).toBeUndefined()
  expect(layerBy(view, 'xtab-store-overlay')).toBeTruthy()
  expect(view.close).not.toHaveBeenCalled()
  expect(view.errors).toEqual([])
})

it('桌面编辑与属性直接打开独立弹窗，不显示组件商城底层', async () => {
  const initial = desktop()
  const entry = structuredClone((initial.navConfig[0].children as Record<string, any>[])[1])
  const editor = await mount(initial, entry)
  await vi.waitFor(() => expect(editor.nodes().some((node) => node.props.id === 'xtab-script-code')).toBe(true))
  expect(dialogLayers(editor)).toHaveLength(1)
  expect(layerBy(editor, 'xtab-editor-overlay')).toBeTruthy()
  expect(editor.nodes().some((node) => node.tag === 'article')).toBe(false)
  expect(editor.nodes().some((node) => node.props['aria-label'] === '搜索组件')).toBe(false)
  editor.nodes().find((node) => node.props['aria-label'] === '关闭组件编辑')!.props.onClick()
  await nextTick()
  expect(editor.close).toHaveBeenCalledTimes(1)
  editor.unmount()

  const properties = await mount(initial, undefined, [], undefined, entry)
  await vi.waitFor(() => expect(properties.nodes().some((node) => node.props.class === 'xtab-detail-page')).toBe(true))
  expect(dialogLayers(properties)).toHaveLength(1)
  expect(layerBy(properties, 'xtab-detail-overlay')).toBeTruthy()
  expect(properties.nodes().some((node) => node.tag === 'article')).toBe(false)
  expect(properties.nodes().some((node) => node.props['aria-label'] === '搜索组件')).toBe(false)
  properties.nodes().find((node) => node.props['aria-label'] === '关闭组件详情')!.props.onClick()
  await nextTick()
  expect(properties.close).toHaveBeenCalledTimes(1)
  expect(properties.errors).toEqual([])
})

it.each([false, true])('仅有本机插件记录时同一作品只显示一张卡片，已提交=%s', async (submitted) => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const cloud = { ...pendingPlugin(), id: 'cloud-single', name: '同一组件', status: 1, published: true }
  const local = { ...cloud, id: 'local-single', pluginId: cloud.id, local: true, status: 0, published: false, submitted }
  const view = await mount(initial, undefined, [cloud, local])
  await vi.waitFor(() => expect(view.nodes().filter((el) => el.tag === 'article')).toHaveLength(1))
  const text = nodeText(storeCard(view, '同一组件'))
  expect(text).not.toContain('副本')
  expect(text).toContain(submitted ? '已发布' : '未提交修改')
  expect(view.errors).toEqual([])
})

it('同名但没有作品关联的独立组件不合并，也不改写用户名称', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const cloud = { ...pendingPlugin(), id: 'cloud-distinct', name: '同名组件' }
  const local = { ...cloud, id: 'local-distinct', local: true, status: 0 }
  const view = await mount(initial, undefined, [cloud, local])
  await vi.waitFor(() => expect(view.nodes().filter((el) => el.tag === 'article')).toHaveLength(2))
  expect(view.nodes().filter((el) => el.tag === 'article').flatMap(flattenNodes).filter((el) => el.props.class === 'xtab-store-title').map(nodeText)).toEqual(['同名组件', '同名组件'])
  expect(view.errors).toEqual([])
})

it('云端作者列表离线缺席但存在关联工作稿时，编辑复用工作稿而非复制作品', async () => {
  const initial = desktop()
  const entry = (initial.navConfig[0].children as any[])[1]
  entry.config.pluginId = 'cloud-offline-owned'
  entry.config.pluginOpenSource = true
  const working = { ...pendingPlugin(), id: 'local-offline-owned', pluginId: entry.config.pluginId, local: true, status: 0, submitted: false, source: source + '\n// latest local' }
  vi.spyOn(draftStore, 'listScriptDrafts').mockResolvedValue([])
  const saved = vi.spyOn(draftStore, 'saveScriptDraft').mockImplementation(async (input: any) => ({ ...input, createdAt: 1, updatedAt: 2 }))
  const view = await mount(initial, entry, [working])
  await vi.waitFor(() => expect(view.nodes().find((node) => node.props.id === 'xtab-script-code')?.props.value).toContain('// latest local'))
  expect(saved).not.toHaveBeenCalled()
  expect(view.change).not.toHaveBeenCalled()
  expect(view.errors).toEqual([])
})

it('仅有本机插件工作稿且无脚本草稿时，原入口可以继续编辑已有源码', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const working = { ...pendingPlugin(), id: 'local-only-edit', pluginId: 'cloud-only-edit', local: true, status: 0, submitted: false, source: source + '\n// plugin work source' }
  const view = await mount(initial, undefined, [working])
  await vi.waitFor(() => expect(storeCard(view, working.name)).toBeTruthy())
  storeCard(view, working.name).props.onClick()
  await nextTick()
  view.button('编辑').props.onClick()
  await vi.waitFor(() => expect(String(view.nodes().find((node) => node.props.id === 'xtab-script-code')?.props.value || '')).toContain('// plugin work source'))
  expect(view.errors).toEqual([])
})

it('较新本机工作稿优先于旧脚本草稿，编辑仍保存到原脚本键', async () => {
  const initial = desktop()
  initial.navConfig[0].children = []
  const cloud = { ...pendingPlugin(), id: 'cloud-latest', status: 1, published: true }
  const old = { ...fixtureDraft, id: 'original-script-key', pluginId: 'local-latest', source: source + '\n// older', updatedAt: 10 }
  const working = { ...cloud, id: 'local-latest', pluginId: cloud.id, local: true, status: 0, submitted: false, source: source + '\n// newest functionality', updatedAt: '2026-12-27T10:00:00Z' }
  vi.spyOn(draftStore, 'listScriptDrafts').mockResolvedValue([old as any])
  vi.spyOn(draftStore, 'readScriptDraft').mockImplementation(async (id) => id === old.id ? old as any : null)
  const saved = vi.spyOn(draftStore, 'saveScriptDraft').mockImplementation(async (input: any) => ({ ...input, createdAt: 1, updatedAt: Date.now() }))
  const view = await mount(initial, undefined, [cloud, working])
  await vi.waitFor(() => expect(view.nodes().filter((node) => node.tag === 'article')).toHaveLength(1))
  view.nodes().find((node) => node.tag === 'article')!.props.onClick()
  await nextTick()
  view.button('编辑').props.onClick()
  await vi.waitFor(() => expect(String(view.nodes().find((node) => node.props.id === 'xtab-script-code')?.props.value || '')).toContain('// newest functionality'))
  view.button('保存').props.onClick()
  await vi.waitFor(() => expect(saved).toHaveBeenCalled())
  expect(saved.mock.calls.at(-1)![0]).toMatchObject({ id: old.id, source: expect.stringContaining('// newest functionality') })
  expect(view.errors).toEqual([])
})

it('缺少脚本草稿仍按实例 pluginId 统计同一组件，不改变 scriptUid', async () => {
  const initial = desktop()
  const cloud = { ...pendingPlugin(), id: 'cloud-count', name: '计数组件' }
  const working = { ...cloud, id: 'local-count', pluginId: cloud.id, local: true, status: 0, submitted: true }
  initial.navConfig[0].children = [{ id: 'card-count', type: 'component', component: 'xtabScript', name: cloud.name, size: '2x2', config: { scriptUid: 'script-missing', pluginId: working.id, localDraft: true } }] as any
  const view = await mount(initial, undefined, [cloud, working])
  await vi.waitFor(() => expect(nodeText(storeCard(view, cloud.name))).toContain('1 个实例'))
  expect(view.change).not.toHaveBeenCalled()
})
