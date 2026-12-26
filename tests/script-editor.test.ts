import { referencePath } from '../tools/reference-path.mjs'
import { afterEach, expect, it } from 'vitest'
import { effectScope, ref, reactive, watch, nextTick } from 'vue'
import fs from 'node:fs'
import vm from 'node:vm'

type View = { type: unknown; props: Record<string, any>; children: any }
const scopes: ReturnType<typeof effectScope>[] = []
afterEach(() => scopes.splice(0).forEach((scope) => scope.stop()))

/** 执行插件商城实际事件处理器，仅替代浏览器渲染、桌面保存和宿主服务。 */
function store(
  options: { builtins?: any[]; installed?: any[]; mine?: any[]; community?: any[]; pagePlugins?: any[]; extension?: boolean } = {},
) {
  const created: any[] = []
  const calls: any[] = []
  const pageCalls: any[] = []
  const listeners: Record<string, (event: any) => void> = {}
  const clipboard: string[] = []
  const sessions: any[] = []
  const opened: string[] = []
  const groups: any[] = options.installed ? [...options.installed] : []
  const h = (type: unknown, props: any, children: any): View => ({ type, props: props || {}, children })
  const builtins = options.builtins ?? [
    { id: 'weather', name: '天气', description: '实时天气、空气质量与七日预报。', category: '生活', size: '2x4' },
  ]
  const context = vm.createContext({
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    Blob,
    CompressionStream,
    DecompressionStream,
    btoa,
    atob,
    crypto,
    ...(options.extension ? { chrome: { runtime: { id: 'test-extension' } } } : {}),
    location: { origin: 'https://xtab.ycwlsoft.com' },
    createDebugSession(settings: any) {
      const session = {
        ...settings,
        token: 'test-token-' + sessions.length,
        port: 17321,
        active: false,
        events: [] as any[],
        start() {
          this.active = true
          settings.onState({ status: 'waiting' })
        },
        stop() {
          this.active = false
          settings.onState({ status: 'closed' })
        },
        publish(event: any) {
          this.events.push(event)
        },
      }
      sessions.push(session)
      return session
    },
    setTimeout,
    clearTimeout,
    h,
    v: h,
    Teleport: 'teleport',
    ref,
    computed: (read: () => any) => ({
      get value() {
        return read()
      },
    }),
    watch,
    unmounted() {},
    nextTick,
    innerWidth: 1200,
    innerHeight: 900,
    navigator: { clipboard: { writeText: async (text: string) => clipboard.push(text) } },
    window: {
      addEventListener(name: string, callback: (event: any) => void) {
        listeners[name] = callback
      },
      removeEventListener() {},
      innerHeight: 900,
      open(url: string) {
        opened.push(url)
      },
      async __XTAB_SERVICE(service: string, params: any = {}) {
        if (service === 'aiBridge.get') return { state: { browser: { id: 'native-editor-browser' } } }
        if (service === 'pagePlugin') {
          pageCalls.push({ ...params })
          return { plugins: options.pagePlugins || [], capability: { available: true, reason: '' }, settings: {} }
        }
        if (service !== 'plugin') return null
        calls.push({ ...params })
        if (params.action === 'list') return { list: options.community || [] }
        if (params.action === 'mine') return { list: options.mine || [] }
        if (params.action === 'save' || params.action === 'publish')
          return {
            ...(params.id?.startsWith('local-') ? { previousLocalId: params.id } : {}),
            plugin: {
              id: 'p1',
              name: params.name ?? '插件',
              description: params.description ?? '',
              category: params.category ?? '工具',
              author: '我',
              version: '1.0.0',
              size: params.size ?? '1x1',
              installs: 0,
              rating: 0,
              published: false,
              status: params.action === 'publish' ? 2 : 0,
              updatedAt: '2026-12-11T00:00:00.000Z',
            },
          }
        return { id: params.id, installs: 0 }
      },
    },
    document: {
      body: { style: {} },
      addEventListener() {},
      removeEventListener() {},
      querySelectorAll: () => [],
      querySelector: () => null,
    },
    dialogIcon: reactive({ visible: true }),
    grid: ref({}),
    active: { value: 'main' },
    nav: () => ({ value: [{ id: 'main', name: '桌面', children: groups }] }),
    BUILTINS: builtins,
    createBuiltin: (id: string) => ({
      type: 'component',
      component: 'xtabBuiltin',
      name: id,
      size: '2x4',
      config: { builtinTemplate: id },
    }),
    ScriptWidget: 'script-preview',
    UrlIconDialog: 'url-icon-dialog',
    BuiltinWidget: 'builtin',
    loadModule: async (path: string) => {
      if (String(path).includes('homeIcon')) return { contextClick: async () => undefined }
      return {
        default: (item: any) => {
          item.id ||= 'created-' + created.length
          groups.push(item)
          created.push(item)
        },
      }
    },
  })
  const read = (file: string) =>
    fs
      .readFileSync(file, 'utf8')
      .replace(/^import .*;\r?\n/gm, '')
      .replaceAll('export async function', 'async function')
      .replaceAll('export function', 'function')
      .replaceAll('export const', 'const')
  vm.runInContext(read('native/icon-size.js') + '\n' + read('native/script-model.js'), context)
  // script-model 已在同一上下文加载，分享模块复用其中的普通 JSON 校验。
  vm.runInContext(read('native/script-share.js').replace("import { jsonValue } from './script-model.js'", ''), context)
  vm.runInContext(read('native/script-highlight.js'), context)
  vm.runInContext(read('native/ai-prompt.js'), context)
  vm.runInContext(read('native/script-debug.js').slice(read('native/script-debug.js').indexOf('function scriptDebugPrompt')), context)
  vm.runInContext(read('native/icon-size-controls.js').replace('export default', 'const SizeControls ='), context)
  context.measureSizeLimits = () => ({ w: 8, h: 6 })
  const scope = effectScope()
  scopes.push(scope)
  scope.run(() =>
    vm.runInContext(
      read('native/add-dialog.js').replace('export default', 'const Store =').replaceAll('import(', 'loadModule(') +
        '\nglobalThis.render = Store.setup();',
      context,
    ),
  )
  const textOf = (children: any): string => {
    if (typeof children === 'string' || typeof children === 'number') return String(children)
    if (Array.isArray(children)) return children.map(textOf).join('')
    if (children && typeof children === 'object' && 'children' in children) return textOf(children.children)
    return ''
  }
  const nodes = (): View[] => {
    const out: View[] = []
    const visit = (value: any) => {
      if (Array.isArray(value)) value.forEach(visit)
      else if (value && typeof value === 'object') {
        out.push(value)
        visit(value.children)
      }
    }
    visit(context.render())
    return out
  }
  const byClass = (name: string) =>
    nodes().find((node) => {
      const value = node.props.class
      const classes = typeof value === 'string' ? value.split(/\s+/).filter(Boolean) : Array.isArray(value) ? value : []
      return name.split(/\s+/).every((item) => classes.includes(item))
    })
  const byText = (label: string) => nodes().find((node) => node.type === 'button' && textOf(node.children) === label)
  const byAria = (label: string) => nodes().find((node) => node.props['aria-label'] === label)
  const boot = async () => {
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()
  }
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
    await nextTick()
  }
  return {
    context,
    created,
    calls,
    pageCalls,
    groups,
    nodes,
    byClass,
    byText,
    byAria,
    listeners,
    clipboard,
    sessions,
    opened,
    textOf,
    boot,
    settle,
  }
}

const code = '// ==UserScript==\n// @name 头部天气\n// @description 从头部读取名称\n// ==/UserScript==\nroot.textContent="天气";'

it('保存草稿不改动桌面，本机草稿提交后同步实例标识', async () => {
  const ui = store()
  await ui.boot()
  ui.byText('创建插件')!.props.onClick()
  await ui.byText('保存')!.props.onClick()
  await ui.settle()
  expect(ui.calls.some((call) => call.action === 'save')).toBe(true)
  // 编辑器不再提供「在桌面中试用」，保存只写插件记录，不往桌面加实例。
  expect(ui.byText('在桌面中试用')).toBeUndefined()
  expect(ui.groups).toHaveLength(0)

  const local = {
    id: 'local-own',
    name: '自建',
    description: '简介',
    category: '工具',
    author: '我',
    size: '1x2',
    version: '1.0.0',
    source: code,
    local: true,
    status: 0,
    published: false,
  }
  const migrated = store({
    mine: [local],
    installed: [{ id: 'i1', component: 'xtabScript', config: { pluginId: local.id, sourceScript: code } }],
  })
  await migrated.boot()
  migrated.byText('编辑')!.props.onClick({ stopPropagation() {} })
  await migrated.settle()
  await migrated.byText('提交审核')!.props.onClick()
  await migrated.settle()
  expect(migrated.groups[0].config).toMatchObject({ pluginId: 'p1', pluginVersion: '1.0.0' })
})

it('直接从桌面编辑本机插件，即使作者列表不可用也按提交回执迁移所有实例', async () => {
  const instances = ['i1', 'i2'].map((id) => ({
    id,
    name: '自建',
    component: 'xtabScript',
    size: '1x2',
    config: { pluginId: 'local-own', sourceScript: code },
  }))
  const ui = store({ installed: instances })
  // 在初次 visible 观察执行前设置右键入口，跳过商城加载作者列表的路径。
  ui.context.dialogIcon.visible = false
  await ui.boot()
  ui.context.dialogIcon.data = { editScript: instances[0] }
  ui.context.dialogIcon.visible = true
  await ui.settle()
  expect(ui.textOf(ui.byClass('xtab-create-state')!.children)).toContain('未发布')
  await ui.byText('提交审核')!.props.onClick()
  await ui.settle()
  expect(ui.groups.map((item) => item.config.pluginId)).toEqual(['p1', 'p1'])
})

it('远端插件离线保存成副本时不迁移其他桌面实例', async () => {
  const own = {
    id: 'p1',
    name: '自建',
    description: '简介',
    category: '工具',
    author: '我',
    size: '1x2',
    version: '1.0.0',
    source: code,
    status: 1,
    published: true,
  }
  const ui = store({
    mine: [own],
    installed: ['i1', 'i2'].map((id) => ({ id, component: 'xtabScript', config: { pluginId: 'p1', sourceScript: code } })),
  })
  const original = ui.context.window.__XTAB_SERVICE
  // 模拟离线回退回执，桌面上既有的远端插件仍应保留原关联。
  ui.context.window.__XTAB_SERVICE = async (service: string, params: any) =>
    params.action === 'save'
      ? { plugin: { ...own, id: 'local-offline', local: true, status: 0, published: false } }
      : original(service, params)
  await ui.boot()
  ui.byText('编辑')!.props.onClick({ stopPropagation() {} })
  await ui.settle()
  await ui.byText('保存')!.props.onClick()
  await ui.settle()
  expect(ui.groups.map((item) => item.config.pluginId)).toEqual(['p1', 'p1'])
})

/** 作者列表与公开列表重叠时仍只显示一份，状态和预览使用作者自己的最新记录。 */
it('全部组件合并自建插件并显示四种状态，未关联市场的桌面脚本也可发现', async () => {
  const mine = [0, 2, 1, 3].map((status) => ({
    id: 'p' + status,
    name: '自建' + status,
    description: '简介',
    category: '工具',
    author: '我',
    size: '1x2',
    version: '1.0.0',
    source: code,
    status,
    published: status === 1,
    reviewReason: status === 3 ? '请补充说明' : '',
  }))
  const ui = store({
    mine,
    community: [{ ...mine[2], source: undefined }],
    installed: [{ id: 'local', component: 'xtabScript', name: '桌面脚本', size: '1x2', config: { sourceScript: code } }],
  })
  await ui.boot()
  expect(ui.nodes().filter((node) => node.type === 'article')).toHaveLength(6)
  const text = ui.textOf(ui.context.render())
  for (const label of ['未发布', '已提交待审核', '已发布', '审核被驳回', '桌面脚本']) expect(text).toContain(label)
  expect(ui.nodes().filter((node) => node.type === 'script-preview')).toHaveLength(5)
  // 作者身份不再贴卡片标签，只保留审核状态标记
  expect(ui.nodes().filter((node) => node.props.class === 'xtab-owned-label')).toHaveLength(0)
})

it('我的插件预览使用独立数据，自建草稿可编辑且卸载不删除作者记录', async () => {
  const own = {
    id: 'p1',
    name: '自建',
    description: '简介',
    category: '工具',
    author: '我',
    size: '1x2',
    version: '1.0.0',
    source: code,
    status: 3,
    published: false,
    reviewReason: '请补充说明',
  }
  const ui = store({
    mine: [own],
    installed: [
      {
        id: 'i1',
        component: 'xtabScript',
        name: '自建',
        size: '2x4',
        config: { pluginId: 'p1', sourceScript: code, scriptStorage: { secret: 'private' } },
      },
      { id: 'w1', component: 'xtabBuiltin', config: { builtinTemplate: 'weather' } },
    ],
  })
  await ui.boot()
  ui.byClass('xtab-fchip action')!.props.onClick()
  await ui.settle()
  expect(ui.textOf(ui.context.render())).toContain('我创建的')
  // 我的插件只展示我创建的组件，已安装的内置与市场组件不再混入。
  expect(ui.nodes().filter((node) => node.props.class === 'xtab-store-art')).toHaveLength(1)
  const preview = ui.nodes().find((node) => node.type === 'script-preview')!
  expect(preview.props.preview).toBe(true)
  expect(preview.props.data.config.scriptStorage).toEqual({})
  await ui.byText('从桌面移除')!.props.onClick()
  await ui.settle()
  expect(ui.textOf(ui.context.render())).toContain('自建')
  ui.byText('编辑')!.props.onClick({ stopPropagation() {} })
  await ui.settle()
  expect(ui.byAria('组件脚本代码')!.props.value).toContain('头部天气')
  expect(ui.textOf(ui.context.render())).toContain('请补充说明')
  await ui.byText('保存')!.props.onClick()
  await ui.settle()
  expect(ui.calls.find((call) => call.action === 'save')?.id).toBe('p1')
})

it('代码高亮区区分 JavaScript 语法并原样显示 HTML 字符串', async () => {
  const ui = store()
  await ui.boot()
  ui.byText('创建插件')!.props.onClick()
  const script =
    code + '\n/* 注释 */\nconst html = "<img src=x onerror=alert(1)>";\nlet n = 42;\nconst tpl = `值 ${n + 1}`;\nconst re = /a[\\/]b+/gi;'
  ui.byAria('组件脚本代码')!.props.onInput({ target: { value: script } })
  const highlight = ui.byClass('xtab-code-highlight')
  expect(highlight).toBeDefined()
  expect(ui.textOf(highlight!.children)).toBe(script + '\n')
  const tokens = (kind: string) =>
    ui
      .nodes()
      .filter((node) => node.props.class === 'xtab-js-' + kind)
      .map((node) => node.children)
  expect(tokens('comment')).toContain('/* 注释 */')
  expect(tokens('keyword')).toContain('const')
  expect(tokens('string')).toContain('"<img src=x onerror=alert(1)>"')
  expect(tokens('number')).toContain('42')
  expect(tokens('number')).toContain('1')
  expect(tokens('regex')).toContain('/a[\\/]b+/gi')
  expect(ui.nodes().some((node) => node.type === 'img' || node.props.innerHTML)).toBe(false)
})

/** 通过真实输入事件检查表单、脚本和最终保存内容是否一致。 */
it('左侧全部设置实时写入头部，保留正文与额外指令，保存内容一致', async () => {
  const ui = store()
  await ui.boot()
  ui.byText('创建插件')!.props.onClick()
  const editor = () => ui.byAria('组件脚本代码')!
  // 创建/编辑表单统一使用「卡片尺寸」，上传页仍保留推荐尺寸文案。
  expect(ui.nodes().some((node) => node.children === '卡片尺寸')).toBe(true)
  const body = '\nconst text = "// @name 正文不变";\nroot.textContent = text;'
  editor().props.onInput({ target: { value: code.split('\nroot.')[0] + '\n// 正文注释' + body } })
  const field = (placeholder: string) => ui.nodes().find((node) => node.props.placeholder === placeholder)!
  field('例如：喝水提醒').props.onInput({ target: { value: '新名称' } })
  field('说明它能做什么').props.onInput({ target: { value: '新简介' } })
  ui.nodes()
    .find((node) => node.type === 'select')!
    .props.onChange({ target: { value: '开发' } })
  ui.byAria('卡片尺寸宽')!.props.onInput({ target: { value: '4' } })
  ui.byAria('卡片尺寸高')!.props.onInput({ target: { value: '3' } })
  expect(editor().props.value).toContain('// @name 新名称')
  expect(editor().props.value).toContain('// @description 新简介')
  expect(editor().props.value).toContain('// @category 开发')
  expect(editor().props.value).toContain('// @size 3x4')
  expect(editor().props.value).toContain('// 正文注释' + body)
  await ui.byText('保存')!.props.onClick()
  expect(ui.calls.find((call) => call.action === 'save')).toMatchObject({
    name: '新名称',
    description: '新简介',
    category: '开发',
    size: '3x4',
    source: editor().props.value,
  })
})

it('右侧头部逐字编辑和清空字段立即更新左侧，未完成输入不被旧值覆盖', async () => {
  const ui = store()
  await ui.boot()
  ui.byText('创建插件')!.props.onClick()
  const edited = code
    .replace('头部天气', '新天气')
    .replace('从头部读取名称', '')
    .replace('// ==/UserScript==', '// @category 生活\n// @size 2x5\n// @require vue3\n// ==/UserScript==')
  ui.byAria('组件脚本代码')!.props.onInput({ target: { value: edited } })
  expect(ui.nodes().find((node) => node.props.placeholder === '例如：喝水提醒')!.props.value).toBe('新天气')
  expect(ui.nodes().find((node) => node.props.placeholder === '说明它能做什么')!.props.value).toBe('')
  expect(ui.nodes().find((node) => node.type === 'select')!.props.value).toBe('生活')
  expect(ui.byAria('卡片尺寸宽')!.props.value).toBe('5')
  expect(ui.byAria('卡片尺寸高')!.props.value).toBe('2')
  await nextTick()
  expect(ui.byAria('组件脚本代码')!.props.value).toBe(edited)
  const partial = edited.replace('2x5', '2x')
  ui.byAria('组件脚本代码')!.props.onInput({ target: { value: partial } })
  expect(ui.byAria('卡片尺寸宽')!.props.value).toBe('')
  expect(ui.byAria('组件脚本代码')!.props.value).toBe(partial)
  await ui.byText('保存')!.props.onClick()
  expect(ui.calls.some((call) => call.action === 'save')).toBe(false)
})

it('名称和简介可以留空，保存时保留空值', async () => {
  const ui = store()
  await ui.boot()
  ui.byText('创建插件')!.props.onClick()
  const field = (placeholder: string) => ui.nodes().find((node) => node.props.placeholder === placeholder)!
  field('例如：喝水提醒').props.onInput({ target: { value: '' } })
  field('说明它能做什么').props.onInput({ target: { value: '' } })
  expect(ui.byAria('组件脚本代码')!.props.value).toContain('// @name ')
  expect(ui.byAria('组件脚本代码')!.props.value).toContain('// @description ')
  await ui.byText('保存')!.props.onClick()
  expect(ui.calls.find((call) => call.action === 'save')).toMatchObject({ name: '', description: '' })
})

it('创建时补齐配置，调试器替换源码也同步左侧', async () => {
  const ui = store()
  await ui.boot()
  ui.byText('创建插件')!.props.onClick()
  const source = ui.byAria('组件脚本代码')!.props.value
  expect(source).toContain('// @category 效率')
  expect(source).toContain('// @size 1x2')
  await ui.sessions[0].onCommand({ method: 'source.set', params: { code } }, new AbortController().signal)
  expect(ui.nodes().find((node) => node.props.placeholder === '例如：喝水提醒')!.props.value).toBe('头部天气')
  expect(ui.nodes().find((node) => node.props.placeholder === '说明它能做什么')!.props.value).toBe('从头部读取名称')
  expect(ui.byAria('卡片尺寸宽')!.props.value).toBe('2')
  expect(ui.byAria('卡片尺寸高')!.props.value).toBe('1')
  await ui.byText('保存')!.props.onClick()
  const saved = ui.calls.find((call) => call.action === 'save')
  expect(saved).toMatchObject({ name: '头部天气', category: '效率', size: '1x2' })
  expect(saved.source).toContain('// @category 效率')
  expect(saved.source).toContain('// @size 1x2')
})

it('商城打开后显示内置组件、顶部筛选和底部操作', async () => {
  const ui = store()
  await ui.boot()
  expect(ui.byText('插件商城')).toBeUndefined()
  expect(ui.nodes().some((node) => node.type === 'h1' && node.children === '插件商城')).toBe(true)
  expect(ui.byClass('xtab-plugin-grid')).toBeTruthy()
  expect(ui.byClass('xtab-store-card')).toBeTruthy()
  expect(ui.byClass('xtab-fchips')).toBeTruthy()
  expect(ui.byText('创建插件')).toBeTruthy()
  expect(ui.byText('上传插件包')).toBeTruthy()
})

it('排序使用自定义下拉，不再渲染原生 select', async () => {
  const ui = store()
  await ui.boot()
  expect(ui.nodes().some((node) => node.type === 'select' && node.props['aria-label'] === '排序')).toBe(false)
  expect(ui.textOf(ui.byClass('xtab-sort-trigger')!.children)).toContain('最热')
  ui.byClass('xtab-sort-trigger')!.props.onClick()
  await nextTick()
  const options = ui.nodes().filter((node) => node.props.role === 'option')
  expect(options.map((node) => ui.textOf(node.children))).toEqual(['最热', '最新', '高分'])
  options[1].props.onClick()
  await ui.settle()
  expect(ui.calls.some((call) => call.action === 'list' && call.sort === 'new')).toBe(true)
  expect(ui.textOf(ui.byClass('xtab-sort-trigger')!.children)).toContain('最新')
})

it('创建页为左信息加预览、右代码两栏布局', async () => {
  const ui = store()
  await ui.boot()
  ui.byText('创建插件')!.props.onClick()
  await nextTick()
  const grid = ui.byClass('xtab-create-grid')!
  expect(grid.children).toHaveLength(2)
  const left = ui.byClass('xtab-create-left')!
  expect(left.children.map((node: any) => node.props.class)).toEqual(['xtab-form-pane', 'xtab-preview-pane'])
  expect(grid.children[1].props.class).toBe('xtab-code-pane')
})

it('创建页默认闭源，保存时提交闭源状态', async () => {
  const ui = store()
  await ui.boot()
  ui.byText('创建插件')!.props.onClick()
  await nextTick()
  const checkbox = ui.nodes().find((node) => node.props?.type === 'checkbox')!
  expect(checkbox).toBeTruthy()
  expect(checkbox.props.checked).toBe(false)
  await ui.byText('保存')!.props.onClick()
  await ui.settle()
  expect(ui.calls.find((call) => call.action === 'save')).toMatchObject({ openSource: false })
})

it('创建页勾选开源后随保存一起提交', async () => {
  const ui = store()
  await ui.boot()
  ui.byText('创建插件')!.props.onClick()
  await nextTick()
  const checkbox = ui.nodes().find((node) => node.props?.type === 'checkbox')!
  expect(checkbox.props.checked).toBe(false)
  checkbox.props.onChange({ target: { checked: true } })
  await ui.settle()
  await ui.byText('保存')!.props.onClick()
  await ui.settle()
  expect(ui.calls.find((call) => call.action === 'save')).toMatchObject({ openSource: true })
})

it('卡片尺寸切换只改变预览容器，推荐尺寸保留星标', async () => {
  const ui = store()
  await ui.boot()
  const tile = () => ui.byClass('xtab-tile')!
  expect(tile().props.style.width).toBe('232px')
  const size1 = ui.nodes().find((node) => node.type === 'button' && node.children === '1×1')!
  size1.props.onClick({ stopPropagation() {} })
  await nextTick()
  expect(tile().props.style.width).toBe('58px')
  const recommended = ui.nodes().find((node) => node.type === 'button' && node.props['data-rec'] === 'true')!
  expect(recommended.children).toBe('4×2')
})
it('商城卡片追加作者声明的支持尺寸并带支持标记', async () => {
  const ui = store({
    builtins: [],
    community: [
      {
        id: 'p-support',
        name: '多尺寸组件',
        description: '声明支持尺寸',
        category: '工具',
        author: '我',
        version: '1.0.0',
        size: '2x2',
        sizes: ['2x3', '2x4'],
        installs: 0,
        rating: 0,
        published: true,
        status: 1,
        updatedAt: '',
        source: '// ==UserScript==\n// @name 多尺寸组件\n// @description 声明支持尺寸\n// ==/UserScript==\n',
        openSource: true,
      },
    ],
  })
  await ui.boot()
  const support = ui.nodes().filter((node) => node.type === 'button' && node.props['data-support'] === 'true')
  expect(support.map((node) => node.children)).toEqual(['3×2', '4×2'])
  const recommended = ui.nodes().find((node) => node.type === 'button' && node.props['data-rec'] === 'true')
  expect(recommended?.children).toBe('2×2')
  // 默认档位仍保留，只是不带推荐或支持标记。
  for (const label of ['1×1', '2×1', '1×2']) {
    const node = ui.nodes().find((item) => item.type === 'button' && item.children === label)
    expect(node?.props['data-rec']).toBeUndefined()
    expect(node?.props['data-support']).toBeUndefined()
  }
})

it('详情同时显示预览和代码，复制代码写入剪贴板', async () => {
  const ui = store()
  await ui.boot()
  ui.byClass('xtab-store-card')!.props.onClick()
  await nextTick()
  expect(ui.byClass('xtab-detail-stage')).toBeTruthy()
  const codeNode = ui.byClass('xtab-detail-code')
  expect(codeNode).toBeTruthy()
  expect(ui.textOf(codeNode!.children)).toContain('原生实现')
  await ui.byText('复制代码')!.props.onClick()
  await ui.settle()
  expect(ui.clipboard[0]).toContain('@name 天气')
})

it('闭源组件详情不展示源码或复制代码，只说明不可查看', async () => {
  const item = {
    id: 'p-closed1234567890',
    name: '闭源时钟',
    description: '只能使用',
    category: '工具',
    author: '作者',
    version: '1.0.0',
    size: '1x2',
    installs: 0,
    rating: 0,
    published: true,
    status: 1,
    openSource: false,
    hasPackage: true,
  }
  const ui = store({ community: [item] })
  await ui.boot()
  const card = ui.nodes().find((node) => node.type === 'article' && ui.textOf(node.children).includes('闭源时钟'))!
  card.props.onClick()
  await ui.settle()
  expect(ui.byClass('xtab-closed-note')).toBeTruthy()
  expect(ui.byText('复制代码')).toBeUndefined()
  expect(ui.byText('下载 zip')).toBeUndefined()
  expect(ui.byClass('xtab-detail-code')!.props.class).toContain('is-closed')
})

it('添加内置组件后商城卡片显示可用的从桌面移除按钮', async () => {
  const ui = store()
  await ui.boot()
  const installButton = ui.byClass('xtab-store-install')!
  expect(String(installButton.props.class)).not.toContain('is-remove')
  installButton.props.onClick({ stopPropagation() {} })
  await ui.settle()
  expect(ui.created).toHaveLength(1)
  expect(ui.groups).toHaveLength(1)
  expect(ui.byClass('xtab-store-install')!.children).toBe('从桌面移除')
  expect(ui.byClass('xtab-store-install')!.props.disabled).toBe(false)
  // 已安装后移除按钮使用中性灰样式，与「添加到桌面」区分
  expect(String(ui.byClass('xtab-store-install')!.props.class)).toContain('is-remove')
})

it('商城卡片和详情可直接从桌面移除，移除后恢复添加按钮', async () => {
  const ui = store()
  await ui.boot()
  ui.byText('添加到桌面')!.props.onClick({ stopPropagation() {} })
  await ui.settle()
  expect(ui.groups).toHaveLength(1)
  ui.byText('从桌面移除')!.props.onClick({ stopPropagation() {} })
  await ui.settle()
  expect(ui.groups).toHaveLength(0)
  expect(ui.byText('添加到桌面')).toBeDefined()
  ui.byClass('xtab-store-card')!.props.onClick()
  await ui.settle()
  ui.byClass('xtab-detail-install')!.props.onClick()
  await ui.settle()
  expect(ui.groups).toHaveLength(1)
  expect(ui.byClass('xtab-detail-install')!.children).toBe('从桌面移除')
  expect(ui.byClass('xtab-detail-install')!.props.disabled).toBe(false)
  ui.byClass('xtab-detail-install')!.props.onClick()
  await ui.settle()
  expect(ui.groups).toHaveLength(0)
  expect(ui.byClass('xtab-detail-install')!.children).toBe('添加到桌面')
})

it('已安装筛选只展示非内置实例，移除后回到空状态', async () => {
  const ui = store({
    installed: [
      {
        id: 'i1',
        type: 'component',
        component: 'xtabScript',
        name: '页面脚本',
        size: '1x2',
        config: { pluginId: 'p-installed', sourceScript: code },
      },
      {
        id: 'w1',
        type: 'component',
        component: 'xtabBuiltin',
        name: '天气',
        size: '2x4',
        config: { builtinTemplate: 'weather' },
      },
    ],
  })
  await ui.boot()
  const installedChip = ui.nodes().find(
    (node) =>
      node.type === 'button' &&
      String(node.props.class || '').includes('xtab-fchip') &&
      ui.textOf(node.children).startsWith('已安装'),
  )!
  expect(installedChip).toBeTruthy()
  installedChip.props.onClick()
  await nextTick()
  // 官方内置不计入已安装筛选，只展示有实例的非内置组件。
  expect(ui.nodes().filter((node) => node.props.class === 'xtab-store-art')).toHaveLength(1)
  const card = ui.byClass('xtab-lib-card')!
  expect(ui.textOf(card.children)).toContain('1 个实例')
  await ui.byText('从桌面移除')!.props.onClick()
  await ui.settle()
  expect(ui.groups).toHaveLength(1)
  expect(ui.byClass('xtab-lib-card')).toBeUndefined()
  expect(ui.textOf(ui.context.render())).toContain('还没有已安装的插件')
})

it('创建页运行真实预览，保存后提交进入待审核且可重新提交', async () => {
  const ui = store()
  await ui.boot()
  ui.byText('创建插件')!.props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 650))
  await nextTick()
  expect(ui.byClass('xtab-create-page')).toBeTruthy()
  const preview = ui.nodes().find((node) => node.type === 'script-preview')!
  expect(preview.props.data.name).toBe('我的计数器')
  await ui.byText('保存')!.props.onClick()
  await ui.settle()
  expect(ui.calls.some((call) => call.action === 'save')).toBe(true)
  await ui.byText('提交审核')!.props.onClick()
  await ui.settle()
  expect(ui.calls.some((call) => call.action === 'publish')).toBe(true)
  expect(ui.byText('重新提交审核')).toBeTruthy()
  expect(ui.textOf(ui.byClass('xtab-create-state')!.children)).toBe('已提交待审核 v1.0.0')
})

it('帮助浮层展示文档与调试会话，复制按钮独立可用', async () => {
  const ui = store()
  await ui.boot()
  ui.byText('创建插件')!.props.onClick()
  await nextTick()
  ui.byText('帮助')!.props.onClick({
    currentTarget: { getBoundingClientRect: () => ({ bottom: 140, top: 120, right: 600 }) },
  })
  await nextTick()
  const tooltip = ui.byClass('xtab-prompt-popover')!
  const prompt = ui.textOf(tooltip.children)
  for (const text of ['帮我开发 xTab 自定义组件', 'https://xtab.ycwlsoft.com/site/widget-doc.html', 'test-token-0', '17321'])
    expect(prompt).toContain(text)
  await ui.byAria('复制 AI 提示词')!.props.onClick()
  expect(ui.clipboard[0]).toContain('test-token-0')
  expect(ui.clipboard[0]).toContain('当前 xTab 识别码（browserId）：native-editor-browser')
})

it('连接指示灯提供关联提示，连接、断开和恢复按状态变化提醒', async () => {
  const ui = store()
  await ui.boot()
  ui.byText('创建插件')!.props.onClick()
  const session = ui.sessions[0]
  const tooltip = () => ui.nodes().find((node) => node.props.role === 'tooltip')!
  expect(ui.byAria('调试等待连接')!.props['aria-describedby']).toBe(tooltip()?.props.id)
  expect(ui.textOf(tooltip()?.children)).toContain('等待 AI IDE 启动本地服务')
  expect(ui.byClass('xtab-store-toast')).toBeUndefined()
  session.onState({ status: 'connected', message: 'WebSocket' })
  expect(ui.byClass('xtab-store-toast')!.children).toBe('调试连接成功')
  expect(ui.byAria('调试已连接')).toBeDefined()
  expect(ui.textOf(tooltip().children)).toContain('WebSocket')
  // 用保存后的通知检测重复状态是否抢占提示，执行实际保存处理器。
  await ui.byText('保存')!.props.onClick()
  await ui.settle()
  session.onState({ status: 'connected', message: 'WebSocket' })
  expect(ui.byClass('xtab-store-toast')!.children).toBe('草稿已保存')
  session.onState({ status: 'waiting', message: 'Failed to fetch' })
  expect(ui.byClass('xtab-store-toast')!.children).toBe('调试连接已断开，正在重连')
  expect(ui.byAria('调试已断开')).toBeDefined()
  expect(ui.textOf(tooltip().children)).toContain('正在自动重连')
  await ui.byText('保存')!.props.onClick()
  await ui.settle()
  session.onState({ status: 'waiting', message: 'Failed to fetch' })
  expect(ui.byClass('xtab-store-toast')!.children).toBe('草稿已保存')
  session.onState({ status: 'connected', message: 'HTTP' })
  expect(ui.byClass('xtab-store-toast')!.children).toBe('调试连接已恢复')
})

it('尚未连接时重试不提醒，新会话忽略旧会话的状态回调', async () => {
  const ui = store()
  await ui.boot()
  ui.byText('创建插件')!.props.onClick()
  const oldSession = ui.sessions[0]
  oldSession.onState({ status: 'waiting', message: 'Failed to fetch' })
  expect(ui.byClass('xtab-store-toast')).toBeUndefined()
  ui.byAria('返回')!.props.onClick()
  ui.byText('创建插件')!.props.onClick()
  oldSession.onState({ status: 'connected', message: 'WebSocket' })
  expect(ui.byAria('调试等待连接')).toBeDefined()
  expect(ui.byClass('xtab-store-toast')).toBeUndefined()
  ui.sessions[1].onState({ status: 'connected', message: 'WebSocket' })
  expect(ui.byClass('xtab-store-toast')!.children).toBe('调试连接成功')
})

it('调试会话在创建页连接，返回商城即停止且旧命令失效', async () => {
  const ui = store()
  await ui.boot()
  ui.byText('创建插件')!.props.onClick()
  await nextTick()
  const session = ui.sessions[0]
  expect(session.active).toBe(true)
  await session.onCommand({ method: 'source.set', params: { code } }, new AbortController().signal)
  expect(ui.nodes().find((node) => node.type === 'textarea')!.props.value).toBe(code)
  await nextTick()
  const preview = ui.nodes().find((node) => node.type === 'script-preview')!
  preview.props.onDebug({ type: 'log', args: ['hello'] })
  expect(session.events[0]).toMatchObject({ type: 'log', args: ['hello'], version: 1 })
  ui.byAria('返回')!.props.onClick()
  expect(session.active).toBe(false)
  await expect(session.onCommand({ method: 'run' }, new AbortController().signal)).rejects.toThrow()
})

it('调试已连接时关闭只最小化到右下角，点击迷你窗恢复且不中断调试', async () => {
  const ui = store()
  await ui.boot()
  ui.byText('创建插件')!.props.onClick()
  await nextTick()
  const session = ui.sessions[0]
  session.onState({ status: 'connected', message: 'WebSocket' })
  ui.byAria('关闭插件商城')!.props.onClick()
  expect(ui.context.dialogIcon.visible).toBe(false)
  expect(ui.byClass('xtab-store-toast')!.children).toBe('当前 AI 正在编辑插件，已最小化到右下角，点击可恢复')
  expect(ui.byClass('xtab-library-overlay xtab-store-overlay is-minimized')).toBeDefined()
  expect(ui.textOf(ui.byClass('xtab-store-mini')!.children)).toContain('AI 正在编辑插件')
  // 断开连接和继续同步源码都不自动恢复窗口，调试会话保持可用。
  session.onState({ status: 'waiting', message: 'Failed to fetch' })
  await session.onCommand({ method: 'source.set', params: { code } }, new AbortController().signal)
  expect(ui.byClass('xtab-store-mini')).toBeDefined()
  expect(ui.nodes().find((node) => node.type === 'textarea')!.props.value).toBe(code)
  ui.byClass('xtab-store-mini')!.props.onClick()
  await ui.settle()
  expect(ui.context.dialogIcon.visible).toBe(true)
  expect(ui.byClass('xtab-store-mini')).toBeUndefined()
  expect(ui.byClass('xtab-library-overlay xtab-store-overlay is-minimized')).toBeUndefined()
  expect(session.active).toBe(true)
})

it('AI 调试结束后自动保存改动，未改动或重复断开都不再保存', async () => {
  const ui = store()
  await ui.boot()
  ui.byText('创建插件')!.props.onClick()
  await nextTick()
  const session = ui.sessions[0]
  const saves = () => ui.calls.filter((call) => call.action === 'save')
  // 只连接后断开、没有改动：不写入插件记录。
  session.onState({ status: 'connected', message: 'WebSocket' })
  session.onState({ status: 'waiting', message: 'Failed to fetch' })
  await ui.settle()
  expect(saves()).toHaveLength(0)
  session.onState({ status: 'connected', message: 'WebSocket' })
  await session.onCommand({ method: 'source.set', params: { code } }, new AbortController().signal)
  session.onState({ status: 'waiting', message: 'Failed to fetch' })
  await ui.settle()
  expect(saves()).toHaveLength(1)
  expect(ui.byClass('xtab-store-toast')!.children).toBe('AI 编辑已自动保存')
  // 重新连接但没有新改动，再次断开不重复保存。
  session.onState({ status: 'connected', message: 'WebSocket' })
  session.onState({ status: 'waiting', message: 'Failed to fetch' })
  await ui.settle()
  expect(saves()).toHaveLength(1)
})

it('AI 结束编辑本机自定义脚本时直接写回桌面', async () => {
  const instance = { id: 'i1', name: '自建', component: 'xtabScript', size: '1x2', config: { sourceScript: code } }
  const ui = store({ installed: [instance] })
  ui.context.dialogIcon.visible = false
  await ui.boot()
  ui.context.dialogIcon.data = { editCustom: instance }
  ui.context.dialogIcon.visible = true
  await ui.settle()
  const session = ui.sessions[0]
  session.onState({ status: 'connected', message: 'HTTP' })
  await session.onCommand({ method: 'source.set', params: { code: code.replace('天气', '更新') } }, new AbortController().signal)
  session.onState({ status: 'waiting', message: 'Failed to fetch' })
  await ui.settle()
  expect(ui.groups[0].config.sourceScript).toContain('更新')
  expect(ui.calls.some((call) => call.action === 'save')).toBe(false)
  expect(ui.byClass('xtab-store-toast')!.children).toBe('AI 编辑已自动保存到本地')
})

it('最小化期间右键编辑其它插件会恢复窗口并切换编辑目标', async () => {
  const otherCode = code.replace('天气', '另一个组件')
  const other = { id: 'other', name: '另一个组件', component: 'xtabScript', config: { sourceScript: otherCode } }
  const ui = store({ installed: [other] })
  await ui.boot()
  ui.byText('创建插件')!.props.onClick()
  await nextTick()
  ui.sessions[0].onState({ status: 'connected', message: 'WebSocket' })
  ui.byAria('关闭插件商城')!.props.onClick()
  await ui.settle()
  expect(ui.byClass('xtab-store-mini')).toBeDefined()
  ui.context.dialogIcon.data = { editCustom: other }
  ui.context.dialogIcon.visible = true
  await ui.settle()
  expect(ui.context.dialogIcon.visible).toBe(true)
  expect(ui.byClass('xtab-store-mini')).toBeUndefined()
  expect(ui.nodes().find((node) => node.type === 'textarea')!.props.value).toContain('另一个组件')
})

it('调试未连接时关闭仍然直接关闭弹窗', async () => {
  const ui = store()
  await ui.boot()
  ui.byText('创建插件')!.props.onClick()
  await nextTick()
  ui.byAria('关闭插件商城')!.props.onClick()
  expect(ui.context.dialogIcon.visible).toBe(false)
  expect(ui.byClass('xtab-store-mini')).toBeUndefined()
})

it('网址图标仍由独立弹窗处理', async () => {
  const ui = store()
  ui.context.dialogIcon.visible = false
  await nextTick()
  ui.context.dialogIcon.data = { mode: 'icon', editIcon: { id: 'url' } }
  ui.context.dialogIcon.visible = true
  await nextTick()
  expect(ui.nodes().some((node) => node.type === 'url-icon-dialog')).toBe(true)
})

it.each([
  { type: 'icon' },
  { type: 'text' },
  { type: 'icon', customIcon: true },
  { type: 'component', component: 'xtabScript', customIcon: true },
])('右键编辑按真实桌面类型分流：%j', async (fields) => {
  const ui = store()
  await ui.boot()
  ui.context.dialogIcon.visible = false
  await nextTick()
  const item = { id: 'existing', name: 'YouTube', url: 'https://www.youtube.com/', ...fields }
  // 执行交付代码的编辑分支，覆盖右键参数到弹窗的接线，避免只测试手工拼装的 mode。
  const source = fs.readFileSync(referencePath('public/xtab/chunks/homeIcon-D1cK9kkC.js'), 'utf8')
  const edit = source.match(/const E=(async\(d,r,p\)=>\{.*?)p&&p\(d,r\);/s)
  expect(edit).not.toBeNull()
  const context = vm.createContext({ loadModule: async () => ({ dialogIcon: ui.context.dialogIcon }) })
  const contextClick = vm.runInContext('(' + edit![1].replaceAll('import(', 'loadModule(') + '})', context)
  await contextClick({ key: 'edit' }, item)
  await nextTick()
  const dialog = ui.nodes().find((node) => node.type === 'url-icon-dialog')
  if (fields.component === 'xtabScript') {
    expect(dialog).toBeUndefined()
    expect(ui.nodes().some((node) => node.type === 'textarea')).toBe(true)
  } else {
    expect(dialog).toBeDefined()
    expect(dialog!.props.item).toMatchObject(item)
    expect(ui.nodes().some((node) => node.type === 'textarea')).toBe(false)
    expect(ui.sessions).toHaveLength(0)
  }
})

it('设置专用弹窗禁用隐式关闭，保留原组件的 setup 和显式关闭接口', async () => {
  const setup = () => ({ handleClose() {} })
  const original = { props: { modelValue: Boolean, closeOnClickModal: { default: true } }, setup }
  const context = vm.createContext({
    defineAsyncComponent: (loader: () => Promise<unknown>) => loader,
    preload: (loader: () => Promise<unknown>) => loader(),
    loadModule: async () => ({ E: original }),
  })
  const source = fs
    .readFileSync('native/settings-dialog.js', 'utf8')
    .replace(/^import .*;\r?\n/gm, '')
    .replace('export default', 'globalThis.loadDialog =')
    .replace('import(', 'loadModule(')
  vm.runInContext(source, context)
  const dialog = await context.loadDialog()
  expect(dialog.props.closeOnClickModal.default).toBe(false)
  expect(dialog.props.closeOnPressEscape.default).toBe(false)
  expect(dialog.props.modelValue).toBe(Boolean)
  expect(dialog.setup).toBe(setup)
  expect(original.props.closeOnClickModal.default).toBe(true)
})

it('脚本身份仍只来自头部，宽高范围允许单格', () => {
  const { context } = store()
  const old = { min: { w: 1, h: 1 }, max: { w: 1, h: 4 } }
  expect(context.componentSizeBounds(old, { w: 8, h: 6 }, 'xtabScript')).toEqual(old)
  expect(context.componentSizeBounds(old, { w: 8, h: 6 }, '')).toEqual(old)
  expect(context.componentSizeBounds(undefined, { w: 1, h: 1 }, 'xtabScript')).toEqual({ min: { w: 1, h: 1 }, max: { w: 1, h: 1 } })
})

it('网页版把仅扩展可用的插件标为只读，安装入口改为扩展引导', async () => {
  const pagePlugin = {
    id: 'page-plugin',
    name: '页面脚本',
    description: '在匹配的网页里运行',
    category: '工具',
    author: '我',
    version: '1.0.0',
    size: '1x1',
    installs: 0,
    rating: 0,
    extensionOnly: true,
  }
  const ui = store({ community: [pagePlugin] })
  await ui.boot()
  expect(ui.textOf(ui.byClass('xtab-web-only')!.children)).toBe('仅扩展可用')
  const install = ui.byText('安装扩展后可用')!
  expect(install).toBeTruthy()
  install.props.onClick({ stopPropagation() {} })
  expect(ui.opened).toEqual(['https://xtab.ycwlsoft.com/site/'])
  expect(ui.groups).toHaveLength(0)
  // 卡片仍可打开详情，详情页同样只读。
  const card = ui.nodes().find((node) => node.props.class === 'xtab-store-card' && ui.textOf(node.children).includes('页面脚本'))!
  card.props.onClick()
  await nextTick()
  expect(ui.byClass('xtab-detail-stage')).toBeTruthy()
  expect(ui.nodes().some((node) => ui.textOf(node.children).includes('该插件需要安装 xTab 扩展后才能使用'))).toBe(true)
  expect(ui.byText('安装扩展后可用')).toBeTruthy()
  expect(ui.byText('添加到桌面')).toBeUndefined()
})

const pagePluginItem = {
  id: 'page-plugin-2',
  name: '页面脚本',
  description: '在匹配的网页里运行',
  category: '工具',
  author: '我',
  version: '1.0.0',
  size: '1x1',
  installs: 0,
  rating: 0,
  extensionOnly: true,
  source:
    '// ==UserScript==\n// @name 页面脚本\n// @description 在匹配的网页里运行\n// @match https://a.test/*\n// ==/UserScript==\nroot.textContent="1";',
}

it('扩展内添加网页组件后恢复桌面身份，由宿主统一准备', async () => {
  const ui = store({ extension: true, community: [pagePluginItem] })
  await ui.boot()
  const card = ui.nodes().find((node) => node.props.class === 'xtab-store-card' && ui.textOf(node.children).includes('页面脚本'))!
  const inside: any[] = []
  const visit = (value: any) => {
    if (Array.isArray(value)) value.forEach(visit)
    else if (value && typeof value === 'object') {
      inside.push(value)
      visit(value.children)
    }
  }
  visit(card.children)
  const install = inside.find((node) => node.props.class === 'xtab-store-install')!
  expect(ui.textOf(install.children)).toBe('添加到桌面')
  install.props.onClick({ stopPropagation() {} })
  await ui.settle()
  expect(ui.groups).toHaveLength(1)
  expect(ui.pageCalls.some((call) => call.action === 'restoreDesktop' && call.id === 'page-plugin-2')).toBe(true)
  expect(ui.pageCalls.some((call) => call.action === 'install')).toBe(false)
})

it('我的插件只在网格中展示组件，不再单独列出网页插件分区', async () => {
  const ui = store({
    extension: true,
    pagePlugins: [
      { id: 'page-plugin-2', name: '页面脚本', version: '1.0.0', matches: ['https://a.test/*'], enabled: true, siteDisabled: ['a.test'] },
    ],
  })
  await ui.boot()
  ui.byClass('xtab-fchip action')!.props.onClick()
  await ui.settle()
  const text = ui.textOf(ui.context.render())
  expect(text).not.toContain('网页插件')
  expect(text).not.toContain('已停用站点')
  expect(ui.byClass('xtab-page-plugin-row')).toBeUndefined()
})
