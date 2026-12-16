import { afterEach, expect, it, vi } from 'vitest'

const fixtures = vi.hoisted(() => ({
  values: new Map<string, any>(),
  drafts: [] as any[],
  remove: vi.fn(),
  changed: undefined as undefined | ((key: string) => void),
}))
vi.mock('../src/storage', () => ({
  readStore: async (key: string) => structuredClone(fixtures.values.get(key)),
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
vi.mock('../native/plugin-package-store.js', () => ({ deletePluginPackage: fixtures.remove }))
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
