import { beforeEach, afterEach, it, expect, vi } from 'vitest'
import { createDesktop } from '../src/native-model'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import * as changes from '../src/notes-sync'
import { runtimeDesktopChanged } from '../src/component-config-view'

// 执行实际便签迁移与桥接初始化写入，重现首帧后的自动保存。
function runtimeSnapshot(snapshot: ReturnType<typeof createDesktop>) {
  const next = structuredClone(snapshot)
  vm.runInNewContext(
    readFileSync('native/xtab-notes-data.js', 'utf8').replace('export function', 'function') + '\nmigrateXtabNotes(snapshot)',
    { snapshot: next },
  )
  const bridge = readFileSync('native/bridge.js', 'utf8')
  const storage = {
    setItem(key: string, value: string) {
      if (key !== 'collectAnalytics') next.storage[key] = JSON.parse(value)
    },
  }
  vm.runInNewContext(bridge.match(/localStorage.setItem\('collectAnalytics'[^\n]+/)![0], { localStorage: storage })
  next.notes.push({ id: '__xtabNotesMeta__', _meta: 'sync', since: 1 })
  return next
}

// 只使用模拟持久层与接口核对已确认的流程，不访问真实账号或服务。
const fixture = vi.hoisted(() => ({ store: new Map<string, unknown>(), api: vi.fn() }))
vi.mock('../src/storage', async (original) => ({
  ...(await original<object>()),
  readStore: async (key: string) => structuredClone(fixture.store.get(key)),
  writeStore: async (key: string, value: unknown) => {
    fixture.store.set(key, structuredClone(value))
  },
  removeStore: async (key: string) => {
    fixture.store.delete(key)
  },
}))
vi.mock('../src/auth', async (original) => ({ ...(await original<object>()), api: (...args: unknown[]) => fixture.api(...args) }))
beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  fixture.store.clear()
  fixture.api.mockReset()
  vi.stubGlobal('chrome', {})
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const config = () => ({
  version: 'test',
  desktop: createDesktop(),
})

// 真实宿主与协调器组合复现：默认配置先落盘，旧 iframe 随后自动捕获初始化标记。
it.each(['automatic', 'layout', 'notes'])('配置先返回再捕获 %s：自动变化直接应用，真实编辑保留冲突', async (kind) => {
  const { dispatch } = await import('../src/coordinator'),
    { readRuntimeConfig } = await import('../src/init-config')
  const local = await dispatch({ type: 'load', localOnly: true }),
    defaults = config()
  defaults.desktop.navConfig[0].name = '已获取的配置'
  await dispatch({ type: 'applyInit', config: defaults })
  const source = readFileSync('src/App.vue', 'utf8')
  const code =
    source.slice(source.indexOf('/** 读取上次确认的基线快照'), source.indexOf('/** 顶部错误条')) +
    source.slice(source.indexOf('function reloadDesktop('), source.indexOf('/** 打开账号')) +
    source.slice(source.indexOf('async function refresh('), source.indexOf('/** 显式恢复默认'))
  const writeExitCheckpoint = vi.fn().mockReturnValue({})
  const captured = runtimeSnapshot(local.document.snapshot)
  if (kind === 'layout') captured.navConfig[0].name = '真实分组编辑'
  if (kind === 'notes') captured.notes.push({ id: 'edit', title: '真实便签', content: '不能被覆盖' })
  const context = vm.createContext({
    componentSyncPending: { value: false },
    state: { value: local },
    pending: captured,
    draft: captured,
    ownDraft: { value: captured },
    nextTick: vi.fn(),
    initialize: vi.fn(),
    saveTask: undefined,
    saving: false,
    editing: false,
    blocked: false,
    revision: 0,
    disposeScriptNetwork: vi.fn(),
    disposeWebsiteIconRenders: vi.fn(),
    disposeScriptPageRenders: vi.fn(),
    releaseWallpaperUrls: vi.fn(),
    releasePickerWallpaperUrls: vi.fn(),
    lastSnapshot: JSON.stringify(local.document.snapshot),
    error: { value: '' },
    friendlyError: (reason: unknown) => (reason instanceof Error ? reason.message : '操作失败'),
    ready: { value: true },
    busy: { value: false },
    accountBusy: { value: false },
    initConfig: { value: undefined },
    panel: { value: '' },
    accountTarget: { value: null },
    refreshing: false,
    showAuthNotice: vi.fn(),
    showCloudUpdate: vi.fn(),
    checkpointId: 'race',
    writeExitCheckpoint,
    clearExitCheckpoint: vi.fn(),
    request: dispatch,
    send: vi.fn(),
    frameSrc: { value: '' },
    frame: { value: undefined },
    reopenAccount: false,
    __XTAB_BUILD__: 'test',
    readRuntimeConfig,
    runtimeDesktopChanged,
    ...changes,
  })
  vm.runInContext(ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
  await vm.runInContext('flush()', context)
  await vm.runInContext('refresh()', context)
  if (kind !== 'automatic') {
    expect(context.blocked).toBe(true)
    expect(context.revision).toBe(0)
    expect(context.draft).toEqual(captured)
    expect(writeExitCheckpoint).toHaveBeenCalledOnce()
    return
  }
  expect(context.blocked).toBe(false)
  expect(context.error.value).toBe('')
  expect(writeExitCheckpoint).not.toHaveBeenCalled()
  expect(context.state.value.document.snapshot.navConfig[0].name).toBe('已获取的配置')
  expect(context.revision).toBe(1)
  expect(context.nextTick).toHaveBeenCalledWith(context.initialize)
})

it('旧版本无编辑恢复记录直接忽略，真实旧编辑静默归档且不覆盖最新配置', async () => {
  const { dispatch } = await import('../src/coordinator')
  const local = await dispatch({ type: 'load', localOnly: true })
  const defaults = config()
  defaults.desktop.navConfig[0].name = '最新配置'
  await dispatch({ type: 'applyInit', config: defaults })
  const recovered = await dispatch({
    type: 'recover',
    key: local.key,
    version: local.document.version,
    baseline: local.document.snapshot,
    desktop: runtimeSnapshot(local.document.snapshot),
  })
  expect(recovered.document.snapshot.navConfig[0].name).toBe('最新配置')
  const edited = runtimeSnapshot(local.document.snapshot)
  edited.navConfig[0].name = '真实编辑'
  const archived = await dispatch({
    type: 'recover',
    key: local.key,
    version: local.document.version,
    baseline: local.document.snapshot,
    desktop: edited,
  })
  expect(archived.document.snapshot.navConfig[0].name).toBe('最新配置')
  expect(archived.document.exitRecovery).toEqual(edited)
})

it('流程要求：访客已有本地桌面时异步刷新统一配置', async () => {
  fixture.store.set('guest', { snapshot: createDesktop(), version: 1, baseRevision: 0, dirty: false })
  fixture.api.mockReturnValue(new Promise(() => {}))
  const { dispatch } = await import('../src/coordinator')
  await dispatch({ type: 'load', localOnly: true })
  await dispatch({ type: 'load', startup: true })
  expect(fixture.api.mock.calls.map(([path]) => path)).toEqual(['/xtab/config'])
})

it('流程要求：已登录且无本地配置时应应用已有用户配置，而不是产生默认配置冲突', async () => {
  fixture.store.set('session', { token: 'audit-only', profile: { userId: '42' } })
  const defaults = config()
  defaults.desktop.navConfig[0].name = '网络默认配置'
  const cloud = createDesktop()
  cloud.navConfig[0].name = '用户自己的云端配置'
  fixture.api.mockImplementation(async (path: string) => {
    if (path === '/xtab/config')
      return {
        ...defaults,
        auth: { status: 'authenticated', profile: { userId: '42' } },
        userDesktop: { revision: 4, schemaVersion: 2, snapshot: cloud },
      }
    if (path === '/xtab/catalog') return defaults
    if (path === '/xtab/notes') return { revision: 0, notes: [] }
    throw Error(path)
  })
  const { dispatch } = await import('../src/coordinator')
  const local = await dispatch({ type: 'load', localOnly: true })
  await dispatch({ type: 'save', key: local.key, version: local.document.version, desktop: runtimeSnapshot(local.document.snapshot) })
  await dispatch({ type: 'load', startup: true })
  await vi.advanceTimersByTimeAsync(3500)
  // 等待后台同步完成后再验证本地缓存，摘要计算不由假计时器驱动。
  await dispatch({ type: 'load' })
  const result = await dispatch({ type: 'load', localOnly: true })
  expect(result.document.snapshot.navConfig[0].name).toBe('用户自己的云端配置')
  expect(result.document.conflict).toBeUndefined()
})

it('流程要求：默认配置请求未完成时不能把空骨架上传作为用户初始化配置', async () => {
  fixture.store.set('session', { token: 'audit-only', profile: { userId: '42' } })
  fixture.api.mockImplementation(async (path: string, _token: string, body?: any) => {
    if (path === '/xtab/config') return new Promise(() => {})
    if (path === '/xtab/catalog') return new Promise(() => {})
    if (path === '/xtab/sync')
      return body ? { revision: 1, schemaVersion: 2, snapshot: body.snapshot } : { revision: 0, schemaVersion: 2, snapshot: null }
    if (path === '/xtab/notes') return { revision: 0, notes: [] }
    throw Error(path)
  })
  const { dispatch } = await import('../src/coordinator')
  const local = await dispatch({ type: 'load', localOnly: true })
  await dispatch({ type: 'save', key: local.key, version: local.document.version, desktop: runtimeSnapshot(local.document.snapshot) })
  await dispatch({ type: 'load', startup: true })
  await vi.advanceTimersByTimeAsync(3500)
  await dispatch({ type: 'load' })
  const uploads = fixture.api.mock.calls.filter(([path, _token, body]) => path === '/xtab/sync' && body)
  expect(uploads).toHaveLength(0)
})

it('访客骨架自动保存不会阻止迟到的默认配置，但真实编辑仍受保护', async () => {
  fixture.api.mockReturnValue(new Promise(() => {}))
  const { dispatch } = await import('../src/coordinator')
  let local = await dispatch({ type: 'load', localOnly: true })
  local = await dispatch({
    type: 'save',
    key: local.key,
    version: local.document.version,
    desktop: runtimeSnapshot(local.document.snapshot),
  })
  expect(local.document.seed).toBe(true)
  expect(local.document.dirty).toBe(false)
  const defaults = config()
  defaults.desktop.navConfig[0].name = '服务端默认'
  local = await dispatch({ type: 'applyInit', config: defaults })
  expect(local.document.snapshot.navConfig[0].name).toBe('服务端默认')
  const edited = runtimeSnapshot(local.document.snapshot)
  edited.navConfig[0].name = '用户编辑'
  local = await dispatch({ type: 'save', key: local.key, version: local.document.version, desktop: edited })
  expect(local.document.dirty).toBe(true)
  expect(local.document.seed).toBeUndefined()
})

it('访客默认请求返回前登录，未编辑的本机配置仍应用迟到的默认配置', async () => {
  const defaults = config()
  defaults.desktop.navConfig[0].name = '迟到的访客默认'
  let release!: (value: unknown) => void
  fixture.api.mockReturnValue(
    new Promise((resolve) => {
      release = resolve
    }),
  )
  const { dispatch } = await import('../src/coordinator')
  await dispatch({ type: 'load', startup: true })
  fixture.store.set('session', { token: 'audit-only', profile: { userId: '42' } })
  await dispatch({ type: 'load', localOnly: true })
  release(defaults)
  await vi.waitFor(() => expect(fixture.store.has('initConfig')).toBe(true))
  const result = await dispatch({ type: 'load', localOnly: true })
  // 单一本机配置仍是未编辑骨架，登录不会阻止默认配置到达；真实编辑仍会先清除 seed。
  expect(result.document.snapshot.navConfig[0].name).toBe('迟到的访客默认')
  expect(result.document.dirty).toBe(false)
  expect(result.document.seed).toBeUndefined()
})

it('统一配置更新只缓存默认资料，不能覆盖已有本机桌面', async () => {
  const snapshot = createDesktop()
  snapshot.navConfig[0].name = '本机桌面'
  fixture.store.set('guest', { snapshot, version: 3, baseRevision: 0, dirty: false })
  fixture.api.mockResolvedValue(config())
  const { dispatch } = await import('../src/coordinator')
  await dispatch({ type: 'load', startup: true })
  await vi.waitFor(() => expect(fixture.store.has('initConfig')).toBe(true))
  expect(fixture.api).toHaveBeenCalledWith('/xtab/config')
  expect((await dispatch({ type: 'load', localOnly: true })).document).toMatchObject({ version: 3, dirty: false, snapshot })
})

it('骨架上的真实便签编辑不能被默认配置覆盖', async () => {
  const { dispatch } = await import('../src/coordinator')
  let local = await dispatch({ type: 'load', localOnly: true })
  const edited = runtimeSnapshot(local.document.snapshot)
  edited.notes.push({ id: 'user-note', title: '用户便签', content: '保留正文' })
  local = await dispatch({ type: 'save', key: local.key, version: local.document.version, desktop: edited })
  expect(local.document.seed).toBeUndefined()
  expect(local.document.notesSync?.dirty).toBe(true)
  local = await dispatch({ type: 'applyInit', config: config() })
  expect(local.document.snapshot.notes).toContainEqual(edited.notes[1])
})

it('首次显式重置补取并缓存默认值，并发调用合并，失败后允许重试', async () => {
  const { ensureDefaultConfig } = await import('../src/init-config')
  fixture.api.mockRejectedValueOnce(Error('离线'))
  await expect(ensureDefaultConfig()).rejects.toThrow('离线')
  expect(fixture.store.has('initConfig')).toBe(false)
  fixture.api.mockResolvedValue(config())
  const [one, two] = await Promise.all([ensureDefaultConfig(), ensureDefaultConfig()])
  expect(one).toEqual(two)
  await ensureDefaultConfig()
  expect(fixture.api).toHaveBeenCalledTimes(2)
  expect(fixture.api).toHaveBeenLastCalledWith('/xtab/config')
})
