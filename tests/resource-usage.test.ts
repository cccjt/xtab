import { afterEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

// 执行宿主生命周期，空闲时不补偿轮询，返回可见状态只校对本地数据。
it('宿主空闲不轮询，返回前台刷新本地状态并释放监听', async () => {
  vi.useFakeTimers()
  const source = readFileSync('src/App.vue', 'utf8'),
    listeners = new Map<string, Function>()
  const doc = {
    hidden: false,
    addEventListener: (name: string, fn: Function) => listeners.set(name, fn),
    removeEventListener: (name: string) => listeners.delete(name),
  }
  const refresh = vi.fn(),
    stopCacheCleanup = vi.fn(),
    cleanup: Function[] = [],
    afterCleanup: Function[] = []
  const context = vm.createContext({
    scriptBridge: {},
    startPluginCacheCleanup: () => stopCacheCleanup,
    startComponentPreparation: vi.fn(() => () => {}),
    stopComponentPreparation: undefined,
    stopPluginCacheCleanup: undefined,
    desktopService: vi.fn(),
    scriptOpen: vi.fn(),
    scriptUser: vi.fn(),
    document: doc,
    window: { addEventListener() {}, removeEventListener() {} },
    onMounted: (fn: Function) => {
      context.mount = fn
    },
    onBeforeUnmount: (fn: Function) => cleanup.push(fn),
    onUnmounted: (fn: Function) => afterCleanup.push(fn),
    receive() {},
    keyboard() {},
    guardBusyInput() {},
    reconnect() {},
    isExtension: true,
    chrome: { runtime: { onMessage: { addListener() {}, removeListener() {} } } },
    onRuntimeMessage() {},
    currentTab: async () => undefined,
    myTabId: undefined,
    rectPending: new Map(),
    showAuthNotice: vi.fn(),
    showCloudUpdate: vi.fn(),
    cloudNoticeTimer: undefined,
    operationNoticeTimer: undefined,
    backupTimer: undefined,
    dailyLocalBackup: async () => {},
    clearTimeout,
    revision: 0,
    disposeScriptNetwork() {},
    disposeWebsiteIconRenders() {},
    disposeScriptPageRenders() {},
    releaseWallpaperUrls() {},
    releasePickerWallpaperUrls() {},
    state: {},
    request: async () => ({ document: { snapshot: {} } }),
    error: {},
    initConfig: {},
    readRuntimeConfig: async () => undefined,
    recoverExit: async () => {},
    lastSnapshot: '',
    localReady: false,
    initialize() {},
    poll: undefined,
    stopPolling: undefined,
    setInterval,
    clearInterval,
    refresh,
    watchStore: () => () => {},
    unwatchStore: undefined,
  })
  // 附带实际轮询函数，不替换被测试的调度逻辑。
  const polling = source.includes('function startRefreshPolling(')
    ? source.slice(source.indexOf('function startRefreshPolling('), source.indexOf('// 立即用本地缓存'))
    : ''
  vm.runInContext(
    ts.transpileModule(polling + source.slice(source.indexOf('onMounted(async'), source.indexOf('</script>')), {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText,
    context,
  )
  await context.mount()
  await vi.advanceTimersByTimeAsync(60000)
  expect(refresh).not.toHaveBeenCalled()
  refresh.mockClear()
  doc.hidden = true
  listeners.get('visibilitychange')?.()
  await vi.advanceTimersByTimeAsync(60000)
  expect(refresh).not.toHaveBeenCalled()
  doc.hidden = false
  listeners.get('visibilitychange')?.()
  expect(refresh).toHaveBeenCalledOnce()
  cleanup.forEach((fn) => fn())
  expect(stopCacheCleanup).toHaveBeenCalledOnce()
  // 子组件卸载时仍需通过桥取消请求，全部卸载后才可移除。
  expect(context.scriptBridge.__XTAB_SERVICE).toBe(context.desktopService)
  afterCleanup.forEach((fn) => fn())
  expect(context.scriptBridge).toEqual({})
  await vi.advanceTimersByTimeAsync(60000)
  expect(refresh).toHaveBeenCalledOnce()
  expect(listeners.size).toBe(0)
})

// 真实隔离存储反复写入相同值不应触发快照遍历；真实修改仍按原防抖保存。
it('相同配置重复写入不重新捕获桌面，真实修改仍保存', async () => {
  vi.useFakeTimers()
  const source = readFileSync('native/bridge.js', 'utf8'),
    send = vi.fn()
  const context = vm.createContext({
    window: {},
    ready: true,
    timer: undefined,
    capturing: false,
    again: false,
    last: '',
    version: 1,
    notesTable: null,
    allowed: [],
    setTimeout,
    clearTimeout,
    send,
  })
  vm.runInContext(
    source.slice(source.indexOf('function isolate('), source.indexOf('// 自有账号入口')) +
      '\nisolate();globalThis.localStorage=window.localStorage;',
    context,
  )
  vm.runInContext("localStorage.setItem('baseConfig','{}');localStorage.setItem('navConfig','[]');", context)
  await vi.advanceTimersByTimeAsync(400)
  expect(send).toHaveBeenCalledOnce()
  vm.runInContext("localStorage.setItem('baseConfig','{}');", context)
  expect(vi.getTimerCount()).toBe(0)
  vm.runInContext('localStorage.setItem(\'baseConfig\',\'{"theme":"dark"}\');', context)
  await vi.advanceTimersByTimeAsync(400)
  expect(send).toHaveBeenCalledTimes(2)
})

// 无事务的旧调用也必须通知宿主，不能依赖空闲轮询发现正文变化。
it('便签直接写入、批量写入和清空均通知捕获，事务提交后可读到完整结果', async () => {
  const events: Event[] = [],
    context = vm.createContext({ window: { dispatchEvent: (event: Event) => events.push(event) }, Event })
  vm.runInContext(readFileSync('native/notes-table.js', 'utf8').replace('export const appStoreNotes=', 'globalThis.table='), context)
  await context.table.put({ id: 'a', content: '正文' })
  expect(events.length).toBeGreaterThan(0)
  events.length = 0
  await context.table.bulkPut([{ id: 'b', content: '第二条' }])
  expect(events.length).toBeGreaterThan(0)
  await context.table.db.transaction('rw', context.table, async () => {
    await context.table.clear()
    await context.table.put({ id: 'final', content: '最终正文' })
  })
  expect(await context.table.toArray()).toEqual([{ id: 'final', content: '最终正文' }])
  events.length = 0
  await context.table.clear()
  expect(events.length).toBeGreaterThan(0)
  expect(await context.table.toArray()).toEqual([])
})

// 执行整个桥接初始化与真实便签表，证明去掉轮询后延迟事务仍会保存。
it('桌面空闲不扫描便签，隐藏期间完成的延迟事务仍被完整捕获', async () => {
  vi.useFakeTimers()
  const listeners = new Map<string, Function>(),
    sent: any[] = [],
    parent = { postMessage: (value: any) => sent.push(value) }
  const context = vm.createContext({
    parent,
    location: { origin: 'https://local.test' },
    TextEncoder,
    Event,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    addEventListener: (name: string, fn: Function) => listeners.set(name, fn),
    dispatchEvent: (event: Event) => listeners.get(event.type)?.(event),
    document: { hidden: false, getElementById: () => ({ firstElementChild: {} }) },
    requestAnimationFrame: (fn: Function) => queueMicrotask(() => fn()),
    installLocalNetworkPolicy() {},
    migrateXtabNotes() {},
    migrateBranding() {},
    fetch: async () => ({ ok: false, status: 404 }),
    setAssetFetch() {},
    resolveAssetUrlSync: (value: string) => value,
    resolveAssetUrl: async (value: string) => value,
    preloadAssetUrls: async () => 0,
  })
  context.window = context
  vm.runInContext(readFileSync('native/notes-table.js', 'utf8').replace('export const appStoreNotes=', 'globalThis.table='), context)
  const reads = vi.fn(context.table.toArray)
  context.table.toArray = reads
  context.importModule = async (path: string) =>
    path.includes('builtin-migration')
      ? { migrateBuiltins: (snapshot: any) => ({ snapshot }) }
      : path.includes('indexdbAppStore')
        ? { appStoreNotes: context.table }
        : path.includes('desktop-selection')
          ? { installDesktopSelection() {} }
          : {}
  vm.runInContext(
    readFileSync('native/bridge.js', 'utf8')
      .replace(/^import .*;\r?\n/gm, '')
      .replace(/\bimport\(/g, 'importModule('),
    context,
  )
  await listeners.get('message')!({
    source: parent,
    origin: 'https://local.test',
    data: {
      type: 'xtab:init',
      instance: 0,
      version: 1,
      key: 'guest',
      snapshot: { schemaVersion: 2, baseConfig: {}, navConfig: [], storage: {}, notes: [] },
    },
  })
  await vi.advanceTimersByTimeAsync(400)
  reads.mockClear()
  sent.length = 0
  await vi.advanceTimersByTimeAsync(60000)
  expect(reads).not.toHaveBeenCalled()
  context.document.hidden = true
  let release!: () => void
  const wait = new Promise<void>((resolve) => {
    release = resolve
  })
  const transaction = context.table.db.transaction('rw', context.table, async () => {
    await context.table.put({ id: 'memo', content: '中间值' })
    await wait
    await context.table.put({ id: 'memo', content: '最终正文' })
  })
  await vi.advanceTimersByTimeAsync(400)
  expect(sent).toHaveLength(0)
  release()
  await transaction
  await vi.advanceTimersByTimeAsync(400)
  expect(sent.filter((value) => value.type === 'xtab:change').at(-1).snapshot.notes).toContainEqual({ id: 'memo', content: '最终正文' })
})

// 运行真实组件入口，覆盖异步模块加载期间切到后台、恢复可见与错误运行标识。
it('组件加载途中隐藏也以暂停状态挂载，宿主活动消息不会串到其他实例', async () => {
  const listeners = new Map<string, Function>(),
    docListeners = new Map<string, Function>(),
    updates: any[] = [],
    parent = { postMessage() {} }
  let release!: (value: any) => void
  const imports = new Promise((resolve) => {
    release = resolve
  })
  const root = { textContent: '', style: { setProperty() {} }, querySelector() {} }
  const context = vm.createContext({
    location: { origin: 'https://local.test', href: 'https://local.test/builtin/index.html' },
    parent,
    navigator: {},
    URL,
    Map,
    TextEncoder,
    setTimeout,
    clearTimeout,
    document: {
      hidden: false,
      documentElement: { dataset: {} },
      body: {},
      getElementById: () => root,
      querySelector: () => null,
      addEventListener: (name: string, fn: Function) => docListeners.set(name, fn),
    },
    addEventListener: (name: string, fn: Function) => listeners.set(name, fn),
    fetch: async () => {},
    indexedDB: { open() {}, deleteDatabase() {} },
    MutationObserver: class {
      observe() {}
    },
    importModule: () => imports,
  })
  context.window = context
  vm.runInContext(readFileSync('native/builtin-runtime.js', 'utf8').replace(/\bimport\(/g, 'importModule('), context)
  const message = (data: any) => listeners.get('message')!({ source: parent, origin: 'https://local.test', data })
  const task = message({
    type: 'xtab-builtin:init',
    run: 'one',
    kind: 'clock',
    namespace: 'test',
    bounds: { x: 0, y: 0, width: 165, height: 165 },
  })
  await message({ type: 'xtab-builtin:active', run: 'one', value: false })
  release({
    nativeWidgets: { clock: {} },
    mountNativeWidget: (_root: any, _component: any, props: any) => {
      updates.push(props)
      return { update: (value: any) => updates.push(value) }
    },
  })
  await task
  expect(updates.at(-1).active).toBe(false)
  await message({ type: 'xtab-builtin:active', run: 'other', value: true })
  expect(updates).toHaveLength(1)
  await message({ type: 'xtab-builtin:active', run: 'one', value: true })
  expect(updates.at(-1).active).toBe(true)
  context.document.hidden = true
  docListeners.get('visibilitychange')!()
  expect(updates.at(-1).active).toBe(false)
  context.document.hidden = false
  docListeners.get('visibilitychange')!()
  expect(updates.at(-1).active).toBe(true)
})
