import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'
import { createDesktop } from '../src/native-model'
import { reactive, ref, watch } from 'vue'

it('分组布局完成后仍只创建已访问组件；切组保留旧实例，拖拽也不预加载未访问分组', () => {
  const source = readFileSync('src/desktop/DesktopShell.vue', 'utf8')
  const declarations = source.slice(source.indexOf('const activeGroup ='), source.indexOf('/** 分组面板在'))
  const context = vm.createContext({ ref, reactive, watch, props: { desktop: {} }, activeGroupId: () => 'a', desktopGroups: () => [] })
  vm.runInContext(ts.transpileModule(declarations, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
  const expression = source.match(/v-for="entry in ([^"]+)"/)![1]
  // 执行模板的真实循环表达式；模拟高度测量完成，而非只验证第一帧。
  const render = () =>
    vm.runInContext(
      `(() => { const activeGroup = ${JSON.stringify(context.active)}; const groupsReady = true;
    const dragId = ${JSON.stringify(context.drag || '')}; const local = {}; const visibleGroupEntries = (_d, id) => [id];
    return ['a','b','c'].flatMap(id => { const group = {id}; return (${expression}); }); })()`,
      context,
    )
  context.active = 'a'
  expect(render()).toEqual(['a'])
  vm.runInContext("activeGroup.value='b'", context)
  context.active = 'b'
  expect(render()).toEqual(['a', 'b'])
  context.drag = 'entry'
  expect(render()).toEqual(['a', 'b'])
})

/** 执行 SFC 中实际声明，检查持久化状态和宿主分支，不复制待测算法。 */
function functions(path: string, names: string[]) {
  const source = readFileSync(path, 'utf8').match(/<script[^>]*>([\s\S]*?)<\/script>/)![1]
  const ast = ts.createSourceFile(path + '.ts', source, ts.ScriptTarget.Latest, true)
  return ts.transpileModule(
    ast.statements
      .filter((node) => ts.isFunctionDeclaration(node) && names.includes(node.name?.text || ''))
      .map((node) => node.getText(ast))
      .join('\n'),
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
  ).outputText
}

/** 串起真实账号提交、宿主状态接纳和桌面重建，只替换网络与资源释放。 */
function accountFlow(sameAccount = false) {
  const snapshot = { navConfig: [], baseConfig: {} }
  const previous = {
    key: sameAccount ? 'user:42' : 'guest',
    profile: sameAccount ? { userId: '42' } : null,
    document: { snapshot, version: 1, authExpired: sameAccount },
  }
  const next = { key: 'user:42', profile: { userId: '42' }, document: { snapshot, version: 2, authExpired: false } }
  const ticks: (() => void)[] = []
  const context = vm.createContext({
    state: ref(previous),
    props: { state: previous },
    busy: ref(false),
    forceLogout: ref(false),
    secret: ref('secret'),
    password: ref('secret'),
    active: true,
    request: vi.fn(async () => next),
    emit: vi.fn(),
    startCountdown: vi.fn(),
    refresh: vi.fn(),
    settingsOpen: ref(true),
    settingsTab: ref('account'),
    menu: ref(),
    ownShell: ref(),
    accountTarget: ref({}),
    reopenAccount: false,
    ready: ref(true),
    editing: true,
    draft: undefined,
    ownDraft: ref(),
    pending: undefined,
    blocked: false,
    revision: 0,
    lastSnapshot: JSON.stringify(snapshot),
    startupRequested: true,
    location: { hash: '#account' },
    panel: ref(''),
    stable: JSON.stringify,
    clearExitCheckpoints: vi.fn(),
    showCloudUpdate: vi.fn(),
    releaseWallpaperUrls: vi.fn(),
    releasePickerWallpaperUrls: vi.fn(),
    disposeScriptNetwork: vi.fn(),
    disposeWebsiteIconRenders: vi.fn(),
    disposeScriptPageRenders: vi.fn(),
    nextTick: (callback: () => void) => ticks.push(callback),
  })
  vm.runInContext(functions('src/desktop/DesktopShell.vue', ['openSettings', 'closeSettings']), context)
  vm.runInContext(functions('src/App.vue', ['baselineSnapshot', 'accountState', 'reloadDesktop', 'initialize']), context)
  vm.runInContext(functions('src/components/AccountPanel.vue', ['run']), context)
  context.ownShell.value = { openSettings: context.openSettings, closeSettings: context.closeSettings }
  context.emit.mockImplementation((event: string, ...args: unknown[]) => {
    if (event === 'state') context.accountState(...args)
  })
  return {
    context,
    flush: () => {
      while (ticks.length) ticks.shift()!()
    },
  }
}

it.each(['password', 'email'])('成功 %s 登录后关闭设置，桌面重建与 #account 入口不再重开', async (mode) => {
  const { context, flush } = accountFlow()
  await context.run({ type: 'login', mode })
  flush()
  expect(context.state.value.key).toBe('user:42')
  expect(context.settingsOpen.value).toBe(false)
  expect(context.accountTarget.value).toBeNull()
  expect(context.secret.value).toBe('')
  expect(context.reopenAccount).toBe(false)
})

it('邮箱注册成功同样关闭设置并回到桌面', async () => {
  const { context, flush } = accountFlow()
  await context.run({ type: 'register' })
  flush()
  expect(context.state.value.key).toBe('user:42')
  expect(context.settingsOpen.value).toBe(false)
  expect(context.password.value).toBe('')
})

it('同账号过期后重新登录、无需重建桌面时也关闭设置', async () => {
  const { context, flush } = accountFlow(true)
  await context.run({ type: 'login', mode: 'password' })
  flush()
  expect(context.revision).toBe(0)
  expect(context.settingsOpen.value).toBe(false)
  expect(context.state.value.document.authExpired).toBe(false)
})

it('登录失败保留设置、输入与原账号状态', async () => {
  const { context, flush } = accountFlow()
  context.request.mockRejectedValue(new Error('登录失败'))
  await context.run({ type: 'login', mode: 'password' })
  flush()
  expect(context.settingsOpen.value).toBe(true)
  expect(context.secret.value).toBe('secret')
  expect(context.state.value.key).toBe('guest')
  expect(context.emit.mock.calls.some(([event]: string[]) => event === 'error')).toBe(true)
})

it.each(['sendEmail', 'sync', 'logout'])('%s 成功不触发登录后的自动关闭', async (type) => {
  const { context, flush } = accountFlow()
  context.request.mockResolvedValue(context.props.state)
  await context.run({ type })
  flush()
  expect(context.settingsOpen.value).toBe(true)
})

it('首次打开 #account 仍显示设置，后续重建不重复消费入口', () => {
  const { context, flush } = accountFlow()
  context.startupRequested = false
  context.settingsOpen.value = false
  context.initialize()
  flush()
  expect(context.settingsOpen.value).toBe(true)
  context.closeSettings()
  context.initialize()
  flush()
  expect(context.settingsOpen.value).toBe(false)
})

it('首次打开 #history 仍显示历史面板，关闭后的桌面重建不重开', () => {
  const { context, flush } = accountFlow()
  context.startupRequested = false
  context.location.hash = '#history'
  context.initialize()
  flush()
  expect(context.panel.value).toBe('history')
  context.panel.value = ''
  context.initialize()
  flush()
  expect(context.panel.value).toBe('')
})

it('壁纸颜色更新根变量，只有纯色按原版无前缀键保存侧栏颜色', () => {
  const localStorage = { setItem: vi.fn() }
  const context = vm.createContext({
    local: { value: { baseConfig: { wallpaper: { type: 3 } } } },
    wallpaperColors: { value: {} },
    localStorage,
  })
  vm.runInContext(functions('src/desktop/DesktopShell.vue', ['applyWallpaperColors']), context)
  vm.runInContext('applyWallpaperColors({bg:"0,0,0",text:"#fff"})', context)
  expect(context.wallpaperColors.value).toEqual({ bg: '0,0,0', text: '#fff' })
  expect(localStorage.setItem).toHaveBeenCalledExactlyOnceWith('sidebarColor', JSON.stringify({ bg: '0,0,0', text: '#fff' }))
  context.local.value.baseConfig.wallpaper.type = 1
  vm.runInContext('applyWallpaperColors({bg:"34,34,34",text:"#fff"})', context)
  expect(context.wallpaperColors.value.bg).toBe('34,34,34')
  expect(localStorage.setItem).toHaveBeenCalledTimes(1)
})

it('扩展搜索消息切换搜索覆盖层，忽略无关消息与忙碌状态', () => {
  const context = vm.createContext({ props: { blocked: false }, localSearchOpen: { value: false } })
  vm.runInContext(functions('src/desktop/DesktopShell.vue', ['onOverlayMessage']), context)
  vm.runInContext('onOverlayMessage({type:"openXtabOverlay"})', context)
  expect(context.localSearchOpen.value).toBe(true)
  vm.runInContext('onOverlayMessage({type:"other"})', context)
  expect(context.localSearchOpen.value).toBe(true)
  vm.runInContext('onOverlayMessage({type:"openXtabOverlay"})', context)
  expect(context.localSearchOpen.value).toBe(false)
  context.props.blocked = true
  vm.runInContext('onOverlayMessage({type:"openXtabOverlay"})', context)
  expect(context.localSearchOpen.value).toBe(false)
})

it('自有桌面截图定位走 Shell，无 iframe 时不会拒绝为桌面未加载', async () => {
  const getItemRect = vi.fn(async () => ({ found: false }))
  const iframeRect = vi.fn(async () => ({ found: false }))
  const context = vm.createContext({ ownDesktop: { value: true }, ownShell: { value: { getItemRect } }, iframeRect })
  vm.runInContext(functions('src/App.vue', ['screenshotItem']), context)
  await expect(vm.runInContext('screenshotItem({itemId:"target",groupId:"second"})', context)).rejects.toThrow('组件不在当前桌面可见区域')
  expect(getItemRect).toHaveBeenCalledExactlyOnceWith('target', 'second')
  expect(iframeRect).not.toHaveBeenCalled()
})

it('自有元素定位切到目标分组、滚入视口并返回真实矩形，卸载后不返回旧节点', async () => {
  const element = {
    getAttribute: () => 'target',
    scrollIntoView: vi.fn(),
    getBoundingClientRect: () => ({ x: 10, y: 20, width: 80, height: 90 }),
    querySelector: () => ({ textContent: ' 测试图标 ' }),
  }
  const root = { querySelectorAll: () => [element], contains: () => true }
  const context = vm.createContext({
    props: { blocked: false },
    desktopRoot: { value: root },
    groups: { value: [{ id: 'second' }] },
    switchGroup: vi.fn(),
    nextTick: async () => {},
    requestAnimationFrame: (fn: () => void) => fn(),
  })
  vm.runInContext(functions('src/desktop/DesktopShell.vue', ['getItemRect']), context)
  const result = await vm.runInContext('getItemRect("target", "second")', context)
  expect(context.switchGroup).toHaveBeenCalledWith('second')
  expect(element.scrollIntoView).toHaveBeenCalled()
  expect(result).toEqual({ found: true, rect: { x: 10, y: 20, width: 80, height: 90 }, name: '测试图标' })
  context.desktopRoot.value = undefined
  expect(await vm.runInContext('getItemRect("target")', context)).toEqual({ found: false })
})

it('截图等待分组动画停稳，等待期间忙碌则不返回坐标', async () => {
  let finish!: () => void
  const finished = new Promise<void>((resolve) => {
    finish = resolve
  })
  const rect = vi.fn(() => ({ x: 0, y: 0, width: 80, height: 80 }))
  const element = {
    getAttribute: () => 'target',
    scrollIntoView: vi.fn(),
    getBoundingClientRect: rect,
    closest: () => ({ getAnimations: () => [{ finished }] }),
    querySelector: () => null,
  }
  const context = vm.createContext({
    props: { blocked: false },
    desktopRoot: { value: { querySelectorAll: () => [element], contains: () => true } },
    groups: { value: [] },
    nextTick: async () => {},
    requestAnimationFrame: (fn: () => void) => fn(),
  })
  vm.runInContext(functions('src/desktop/DesktopShell.vue', ['getItemRect']), context)
  const pending = vm.runInContext('getItemRect("target")', context)
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(rect).not.toHaveBeenCalled()
  context.props.blocked = true
  finish()
  expect(await pending).toEqual({ found: false })
  expect(rect).not.toHaveBeenCalled()
  context.props.blocked = false
  expect(await vm.runInContext('getItemRect("target")', context)).toMatchObject({ found: true })
  expect(rect).toHaveBeenCalledTimes(1)
})

it('文件夹标题可直接清空并仍提交，通用弹窗也允许空白名称', () => {
  const commit = vi.fn()
  const shell = vm.createContext({ openFolder: { value: { id: 'f', name: '文件夹' } }, commit })
  vm.runInContext(functions('src/desktop/DesktopShell.vue', ['renameFolder']), shell)
  vm.runInContext('renameFolder({target:{value:"   "}})', shell)
  expect(commit).toHaveBeenCalledExactlyOnceWith(expect.any(Function))
  expect(shell.openFolder.value.name).toBe('')

  const emit = vi.fn()
  const dialog = vm.createContext({ values: { value: { name: '', url: 'https://x.example' } }, emit })
  vm.runInContext(functions('src/desktop/DesktopDialog.vue', ['submit']), dialog)
  vm.runInContext('submit()', dialog)
  expect(emit).toHaveBeenCalledExactlyOnceWith('save', { name: '', url: 'https://x.example' })
})

it('忙碌期统一提交入口拒绝弹层和异步回调写入，保留当前草稿', () => {
  const desktop = createDesktop()
  const mutate = vi.fn()
  const context = vm.createContext({ props: { blocked: true }, local: { value: desktop }, mutate, emit: vi.fn() })
  vm.runInContext(functions('src/desktop/DesktopShell.vue', ['commit']), context)
  vm.runInContext('commit(mutate)', context)
  expect(mutate).not.toHaveBeenCalled()
  expect(context.local.value).toBe(desktop)
  expect(context.emit).not.toHaveBeenCalled()
})

it('桌面表单与文件夹标题编辑期间通知宿主延后云端重建，关闭后恢复', () => {
  const emit = vi.fn()
  const context = vm.createContext({
    emit,
    dialog: { value: undefined },
    iconDialog: { value: undefined },
    groupEditor: { value: undefined },
    openFolder: { value: undefined },
    dragId: { value: '' },
    settingsOpen: { value: false },
    wallpaperOpen: { value: false },
    componentsOpen: { value: false },
  })
  vm.runInContext(functions('src/desktop/DesktopShell.vue', ['reportEditing']), context)
  vm.runInContext('reportEditing()', context)
  expect(emit).toHaveBeenLastCalledWith('editing', false)
  for (const field of ['dialog', 'iconDialog', 'groupEditor', 'openFolder', 'dragId', 'settingsOpen', 'wallpaperOpen', 'componentsOpen']) {
    const initial = context[field].value
    // 新增图标/分组用 null 表示打开，不能误判成未编辑。
    context[field].value = ['iconDialog', 'groupEditor'].includes(field) ? null : true
    vm.runInContext('reportEditing()', context)
    expect(emit).toHaveBeenLastCalledWith('editing', true)
    context[field].value = initial
    vm.runInContext('reportEditing()', context)
    expect(emit).toHaveBeenLastCalledWith('editing', false)
  }
})

it('任一弹窗或浮层打开时锁定桌面滚动，全部关闭后恢复', () => {
  const ref = (value: unknown) => ({ value })
  const popups: Record<string, { value: unknown }> = {
    dialog: ref(undefined),
    iconDialog: ref(undefined),
    groupEditor: ref(undefined),
    openFolder: ref(undefined),
    settingsOpen: ref(false),
    wallpaperOpen: ref(false),
    componentsOpen: ref(false),
    localSearchOpen: ref(false),
    guideOpen: ref(false),
    deleteFolder: ref(undefined),
    deleteGroupTarget: ref(undefined),
    menu: ref(undefined),
  }
  let detailOpen = false
  const document = { querySelector: () => (detailOpen ? {} : null) }
  const context = vm.createContext({ props: { blocked: false }, document, ...popups })
  vm.runInContext(functions('src/desktop/DesktopShell.vue', ['widgetDetailOpen', 'desktopScrollLocked']), context)
  const locked = () => vm.runInContext('desktopScrollLocked()', context)
  expect(locked()).toBe(false)
  const opened: Record<string, unknown> = {
    dialog: {},
    // 新增图标/分组弹窗用 null 表示打开，同样要锁住桌面。
    iconDialog: null,
    groupEditor: null,
    openFolder: {},
    settingsOpen: true,
    wallpaperOpen: true,
    componentsOpen: true,
    localSearchOpen: true,
    guideOpen: true,
    deleteFolder: {},
    deleteGroupTarget: {},
    menu: {},
  }
  for (const [field, value] of Object.entries(opened)) {
    const original = popups[field].value
    popups[field].value = value
    expect(locked()).toBe(true)
    popups[field].value = original
    expect(locked()).toBe(false)
  }
  detailOpen = true
  expect(locked()).toBe(true)
  detailOpen = false
  context.props.blocked = true
  expect(locked()).toBe(false)
})

it('B站与抖音优化组件提供原版打开地址，普通组件不提供', () => {
  const context = vm.createContext({})
  vm.runInContext(functions('src/desktop/DesktopShell.vue', ['originalSiteURL']), context)
  const url = (pluginId: unknown, type = 'component') =>
    vm.runInContext(`originalSiteURL(${JSON.stringify({ type, config: { pluginId } })})`, context)
  expect(url('p-d91737422ffa4961be3de7f9')).toBe('https://www.bilibili.com/')
  expect(url('p-da040551089e4a0a90eb44b9')).toBe('https://www.douyin.com/jingxuan')
  expect(url('p-da040551089e4a0a90eb44b9', 'icon')).toBe('')
  expect(url('p-other')).toBe('')
})
