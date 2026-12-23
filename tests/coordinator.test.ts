import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest'
import { createDesktop, type Json } from '../src/native-model'
import type { Remote } from '../src/sync'
import { withoutNotes } from '../src/notes-sync'
import { legacyDesktop } from './fixtures/legacy'
const fixtures = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
  api: vi.fn(),
  notesApi: vi.fn(),
  login: vi.fn(),
  beforeWrite: vi.fn(),
  browserEnabled: vi.fn(),
  browserCheck: vi.fn(),
  browserConnect: vi.fn(),
  browserEnd: vi.fn(),
  syncIcons: vi.fn(),
}))
vi.mock('../src/icon-service', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  syncLocalIcons: fixtures.syncIcons,
}))
vi.mock('../src/browser-session', () => ({
  browserSessionEnabled: fixtures.browserEnabled,
  checkBrowserSession: fixtures.browserCheck,
  connectBrowserSession: fixtures.browserConnect,
  endBrowserSession: fixtures.browserEnd,
}))
vi.mock('../src/storage', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readStore: async (key: string) => structuredClone(fixtures.store.get(key)),
  writeStore: async (key: string, value: unknown) => {
    await fixtures.beforeWrite(key)
    fixtures.store.set(key, structuredClone(value))
  },
  removeStore: async (key: string) => {
    fixtures.store.delete(key)
  },
}))
vi.mock('../src/auth', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  api: (...args: unknown[]) => (args[0] === '/xtab/notes' ? fixtures.notesApi(...args) : fixtures.api(...args)),
  login: fixtures.login,
}))
/** 初始化配置已在本地缓存；只有显式 startup 才会后台刷新。 */
const initConfig = () => ({
  version: 'test',
  desktop: createDesktop(),
})
/** 每个用例独立模拟持久层和网络，避免真实账号或生产写入。 */
beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  fixtures.store.clear()
  fixtures.store.set('initConfig', initConfig())
  fixtures.api.mockReset()
  fixtures.notesApi.mockReset()
  fixtures.notesApi.mockImplementation(async (_path: string, _token: string, body?: { notes: unknown[] }) => ({
    revision: body ? 1 : 0,
    notes: body?.notes || [],
  }))
  fixtures.login.mockReset()
  fixtures.beforeWrite.mockReset()
  fixtures.browserEnabled.mockReset().mockReturnValue(false)
  fixtures.browserCheck.mockReset().mockResolvedValue(undefined)
  fixtures.browserConnect.mockReset().mockImplementation(async (session) => session)
  fixtures.browserEnd.mockReset().mockResolvedValue(undefined)
  fixtures.syncIcons.mockReset().mockResolvedValue({})
  vi.stubGlobal('chrome', { alarms: { create: vi.fn().mockResolvedValue(undefined) } })
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
/** 构造与现有后端一致的会话形状。 */
function session() {
  fixtures.store.set('session', { token: 'test-only', profile: { userId: '42', nickname: '测试用户' } })
}
/** 明确模拟 config 的账号区，保留公共默认桌面与身份校验。 */
type ConfigRemote = Omit<Remote, 'updatedAt'> & { updatedAt?: string | null }
function accountConfig(userDesktop: ConfigRemote, userId = '42') {
  return {
    ...initConfig(),
    auth: { status: 'authenticated' as const, profile: { userId } },
    userDesktop: { updatedAt: null, ...userDesktop },
  }
}
/** 远端内容只能来自经过当前令牌确认的 config 响应。 */
async function incoming(dispatch: typeof import('../src/coordinator').dispatch, userDesktop: ConfigRemote) {
  const current = fixtures.store.get('session') as { token: string; profile: { userId: string } }
  return dispatch({ type: 'applyInit', config: accountConfig(userDesktop, current.profile.userId), configAuthToken: current.token })
}
describe('后台协调器', () => {
  it('AI 保存的本机草稿经后台重启和云布局拉取后仍绑定最新源码', async () => {
    session()
    const snapshot = createDesktop()
    const oldItem = {
      id: 'drive',
      name: '云盘',
      type: 'component',
      component: 'xtabScript',
      size: '2x2',
      config: { pluginId: 'local-old', scriptUid: 'drive-storage' },
    }
    snapshot.navConfig[0].children = [oldItem]
    fixtures.store.set('guest', { snapshot, version: 1, baseRevision: 1, dirty: false })
    const { dispatch } = await import('../src/coordinator')
    const { handleAiCommand } = await import('../src/ai-commands')
    const { createDefaultDeps } = await import('../src/ai-defaults')
    const deps = createDefaultDeps({ mode: 'extension', browser: {} as any })
    // 模拟作者云作品保存为本机草稿，桌面最初仍引用旧草稿。
    deps.plugin.call = async (params) =>
      params.action === 'mine'
        ? { list: [{ id: 'cloud-drive' }] }
        : {
            plugin: {
              id: params.action === 'save' ? 'local-new' : 'cloud-drive',
              local: params.action === 'save',
              version: '1.0.1',
              source: params.source || 'old source',
            },
          }
    await handleAiCommand(deps, 'widget.update', {
      itemId: 'drive',
      pluginId: 'cloud-drive',
      source: '// ==UserScript==\n// @name 云盘\n// @description 保留本机编辑\n// @version 1.0.1\n// ==/UserScript==\n// new source',
    })
    fixtures.api.mockImplementation(async (_path: string, _token: string, body: { snapshot: unknown }) => ({
      revision: 2,
      schemaVersion: 2,
      snapshot: body.snapshot,
    }))
    await dispatch({ type: 'sync' })
    // 同步回执后重建后台，再接纳包含旧卡片的另一设备布局。
    vi.resetModules()
    const restarted = await import('../src/coordinator')
    const result = await incoming(restarted.dispatch, { revision: 3, schemaVersion: 2, snapshot })
    const item = (result.document.snapshot.navConfig[0].children as any[]).find((entry) => entry.id === 'drive')
    expect(item.config.pluginId).toBe('local-new')
    expect('sourceScript' in item.config).toBe(false)
    expect(item.config.scriptUid).toBe('drive-storage')
    expect(item.size).toBe('2x2')
    expect(JSON.stringify(fixtures.api.mock.calls)).not.toContain('new source')
  })
  it('仅有本机草稿预览的干净桌面切号时也保留恢复副本', async () => {
    session()
    const snapshot = createDesktop()
    ;(snapshot.navConfig[0].children as Json[]).push({
      id: 'preview',
      name: '本机预览',
      type: 'component',
      component: 'xtabScript',
      config: { localDraft: true, scriptUid: 'private-source' },
    })
    fixtures.store.set('guest', { snapshot, version: 1, baseRevision: 1, dirty: false })
    fixtures.login.mockResolvedValue({ token: 'other', profile: { userId: '99' } })
    fixtures.api.mockImplementation(async () =>
      accountConfig({ revision: 0, schemaVersion: 2, snapshot: null }, (fixtures.store.get('session') as any).profile.userId),
    )
    const { dispatch } = await import('../src/coordinator')
    await dispatch({ type: 'login' })
    expect(JSON.stringify(fixtures.store.get('browserRecovery:42'))).toContain('private-source')
    expect(JSON.stringify(fixtures.api.mock.calls)).not.toContain('private-source')
  })
  it('作者草稿预览不随桌面上传，拉取云布局后仍保留本机预览', async () => {
    session()
    const snapshot = createDesktop()
    const preview = {
      id: 'private-preview',
      name: '本机预览',
      size: '1x2',
      type: 'component',
      component: 'xtabScript',
      config: { localDraft: true, scriptUid: 'local-editor-demo' },
    }
    ;(snapshot.navConfig[0].children as Json[]).push(preview)
    snapshot.navConfig[0].name = '本机布局编辑'
    fixtures.store.set('guest', { snapshot, version: 1, baseRevision: 1, dirty: true })
    fixtures.api.mockImplementation(async (_path: string, _token: string, body?: { snapshot: unknown }) => ({
      revision: body ? 2 : 1,
      schemaVersion: 2,
      snapshot: body?.snapshot || createDesktop(),
    }))
    const { dispatch } = await import('../src/coordinator')
    await dispatch({ type: 'sync' })
    const uploaded = fixtures.api.mock.calls.find((call) => !!call[2])?.[2]
    expect(uploaded).toBeDefined()
    expect(JSON.stringify(uploaded)).not.toContain('local-editor-demo')
    const cloud = createDesktop()
    cloud.navConfig[0].name = '云端新布局'
    fixtures.api.mockResolvedValue({ revision: 3, schemaVersion: 2, snapshot: cloud })
    const pulled = await incoming(dispatch, { revision: 3, schemaVersion: 2, snapshot: cloud })
    expect(pulled.document.snapshot.navConfig[0].name).toBe('云端新布局')
    expect(pulled.document.snapshot.navConfig[0].children).toContainEqual(preview)
    expect(pulled.document.dirty).toBe(false)
  })
  // 配置改回原样后没有待上传配置，云端新版应直接接管。
  it('配置改回原样后没有实际配置修改时自动应用云端新版', async () => {
    session()
    const snapshot = createDesktop()
    fixtures.store.set('guest', { snapshot, version: 1, baseRevision: 1, dirty: false })
    const { dispatch } = await import('../src/coordinator')
    const changed = structuredClone(snapshot)
    changed.navConfig[0].name = '临时修改'
    const saved = await dispatch({ type: 'save', key: 'user:42', version: 1, desktop: changed })
    await dispatch({ type: 'save', key: 'user:42', version: saved.document.version, desktop: snapshot })
    // 重启协调器，验证基线确实落盘，不能只依赖当前页面内存。
    vi.resetModules()
    const restarted = await import('../src/coordinator')
    const cloud = structuredClone(snapshot)
    cloud.navConfig[0].name = '另一设备的新配置'
    fixtures.api.mockResolvedValue({ revision: 2, schemaVersion: 2, snapshot: cloud })
    const result = await incoming(restarted.dispatch, { revision: 2, schemaVersion: 2, snapshot: cloud })
    expect(result.document.snapshot.navConfig[0].name).toBe('另一设备的新配置')
    expect(result.document.dirty).toBe(false)
    expect(result.document.conflict).toBeUndefined()
    expect(fixtures.api.mock.calls.every((call) => call[2] === undefined)).toBe(true)
  })
  // 旧版误标或上传回执丢失后，两端配置相同就应自动确认同步。
  it('云端新版与本地配置相同，仅便签正文不同不再报冲突', async () => {
    session()
    const snapshot = createDesktop()
    snapshot.notes = [{ id: 'n1', title: '标题', content: '正文' }]
    const cloud = createDesktop()
    fixtures.store.set('guest', { snapshot, version: 1, baseRevision: 1, dirty: true })
    fixtures.api.mockResolvedValue({ revision: 2, schemaVersion: 2, snapshot: cloud })
    const { dispatch } = await import('../src/coordinator')
    const result = await incoming(dispatch, { revision: 2, schemaVersion: 2, snapshot: cloud })
    expect(result.document.conflict).toBeUndefined()
    expect(result.document.dirty).toBe(false)
    expect(result.document.baseRevision).toBe(2)
    expect(fixtures.api).not.toHaveBeenCalled()
  })
  // 真正的布局编辑仍然受保护，不能被合并规则吞掉。
  it('本地修改桌面分组遇到云端新版仍提示真实冲突', async () => {
    session()
    const snapshot = createDesktop()
    fixtures.store.set('guest', { snapshot, version: 1, baseRevision: 1, dirty: false })
    const changed = structuredClone(snapshot)
    changed.navConfig[0].name = '本地修改'
    const { dispatch } = await import('../src/coordinator')
    await dispatch({ type: 'save', key: 'user:42', version: 1, desktop: changed })
    const cloud = structuredClone(snapshot)
    cloud.navConfig[0].name = '云端修改'
    fixtures.api.mockResolvedValue({ revision: 2, schemaVersion: 2, snapshot: cloud })
    const result = await incoming(dispatch, { revision: 2, schemaVersion: 2, snapshot: cloud })
    expect(result.document.conflict?.revision).toBe(2)
    expect(result.document.snapshot.navConfig[0].name).toBe('本地修改')
    expect(result.document.dirty).toBe(true)
    expect(fixtures.api).not.toHaveBeenCalled()
  })
  it.each(['desktop', 'notes'])('云端 %s 实际更新本地后记录提示标记，无变化同步不重复记录', async (kind) => {
    session()
    const snapshot = createDesktop(),
      cloud = createDesktop()
    if (kind === 'desktop') cloud.navConfig[0].name = '云端更新'
    const notes = kind === 'notes' ? [{ id: 'cloud', title: '云端', content: '新正文' }] : []
    fixtures.store.set('guest', {
      snapshot,
      version: 1,
      baseRevision: 1,
      dirty: false,
      notesSync: { initialized: true, baseRevision: 1, dirty: false },
    })
    fixtures.api.mockResolvedValue({ revision: 2, schemaVersion: 2, snapshot: cloud })
    fixtures.notesApi.mockResolvedValue({ revision: 2, notes })
    const { dispatch } = await import('../src/coordinator')
    const first = await incoming(dispatch, { revision: 2, schemaVersion: 2, snapshot: cloud })
    expect(first.document.cloudUpdateId).toEqual(expect.any(String))
    const id = first.document.cloudUpdateId
    expect((await dispatch({ type: 'sync' })).document.cloudUpdateId).toBe(id)
  })
  it.each(['idle', 'same-content-pull', 'push', 'error', 'conflict'])('%s 未从云端应用内容时不记录更新提示', async (kind) => {
    session()
    const snapshot = createDesktop()
    fixtures.store.set('guest', {
      snapshot,
      version: 1,
      baseRevision: 1,
      dirty: ['push', 'error', 'conflict'].includes(kind),
      notesSync: { initialized: true, baseRevision: 1, dirty: false },
    })
    fixtures.notesApi.mockResolvedValue({ revision: 1, notes: [] })
    fixtures.api.mockImplementation(async (_path, _token, body) => {
      if (kind === 'error') throw Error('离线')
      return { revision: 2, schemaVersion: 2, snapshot: body.snapshot }
    })
    const { dispatch } = await import('../src/coordinator')
    const cloud = structuredClone(snapshot)
    if (kind === 'conflict') cloud.navConfig[0].name = '其他设备修改'
    const result =
      kind === 'same-content-pull' || kind === 'conflict'
        ? await incoming(dispatch, { revision: 2, schemaVersion: 2, snapshot: cloud })
        : await dispatch({ type: 'sync' })
    expect(result.document.cloudUpdateId).toBeUndefined()
    if (kind === 'error') expect(result.document.error).toBe('离线')
    if (kind === 'conflict') expect(result.document.conflict?.revision).toBe(2)
    if (kind === 'idle' || kind === 'same-content-pull') expect(fixtures.api).not.toHaveBeenCalled()
    if (kind === 'push') expect(result.document.dirty).toBe(false)
  })
  it('访客反复启动和自动唤醒不探测浏览器 Cookie 登录状态', async () => {
    fixtures.browserEnabled.mockReturnValue(true)
    fixtures.browserCheck.mockResolvedValue({ session: { token: 'shared', profile: { userId: '42' } }, revision: 'r1' })
    fixtures.api.mockResolvedValue(initConfig())
    const { dispatch } = await import('../src/coordinator')
    for (let i = 0; i < 3; i++) {
      expect((await dispatch({ type: 'load', startup: true })).profile).toBeNull()
      await dispatch({ type: 'sync', automatic: true })
      await vi.advanceTimersByTimeAsync(60000)
    }
    expect(fixtures.browserCheck).not.toHaveBeenCalled()
    expect(fixtures.api.mock.calls.map(([path]) => path)).toEqual(Array(3).fill('/xtab/config'))
  })
  it('待提交配置遇到401才退出，保留本机编辑且提示仅生成一次', async () => {
    session()
    fixtures.browserEnabled.mockReturnValue(true)
    const snapshot = createDesktop()
    snapshot.navConfig[0].name = '未提交编辑'
    fixtures.store.set('guest', { snapshot, version: 1, baseRevision: 1, dirty: true })
    const { ApiError } = await import('../src/auth')
    fixtures.api.mockRejectedValue(new ApiError('未登录', 401))
    const { dispatch } = await import('../src/coordinator')
    const next = await dispatch({ type: 'sync', automatic: true })
    expect(next.profile).toBeNull()
    expect(next.document.snapshot).toEqual(snapshot)
    expect(next.document.dirty).toBe(true)
    expect(next.document.authNotice?.message).toContain('已退出')
    const id = next.document.authNotice!.id
    expect((await dispatch({ type: 'sync', automatic: true })).document.authNotice?.id).toBe(id)
    await dispatch({ type: 'dismissAuthNotice', noticeId: id })
    expect((await dispatch({ type: 'sync', automatic: true })).document.authNotice).toBeUndefined()
    expect(fixtures.api.mock.calls.map(([path]) => path)).toEqual(['/xtab/sync'])
    expect(fixtures.browserCheck).not.toHaveBeenCalled()
  })
  it.each(['network', 'server'])('%s 同步异常不清空本地登录或弹退出提示', async (failure) => {
    session()
    fixtures.store.set('guest', { snapshot: createDesktop(), version: 1, baseRevision: 1, dirty: true })
    const { ApiError } = await import('../src/auth')
    fixtures.api.mockRejectedValue(failure === 'network' ? new TypeError('offline') : new ApiError('服务错误', 503))
    const { dispatch } = await import('../src/coordinator')
    const next = await dispatch({ type: 'sync', automatic: true, silent: true })
    expect(next.key).toBe('user:42')
    expect(next.document.dirty).toBe(true)
    expect(fixtures.api).toHaveBeenCalledTimes(1)
    expect(next.document.authNotice).toBeUndefined()
    expect(fixtures.store.get('session')).toMatchObject({ token: 'test-only' })
    expect(fixtures.browserCheck).not.toHaveBeenCalled()
  })
  it.each(['42', '84'])('旧请求迟到401不能注销已换为新令牌的账号 %s', async (userId) => {
    session()
    const { ApiError } = await import('../src/auth')
    const replacement = { token: 'new-token', profile: { userId } }
    let reject!: (reason: Error) => void
    fixtures.api.mockImplementation(
      () =>
        new Promise((_resolve, fail) => {
          reject = fail
        }),
    )
    const { dispatch } = await import('../src/coordinator')
    fixtures.store.set('guest', { snapshot: createDesktop(), version: 1, baseRevision: 1, dirty: true })
    const pending = dispatch({ type: 'sync', automatic: true })
    await vi.waitFor(() => expect(fixtures.api).toHaveBeenCalledTimes(1))
    // 模拟请求在途时由另一上下文更新持久身份，旧响应不能清理它。
    fixtures.store.set('session', replacement)
    reject(new ApiError('旧令牌已失效', 401))
    const result = await pending
    expect(result.profile?.userId).toBe(userId)
    expect(result.document.authNotice).toBeUndefined()
    expect(fixtures.store.get('session')).toEqual(replacement)
  })
  it('便签同步401同样退出并保留脏编辑，不能继续上传桌面', async () => {
    session()
    const { ApiError } = await import('../src/auth')
    const snapshot = createDesktop()
    snapshot.navConfig[0].name = '尚未上传的编辑'
    fixtures.store.set('guest', { snapshot, version: 4, baseRevision: 1, dirty: true })
    fixtures.api.mockResolvedValue({ revision: 1, schemaVersion: 2, snapshot: createDesktop() })
    fixtures.notesApi.mockRejectedValue(new ApiError('未登录', 401))
    const { dispatch } = await import('../src/coordinator')
    const result = await dispatch({ type: 'sync', automatic: true })
    expect(result.profile).toBeNull()
    expect(result.document.snapshot).toEqual(snapshot)
    expect(result.document.dirty).toBe(true)
    expect(result.document.authNotice?.message).toContain('已退出')
    expect(fixtures.api).not.toHaveBeenCalled()
    expect(fixtures.browserCheck).not.toHaveBeenCalled()
  })
  it('旧版本过期标记不阻止用本地会话进行实际同步', async () => {
    session()
    fixtures.store.set('guest', {
      snapshot: createDesktop(),
      version: 1,
      baseRevision: 0,
      dirty: false,
      authExpired: true,
      error: '登录已过期',
    })
    fixtures.api.mockResolvedValue({ revision: 0, schemaVersion: 2, snapshot: null })
    const { dispatch } = await import('../src/coordinator')
    // localOnly 快路径也必须只认本地会话，不能让账号面板误显示登录表单。
    const firstFrame = await dispatch({ type: 'load', localOnly: true })
    expect(firstFrame.profile?.userId).toBe('42')
    expect(firstFrame.document.authExpired).toBeUndefined()
    expect(firstFrame.document.error).toBeUndefined()
    expect(fixtures.api).not.toHaveBeenCalled()
    const next = await incoming(dispatch, { revision: 0, schemaVersion: 2, snapshot: null })
    expect(next.profile?.userId).toBe('42')
    expect(next.document.authExpired).toBeUndefined()
    expect(next.document.error).toBeUndefined()
    expect(fixtures.browserCheck).not.toHaveBeenCalled()
  })
  it('显式登录使用浏览器独立 token，退出不调用旧的通用注销入口', async () => {
    fixtures.browserEnabled.mockReturnValue(true)
    fixtures.login.mockResolvedValue({ token: 'legacy', profile: { userId: '42' } })
    fixtures.browserConnect.mockResolvedValue({ token: 'isolated', profile: { userId: '42' } })
    fixtures.api.mockImplementation(async () =>
      accountConfig({ revision: 0, schemaVersion: 2, snapshot: null }, (fixtures.store.get('session') as any).profile.userId),
    )
    const { dispatch } = await import('../src/coordinator')
    await dispatch({ type: 'login' })
    expect(fixtures.store.get('session')).toMatchObject({ token: 'isolated' })
    await dispatch({ type: 'logout', force: true })
    expect(fixtures.browserEnd).toHaveBeenCalledWith(expect.objectContaining({ token: 'isolated' }))
    expect(fixtures.api.mock.calls.some(([path]) => path === '/app/auth/logout')).toBe(false)
  })
  it('A 未上传内容在切换 B 后不上传给 B，回到 A 时提供可恢复备份', async () => {
    session()
    const edited = createDesktop()
    edited.navConfig[0].name = 'A 的未上传内容'
    fixtures.store.set('guest', { snapshot: edited, version: 4, baseRevision: 2, dirty: true })
    fixtures.browserEnabled.mockReturnValue(true)
    fixtures.login.mockResolvedValue({ token: 'b', profile: { userId: '84' } })
    fixtures.api.mockImplementation(async () =>
      accountConfig({ revision: 0, schemaVersion: 2, snapshot: null }, (fixtures.store.get('session') as any).profile.userId),
    )
    const { dispatch } = await import('../src/coordinator')
    const b = await dispatch({ type: 'login' })
    expect(b.key).toBe('user:84')
    expect(b.document.snapshot.navConfig[0].name).not.toBe('A 的未上传内容')
    expect(b.document.dirty).toBe(false)
    fixtures.login.mockResolvedValue({ token: 'a-new', profile: { userId: '42' } })
    fixtures.api.mockImplementation(async () =>
      accountConfig({ revision: 0, schemaVersion: 2, snapshot: null }, (fixtures.store.get('session') as any).profile.userId),
    )
    const a = await dispatch({ type: 'login' })
    expect(a.document.accountRecovery).toEqual(edited)
    // 不恢复备份再次切换后，较旧但未上传的内容仍然可取回。
    fixtures.login.mockResolvedValue({ token: 'b-new', profile: { userId: '84' } })
    await dispatch({ type: 'login' })
    fixtures.login.mockResolvedValue({ token: 'a-newer', profile: { userId: '42' } })
    expect((await dispatch({ type: 'login' })).document.accountRecovery).toEqual(edited)
  })
  it('已有同步请求挂起时，刷新仍能直接读取已落盘缓存', async () => {
    session()
    const snapshot = createDesktop()
    snapshot.navConfig[0].name = '慢网络下的缓存'
    fixtures.store.set('user:42', { snapshot, version: 1, baseRevision: 1, dirty: true })
    let release!: (value: unknown) => void
    fixtures.api.mockReturnValue(
      new Promise((resolve) => {
        release = resolve
      }),
    )
    const { dispatch } = await import('../src/coordinator')
    const syncing = dispatch({ type: 'sync' })
    await vi.waitFor(() => expect(fixtures.api).toHaveBeenCalled())
    let local: any
    const reading = dispatch({ type: 'load', localOnly: true }).then((value) => {
      local = value
    })
    // 同步一直未返回，只读启动仍须完成。
    try {
      await vi.waitFor(() => expect(local?.document.snapshot.navConfig[0].name).toBe('慢网络下的缓存'), { timeout: 100 })
    } finally {
      release({ revision: 1, schemaVersion: 2, snapshot })
      await syncing
      await reading
    }
  })
  it('桌面首帧前只读取本地缓存，显示后才启动同步', async () => {
    session()
    const snapshot = createDesktop()
    snapshot.navConfig[0].name = '缓存桌面'
    fixtures.store.set('user:42', { snapshot, version: 1, baseRevision: 1, dirty: false })
    fixtures.api.mockResolvedValue({ revision: 1, schemaVersion: 2, snapshot })
    const { dispatch } = await import('../src/coordinator')
    const local = await dispatch({ type: 'load', localOnly: true })
    expect(local.document.snapshot.navConfig[0].name).toBe('缓存桌面')
    await vi.advanceTimersByTimeAsync(10000)
    expect(fixtures.api).not.toHaveBeenCalled()
    await dispatch({ type: 'load', startup: true })
    await vi.advanceTimersByTimeAsync(3000)
    // 定时器只启动同步；排队读取等待摘要计算及持久化完成。
    await dispatch({ type: 'load' })
    expect(fixtures.api).toHaveBeenCalled()
  })
  it('缺少初始化缓存也等桌面显示后才请求配置', async () => {
    fixtures.store.delete('initConfig')
    fixtures.api.mockReturnValue(new Promise(() => {}))
    const { dispatch } = await import('../src/coordinator')
    expect((await dispatch({ type: 'load', localOnly: true })).document.seed).toBe(true)
    expect(fixtures.api).not.toHaveBeenCalled()
    await dispatch({ type: 'load', startup: true })
    expect(fixtures.api).toHaveBeenCalledWith('/xtab/config')
  })
  it('只改备忘录在 3 秒后只提交独立接口', async () => {
    session()
    const snapshot = createDesktop()
    snapshot.notes = [{ id: 'memo', title: '测试', content: '原内容' }]
    fixtures.store.set('user:42', {
      snapshot,
      version: 1,
      baseRevision: 1,
      dirty: false,
      notesSync: { initialized: true, baseRevision: 1, dirty: false },
    })
    fixtures.api.mockResolvedValue({ revision: 1, schemaVersion: 2, snapshot: withoutNotes(createDesktop()) })
    fixtures.notesApi
      .mockResolvedValueOnce({ revision: 1, notes: snapshot.notes })
      .mockImplementationOnce(async (_p, _t, body) => ({ revision: 2, notes: body.notes }))
    const { dispatch } = await import('../src/coordinator')
    const edited = structuredClone(snapshot)
    edited.notes = [{ id: 'memo', title: '测试', content: '最新正文' }]
    await dispatch({ type: 'save', key: 'user:42', version: 1, desktop: edited })
    expect((fixtures.store.get('guest') as any).dirty).toBe(false)
    expect((fixtures.store.get('guest') as any).notesSync.dirty).toBe(true)
    await vi.advanceTimersByTimeAsync(2999)
    expect(fixtures.notesApi).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(fixtures.api).not.toHaveBeenCalled()
    expect(fixtures.notesApi.mock.calls[1][2].notes).toEqual(edited.notes)
    expect((await dispatch({ type: 'load' })).document.dirty).toBe(false)
  })
  it('独立接口不可用时不清除旧云端正文，也不假报迁移成功', async () => {
    session()
    const snapshot = createDesktop()
    snapshot.notes = [{ id: 'memo', title: '旧数据', content: '不能丢失' }]
    fixtures.store.set('user:42', { snapshot, version: 1, baseRevision: 1, dirty: true })
    fixtures.api.mockResolvedValue({ revision: 1, schemaVersion: 2, snapshot })
    fixtures.notesApi.mockRejectedValue(Error('not deployed'))
    const { dispatch } = await import('../src/coordinator')
    const result = await dispatch({ type: 'sync' })
    expect(result.document.snapshot.notes).toEqual(snapshot.notes)
    expect(result.document.notesSync?.initialized).toBe(false)
    expect(fixtures.api).not.toHaveBeenCalled()
    expect(result.document.dirty).toBe(true)
  })
  it('旧云端正文迁移确认后才清理桌面内容，配置拉取不覆盖独立正文', async () => {
    session()
    const cloud = createDesktop()
    cloud.notes = [{ id: 'memo', title: '旧数据', content: '旧云端正文' }]
    fixtures.api.mockImplementationOnce(async (_p, _t, body) => ({ revision: 2, schemaVersion: 2, snapshot: body.snapshot }))
    const { dispatch } = await import('../src/coordinator')
    const result = await incoming(dispatch, { revision: 1, schemaVersion: 2, snapshot: cloud })
    expect(result.document.snapshot.notes).toEqual(cloud.notes)
    expect(result.document.notesSync?.initialized).toBe(true)
    expect(fixtures.notesApi.mock.calls[1][2].notes).toEqual(cloud.notes)
    expect(fixtures.api.mock.calls[0][2].snapshot.notes).toEqual([])
  })
  it('备忘录冲突选择云端不会替换本机布局', async () => {
    session()
    const snapshot = createDesktop()
    snapshot.navConfig[0].name = '本机布局'
    snapshot.notes = [{ id: 'memo', title: '测试', content: '本机正文' }]
    fixtures.store.set('user:42', {
      snapshot,
      version: 1,
      baseRevision: 1,
      dirty: false,
      notesSync: { initialized: true, baseRevision: 1, dirty: true },
    })
    const remoteNotes = [{ id: 'memo', title: '测试', content: '云端正文' }]
    fixtures.api.mockResolvedValue({ revision: 1, schemaVersion: 2, snapshot: createDesktop() })
    fixtures.notesApi.mockResolvedValue({ revision: 2, notes: remoteNotes })
    const { dispatch } = await import('../src/coordinator')
    const conflict = await dispatch({ type: 'sync' })
    expect(conflict.document.conflict).toBeDefined()
    const resolved = await dispatch({ type: 'resolve', key: 'user:42', version: conflict.document.version, choice: 'cloud' })
    expect(resolved.document.snapshot.navConfig[0].name).toBe('本机布局')
    expect(resolved.document.snapshot.notes).toEqual(remoteNotes)
  })

  it('同步失败保留待提交状态，重启后共享退避到期补交', async () => {
    session()
    fixtures.store.set('user:42', { snapshot: createDesktop(), version: 1, baseRevision: 1, dirty: true })
    fixtures.api.mockRejectedValueOnce(new TypeError('offline'))
    let { dispatch } = await import('../src/coordinator')
    expect((await dispatch({ type: 'sync', key: 'user:42' })).document.dirty).toBe(true)
    // worker 销毁时内存计时器一并消失，只恢复持久化的待提交任务。
    vi.clearAllTimers()
    vi.resetModules()
    ;({ dispatch } = await import('../src/coordinator'))
    fixtures.api.mockResolvedValueOnce(initConfig()).mockResolvedValueOnce({ revision: 2, schemaVersion: 2, snapshot: createDesktop() })
    await dispatch({ type: 'load', startup: true })
    await dispatch({ type: 'resumeSync' })
    await vi.advanceTimersByTimeAsync(3000)
    expect(fixtures.api.mock.calls.filter(([path]) => path !== '/xtab/config')).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(27000)
    await dispatch({ type: 'sync', automatic: true })
    await dispatch({ type: 'load' })
    const stored = fixtures.store.get('guest') as { dirty: boolean; error?: string }
    expect(stored.dirty).toBe(false)
    expect(stored.error).toBeUndefined()
  })
  it('自动同步偶发失败静默无提示，手动同步失败仍给出反馈', async () => {
    session()
    fixtures.store.set('user:42', {
      snapshot: createDesktop(),
      version: 1,
      baseRevision: 1,
      dirty: true,
      lastSynced: '2026-01-01T00:00:00.000Z',
    })
    const { dispatch } = await import('../src/coordinator')
    fixtures.api.mockRejectedValueOnce(new TypeError('offline'))
    const auto = await dispatch({ type: 'sync', silent: true })
    expect(auto.document.error).toBeUndefined()
    expect(auto.document.lastSynced).toBeUndefined()
    expect(auto.document.dirty).toBe(true)
    fixtures.api.mockRejectedValueOnce(new TypeError('offline'))
    const manual = await dispatch({ type: 'sync' })
    expect(manual.document.error).toBe('offline')
  })
  it('自动同步遇版本冲突仍保留可展示的冲突提示', async () => {
    session()
    const { ApiError } = await import('../src/auth')
    fixtures.store.set('user:42', { snapshot: createDesktop(), version: 1, baseRevision: 1, dirty: true })
    fixtures.api.mockRejectedValueOnce(new ApiError('冲突', 409))
    const remote = createDesktop()
    remote.navConfig[0].name = '另一设备的真实修改'
    fixtures.api.mockResolvedValueOnce(accountConfig({ revision: 5, schemaVersion: 2, snapshot: remote }))
    const { dispatch } = await import('../src/coordinator')
    const state = await dispatch({ type: 'sync', silent: true })
    expect(state.document.conflict).toBeDefined()
    expect(state.document.error).toContain('其他设备')
  })
  it('未确认保存记录恢复幂等且不覆盖其他标签页的新版本', async () => {
    const { dispatch } = await import('../src/coordinator')
    const initial = await dispatch({ type: 'load' }),
      desktop = createDesktop()
    desktop.navConfig[0].name = '恢复设置'
    const message = { type: 'recover' as const, key: 'guest', version: 0, baseline: initial.document.snapshot, desktop }
    const restored = await dispatch(message)
    expect(restored.document.snapshot).toEqual(desktop)
    expect(restored.document.backup).toEqual(initial.document.snapshot)
    expect((await dispatch(message)).document.version).toBe(restored.document.version)
    const stale = createDesktop()
    stale.navConfig[0].name = '另一份未提交设置'
    const archived = await dispatch({ ...message, desktop: stale })
    expect(archived.document.snapshot).toEqual(desktop)
    expect(archived.document.exitRecovery).toEqual(stale)
    expect(archived.document.backup).toEqual(initial.document.snapshot)
    expect(archived.document.version).toBe(restored.document.version)
    expect((await dispatch({ type: 'load' })).document.exitRecovery).toEqual(stale)
    // 归档不制造版本冲突，当前桌面后续编辑仍能直接保存。
    const edited = structuredClone(desktop)
    edited.navConfig[0].name = '继续编辑'
    const saved = await dispatch({ type: 'save', key: 'guest', version: archived.document.version, desktop: edited })
    expect(saved.document.snapshot).toEqual(edited)
    expect(saved.document.exitRecovery).toEqual(stale)
    // 用户需要旧编辑时仍能通过已有导入流程恢复，替换前保存当前桌面。
    const recovered = await dispatch({
      type: 'import',
      key: 'guest',
      version: saved.document.version,
      desktop: saved.document.exitRecovery,
    })
    expect(recovered.document.snapshot).toEqual(stale)
    expect(recovered.document.backup).toEqual(edited)
  })
  it('干净配置不请求远端，有本地修改直接提交最终设置', async () => {
    session()
    const md5 = 'a'.repeat(32)
    fixtures.store.set('user:42', {
      snapshot: createDesktop(),
      version: 1,
      baseRevision: 3,
      cloudMd5: md5,
      dirty: false,
      notesSync: { initialized: true, baseRevision: 0, dirty: false },
    })
    fixtures.api.mockResolvedValue({ revision: 3, schemaVersion: 2, snapshot: null, unchanged: true, md5 })
    const { dispatch } = await import('../src/coordinator')
    const idle = await dispatch({ type: 'sync' })
    expect(idle.document.error).toBeUndefined()
    expect(fixtures.api).not.toHaveBeenCalled()
    const desktop = createDesktop()
    desktop.navConfig[0].name = '新设置'
    await dispatch({ type: 'save', key: idle.key, version: idle.document.version, desktop })
    fixtures.api.mockResolvedValueOnce({ revision: 4, schemaVersion: 2, snapshot: desktop, md5: 'b'.repeat(32) })
    await vi.advanceTimersByTimeAsync(3000)
    await dispatch({ type: 'load' })
    expect((fixtures.store.get('guest') as { cloudMd5: string }).cloudMd5).toBe('b'.repeat(32))
    expect(fixtures.api.mock.calls[0][2].snapshot).toEqual(withoutNotes(desktop))
  })
  it('摘要或版本不匹配的无正文响应不能伪装同步成功', async () => {
    session()
    fixtures.store.set('user:42', { snapshot: createDesktop(), version: 1, baseRevision: 3, cloudMd5: 'a'.repeat(32), dirty: true })
    fixtures.api.mockResolvedValue({ revision: 4, schemaVersion: 2, snapshot: null, unchanged: true, md5: 'a'.repeat(32) })
    const { dispatch } = await import('../src/coordinator')
    const state = await dispatch({ type: 'sync' })
    expect(state.document.dirty).toBe(true)
    expect(state.document.error).toContain('响应无效')
    expect(fixtures.api).toHaveBeenCalledTimes(1)
  })
  it('备忘录同步失败时不标记同步时间并清除旧的成功标记', async () => {
    session()
    fixtures.store.set('user:42', {
      snapshot: createDesktop(),
      version: 1,
      baseRevision: 1,
      dirty: false,
      lastSynced: '2026-01-01T00:00:00.000Z',
      notesSync: { initialized: true, baseRevision: 1, dirty: true },
    })
    fixtures.api.mockResolvedValue({ revision: 1, schemaVersion: 2, snapshot: createDesktop() })
    fixtures.notesApi.mockRejectedValueOnce(new Error('服务暂不可用'))
    const { dispatch } = await import('../src/coordinator')
    const state = await dispatch({ type: 'sync' })
    expect(state.document.error).toContain('备忘录同步失败')
    expect(state.document.lastSynced).toBeUndefined()
  })
  it('云端保存回执版本未递增时按失败处理，不标记同步时间', async () => {
    session()
    const desktop = createDesktop()
    fixtures.store.set('user:42', {
      snapshot: desktop,
      version: 1,
      baseRevision: 1,
      dirty: true,
      lastSynced: '2026-01-01T00:00:00.000Z',
      notesSync: { initialized: true, baseRevision: 1, dirty: false },
    })
    fixtures.api
      .mockResolvedValueOnce({ revision: 1, schemaVersion: 2, snapshot: desktop })
      .mockResolvedValueOnce({ revision: 1, schemaVersion: 2, snapshot: desktop })
    const { dispatch } = await import('../src/coordinator')
    const state = await dispatch({ type: 'sync' })
    expect(state.document.error).toContain('保存回执')
    expect(state.document.lastSynced).toBeUndefined()
  })
  it('登录后连续修改设置重置 3 秒计时，仅上传最后一次快照', async () => {
    session()
    fixtures.store.set('user:42', { snapshot: createDesktop(), version: 0, baseRevision: 1, dirty: false })
    fixtures.api.mockImplementation(async (_path, _token, body) => ({ revision: 2, schemaVersion: 2, snapshot: body.snapshot }))
    const { dispatch } = await import('../src/coordinator')
    const first = createDesktop()
    ;(first.baseConfig.icon as { width: number }).width = 1300
    await dispatch({ type: 'save', key: 'user:42', version: 0, desktop: first })
    await vi.advanceTimersByTimeAsync(1500)
    const final = createDesktop()
    ;(final.baseConfig.icon as { width: number }).width = 1400
    await dispatch({ type: 'save', key: 'user:42', version: 1, desktop: final })
    // 扩展定时补偿也不能提前提交防抖窗口内的设置。
    await dispatch({ type: 'sync', key: 'user:42', automatic: true })
    await vi.advanceTimersByTimeAsync(2999)
    expect(fixtures.api).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    const state = await dispatch({ type: 'load' })
    expect(fixtures.api).toHaveBeenCalledTimes(1)
    expect(fixtures.api.mock.calls[0][2].snapshot.baseConfig.icon.width).toBe(1400)
    expect(state.document.dirty).toBe(false)
    expect(state.document.lastSynced).toEqual(expect.any(String))
    expect(state.document.baseRevision).toBe(2)
  })
  it('两个独立页面同时保存同一版本时只接纳一个，不覆盖较新的设置', async () => {
    let lockQueue = Promise.resolve<unknown>(undefined)
    vi.stubGlobal('navigator', {
      locks: {
        request: (_name: string, operation: () => Promise<unknown>) => {
          const result = lockQueue.then(operation)
          lockQueue = result.catch(() => undefined)
          return result
        },
      },
    })
    const first = await import('../src/coordinator')
    await first.dispatch({ type: 'load' })
    vi.resetModules()
    const second = await import('../src/coordinator')
    const a = createDesktop(),
      b = createDesktop()
    a.navConfig[0].name = '页面一'
    b.navConfig[0].name = '页面二'
    const results = await Promise.allSettled([
      first.dispatch({ type: 'save', key: 'guest', version: 0, desktop: a }),
      second.dispatch({ type: 'save', key: 'guest', version: 0, desktop: b }),
    ])
    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'rejected'])
    expect((await second.dispatch({ type: 'load' })).document.snapshot.navConfig[0].name).toBe('页面一')
  })
  it('落盘失败不返回保存成功，也不安排云端上传', async () => {
    session()
    const { dispatch } = await import('../src/coordinator')
    const initial = await dispatch({ type: 'load' })
    const desktop = createDesktop()
    desktop.navConfig[0].name = '不能落盘的新设置'
    fixtures.beforeWrite.mockRejectedValueOnce(Error('本地存储空间不足'))
    await expect(dispatch({ type: 'save', key: initial.key, version: initial.document.version, desktop })).rejects.toThrow(
      '本地存储空间不足',
    )
    expect((await dispatch({ type: 'load' })).document.snapshot.navConfig[0].name).toBe(initial.document.snapshot.navConfig[0].name)
    expect(fixtures.api).not.toHaveBeenCalled()
  })
  it('访客保存记录落盘时间，重启后恢复且不请求云端', async () => {
    let { dispatch } = await import('../src/coordinator')
    const initial = await dispatch({ type: 'load' })
    const desktop = createDesktop()
    desktop.navConfig[0].name = '访客独立设置'
    const saved = await dispatch({ type: 'save', key: initial.key, version: initial.document.version, desktop })
    expect(saved.document.localSavedAt).toEqual(expect.any(String))
    vi.resetModules()
    ;({ dispatch } = await import('../src/coordinator'))
    const restored = await dispatch({ type: 'load' })
    expect(restored.document.snapshot).toEqual(desktop)
    expect(restored.document.dirty).toBe(true)
    await vi.advanceTimersByTimeAsync(3000)
    expect(fixtures.api).not.toHaveBeenCalled()
  })
  it('登录时云端为空只上传真实编辑，退出同步失败可强制退出并恢复默认配置', async () => {
    const { dispatch } = await import('../src/coordinator')
    const initial = await dispatch({ type: 'load' }),
      desktop = createDesktop()
    desktop.navConfig[0].name = '访客设置'
    await dispatch({ type: 'save', key: initial.key, version: initial.document.version, desktop })
    fixtures.login.mockResolvedValue({ token: 'test-42', profile: { userId: '42' } })
    fixtures.api
      .mockResolvedValueOnce(accountConfig({ revision: 0, schemaVersion: 2, snapshot: null }))
      .mockRejectedValue(new TypeError('offline'))
    const logged = await dispatch({ type: 'login' })
    expect(logged.key).toBe('user:42')
    expect(logged.document.snapshot.navConfig[0].name).toBe('访客设置')
    expect(logged.document.dirty).toBe(true)
    // 退出前同步失败必须中止，保留登录状态与未上传修改。
    await expect(dispatch({ type: 'logout' })).rejects.toThrow('未上传')
    expect((fixtures.store.get('session') as { profile: { userId: string } }).profile.userId).toBe('42')
    // 强制退出后不保留账号内容，恢复默认桌面并清除会话。
    const guest = await dispatch({ type: 'logout', force: true })
    expect(guest.key).toBe('guest')
    expect(guest.document.snapshot).toEqual(createDesktop())
    expect(guest.document.dirty).toBe(false)
    expect(fixtures.store.get('session')).toBeNull()
    expect(fixtures.store.has('user:42')).toBe(false)
  })
  it('登录时云端没有配置，把本机真实编辑上传为账号配置', async () => {
    const { dispatch } = await import('../src/coordinator')
    const initial = await dispatch({ type: 'load' }),
      edited = createDesktop()
    edited.navConfig[0].name = '本机编辑'
    await dispatch({ type: 'save', key: initial.key, version: initial.document.version, desktop: edited })
    fixtures.login.mockResolvedValue({ token: 'test-only', profile: { userId: '42' } })
    fixtures.api.mockImplementation(async (path: string, _token: string, body?: { snapshot?: ReturnType<typeof createDesktop> }) => {
      if (path === '/xtab/config') return accountConfig({ revision: 0, schemaVersion: 2, snapshot: null })
      if (path === '/xtab/sync')
        return body
          ? { baseRevision: body.snapshot ? 1 : 0, revision: 1, schemaVersion: 2, snapshot: body.snapshot }
          : { revision: 0, schemaVersion: 2, snapshot: null }
      throw Error(path)
    })
    const state = await dispatch({ type: 'login' })
    expect(state.document.snapshot.navConfig[0].name).toBe('本机编辑')
    expect(state.document.dirty).toBe(false)
    expect(state.document.baseRevision).toBe(1)
    const upload = fixtures.api.mock.calls.find(([path, _token, body]) => path === '/xtab/sync' && body)
    expect(upload![2].snapshot.navConfig[0].name).toBe('本机编辑')
  })
  it('登录先补传本机图标并把桌面引用替换为永久地址，local-icon 不进入云端配置', async () => {
    const { dispatch } = await import('../src/coordinator')
    const id = 'a'.repeat(64),
      local = 'local-icon:' + id,
      remote = 'https://api.ycwlsoft.com/xtab/icons/' + id
    const initial = await dispatch({ type: 'load' }),
      edited = createDesktop()
    edited.navConfig[0].children = [
      { id: 'guest-icon', type: 'icon', name: '游客图标', src: local, url: 'https://example.com', size: '1x1' } as Json,
    ]
    await dispatch({ type: 'save', key: initial.key, version: initial.document.version, desktop: edited })
    fixtures.login.mockResolvedValue({ token: 'test-only', profile: { userId: '42' } })
    fixtures.syncIcons.mockImplementation(async (token: string) => {
      expect(token).toBe('test-only')
      return { [local]: remote }
    })
    fixtures.api.mockImplementation(async (path: string, _token: string, body?: { snapshot?: ReturnType<typeof createDesktop> }) => {
      if (path === '/xtab/config') return accountConfig({ revision: 0, schemaVersion: 2, snapshot: null })
      if (path === '/xtab/sync')
        return body
          ? { baseRevision: body.snapshot ? 1 : 0, revision: 1, schemaVersion: 2, snapshot: body.snapshot }
          : { revision: 0, schemaVersion: 2, snapshot: null }
      throw Error(path)
    })
    const state = await dispatch({ type: 'login' })
    expect(fixtures.syncIcons).toHaveBeenCalledExactlyOnceWith('test-only')
    const children = state.document.snapshot.navConfig[0].children as Array<Record<string, unknown>> | undefined
    expect(children?.[0].src).toBe(remote)
    const upload = fixtures.api.mock.calls.find(([path, _token, body]) => path === '/xtab/sync' && body)
    expect(JSON.stringify(upload![2].snapshot)).not.toContain('local-icon:')
    expect((upload![2].snapshot.navConfig[0].children as Array<Record<string, unknown>>)[0].src).toBe(remote)
  })
  it('登录时云端没有配置且本机未编辑，不上传默认配置也不报错', async () => {
    const { dispatch } = await import('../src/coordinator')
    await dispatch({ type: 'load' })
    fixtures.login.mockResolvedValue({ token: 'test-only', profile: { userId: '42' } })
    fixtures.api.mockImplementation(async (path: string) => {
      if (path === '/xtab/config') return accountConfig({ revision: 0, schemaVersion: 2, snapshot: null })
      throw Error(path)
    })
    const state = await dispatch({ type: 'login' })
    expect(state.document.dirty).toBe(false)
    expect(state.document.error).toBeUndefined()
    expect(fixtures.api.mock.calls.some(([path, _token, body]) => path === '/xtab/sync' && body)).toBe(false)
  })
  it('登录时云端已有配置则覆盖本机并保留恢复副本', async () => {
    const { dispatch } = await import('../src/coordinator')
    const initial = await dispatch({ type: 'load' }),
      local = createDesktop()
    local.navConfig[0].name = '本机编辑'
    await dispatch({ type: 'save', key: initial.key, version: initial.document.version, desktop: local })
    const cloud = createDesktop()
    cloud.navConfig[0].name = '云端配置'
    fixtures.login.mockResolvedValue({ token: 'test-only', profile: { userId: '42' } })
    fixtures.api.mockImplementation(async (path: string) => {
      if (path === '/xtab/config') return accountConfig({ revision: 1, schemaVersion: 2, snapshot: cloud })
      throw Error(path)
    })
    const state = await dispatch({ type: 'login' })
    expect(state.document.snapshot.navConfig[0].name).toBe('云端配置')
    expect(state.document.dirty).toBe(false)
    expect(state.document.backup?.navConfig[0].name).toBe('本机编辑')
    expect(fixtures.api.mock.calls.some(([path, _token, body]) => path === '/xtab/sync' && body)).toBe(false)
  })
  it('登录时云端有便签才覆盖本机便签，云端为空则保留并上传本机便签', async () => {
    const { dispatch } = await import('../src/coordinator')
    const initial = await dispatch({ type: 'load' }),
      local = createDesktop()
    local.notes = [{ id: 'local', title: '本机', content: '本机正文' }]
    await dispatch({ type: 'save', key: initial.key, version: initial.document.version, desktop: local })
    fixtures.login.mockResolvedValue({ token: 'test-only', profile: { userId: '42' } })
    const cloud = createDesktop()
    cloud.navConfig[0].name = '云端配置'
    fixtures.api.mockImplementation(async (path: string) => {
      if (path === '/xtab/config') return accountConfig({ revision: 1, schemaVersion: 2, snapshot: cloud })
      throw Error(path)
    })
    fixtures.notesApi.mockImplementation(async (_path: string, _token: string, body?: { notes: unknown[] }) =>
      body ? { revision: 2, notes: body.notes } : { revision: 1, notes: [{ id: 'cloud', title: '云端', content: '云端正文' }] },
    )
    const pulled = await dispatch({ type: 'login' })
    expect(pulled.document.snapshot.notes).toEqual([{ id: 'cloud', title: '云端', content: '云端正文' }])

    // 再以云端便签为空登录：保留本机便签并通过独立接口上传。
    await dispatch({ type: 'logout', force: true })
    const edited = createDesktop()
    edited.notes = [{ id: 'local-2', title: '保留', content: '保留正文' }]
    const current = await dispatch({ type: 'load' })
    await dispatch({ type: 'save', key: current.key, version: current.document.version, desktop: edited })
    fixtures.notesApi.mockImplementation(async (_path: string, _token: string, body?: { notes: unknown[] }) =>
      body ? { revision: 1, notes: body.notes } : { revision: 0, notes: [] },
    )
    const kept = await dispatch({ type: 'login' })
    expect(kept.document.snapshot.notes).toEqual([{ id: 'local-2', title: '保留', content: '保留正文' }])
    const pushed = fixtures.notesApi.mock.calls.find(([path, _token, body]) => path === '/xtab/notes' && body)
    expect(pushed![2].notes).toEqual([{ id: 'local-2', title: '保留', content: '保留正文' }])
  })
  it('升级时把当前账号旧分区迁移为唯一本机配置并删除旧键', async () => {
    session()
    const legacy = createDesktop()
    legacy.navConfig[0].name = '旧账号配置'
    fixtures.store.set('user:42', { snapshot: legacy, version: 3, baseRevision: 1, dirty: false })
    const { dispatch } = await import('../src/coordinator')
    const state = await dispatch({ type: 'load' })
    expect(state.key).toBe('user:42')
    expect(state.document.snapshot.navConfig[0].name).toBe('旧账号配置')
    expect(fixtures.store.has('user:42')).toBe(false)
    expect((fixtures.store.get('guest') as { snapshot: ReturnType<typeof createDesktop> }).snapshot.navConfig[0].name).toBe('旧账号配置')
  })
  it('后台重启恢复待提交任务，完成后不重复排队', async () => {
    session()
    fixtures.store.set('user:42', { snapshot: createDesktop(), version: 2, baseRevision: 1, dirty: true })
    fixtures.api.mockResolvedValueOnce({ revision: 2, schemaVersion: 2, snapshot: createDesktop() })
    const { dispatch } = await import('../src/coordinator')
    await dispatch({ type: 'resumeSync' })
    await dispatch({ type: 'resumeSync' })
    await vi.advanceTimersByTimeAsync(3100)
    const state = await dispatch({ type: 'load' })
    expect(state.document.dirty).toBe(false)
    expect(state.document.baseRevision).toBe(2)
    await vi.advanceTimersByTimeAsync(3100)
    expect(fixtures.api).toHaveBeenCalledTimes(1)
  })
  it('过期账号面板的同步不会影响新账号', async () => {
    session()
    const { dispatch } = await import('../src/coordinator')
    await dispatch({ type: 'load' })
    fixtures.store.set('session', { token: 'new-account', profile: { userId: '84' } })
    await expect(dispatch({ type: 'sync', key: 'user:42' })).rejects.toThrow('账号已切换')
    expect(fixtures.api).not.toHaveBeenCalled()
  })
  it('过期冲突选择不能覆盖后来保存的本地编辑', async () => {
    session()
    fixtures.store.set('user:42', { snapshot: createDesktop(), version: 3, baseRevision: 1, dirty: true })
    const { dispatch } = await import('../src/coordinator')
    await expect(dispatch({ type: 'resolve', key: 'user:42', version: 2, choice: 'cloud' })).rejects.toThrow('另一标签页')
    expect(fixtures.api).not.toHaveBeenCalled()
  })
  it.each([
    ['sourceScript', { sourceScript: '// old' }],
    ['scriptStorage', { scriptStorage: { count: 1 } }],
    ['内联图标', { src: 'data:image/png;base64,AAAA' }],
  ])('旧本机配置包含%s时直接作废并重置为默认桌面', async (label, extra) => {
    const snapshot = createDesktop()
    if (label === '内联图标') {
      ;(snapshot.navConfig[0].children as Record<string, any>[]).push({ id: 'legacy-icon', type: 'icon', name: '旧图标', ...extra })
    } else {
      ;(snapshot.navConfig[0].children as Record<string, any>[]).push({
        id: 'legacy-script',
        type: 'component',
        component: 'xtabScript',
        name: '旧组件',
        config: extra,
      })
    }
    if (label === 'scriptStorage') snapshot.storage.weather = { location: { name: '旧天气' } }
    fixtures.store.set('guest', { snapshot, version: 3, baseRevision: 1, dirty: false })
    const { dispatch } = await import('../src/coordinator')
    const out = await dispatch({ type: 'load' })
    expect(out.document.snapshot).toEqual(createDesktop())
    expect(out.document.version).toBe(4)
    expect(out.document.dirty).toBe(false)
    expect(JSON.stringify(fixtures.store.get('guest'))).not.toContain('legacy-')
  })
  it('首次打开便持久化默认桌面', async () => {
    const { dispatch } = await import('../src/coordinator')
    await dispatch({ type: 'load' })
    expect(fixtures.store.has('guest')).toBe(true)
  })
  it('拒绝旧标签页版本，保留较新编辑', async () => {
    const { dispatch } = await import('../src/coordinator')
    const state = await dispatch({ type: 'load' })
    const next = createDesktop()
    next.navConfig[0].name = '新桌面'
    await dispatch({ type: 'save', key: 'guest', version: state.document.version, desktop: next })
    await expect(dispatch({ type: 'save', key: 'guest', version: 0, desktop: createDesktop() })).rejects.toThrow('另一标签页')
    expect((await dispatch({ type: 'load' })).document.snapshot.navConfig[0].name).toBe('新桌面')
  })
  it('云端冲突不上传且保留本机快照', async () => {
    session()
    const d = createDesktop()
    d.navConfig[0].name = '本地更改'
    fixtures.store.set('user:42', { snapshot: d, version: 4, baseRevision: 2, dirty: true })
    fixtures.api.mockResolvedValue({ revision: 3, schemaVersion: 1, snapshot: createDesktop() })
    const { dispatch } = await import('../src/coordinator')
    const out = await incoming(dispatch, { revision: 3, schemaVersion: 1, snapshot: createDesktop() })
    expect(out.document.conflict?.revision).toBe(3)
    expect(out.document.snapshot.navConfig[0].name).toBe('本地更改')
    expect(fixtures.api).not.toHaveBeenCalled()
  })
  it('过期会话停止后续自动请求，并保留本地更改', async () => {
    session()
    fixtures.store.set('guest', { snapshot: createDesktop(), version: 1, baseRevision: 1, dirty: true })
    const { ApiError } = await import('../src/auth')
    fixtures.api.mockRejectedValue(new ApiError('expired', 401))
    const { dispatch } = await import('../src/coordinator')
    await dispatch({ type: 'sync' })
    await dispatch({ type: 'sync' })
    expect(fixtures.api).toHaveBeenCalledTimes(1)
    expect((await dispatch({ type: 'load' })).document.authNotice?.message).toContain('已退出')
  })
  it('云端为空且本机未编辑时不上传默认配置，也不报错', async () => {
    session()
    fixtures.api.mockResolvedValueOnce({ revision: 0, schemaVersion: 2, snapshot: null })
    const { dispatch } = await import('../src/coordinator')
    const out = await dispatch({ type: 'sync' })
    expect(fixtures.api).not.toHaveBeenCalled()
    expect(out.document.baseRevision).toBe(0)
    expect(out.document.dirty).toBe(false)
    expect(out.document.error).toBeUndefined()
  })
  it('退出后旧账号的延迟保存不能写进访客分区', async () => {
    session()
    fixtures.api.mockResolvedValue(null)
    const { dispatch } = await import('../src/coordinator')
    await dispatch({ type: 'logout' })
    await expect(dispatch({ type: 'save', key: 'user:42', version: 0, desktop: createDesktop() })).rejects.toThrow('另一标签页')
    expect((await dispatch({ type: 'load' })).key).toBe('guest')
  })
  it('导入保留原桌面恢复副本，凭据不进入快照', async () => {
    const { dispatch } = await import('../src/coordinator')
    const original = await dispatch({ type: 'load' })
    const imported = createDesktop()
    imported.navConfig[0].name = '导入桌面'
    const out = await dispatch({ type: 'import', key: 'guest', version: 0, desktop: imported })
    expect(out.document.backup).toEqual(original.document.snapshot)
    expect(JSON.stringify(out.document.snapshot)).not.toContain('test-only')
  })
  it('导入保存当前有效桌面为恢复副本，并拒绝无效副本', async () => {
    const { dispatch } = await import('../src/coordinator')
    const original = await dispatch({ type: 'load' })
    const backup = structuredClone(original.document.snapshot)
    backup.navConfig[0].name = '恢复副本'
    const out = await dispatch({ type: 'import', key: 'guest', version: 0, desktop: createDesktop(), backup })
    expect(out.document.backup).toEqual(backup)
    const invalid = structuredClone(backup)
    invalid.navConfig = []
    await expect(
      dispatch({ type: 'import', key: 'guest', version: out.document.version, desktop: createDesktop(), backup: invalid }),
    ).rejects.toThrow()
    expect((await dispatch({ type: 'load' })).document.backup).toEqual(backup)
  })
  it('网络失败保留 dirty 状态', async () => {
    session()
    fixtures.store.set('user:42', { snapshot: createDesktop(), version: 1, baseRevision: 1, dirty: true })
    fixtures.api.mockRejectedValue(new TypeError('Failed to fetch'))
    const { dispatch } = await import('../src/coordinator')
    const out = await dispatch({ type: 'sync' })
    expect(out.document.dirty).toBe(true)
    expect(out.document.error).toContain('fetch')
  })
  it('升级迁移与新编辑排队，不被延迟 load 覆盖', async () => {
    fixtures.store.set('guest', { snapshot: legacyDesktop(), version: 0, baseRevision: 0, dirty: false })
    let release!: () => void
    const barrier = new Promise<void>((resolve) => {
      release = resolve
    })
    fixtures.beforeWrite.mockImplementation((key: string) => (key === 'legacy:guest' ? barrier : undefined))
    const { dispatch } = await import('../src/coordinator')
    const loading = dispatch({ type: 'load' })
    const edited = createDesktop()
    edited.navConfig[0].name = '升级后的编辑'
    const saving = dispatch({ type: 'save', key: 'guest', version: 1, desktop: edited })
    release()
    await loading
    await saving
    expect((await dispatch({ type: 'load' })).document.snapshot.navConfig[0].name).toBe('升级后的编辑')
    expect(fixtures.store.has('legacy:guest')).toBe(true)
  })
  it('上传替换 OPFS 地址但保留本机壁纸', async () => {
    session()
    const desktop = createDesktop()
    desktop.baseConfig.wallpaper = { src: 'opfs:xtab-wallpaper-user42/image', source: 'local-image' }
    fixtures.store.set('user:42', { snapshot: desktop, version: 1, baseRevision: 0, dirty: true })
    fixtures.api.mockResolvedValueOnce({ revision: 1, schemaVersion: 2, snapshot: createDesktop() })
    const { dispatch } = await import('../src/coordinator')
    const result = await dispatch({ type: 'sync' })
    expect(JSON.stringify(fixtures.api.mock.calls[0][2])).not.toContain('opfs:')
    expect(result.document.snapshot.baseConfig.wallpaper).toEqual(desktop.baseConfig.wallpaper)
  })
  it('本地无配置时先给完整内置桌面，配置到达后替换并缓存', async () => {
    fixtures.store.delete('initConfig')
    const config = initConfig()
    config.desktop.navConfig.push({ id: 'remote', name: '服务端分组', children: [] })
    let release!: (value: unknown) => void
    fixtures.api.mockReturnValue(
      new Promise((resolve) => {
        release = resolve
      }),
    )
    const { dispatch } = await import('../src/coordinator')
    const { readInitConfig } = await import('../src/init-config')
    const first = await dispatch({ type: 'load', startup: true })
    expect(first.document.snapshot.navConfig.map((group) => group.name)).toEqual(['主页', '编程', '设计', '产品'])
    expect(first.init?.ready).toBe(false)
    expect(fixtures.api).toHaveBeenCalledWith('/xtab/config')
    release(config)
    await vi.waitFor(async () => expect(await readInitConfig()).toBeTruthy())
    const second = await dispatch({ type: 'load' })
    expect(second.init?.ready).toBe(true)
    expect(second.document.snapshot.navConfig.map((group) => group.name)).toContain('服务端分组')
    // 缓存命中后不再请求配置接口。
    expect(fixtures.api).toHaveBeenCalledTimes(1)
    expect((await readInitConfig())?.version).toBe('test')
  })
  it('配置接口失败保留完整内置桌面，手动重试成功后替换', async () => {
    fixtures.store.delete('initConfig')
    const config = initConfig()
    config.desktop.navConfig.push({ id: 'remote', name: '服务端分组', children: [] })
    fixtures.api.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(config)
    const { dispatch } = await import('../src/coordinator')
    const first = await dispatch({ type: 'load', startup: true })
    expect(first.document.snapshot.navConfig.map((group) => group.name)).toEqual(['主页', '编程', '设计', '产品'])
    await vi.waitFor(() => expect(fixtures.api).toHaveBeenCalledTimes(1))
    const failed = await dispatch({ type: 'load' })
    expect(failed.init?.error).toContain('fetch')
    expect(failed.document.snapshot.navConfig.map((group) => group.name)).toEqual(['主页', '编程', '设计', '产品'])
    await dispatch({ type: 'init' })
    await vi.waitFor(() => expect(fixtures.store.get('initConfig')).toBeTruthy())
    expect((await dispatch({ type: 'load' })).document.snapshot.navConfig.map((group) => group.name)).toContain('服务端分组')
  })
  it('管理员云端为空时不自动上传未编辑的内置桌面，编辑后才上传', async () => {
    fixtures.store.set('session', { token: 'test-only', profile: { userId: 'super-admin', nickname: '超级管理员', role: 'admin' } })
    fixtures.api.mockResolvedValue({ revision: 1, schemaVersion: 2, snapshot: createDesktop() })
    const { dispatch } = await import('../src/coordinator')
    const first = await dispatch({ type: 'sync' })
    // 未编辑的内置桌面既不查询也不上传。
    expect(fixtures.api).not.toHaveBeenCalled()
    expect(first.document.snapshot.navConfig.map((group) => group.name)).toEqual(['主页', '编程', '设计', '产品'])
    expect(first.document.baseRevision).toBe(0)

    const edited = createDesktop()
    edited.navConfig[0].name = '管理员配置'
    await dispatch({ type: 'save', key: 'user:super-admin', version: first.document.version, desktop: edited })
    fixtures.api.mockResolvedValueOnce({ revision: 1, schemaVersion: 2, snapshot: edited })
    const synced = await dispatch({ type: 'sync' })
    expect(fixtures.api).toHaveBeenCalledTimes(1)
    expect(synced.document.baseRevision).toBe(1)
    expect(synced.document.dirty).toBe(false)
  })
})

// 请求次数通过真实 dispatch 和持久存储验证，覆盖新标签与后台重启后的共享窗口。
describe('启动共享请求窗口', () => {
  it.each([400, 401, 403, 404, 426])('config 返回不可重试的 %s 时停止自动下载', async (status) => {
    vi.stubGlobal('chrome', { runtime: { id: 'test-extension' } })
    const { ApiError } = await import('../src/auth')
    fixtures.api.mockRejectedValue(new ApiError('请求被拒绝', status))
    const { dispatch } = await import('../src/coordinator')
    await dispatch({ type: 'load', startup: true })
    await vi.advanceTimersByTimeAsync(20000)
    expect(fixtures.api).toHaveBeenCalledTimes(1)
  })
  it.each([408, 429, 503])('config 返回暂时故障 %s 时仍保留三次有界重试', async (status) => {
    vi.stubGlobal('chrome', { runtime: { id: 'test-extension' } })
    const { ApiError } = await import('../src/auth')
    fixtures.api.mockRejectedValue(new ApiError('暂时失败', status))
    const { dispatch } = await import('../src/coordinator')
    await dispatch({ type: 'load', startup: true })
    await vi.advanceTimersByTimeAsync(20000)
    expect(fixtures.api).toHaveBeenCalledTimes(4)
  })
  it('旧 config 字段校验失败只请求一次，普通读取不重新发起，显式重试仍可恢复', async () => {
    vi.stubGlobal('chrome', { runtime: { id: 'test-extension' } })
    fixtures.store.delete('initConfig')
    const invalid = initConfig()
    // 新闻偏好缺少必需字段，属于当前协议无法解析的旧配置。
    invalid.desktop.componentConfig!.hotSearch = {}
    fixtures.api.mockResolvedValue(invalid)
    const { dispatch } = await import('../src/coordinator')
    const first = await dispatch({ type: 'load', startup: true })
    await vi.advanceTimersByTimeAsync(20000)
    expect(fixtures.api).toHaveBeenCalledTimes(1)
    expect(fixtures.store.has('initConfig')).toBe(false)
    for (let index = 0; index < 3; index++) {
      await dispatch({ type: 'load' })
      await vi.advanceTimersByTimeAsync(60000)
    }
    expect(fixtures.api).toHaveBeenCalledTimes(1)
    expect((await dispatch({ type: 'load', localOnly: true })).document.snapshot).toEqual(first.document.snapshot)
    fixtures.api.mockResolvedValue({ ...initConfig(), version: 'recovered' })
    await dispatch({ type: 'init' })
    await vi.advanceTimersByTimeAsync(0)
    expect(fixtures.api).toHaveBeenCalledTimes(2)
    expect((await dispatch({ type: 'load', localOnly: true })).init?.version).toBe('recovered')
  })
  it('config 下载成功后本地存储失败不重复下载', async () => {
    vi.stubGlobal('chrome', { runtime: { id: 'test-extension' } })
    fixtures.store.delete('initConfig')
    fixtures.api.mockResolvedValue(initConfig())
    fixtures.beforeWrite.mockImplementation((key: string) => {
      if (key === 'initConfig') throw Error('quota')
    })
    const { dispatch } = await import('../src/coordinator')
    await dispatch({ type: 'load', startup: true })
    await vi.advanceTimersByTimeAsync(20000)
    expect(fixtures.api).toHaveBeenCalledTimes(1)
    expect(fixtures.store.get('requestWindow:config')).not.toHaveProperty('pendingUntil')
  })
  it('一次启动的网络重试耗尽后，普通读取不会再启动下一轮', async () => {
    vi.stubGlobal('chrome', { runtime: { id: 'test-extension' } })
    fixtures.store.delete('initConfig')
    fixtures.api.mockRejectedValue(new TypeError('offline'))
    const { dispatch } = await import('../src/coordinator')
    await dispatch({ type: 'load', startup: true })
    await vi.advanceTimersByTimeAsync(20000)
    expect(fixtures.api).toHaveBeenCalledTimes(4)
    await dispatch({ type: 'load' })
    await vi.advanceTimersByTimeAsync(300000)
    expect(fixtures.api).toHaveBeenCalledTimes(4)
  })
  it.each([true, false])('插件配置持续失败时静默重试三次并保留本地使用能力（缓存=%s）', async (cached) => {
    vi.stubGlobal('chrome', { runtime: { id: 'test-extension' } })
    if (!cached) fixtures.store.delete('initConfig')
    fixtures.api.mockRejectedValue(new TypeError('offline'))
    const { dispatch } = await import('../src/coordinator')
    const first = await dispatch({ type: 'load', startup: true })
    await vi.advanceTimersByTimeAsync(0)
    const pending = await dispatch({ type: 'load', startup: true })
    expect(pending.init?.error).toBeUndefined()
    expect(fixtures.api).toHaveBeenCalledTimes(1)
    const edited = structuredClone(first.document.snapshot)
    edited.navConfig[0].name = '离线编辑'
    await dispatch({ type: 'save', key: first.key, version: first.document.version, desktop: edited })
    await vi.advanceTimersByTimeAsync(20000)
    const exhausted = await dispatch({ type: 'load', localOnly: true })
    expect(fixtures.api).toHaveBeenCalledTimes(4)
    expect(exhausted.init?.error).toBeUndefined()
    expect(exhausted.document.snapshot.navConfig[0].name).toBe('离线编辑')
    expect(exhausted.document.error).toBeUndefined()
    expect(fixtures.store.has('initConfig')).toBe(cached)
    await vi.advanceTimersByTimeAsync(300000)
    expect(fixtures.api).toHaveBeenCalledTimes(4)
    // 重试额度仅属于本次打开；下一次打开允许新的请求。
    fixtures.api.mockResolvedValue({ ...initConfig(), version: 'recovered' })
    await dispatch({ type: 'load', startup: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(fixtures.api).toHaveBeenCalledTimes(5)
    expect((await dispatch({ type: 'load', localOnly: true })).init?.version).toBe('recovered')
  })
  it('插件配置重试成功后更新缓存并立即停止剩余重试', async () => {
    vi.stubGlobal('chrome', { runtime: { id: 'test-extension' } })
    fixtures.api.mockRejectedValueOnce(new Error('temporary')).mockResolvedValue({ ...initConfig(), version: 'recovered' })
    const { dispatch } = await import('../src/coordinator')
    await dispatch({ type: 'load', startup: true })
    await vi.advanceTimersByTimeAsync(20000)
    expect(fixtures.api).toHaveBeenCalledTimes(2)
    const state = await dispatch({ type: 'load', localOnly: true })
    expect(state.init).toMatchObject({ ready: true, version: 'recovered' })
    expect(state.init?.error).toBeUndefined()
  })
  it('插件慢请求重试跨过三十秒后仍合并其他标签，不追加请求', async () => {
    vi.stubGlobal('chrome', { runtime: { id: 'test-extension' } })
    fixtures.api.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15000))
      throw new Error('timeout')
    })
    const { dispatch } = await import('../src/coordinator')
    await dispatch({ type: 'load', startup: true })
    await vi.advanceTimersByTimeAsync(40000)
    expect(fixtures.api).toHaveBeenCalledTimes(3)
    // 另一个上下文没有内存 initLoading，只能依赖共享的续租记录。
    vi.resetModules()
    const other = await import('../src/coordinator')
    await other.dispatch({ type: 'load', startup: true })
    expect(fixtures.api).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(40000)
    expect(fixtures.api).toHaveBeenCalledTimes(4)
    expect(fixtures.store.get('requestWindow:config')).not.toHaveProperty('pendingUntil')
    expect((await other.dispatch({ type: 'load', localOnly: true })).init?.error).toBeUndefined()
  })
  it.each(['session', 'owner'])('插件配置重试发现%s改变后停止旧请求', async (changed) => {
    vi.stubGlobal('chrome', { runtime: { id: 'test-extension' } })
    fixtures.api.mockRejectedValue(new Error('offline'))
    const { dispatch } = await import('../src/coordinator')
    await dispatch({ type: 'load', startup: true })
    await vi.advanceTimersByTimeAsync(0)
    if (changed === 'session') session()
    else fixtures.store.set('requestWindow:config', { owner: 'new-owner', pendingUntil: Date.now() + 30000 })
    await vi.advanceTimersByTimeAsync(20000)
    expect(fixtures.api).toHaveBeenCalledTimes(1)
    expect((await dispatch({ type: 'load', localOnly: true })).init?.error).toBeUndefined()
    if (changed === 'owner') expect(fixtures.store.get('requestWindow:config')).toHaveProperty('owner', 'new-owner')
  })
  it('匿名启动只有 config 请求，挂起时仍能读取本地桌面；版本数组随配置落盘', async () => {
    const releases = new Map<string, (value: unknown) => void>()
    fixtures.api.mockImplementation((path: string) => new Promise((resolve) => releases.set(path, resolve)))
    const { dispatch } = await import('../src/coordinator')
    const { readInitComponents } = await import('../src/component-init')
    const first = await dispatch({ type: 'load', localOnly: true })
    expect(fixtures.api).not.toHaveBeenCalled()
    await dispatch({ type: 'load', startup: true })
    await vi.waitFor(() => expect(releases.size).toBe(1))
    expect((await dispatch({ type: 'load', localOnly: true })).document.snapshot).toEqual(first.document.snapshot)
    expect([...releases.keys()]).toEqual(['/xtab/config'])
    const components = [{ id: 'widget', version: '1.0.0', sha256: 'a'.repeat(64), hasPackage: false, openSource: true }]
    releases.get('/xtab/config')!({ ...initConfig(), components })
    await vi.waitFor(() => expect(fixtures.store.get('requestWindow:config')).not.toHaveProperty('pendingUntil'))
    expect(await readInitComponents()).toEqual(components)
    fixtures.api.mockResolvedValue({ ...initConfig(), components })
    await dispatch({ type: 'load', startup: true })
    expect(fixtures.api).toHaveBeenCalledTimes(2)
    await vi.waitFor(() => expect(fixtures.store.get('requestWindow:config')).not.toHaveProperty('pendingUntil'))
  })
  it('访客配置失败后自动唤醒不轮询，下次打开重试且不请求云端桌面', async () => {
    fixtures.store.delete('initConfig')
    fixtures.api.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(initConfig())
    const { dispatch } = await import('../src/coordinator')
    await dispatch({ type: 'load', startup: true })
    await vi.waitFor(() => expect(fixtures.store.get('requestWindow:config')).toMatchObject({ failures: 1 }))
    await vi.advanceTimersByTimeAsync(60000)
    await dispatch({ type: 'sync', automatic: true, silent: true })
    expect(fixtures.api).toHaveBeenCalledTimes(1)
    expect(fixtures.store.get('initConfig')).toBeUndefined()
    await dispatch({ type: 'load', startup: true })
    await vi.waitFor(() => expect(fixtures.store.get('initConfig')).toBeDefined())
    expect(fixtures.api.mock.calls.map((call) => call[0])).toEqual(['/xtab/config', '/xtab/config'])
    expect(fixtures.notesApi).not.toHaveBeenCalled()
  })
  it('两个独立标签的协调器通过共享存储锁只发起一组自动同步请求', async () => {
    session()
    fixtures.store.set('guest', { snapshot: createDesktop(), version: 1, baseRevision: 1, dirty: true })
    fixtures.api.mockImplementation(async (_path, _token, body) => ({ revision: 2, schemaVersion: 2, snapshot: body.snapshot }))
    let lock: Promise<unknown> = Promise.resolve()
    vi.stubGlobal('navigator', {
      locks: {
        request: (_name: string, operation: () => Promise<unknown>) => {
          const next = lock.then(operation)
          lock = next.catch(() => undefined)
          return next
        },
      },
    })
    const first = await import('../src/coordinator')
    vi.resetModules()
    const second = await import('../src/coordinator')
    await Promise.all([first.dispatch({ type: 'sync', automatic: true }), second.dispatch({ type: 'sync', automatic: true })])
    expect(fixtures.api).toHaveBeenCalledTimes(1)
    expect(fixtures.notesApi).toHaveBeenCalledTimes(1)
  })
  it('登录用户每次打开通过 config 校验身份，数据同步不额外探测登录', async () => {
    session()
    fixtures.browserEnabled.mockReturnValue(true)
    fixtures.api.mockImplementation(async (path) =>
      path === '/xtab/config' ? initConfig() : { revision: 0, schemaVersion: 2, snapshot: null },
    )
    const { dispatch } = await import('../src/coordinator')
    await dispatch({ type: 'load', startup: true })
    await vi.advanceTimersByTimeAsync(3000)
    await dispatch({ type: 'load', startup: true })
    await vi.advanceTimersByTimeAsync(3000)
    await dispatch({ type: 'load' })
    expect(fixtures.browserCheck).not.toHaveBeenCalled()
    expect(fixtures.api.mock.calls.filter(([path]) => path === '/xtab/config')).toHaveLength(2)
    expect(fixtures.api).toHaveBeenCalledWith('/xtab/config', 'test-only')
    expect(fixtures.api.mock.calls.every(([path]) => path === '/xtab/config')).toBe(true)
    await vi.advanceTimersByTimeAsync(54000)
    await dispatch({ type: 'sync', automatic: true })
    expect(fixtures.browserCheck).not.toHaveBeenCalled()
    expect(fixtures.api.mock.calls.every(([path]) => path === '/xtab/config')).toBe(true)
    await dispatch({ type: 'sync' })
    expect(fixtures.browserCheck).not.toHaveBeenCalled()
    expect(fixtures.api.mock.calls.every(([path]) => path === '/xtab/config')).toBe(true)
  })
  it('配置请求尚未完成时后台重启不重复下载；失败后下次打开立即重试', async () => {
    fixtures.store.delete('initConfig')
    let reject!: (reason: Error) => void
    fixtures.api.mockImplementationOnce(
      () =>
        new Promise((_resolve, fail) => {
          reject = fail
        }),
    )
    let coordinator = await import('../src/coordinator')
    await coordinator.dispatch({ type: 'load', startup: true })
    vi.resetModules()
    coordinator = await import('../src/coordinator')
    await coordinator.dispatch({ type: 'load', startup: true })
    expect(fixtures.api).toHaveBeenCalledTimes(1)
    reject(new Error('offline'))
    await vi.waitFor(() => expect(fixtures.store.get('requestWindow:config')).toMatchObject({ failures: 1 }))
    vi.resetModules()
    coordinator = await import('../src/coordinator')
    fixtures.api.mockResolvedValue(initConfig())
    await coordinator.dispatch({ type: 'load', startup: true })
    await vi.waitFor(() => expect(fixtures.store.get('initConfig')).toBeDefined())
    expect(fixtures.api).toHaveBeenCalledTimes(2)
  })
  it.each(['authenticated', 'expired', 'failure'])('config 的 %s 结果仅更新当前会话，身份不进入公共配置', async (status) => {
    session()
    const snapshot = createDesktop()
    snapshot.navConfig[0].name = '保留本机编辑'
    fixtures.store.set('guest', { snapshot, version: 1, baseRevision: 1, dirty: true })
    if (status === 'failure') fixtures.api.mockRejectedValue(new Error('服务暂不可用'))
    else fixtures.api.mockResolvedValue({ ...initConfig(), auth: { status, profile: { userId: '42', nickname: '新名字' } } })
    const { dispatch } = await import('../src/coordinator')
    await dispatch({ type: 'load', startup: true })
    await vi.waitFor(() => expect(fixtures.store.get('requestWindow:config')).not.toHaveProperty('pendingUntil'))
    const result = await dispatch({ type: 'load', localOnly: true })
    expect(result.document.snapshot.navConfig[0].name).toBe('保留本机编辑')
    expect(result.document.dirty).toBe(true)
    expect(result.profile?.nickname ?? null).toBe(status === 'expired' ? null : status === 'failure' ? '测试用户' : '新名字')
    expect(fixtures.store.get('initConfig')).not.toHaveProperty('auth')
    expect(fixtures.browserCheck).not.toHaveBeenCalled()
  })
  it('旧账号的 config 过期回执不会退出请求期间切换的新账号', async () => {
    session()
    let release!: (value: unknown) => void
    fixtures.api.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve
        }),
    )
    const { dispatch } = await import('../src/coordinator')
    await dispatch({ type: 'load', startup: true })
    fixtures.store.set('session', { token: 'new-token', profile: { userId: '99' } })
    release({ ...initConfig(), auth: { status: 'expired' } })
    await vi.waitFor(() => expect(fixtures.store.get('requestWindow:config')).not.toHaveProperty('pendingUntil'))
    expect(fixtures.store.get('session')).toMatchObject({ token: 'new-token', profile: { userId: '99' } })
  })
  it('跨标签正在请求时复用租约，超时后旧回执不回滚新配置', async () => {
    const releases: ((value: unknown) => void)[] = []
    fixtures.api.mockImplementation(
      () =>
        new Promise((resolve) => {
          releases.push(resolve)
        }),
    )
    const first = await import('../src/coordinator')
    await first.dispatch({ type: 'load', startup: true })
    vi.resetModules()
    const second = await import('../src/coordinator')
    await second.dispatch({ type: 'load', startup: true })
    expect(fixtures.api).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(30001)
    await second.dispatch({ type: 'load', startup: true })
    expect(fixtures.api).toHaveBeenCalledTimes(2)
    releases[1]({ ...initConfig(), version: 'new' })
    await vi.waitFor(() => expect(fixtures.store.get('initConfig')).toHaveProperty('version', 'new'))
    releases[0]({ ...initConfig(), version: 'old' })
    await vi.advanceTimersByTimeAsync(50)
    expect(fixtures.store.get('initConfig')).toHaveProperty('version', 'new')
  })
  it('失败窗口内的新编辑不被旧版本退避吞掉；显式登录和退出仍立即请求', async () => {
    session()
    fixtures.store.set('guest', { snapshot: createDesktop(), version: 1, baseRevision: 0, dirty: true })
    fixtures.api.mockRejectedValueOnce(new Error('offline'))
    const { dispatch } = await import('../src/coordinator')
    const failed = await dispatch({ type: 'sync', automatic: true, silent: true })
    const edited = structuredClone(failed.document.snapshot)
    edited.navConfig[0].name = '失败后继续编辑'
    fixtures.api.mockImplementation(async (path: string, _token: string, body?: any) =>
      path === '/xtab/config'
        ? accountConfig({ revision: 1, schemaVersion: 2, snapshot: edited })
        : { revision: 1, schemaVersion: 2, snapshot: body?.snapshot },
    )
    await dispatch({ type: 'save', key: failed.key, version: failed.document.version, desktop: edited })
    await vi.advanceTimersByTimeAsync(3000)
    await dispatch({ type: 'load' })
    expect(fixtures.api.mock.calls.filter((call) => call[2])).toHaveLength(2)
    fixtures.login.mockResolvedValue({ token: 'fresh', profile: { userId: '42' } })
    await dispatch({ type: 'login' })
    expect(fixtures.login).toHaveBeenCalledTimes(1)
    expect(fixtures.api.mock.calls.map(([path]) => path)).toEqual(['/xtab/sync', '/xtab/sync', '/xtab/config'])
    await dispatch({ type: 'logout', force: true })
    expect(fixtures.api).toHaveBeenLastCalledWith('/app/auth/logout', 'fresh', {})
  })
  it('并发启动合并 config 请求，后台重启和空闲唤醒均不轮询', async () => {
    session()
    fixtures.api.mockResolvedValue(initConfig())
    let coordinator = await import('../src/coordinator')
    await Promise.all(Array.from({ length: 8 }, () => coordinator.dispatch({ type: 'load', startup: true })))
    await vi.waitFor(() => expect(fixtures.store.get('requestWindow:config')).not.toHaveProperty('pendingUntil'))
    expect(fixtures.api.mock.calls.map(([path]) => path)).toEqual(['/xtab/config'])
    vi.resetModules()
    coordinator = await import('../src/coordinator')
    await coordinator.dispatch({ type: 'resumeSync' })
    await vi.advanceTimersByTimeAsync(300000)
    await coordinator.dispatch({ type: 'sync', automatic: true })
    await coordinator.dispatch({ type: 'sync' })
    expect(fixtures.api.mock.calls.map(([path]) => path)).toEqual(['/xtab/config'])
    expect(fixtures.notesApi).not.toHaveBeenCalled()
  })
  it('自动失败持久退避；手动同步立即绕过，并且新账号不继承旧账号窗口', async () => {
    session()
    fixtures.store.set('guest', { snapshot: createDesktop(), version: 1, baseRevision: 1, dirty: true })
    fixtures.api.mockRejectedValue(new Error('offline'))
    let coordinator = await import('../src/coordinator')
    await coordinator.dispatch({ type: 'sync', automatic: true, silent: true })
    vi.resetModules()
    coordinator = await import('../src/coordinator')
    await coordinator.dispatch({ type: 'sync', automatic: true, silent: true })
    expect(fixtures.api).toHaveBeenCalledTimes(1)
    await coordinator.dispatch({ type: 'sync', silent: true })
    expect(fixtures.api).toHaveBeenCalledTimes(2)
    fixtures.store.set('session', { token: 'other', profile: { userId: '99' } })
    const switched = await coordinator.dispatch({ type: 'load', localOnly: true })
    const edited = structuredClone(switched.document.snapshot)
    edited.navConfig[0].name = 'B 的独立编辑'
    await coordinator.dispatch({ type: 'save', key: switched.key, version: switched.document.version, desktop: edited })
    await coordinator.dispatch({ type: 'sync', silent: true })
    expect(fixtures.api).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(30000)
    await coordinator.dispatch({ type: 'sync', automatic: true, silent: true })
    expect(fixtures.api).toHaveBeenCalledTimes(4)
  })
  it('成功窗口内新的真实编辑仍按三秒防抖上传', async () => {
    session()
    fixtures.api.mockImplementation(async (_path: string, _token: string, body?: any) => ({
      revision: body ? 1 : 0,
      schemaVersion: 2,
      snapshot: body?.snapshot || null,
    }))
    const { dispatch } = await import('../src/coordinator')
    const state = await dispatch({ type: 'sync', automatic: true })
    const edited = structuredClone(state.document.snapshot)
    edited.navConfig[0].name = '新的本地编辑'
    await dispatch({ type: 'save', key: state.key, version: state.document.version, desktop: edited })
    await vi.advanceTimersByTimeAsync(3000)
    await dispatch({ type: 'load', localOnly: false })
    expect(fixtures.api.mock.calls.filter((call) => call[2])).toHaveLength(1)
    expect(fixtures.api).toHaveBeenCalledTimes(1)
  })
  it('标签栏右键添加到分组只追加到目标分组并跳过重复网址', async () => {
    const snapshot = createDesktop()
    snapshot.navConfig = [{ id: 'collect', name: '收集', icon: '', children: [] }]
    fixtures.store.set('guest', { snapshot, version: 1, baseRevision: 0, dirty: false })
    const { dispatch } = await import('../src/coordinator')
    const added = await dispatch({
      type: 'addGroupEntry',
      groupEntry: { groupId: 'collect', url: 'https://example.com/a', name: 'Example', iconSrc: 'https://example.com/favicon.ico' },
    })
    expect(added.document.version).toBe(2)
    expect(added.document.dirty).toBe(true)
    const entries = added.document.snapshot.navConfig[0].children as any[]
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      type: 'icon',
      name: 'Example',
      url: 'https://example.com/a',
      src: 'https://example.com/favicon.ico',
    })
    const duplicate = await dispatch({
      type: 'addGroupEntry',
      groupEntry: { groupId: 'collect', url: 'https://example.com/a', name: '重复' },
    })
    expect(duplicate.document.version).toBe(2)
    expect(duplicate.document.snapshot.navConfig[0].children as any[]).toHaveLength(1)
    await expect(dispatch({ type: 'addGroupEntry', groupEntry: { groupId: 'collect', url: 'chrome://settings' } })).rejects.toThrow()
    await expect(dispatch({ type: 'addGroupEntry', groupEntry: { groupId: 'missing', url: 'https://example.com/' } })).rejects.toThrow(
      '目标分组不存在',
    )
  })
})
