import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createDesktop } from '../src/native-model'
const fixture = vi.hoisted(() => ({ store: new Map<string, any>(), api: vi.fn() }))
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
const md5 = 'a'.repeat(32)
const remote = (revision = 2, name = '云端配置') => {
  const snapshot = createDesktop()
  snapshot.navConfig[0].name = name
  return { revision, schemaVersion: 2, snapshot, md5, updatedAt: null }
}
const config = (value = remote()) => ({
  version: 'test',
  desktop: createDesktop(),
  auth: { status: 'authenticated', profile: { userId: '42' } },
  userDesktop: value,
})
beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  fixture.store.clear()
  fixture.store.set('session', { token: 'test', profile: { userId: '42' } })
  fixture.store.set('initConfig', { version: 'test', desktop: createDesktop() })
  fixture.api.mockReset().mockImplementation(async (path: string, _token: string, body?: any) => {
    if (path === '/xtab/config') return config()
    if (path === '/xtab/notes') return { revision: 0, notes: [] }
    if (path === '/xtab/sync') return { ...remote(body.baseRevision + 1), snapshot: body.snapshot }
    throw Error('意外接口 ' + path)
  })
  vi.stubGlobal('chrome', { alarms: { create: vi.fn(), clear: vi.fn() } })
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
// 正常打开只读取一次 config，之后即使旧闹钟唤醒也不能查询云端。
it('config 载入账号配置后空闲唤醒不查询云端', async () => {
  const { dispatch } = await import('../src/coordinator')
  await dispatch({ type: 'load', startup: true })
  await vi.waitFor(() => expect(fixture.store.get('guest').snapshot.navConfig[0].name).toBe('云端配置'))
  fixture.api.mockClear()
  await vi.advanceTimersByTimeAsync(600000)
  await dispatch({ type: 'sync', automatic: true })
  expect(fixture.api).not.toHaveBeenCalled()
  expect(fixture.store.get('initConfig')).not.toHaveProperty('userDesktop')
  expect(fixture.store.get('initConfig')).not.toHaveProperty('auth')
})
it('云桌面快照损坏时仍完成登录并暂停自动上传', async () => {
  fixture.api.mockReset().mockImplementation(async (path: string) => {
    if (path === '/xtab/config')
      return {
        ...config(),
        // 热榜偏好缺少必需字段，模拟无法解析的历史云桌面。
        userDesktop: { revision: 3, schemaVersion: 2, snapshot: { componentConfig: { hotSearch: {} } }, md5, updatedAt: null },
      }
    throw Error('意外接口 ' + path)
  })
  const { dispatch } = await import('../src/coordinator')
  await dispatch({ type: 'load', startup: true })
  await vi.waitFor(() => expect(fixture.store.get('guest')?.cloudBroken).toBe(true))
  const state = await dispatch({ type: 'load', localOnly: true })
  // 登录身份仍然生效，只是云端桌面内容不可用。
  expect(state.profile?.userId).toBe('42')
  expect(state.document.error).toContain('云端桌面数据无法读取')
  // 本地编辑只保存在本机，不能覆盖仍可能恢复的云端快照。
  const snapshot = structuredClone(state.document.snapshot)
  snapshot.navConfig[0].name = '本机修改'
  fixture.api.mockClear()
  await dispatch({ type: 'save', key: state.key, version: state.document.version, desktop: snapshot })
  await vi.advanceTimersByTimeAsync(3000)
  expect(fixture.api.mock.calls.map(([path]) => path)).not.toContain('/xtab/sync')
})
it('修改三秒后直接 POST sync 不预读配置', async () => {
  const { dispatch } = await import('../src/coordinator')
  await dispatch({ type: 'load', startup: true })
  await vi.waitFor(() => expect(fixture.store.get('guest').baseRevision).toBe(2))
  const state = await dispatch({ type: 'load', localOnly: true })
  const snapshot = structuredClone(state.document.snapshot)
  snapshot.navConfig[0].name = '本机修改'
  fixture.api.mockClear()
  await dispatch({ type: 'save', key: state.key, version: state.document.version, desktop: snapshot })
  await vi.advanceTimersByTimeAsync(3000)
  await dispatch({ type: 'load' })
  expect(fixture.api.mock.calls.map(([path]) => path)).toEqual(['/xtab/sync'])
  expect(fixture.api.mock.calls[0][2]).toMatchObject({ baseRevision: 2, schemaVersion: 2 })
  expect(fixture.store.get('guest')).toMatchObject({ dirty: false, baseRevision: 3 })
})
it('config 迟到不覆盖请求后的本机修改', async () => {
  let release!: (value: unknown) => void
  fixture.api.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve
      }),
  )
  const { dispatch } = await import('../src/coordinator')
  await dispatch({ type: 'load', localOnly: true })
  await dispatch({ type: 'load', startup: true })
  const state = await dispatch({ type: 'load', localOnly: true })
  const snapshot = structuredClone(state.document.snapshot)
  snapshot.navConfig[0].name = '请求期间编辑'
  await dispatch({ type: 'save', key: state.key, version: state.document.version, desktop: snapshot })
  release(config())
  await vi.waitFor(() => expect(fixture.store.get('requestWindow:config')).not.toHaveProperty('pendingUntil'))
  expect(fixture.store.get('guest').snapshot.navConfig[0].name).toBe('请求期间编辑')
  expect(fixture.store.get('guest').conflict?.revision).toBe(2)
})
it('旧账号 config 响应不能用于新账号配置', async () => {
  let release!: (value: unknown) => void
  fixture.api.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve
      }),
  )
  const { dispatch } = await import('../src/coordinator')
  await dispatch({ type: 'load', startup: true })
  fixture.store.set('session', { token: 'new', profile: { userId: '43' } })
  release(config())
  await vi.waitFor(() => expect(fixture.store.get('requestWindow:config')).not.toHaveProperty('pendingUntil'))
  expect(fixture.store.get('guest').snapshot.navConfig[0].name).not.toBe('云端配置')
  expect(fixture.store.get('initConfig')).not.toHaveProperty('userDesktop')
})
it('sync 冲突只通过 config 获取版本并保留本地修改', async () => {
  const { dispatch } = await import('../src/coordinator')
  const { ApiError } = await import('../src/auth')
  await dispatch({ type: 'load', startup: true })
  await vi.waitFor(() => expect(fixture.store.get('guest').baseRevision).toBe(2))
  const state = await dispatch({ type: 'load', localOnly: true })
  const snapshot = structuredClone(state.document.snapshot)
  snapshot.navConfig[0].name = '我的修改'
  await dispatch({ type: 'save', key: state.key, version: state.document.version, desktop: snapshot })
  fixture.api.mockClear().mockImplementation(async (path: string) => {
    if (path === '/xtab/sync') throw new ApiError('冲突', 409)
    if (path === '/xtab/config') return config(remote(3, '另一个设备'))
    throw Error('意外接口 ' + path)
  })
  await vi.advanceTimersByTimeAsync(3000)
  await dispatch({ type: 'load' })
  expect(fixture.api.mock.calls.map(([path]) => path)).toEqual(['/xtab/sync', '/xtab/config'])
  expect(fixture.store.get('guest')).toMatchObject({ dirty: true, conflict: { revision: 3 } })
  expect(fixture.store.get('guest').snapshot.navConfig[0].name).toBe('我的修改')
  fixture.api.mockClear()
  await vi.advanceTimersByTimeAsync(600000)
  await dispatch({ type: 'sync', automatic: true })
  expect(fixture.api).not.toHaveBeenCalled()
})

it('上传失败只重试待提交数据，成功后没有周期请求', async () => {
  const { dispatch } = await import('../src/coordinator')
  await dispatch({ type: 'load', startup: true })
  await vi.waitFor(() => expect(fixture.store.get('guest').baseRevision).toBe(2))
  const state = await dispatch({ type: 'load', localOnly: true })
  const snapshot = structuredClone(state.document.snapshot)
  snapshot.navConfig[0].name = '离线编辑'
  await dispatch({ type: 'save', key: state.key, version: state.document.version, desktop: snapshot })
  fixture.api.mockClear().mockRejectedValueOnce(Error('offline'))
  await vi.advanceTimersByTimeAsync(3000)
  await dispatch({ type: 'load' })
  expect(fixture.store.get('guest').dirty).toBe(true)
  expect(fixture.api.mock.calls.map(([path]) => path)).toEqual(['/xtab/sync'])
  await vi.advanceTimersByTimeAsync(30000)
  await dispatch({ type: 'load' })
  expect(fixture.store.get('guest').dirty).toBe(false)
  expect(fixture.api.mock.calls.map(([path]) => path)).toEqual(['/xtab/sync', '/xtab/sync'])
  await vi.advanceTimersByTimeAsync(600000)
  await dispatch({ type: 'sync', automatic: true })
  expect(fixture.api).toHaveBeenCalledTimes(2)
})
it('上传回执丢失后从 config 确认相同内容，不制造冲突', async () => {
  const { dispatch } = await import('../src/coordinator')
  const { ApiError } = await import('../src/auth')
  await dispatch({ type: 'load', startup: true })
  await vi.waitFor(() => expect(fixture.store.get('guest').baseRevision).toBe(2))
  const state = await dispatch({ type: 'load', localOnly: true })
  const snapshot = structuredClone(state.document.snapshot)
  snapshot.navConfig[0].name = '已在服务端保存'
  await dispatch({ type: 'save', key: state.key, version: state.document.version, desktop: snapshot })
  fixture.api.mockClear().mockImplementation(async (path: string) => {
    if (path === '/xtab/sync') throw new ApiError('版本变化', 409)
    if (path === '/xtab/config') return config({ ...remote(3), snapshot })
    throw Error('意外接口 ' + path)
  })
  await vi.advanceTimersByTimeAsync(3000)
  await dispatch({ type: 'load' })
  expect(fixture.store.get('guest')).toMatchObject({ dirty: false, baseRevision: 3 })
  expect(fixture.store.get('guest').conflict).toBeUndefined()
})
it('已完成上传后到达的旧 config 不能回滚配置基线', async () => {
  const { dispatch } = await import('../src/coordinator')
  await dispatch({ type: 'load', startup: true })
  await vi.waitFor(() => expect(fixture.store.get('guest').baseRevision).toBe(2))
  await vi.waitFor(() => expect(fixture.store.get('requestWindow:config')).not.toHaveProperty('pendingUntil'))
  let release!: (value: unknown) => void
  fixture.api.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve
      }),
  )
  await dispatch({ type: 'load', startup: true })
  const state = await dispatch({ type: 'load', localOnly: true })
  const snapshot = structuredClone(state.document.snapshot)
  snapshot.navConfig[0].name = '已上传新版'
  await dispatch({ type: 'save', key: state.key, version: state.document.version, desktop: snapshot })
  await vi.advanceTimersByTimeAsync(3000)
  await dispatch({ type: 'load' })
  expect(fixture.store.get('guest').baseRevision).toBe(3)
  release(config())
  await vi.waitFor(() => expect(fixture.store.get('requestWindow:config')).not.toHaveProperty('pendingUntil'))
  expect(fixture.store.get('guest').baseRevision).toBe(3)
  expect(fixture.store.get('guest').snapshot.navConfig[0].name).toBe('已上传新版')
})

it('登录配置失败后再编辑，重新打开不能按旧登录动作覆盖编辑', async () => {
  const snapshot = createDesktop()
  snapshot.navConfig[0].name = '登录失败后的编辑'
  fixture.store.set('guest', { snapshot, version: 1, baseRevision: 0, dirty: true, loginSyncPending: true, loginSyncVersion: 0 })
  const { dispatch } = await import('../src/coordinator')
  await dispatch({ type: 'load', startup: true })
  await vi.waitFor(() => expect(fixture.store.get('requestWindow:config')).not.toHaveProperty('pendingUntil'))
  expect(fixture.store.get('guest').snapshot.navConfig[0].name).toBe('登录失败后的编辑')
  expect(fixture.store.get('guest').conflict?.revision).toBe(2)
})

it.each([false, true])('旧云端正文迁移失败后再编辑，先补存独立正文再提交配置（已初始化=%s）', async (initialized) => {
  const legacy = { id: 'legacy-note', title: '云端唯一正文', content: '不可丢失' }
  const cloud = remote()
  cloud.snapshot.notes = [legacy]
  if (initialized)
    fixture.store.set('guest', {
      snapshot: structuredClone(cloud.snapshot),
      version: 0,
      baseRevision: 2,
      dirty: false,
      notesSync: { initialized: true, baseRevision: 0, dirty: false },
    })
  let notesAvailable = false
  let storedNotes: unknown[] = []
  const writes: string[] = []
  fixture.api.mockImplementation(async (path: string, _token: string, body?: any) => {
    if (path === '/xtab/config') return config(cloud)
    if (path === '/xtab/notes') {
      if (!notesAvailable) throw Error('notes offline')
      if (body) {
        storedNotes = body.notes
        writes.push('notes')
      }
      return { revision: body ? 1 : 0, notes: storedNotes }
    }
    if (path === '/xtab/sync') {
      writes.push('sync')
      return { ...remote(body.baseRevision + 1), snapshot: body.snapshot }
    }
    throw Error('意外接口 ' + path)
  })
  const { dispatch } = await import('../src/coordinator')
  await dispatch({ type: 'load', startup: true })
  await vi.waitFor(() => expect(fixture.store.get('requestWindow:config')).not.toHaveProperty('pendingUntil'))
  const state = await dispatch({ type: 'load', localOnly: true })
  const snapshot = structuredClone(state.document.snapshot)
  snapshot.navConfig[0].name = '迁移失败后的编辑'
  notesAvailable = true
  await dispatch({ type: 'save', key: state.key, version: state.document.version, desktop: snapshot })
  await vi.advanceTimersByTimeAsync(3000)
  await dispatch({ type: 'load' })
  expect(storedNotes).toEqual([legacy])
  expect(writes).toEqual(['notes', 'sync'])
  expect(fixture.store.get('guest').snapshot.notes).toEqual([legacy])
})

it('旧正文已独立确认后重复 config 取数失败不锁死后续配置提交', async () => {
  const legacy = { id: 'confirmed-note', title: '已独立保存', content: '内容' }
  const cloud = remote()
  cloud.snapshot.notes = [legacy]
  let available = true
  let allowUpload = false
  fixture.api.mockImplementation(async (path: string, _token: string, body?: any) => {
    if (path === '/xtab/config') return config(cloud)
    if (path === '/xtab/notes') {
      if (!available) throw Error('notes offline')
      return { revision: 1, notes: [legacy] }
    }
    if (path === '/xtab/sync') {
      if (!allowUpload) throw Error('cleanup offline')
      return { ...remote(body.baseRevision + 1), snapshot: body.snapshot }
    }
    throw Error('意外接口 ' + path)
  })
  const { dispatch } = await import('../src/coordinator')
  await dispatch({ type: 'load', startup: true })
  await vi.waitFor(() => expect(fixture.store.get('requestWindow:config')).not.toHaveProperty('pendingUntil'))
  expect(fixture.store.get('guest').notesSync.legacyFingerprint).toBeTruthy()
  available = false
  await dispatch({ type: 'load', startup: true })
  await vi.waitFor(() => expect(fixture.store.get('requestWindow:config')).not.toHaveProperty('pendingUntil'))
  available = true
  allowUpload = true
  const state = await dispatch({ type: 'load', localOnly: true })
  const snapshot = structuredClone(state.document.snapshot)
  snapshot.navConfig[0].name = '迁移已确认后编辑'
  await dispatch({ type: 'save', key: state.key, version: state.document.version, desktop: snapshot })
  await vi.advanceTimersByTimeAsync(3000)
  await dispatch({ type: 'load' })
  expect(fixture.store.get('guest')).toMatchObject({ dirty: false, baseRevision: 3 })
})
