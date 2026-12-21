import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { expect, it, vi } from 'vitest'
import { compileTemplate } from 'vue/compiler-sfc'
import ts from 'typescript'

const bridge = readFileSync('native/bridge.js', 'utf8')
const host = readFileSync('src/App.vue', 'utf8')

// 执行宿主真实挂载回调：立即加载本地桌面，不等待过渡页或动画帧。
it('启动立即读取本地缓存并初始化真实桌面，不等待过渡页绘制', async () => {
  // 只按函数入口定位，避免因格式化增加空格而失效。
  const mountStart = host.indexOf('onMounted(async')
  const callback = host.slice(mountStart, host.indexOf('onBeforeUnmount(', mountStart))
  let mounted!: () => Promise<void>, changed!: (key: string) => void
  const cached = { key: 'guest', document: { snapshot: { navConfig: [{ id: 'local', name: '本地桌面' }] } } }
  const request = vi.fn().mockResolvedValue(cached),
    initialize = vi.fn(),
    refresh = vi.fn(async () => {}),
    state = { value: undefined }
  const context = vm.createContext({
    componentSyncPending: { value: false },
    syncComponentsOnOpen: vi.fn(),
    scriptBridge: {},
    startPluginCacheCleanup: vi.fn(() => () => {}),
    startComponentPreparation: vi.fn(() => () => {}),
    stopComponentPreparation: undefined,
    stopPluginCacheCleanup: undefined,
    desktopService: vi.fn(),
    scriptOpen: vi.fn(),
    scriptUser: vi.fn(),
    document: { hidden: false },
    isExtension: false,
    chrome: { runtime: { onMessage: { addListener() {}, removeListener() {} } } },
    currentTab: async () => undefined,
    startRefreshPolling: () => () => {},
    stopPolling: undefined,
    onMounted: (fn: () => Promise<void>) => {
      mounted = fn
    },
    window: { addEventListener() {} },
    receive() {},
    keyboard() {},
    guardBusyInput() {},
    reconnect() {},
    afterFirstPaint: () => new Promise<void>(() => {}),
    state,
    request,
    error: {},
    friendlyError: (reason: unknown) => (reason instanceof Error ? reason.message : '操作失败'),
    initConfig: {},
    readRuntimeConfig: async () => undefined,
    recoverExit: async () => {},
    lastSnapshot: '',
    localReady: false,
    initialize,
    showAuthNotice: vi.fn(),
    showCloudUpdate: vi.fn(),
    poll: undefined,
    setInterval: vi.fn(),
    refresh,
    watchStore: (listener: typeof changed) => {
      changed = listener
      return () => {}
    },
    unwatchStore: undefined,
    // 重置清缓存期间宿主会暂停存储事件重载，启动时该开关默认为关。
    suppressStoreRefresh: false,
  })
  vm.runInContext(ts.transpileModule(callback, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
  const task = mounted()
  // 脚本桥必须先于桌面初始化注册，首轮请求不能落到未接入的宿主。
  expect(context.scriptBridge.__XTAB_SERVICE).toBe(context.desktopService)
  expect(request).toHaveBeenCalledWith({ type: 'load', localOnly: true })
  await task
  expect(state.value).toBe(cached)
  expect(initialize).toHaveBeenCalledOnce()
  expect(context.startPluginCacheCleanup).toHaveBeenCalledOnce()
  expect(request).toHaveBeenCalledTimes(1)
  changed('guest')
  changed('initConfig')
  expect(refresh).toHaveBeenCalledTimes(2)
  changed('user:someone-else')
  expect(refresh).toHaveBeenCalledTimes(2)
})

// 执行真实模板，防止缓存桌面再次被启动遮罩覆盖。
it('桌面启动期间不显示全屏加载提示，保存时仍显示', () => {
  const template = host.match(/<template>([\s\S]*)<\/template>/)![1]
  const { code } = compileTemplate({ source: template, filename: 'App.vue', id: 'startup' })
  expect(code).not.toContain('正在打开桌面')
  expect(code).not.toContain('StartupDesktop')
  // 正式入口不再用参数分流，加载本地快照后直接渲染桌面。
  expect(template).toMatch(/<DesktopShell[\s\S]*?v-if="state"/)
  expect(template).not.toMatch(/<iframe\s+ref="frame"/)
  expect(template).toMatch(/v-if="busy\s*&&\s*!error"/)
})

// 执行真实桥接服务入口；首帧前等待，等待阶段不消耗接口超时时间。
it('组件请求在桌面绘制后才发送，慢接口不影响桌面就绪', async () => {
  const sent: unknown[] = [],
    timers: unknown[] = []
  const code = bridge.slice(bridge.indexOf('let version='), bridge.indexOf('// 上传携带 File'))
  const context = vm.createContext({
    window: {},
    parent: { postMessage: (message: unknown) => sent.push(message) },
    location: { origin: 'https://local.test' },
    crypto: { randomUUID: () => 'request' },
    setTimeout: (fn: unknown) => {
      timers.push(fn)
      return timers.length
    },
    clearTimeout: vi.fn(),
  })
  vm.runInContext(code, context)
  vm.runInContext("window.__XTAB_SERVICE('weather')", context)
  await Promise.resolve()
  expect(sent).toEqual([])
  expect(timers).toEqual([])
  vm.runInContext('releaseServices()', context)
  await Promise.resolve()
  expect(sent).toHaveLength(1)
  expect(timers).toHaveLength(1)
})

// 模拟主模块返回后才挂载 DOM，避免过早放行网络，或依赖图片加载事件。
it('实际挂载后经过绘制帧才就绪，不等待图片或接口', async () => {
  const root = { firstElementChild: null as unknown },
    frames: Array<() => void> = []
  let changed!: () => void
  const disconnect = vi.fn()
  const code = bridge.slice(bridge.indexOf('async function waitForDesktopPaint'), bridge.indexOf("window.addEventListener('message'"))
  const context = vm.createContext({
    document: { getElementById: () => root },
    MutationObserver: class {
      constructor(callback: () => void) {
        changed = callback
      }
      observe() {}
      disconnect = disconnect
    },
    requestAnimationFrame: (callback: () => void) => frames.push(callback),
  })
  const done = vi.fn()
  const task = vm.runInContext(code + '\nwaitForDesktopPaint()', context).then(done)
  await Promise.resolve()
  expect(frames).toHaveLength(0)
  expect(done).not.toHaveBeenCalled()
  root.firstElementChild = {}
  changed()
  await Promise.resolve()
  expect(disconnect).toHaveBeenCalledOnce()
  frames.shift()!()
  expect(done).not.toHaveBeenCalled()
  frames.shift()!()
  await task
  expect(done).toHaveBeenCalledOnce()
})
