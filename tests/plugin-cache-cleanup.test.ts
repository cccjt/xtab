import { afterEach, expect, it, vi } from 'vitest'

const fixtures = vi.hoisted(() => ({
  values: new Map<string, any>(),
  drafts: [] as any[],
  remove: vi.fn(),
  scan: vi.fn(),
  archives: [] as unknown[],
  failRead: false,
  changed: undefined as undefined | ((key: string) => void),
}))
vi.mock('../src/storage', () => ({
  readStore: async (key: string) => {
    if (fixtures.failRead) throw Error('read failed')
    return structuredClone(fixtures.values.get(key))
  },
  listStoreKeys: async (prefix: string) => [...fixtures.values.keys()].filter((key) => key.startsWith(prefix)).sort(),
  removeStore: async (key: string) => {
    fixtures.values.delete(key)
  },
  readRecoveryDocuments: async () => fixtures.archives,
  writeStore: async (key: string, value: unknown) => {
    fixtures.values.set(key, structuredClone(value))
  },
  withStoreLock: async (work: () => unknown) => work(),
  watchStore: (listener: (key: string) => void) => {
    fixtures.changed = listener
    return () => {
      fixtures.changed = undefined
    }
  },
}))
vi.mock('../src/script-draft-store', () => ({ listScriptDrafts: async () => fixtures.drafts }))
vi.mock('../native/plugin-package-store.js', () => ({ deletePluginPackage: fixtures.remove, listPluginPackageKeys: fixtures.scan }))
afterEach(() => vi.useRealTimers())

/** 用实际桌面形状覆盖嵌套文件夹、同组件多实例及网页形态共用。 */
function desktop(...ids: string[]) {
  return {
    snapshot: {
      navConfig: [{ children: [{ type: 'folder', children: ids.map((id) => ({ component: 'xtabScript', config: { pluginId: id } })) }] }],
    },
  }
}
async function setup() {
  vi.resetModules()
  vi.useFakeTimers()
  fixtures.values.clear()
  fixtures.drafts = []
  fixtures.remove.mockReset()
  fixtures.scan.mockReset().mockResolvedValue({ keys: [], next: '' })
  fixtures.archives = []
  fixtures.failRead = false
  return import('../src/plugin-cache-cleanup')
}

it('最后一个引用删除才清理，撤销窗口中恢复不删；网页插件和草稿仍使用时保留', async () => {
  const cleanup = await setup()
  fixtures.values.set('guest', desktop('p', 'p'))
  await cleanup.reconcilePluginCaches()
  fixtures.values.set('guest', desktop('p'))
  await cleanup.reconcilePluginCaches()
  await vi.advanceTimersByTimeAsync(7000)
  expect(fixtures.remove).not.toHaveBeenCalled()
  fixtures.values.set('guest', desktop())
  await cleanup.reconcilePluginCaches()
  fixtures.values.set('guest', desktop('p'))
  await cleanup.reconcilePluginCaches()
  await vi.advanceTimersByTimeAsync(7000)
  expect(fixtures.remove).not.toHaveBeenCalled()
  fixtures.values.set('pagePlugins', [{ id: 'p' }])
  fixtures.values.set('guest', desktop())
  await cleanup.reconcilePluginCaches()
  await vi.advanceTimersByTimeAsync(7000)
  expect(fixtures.remove).not.toHaveBeenCalled()
  fixtures.values.set('pagePlugins', [])
  fixtures.drafts = [{ id: 'draft', pluginId: 'p' }]
  await cleanup.reconcilePluginCaches()
  await vi.advanceTimersByTimeAsync(7000)
  expect(fixtures.remove).not.toHaveBeenCalled()
  fixtures.drafts = []
  await cleanup.reconcilePluginCaches()
  await vi.advanceTimersByTimeAsync(7000)
  expect(fixtures.remove).toHaveBeenCalledWith('p', true)
})

it('兜底扫描从未跟踪的孤立缓存，保护恢复分区并持久续扫', async () => {
  const cleanup = await setup()
  fixtures.archives = [desktop('recovery')]
  fixtures.scan.mockResolvedValueOnce({ keys: ['orphan', 'recovery'], next: 'recovery' })
  await cleanup.reconcilePluginCaches()
  expect(fixtures.scan).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(60_001)
  expect(fixtures.scan).toHaveBeenCalledWith('', 8)
  expect(fixtures.remove).toHaveBeenCalledWith('orphan', true, expect.any(Number))
  expect(fixtures.remove.mock.calls.some(([key]) => key === 'recovery')).toBe(false)
  expect(fixtures.values.get('pluginCacheCleanupV1').sweepAfter).toBe('recovery')
  vi.clearAllTimers()
  vi.resetModules()
  const reopened = await import('../src/plugin-cache-cleanup')
  vi.setSystemTime(fixtures.values.get('pluginCacheCleanupV1').sweepAt + 1)
  await reopened.reconcilePluginCaches()
  expect(fixtures.scan).toHaveBeenLastCalledWith('recovery', 8)
  expect(fixtures.values.get('pluginCacheCleanupV1').sweepAfter).toBe('')
})

it('备份/退出恢复/账号恢复/冲突都保留资源，读取失败不执行任何删除', async () => {
  const cleanup = await setup()
  const document = {
    ...desktop(),
    backup: desktop('backup').snapshot,
    exitRecovery: desktop('exit').snapshot,
    accountRecovery: desktop('account').snapshot,
    conflict: desktop('conflict'),
  }
  fixtures.values.set('guest', document)
  fixtures.scan.mockResolvedValue({ keys: ['backup', 'exit', 'account', 'conflict'], next: '' })
  await cleanup.reconcilePluginCaches()
  await vi.advanceTimersByTimeAsync(60_001)
  expect(fixtures.remove).not.toHaveBeenCalled()
  fixtures.failRead = true
  await expect(cleanup.reconcilePluginCaches()).rejects.toThrow('read failed')
  expect(fixtures.remove).not.toHaveBeenCalled()
})

it('只删除长期孤立的轮询响应，当前实例、恢复实例、近期缓存和用户设置不受影响', async () => {
  const cleanup = await setup()
  const old = Date.now() - 31 * 86400000
  fixtures.values.set('guest', { snapshot: { navConfig: [{ id: 'live' }] }, backup: { navConfig: [{ id: 'backup' }] } })
  for (const id of ['live', 'backup', 'orphan']) fixtures.values.set('script-schedule:desktop:' + id + ':weather', { updatedAt: old })
  fixtures.values.set('script-schedule:desktop:recent:news', { updatedAt: Date.now() })
  fixtures.values.set('script-storage:orphan', { notes: 'user content' })
  await cleanup.reconcilePluginCaches()
  await vi.advanceTimersByTimeAsync(60_001)
  expect(fixtures.values.has('script-schedule:desktop:orphan:weather')).toBe(false)
  for (const key of [
    'script-schedule:desktop:live:weather',
    'script-schedule:desktop:backup:weather',
    'script-schedule:desktop:recent:news',
    'script-storage:orphan',
  ]) {
    expect(fixtures.values.has(key)).toBe(true)
  }
})

it('清理队列持久保存，重新打开后继续；删除失败保留重试', async () => {
  let cleanup = await setup()
  fixtures.values.set('guest', desktop('p'))
  await cleanup.reconcilePluginCaches()
  fixtures.values.set('guest', desktop())
  await cleanup.reconcilePluginCaches()
  vi.clearAllTimers()
  vi.resetModules()
  cleanup = await import('../src/plugin-cache-cleanup')
  fixtures.remove.mockRejectedValueOnce(Error('busy'))
  await vi.advanceTimersByTimeAsync(7000)
  await cleanup.reconcilePluginCaches()
  expect(fixtures.remove).toHaveBeenCalledWith('p', true)
  await vi.advanceTimersByTimeAsync(61000)
  expect(fixtures.remove).toHaveBeenCalledTimes(2)
})

it('启动接入本地落盘通知，删文件夹和网页卸载均进入同一清理路径', async () => {
  const cleanup = await setup()
  fixtures.values.set('guest', desktop('p'))
  const stop = cleanup.startPluginCacheCleanup()
  await vi.advanceTimersByTimeAsync(1)
  fixtures.values.set('guest', desktop())
  fixtures.changed?.('guest')
  await vi.advanceTimersByTimeAsync(7000)
  expect(fixtures.remove).toHaveBeenCalledWith('p', true)
  stop()
  expect(fixtures.changed).toBeUndefined()
})

it('重开页面的历史到期巡检也延后一分钟，不抢首屏；停止后不继续定时扫描', async () => {
  const cleanup = await setup()
  fixtures.values.set('pluginCacheCleanupV1', { references: [], pending: {}, sweepAt: Date.now() - 1, pollAt: Date.now() - 1 })
  const stop = cleanup.startPluginCacheCleanup()
  await vi.advanceTimersByTimeAsync(59_000)
  expect(fixtures.scan).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1_001)
  expect(fixtures.scan).toHaveBeenCalled()
  stop()
  const calls = fixtures.scan.mock.calls.length
  await vi.advanceTimersByTimeAsync(2 * 86400000)
  expect(fixtures.scan).toHaveBeenCalledTimes(calls)
})
