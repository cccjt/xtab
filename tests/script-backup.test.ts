import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { createDesktop, type Desktop, type Json } from '../src/native-model'
import { readStore, writeStore, removeStore } from '../src/storage'
import { restoreScriptBackup } from '../src/script-backup'

vi.mock('../src/storage', () => ({ readStore: vi.fn(), writeStore: vi.fn(), removeStore: vi.fn() }))
let records: Map<string, unknown>

// 使用真实桌面结构，只替代持久化边界以验证跨记录失败与回滚。
function desktop(): Desktop {
  const value = createDesktop()
  value.navConfig = [
    {
      id: 'main',
      name: '桌面',
      children: [
        { id: 'one', type: 'component', component: 'xtabScript', name: '一', config: { scriptStorage: { count: 1 } } },
        {
          id: 'folder',
          type: 'folder',
          name: '文件夹',
          children: [
            { id: 'two', type: 'component', component: 'xtabScript', name: '二', config: { scriptStorage: { count: 2 } } },
            { id: 'ordinary', type: 'text', name: '网址', url: 'https://example.com' },
          ],
        },
      ],
    },
  ]
  return value
}

beforeEach(() => {
  vi.resetAllMocks()
  records = new Map()
  vi.mocked(readStore).mockImplementation(async (key) => structuredClone(records.get(key)))
  vi.mocked(writeStore).mockImplementation(async (key, value) => {
    records.set(key, structuredClone(value))
  })
  vi.mocked(removeStore).mockImplementation(async (key) => {
    records.delete(key)
  })
  vi.stubGlobal('chrome', undefined)
})
afterEach(() => vi.unstubAllGlobals())

it('恢复上一次桌面时补入最新独立记录，独立记录为空也覆盖旧快照副本', async () => {
  records.set('script-storage:one', {})
  records.set('script-storage:two', { count: 22, nested: { city: '杭州' } })
  let recovery: Desktop | undefined
  await restoreScriptBackup(
    desktop(),
    async (_snapshot, previous) => {
      recovery = previous
    },
    desktop(),
  )
  const children = recovery!.navConfig[0]!.children as Record<string, Json>[]
  expect(children[0]!.config).toEqual({ scriptStorage: {} })
  expect((children[1]!.children as Record<string, Json>[])[0]!.config).toEqual({ scriptStorage: { count: 22, nested: { city: '杭州' } } })
})

it('独立记录损坏时保持当前数据，不生成陈旧恢复副本', async () => {
  records.set('script-storage:one', null)
  const commit = vi.fn(async () => undefined)
  await expect(restoreScriptBackup(desktop(), commit, desktop())).rejects.toThrow()
  expect(commit).not.toHaveBeenCalled()
  expect(writeStore).not.toHaveBeenCalled()
})

it('共用业务存储身份的脚本恢复同一记录且不重复加锁', async () => {
  const source = desktop()
  source.navConfig.push({
    id: 'page2',
    name: '页面二',
    children: [
      {
        id: 'copy',
        type: 'component',
        component: 'xtabScript',
        name: '副本',
        scriptStorageId: 'one',
        config: { scriptStorage: { count: 1 } },
      },
    ],
  })
  const held = new Set<string>()
  vi.stubGlobal('navigator', {
    locks: {
      request: async (key: string, task: () => Promise<unknown>) => {
        if (held.has(key)) throw Error('重复加锁')
        held.add(key)
        try {
          return await task()
        } finally {
          held.delete(key)
        }
      },
    },
  })
  await restoreScriptBackup(source, async () => undefined)
  expect(records.get('script-storage:one')).toEqual({ count: 1 })
})

it('导入替换同ID独立记录并等待桌面提交，提交失败恢复旧记录和缺失状态', async () => {
  records.set('script-storage:one', { count: 99 })
  const commit = vi.fn(async () => {
    expect(records.get('script-storage:one')).toEqual({ count: 1 })
    expect(records.get('script-storage:two')).toEqual({ count: 2 })
    throw Error('桌面提交失败')
  })
  await expect(restoreScriptBackup(desktop(), commit)).rejects.toThrow('桌面提交失败')
  expect(records.get('script-storage:one')).toEqual({ count: 99 })
  expect(records.has('script-storage:two')).toBe(false)
})

it('网页第二项写入失败时回滚前项，不提交桌面或吞掉错误', async () => {
  records.set('script-storage:one', { old: true })
  const normal = vi.mocked(writeStore).getMockImplementation()!
  vi.mocked(writeStore).mockImplementation(async (key, value) => {
    if (key === 'script-storage:two') throw Error('空间不足')
    await normal(key, value)
  })
  const commit = vi.fn(async () => 'ok')
  await expect(restoreScriptBackup(desktop(), commit)).rejects.toThrow('空间不足')
  expect(records.get('script-storage:one')).toEqual({ old: true })
  expect(commit).not.toHaveBeenCalled()
})

it('扩展导入以一次storage.set写全部脚本记录，并返回桌面提交结果', async () => {
  const set = vi.fn(async (values: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(values)) records.set(key, structuredClone(value))
  })
  vi.stubGlobal('chrome', { storage: { local: { set, remove: vi.fn() } } })
  const result = await restoreScriptBackup(desktop(), async () => 'done')
  expect(result).toBe('done')
  expect(set).toHaveBeenCalledExactlyOnceWith({ 'script-storage:one': { count: 1 }, 'script-storage:two': { count: 2 } })
  expect(writeStore).not.toHaveBeenCalled()
})

it('缺少inline的备份恢复为空记录，不让现有同ID数据遮盖备份', async () => {
  const source = desktop()
  delete ((source.navConfig[0]!.children as Record<string, Json>[])[0]!.config as Record<string, Json>).scriptStorage
  records.set('script-storage:one', { old: true })
  await restoreScriptBackup(source, async () => undefined)
  expect(records.get('script-storage:one')).toEqual({})
})

it('桌面恢复副本包含导入前的独立脚本数据，而不是过期inline', async () => {
  records.set('script-storage:one', { count: 88 })
  records.set('script-storage:two', {})
  let recovery: Desktop | undefined
  await restoreScriptBackup(
    desktop(),
    async (_snapshot, previous) => {
      recovery = previous
    },
    desktop(),
  )
  const children = recovery!.navConfig[0]!.children as Record<string, Json>[]
  expect(children[0]!.config).toEqual({ scriptStorage: { count: 88 } })
  expect((children[1]!.children as Record<string, Json>[])[0]!.config).toEqual({ scriptStorage: {} })
  await restoreScriptBackup(recovery!, async () => undefined)
  expect(records.get('script-storage:one')).toEqual({ count: 88 })
  expect(records.get('script-storage:two')).toEqual({})
})

it('损坏的inline不会被当成空记录覆盖现有数据', async () => {
  const source = desktop()
  ;((source.navConfig[0]!.children as Record<string, Json>[])[0]!.config as Record<string, Json>).scriptStorage = null
  records.set('script-storage:one', { keep: true })
  const commit = vi.fn(async () => undefined)
  await expect(restoreScriptBackup(source, commit)).rejects.toThrow()
  expect(records.get('script-storage:one')).toEqual({ keep: true })
  expect(commit).not.toHaveBeenCalled()
})
