import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'
import { createDesktop } from '../src/native-model'
import { reconcilePinnedEntries } from '../src/desktop/pinning'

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

it('时钟切换保存 simple/widget 并只在首次展示提示，忙碌时不修改', () => {
  const desktop = createDesktop()
  desktop.baseConfig.layout = { view: 'widget', yiyan: false }
  const storage = new Map<string, string>()
  const context = vm.createContext({
    props: { blocked: false },
    local: { value: desktop },
    reconcilePinnedEntries,
    layoutTipsOpen: { value: false },
    localStorage: { getItem: (key: string) => storage.get(key), setItem: (key: string, value: string) => storage.set(key, value) },
    cancelDrag: vi.fn(),
    openFolder: { value: undefined },
    menu: { value: undefined },
    emit: vi.fn(),
  })
  vm.runInContext(functions('src/desktop/DesktopShell.vue', ['commit', 'toggleLayoutView']), context)
  vm.runInContext('toggleLayoutView()', context)
  expect(context.local.value.baseConfig.layout).toEqual({ view: 'simple', yiyan: false })
  expect(context.layoutTipsOpen.value).toBe(true)
  expect(storage.get('db:layoutViewNotice')).toBe('1')
  context.layoutTipsOpen.value = false
  vm.runInContext('toggleLayoutView()', context)
  expect(context.local.value.baseConfig.layout.view).toBe('widget')
  expect(context.layoutTipsOpen.value).toBe(false)
  context.props.blocked = true
  vm.runInContext('toggleLayoutView()', context)
  expect(context.local.value.baseConfig.layout.view).toBe('widget')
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

it('跨页固定副本截图使用显示层真实组件，忽略滚动网格的隐藏占位', async () => {
  const placeholder = {
    getAttribute: (key: string) => ({ 'data-dragid': 'copy', 'data-pinned-id': 'pin', 'aria-hidden': 'true' })[key],
    scrollIntoView: vi.fn(),
  }
  const element = {
    getAttribute: (key: string) => ({ 'data-dragid': 'original', 'data-pinned-id': 'pin' })[key],
    scrollIntoView: vi.fn(),
    getBoundingClientRect: () => ({ x: 50, y: 240, width: 80, height: 90 }),
    querySelector: () => ({ textContent: '固定组件' }),
  }
  const context = vm.createContext({
    props: { blocked: false },
    desktopRoot: { value: { querySelectorAll: () => [element, placeholder], contains: () => true } },
    groups: { value: [] },
    nextTick: async () => {},
    requestAnimationFrame: (fn: () => void) => fn(),
  })
  vm.runInContext(functions('src/desktop/DesktopShell.vue', ['getItemRect']), context)
  expect(await vm.runInContext('getItemRect("copy")', context)).toEqual({
    found: true,
    rect: { x: 50, y: 240, width: 80, height: 90 },
    name: '固定组件',
  })
  expect(placeholder.scrollIntoView).not.toHaveBeenCalled()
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

it('搜索提交沿用设置，右键菜单可指定新窗口或原窗口打开', () => {
  const open = vi.fn()
  const save = vi.fn()
  const afterSearch = vi.fn()
  const context = vm.createContext({
    props: { blocked: false },
    query: { value: ' xtab ' },
    engines: { value: [] },
    activeEngine: { value: 'baidu' },
    searchUrl: (_engines: unknown, _active: string, text: string) => 'https://search?q=' + text,
    browserSearch: { value: false },
    search: { value: { blank: false } },
    window: { open },
    location: {},
    searchHistory: { canSubmit: () => true, save, afterSearch },
  })
  vm.runInContext(functions('src/desktop/DesktopShell.vue', ['submitSearch']), context)
  vm.runInContext('submitSearch()', context)
  expect(save).toHaveBeenLastCalledWith('xtab')
  expect(context.location.href).toBe('https://search?q=xtab')
  vm.runInContext('submitSearch("xtab", "new")', context)
  expect(open).toHaveBeenCalledExactlyOnceWith('https://search?q=xtab', '_blank', 'noopener')
  // 原窗口覆盖“新标签页”设置，仍走当前页跳转。
  context.search.value.blank = true
  context.location.href = ''
  vm.runInContext('submitSearch("xtab", "current")', context)
  expect(context.location.href).toBe('https://search?q=xtab')
  expect(open).toHaveBeenCalledTimes(1)
  // Chrome 默认搜索引擎同样按右键菜单指定方向打开。
  const chromeQuery = vi.fn()
  context.chrome = { search: { query: chromeQuery } }
  context.browserSearch.value = true
  vm.runInContext('submitSearch("xtab", "new")', context)
  vm.runInContext('submitSearch("xtab", "current")', context)
  expect(chromeQuery).toHaveBeenNthCalledWith(1, { text: 'xtab', disposition: 'NEW_TAB' })
  expect(chromeQuery).toHaveBeenNthCalledWith(2, { text: 'xtab', disposition: 'CURRENT_TAB' })
  expect(afterSearch).toHaveBeenCalledTimes(5)
})

it('搜索框右键阻止默认菜单与冒泡，只记录搜索菜单坐标', () => {
  const event = { preventDefault: vi.fn(), stopPropagation: vi.fn(), clientX: 12, clientY: 34 }
  const context = vm.createContext({ menu: { value: undefined }, event })
  vm.runInContext(functions('src/desktop/DesktopShell.vue', ['openSearchMenu']), context)
  vm.runInContext('openSearchMenu(event)', context)
  expect(event.preventDefault).toHaveBeenCalledTimes(1)
  expect(event.stopPropagation).toHaveBeenCalledTimes(1)
  expect(context.menu.value).toEqual({ kind: 'search', x: 12, y: 34 })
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
    searchEditor: { value: false },
    settingsOpen: { value: false },
    wallpaperOpen: { value: false },
    componentsOpen: { value: false },
  })
  vm.runInContext(functions('src/desktop/DesktopShell.vue', ['reportEditing']), context)
  vm.runInContext('reportEditing()', context)
  expect(emit).toHaveBeenLastCalledWith('editing', false)
  for (const field of [
    'dialog',
    'iconDialog',
    'groupEditor',
    'openFolder',
    'dragId',
    'searchEditor',
    'settingsOpen',
    'wallpaperOpen',
    'componentsOpen',
  ]) {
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
