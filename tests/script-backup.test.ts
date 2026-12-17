import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { createDesktop, type Desktop, type Json } from '../src/native-model'
import { readStore, writeStore, removeStore } from '../src/storage'
import { exportScriptBackup, restoreScriptBackup } from '../src/script-backup'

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

it('已迁移正文删除后导出空列表，恢复备份不会复活旧脚本正文', async () => {
  const source = desktop()
  source.notes = []
  records.set('script-storage:one', {
    count: 88,
    'notes:v1': { version: 1, notes: [{ id: 'deleted', title: '已删除', content: '旧正文' }] },
  })
  const backup = await exportScriptBackup(source, ['one'])
  const children = backup.navConfig[0].children as Record<string, Json>[]
  expect(children[0].config).toEqual({ scriptStorage: { count: 88, 'notes:v1': { version: 1, notes: [] } } })
  await restoreScriptBackup(backup, async () => undefined)
  expect(records.get('script-storage:one')).toEqual({ count: 88, 'notes:v1': { version: 1, notes: [] } })
  expect(source.notes).toEqual([])
})

it('已迁移正文按共享存储身份导出并去前缀，隔离多个实例且保留未迁移旧记录', async () => {
  const source = desktop()
  const children = source.navConfig[0].children as Record<string, Json>[]
  children[0].scriptStorageId = 'shared'
  source.notes = [
    { id: 'shared:a', title: '当前正文', content: '共享实例', fixed: true, ct: 1, ut: 2 },
    { id: 'two:a', title: '另一个实例', content: '独立正文' },
    { id: 'shared-extra:a', title: '相似前缀', content: '不能混入' },
    { id: 'ordinary', title: '宿主便签', content: '不能混入' },
  ]
  records.set('script-storage:shared', { 'notes:v1': { version: 1, notes: [{ id: 'old', title: '', content: '旧正文' }] } })
  records.set('script-storage:two', { 'notes:v1': { version: 1, notes: [{ id: 'legacy', title: '', content: '未迁移' }] } })
  const backup = await exportScriptBackup(source, ['shared', 'two'])
  await restoreScriptBackup(backup, async () => undefined)
  expect(records.get('script-storage:shared')).toEqual({
    'notes:v1': { version: 1, notes: [{ id: 'a', title: '当前正文', content: '共享实例', fixed: true, ct: 1, ut: 2 }] },
  })
  expect(records.get('script-storage:two')).toEqual({
    'notes:v1': { version: 1, notes: [{ id: 'a', title: '另一个实例', content: '独立正文' }] },
  })
  records.set('script-storage:two', { 'notes:v1': { version: 1, notes: [{ id: 'legacy', title: '', content: '未迁移' }] } })
  const partial = await exportScriptBackup(source, ['shared'])
  await restoreScriptBackup(partial, async () => undefined)
  expect(records.get('script-storage:two')).toEqual({
    'notes:v1': { version: 1, notes: [{ id: 'legacy', title: '', content: '未迁移' }] },
  })
  expect(source.notes[0]).toMatchObject({ id: 'shared:a' })
})

it('共用业务存储身份的脚本备份读取同一记录且不重复加锁，恢复后内容不丢失', async () => {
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
  records.set('script-storage:one', { count: 88 })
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
  const backup = await exportScriptBackup(source)
  const copy = (backup.navConfig[1].children as Record<string, Json>[])[0]
  expect(copy.config).toEqual({ scriptStorage: { count: 88 } })
  records.clear()
  await restoreScriptBackup(backup, async () => undefined)
  expect(records.get('script-storage:one')).toEqual({ count: 88 })
  expect(records.has('script-storage:' + copy.id)).toBe(false)
})

it('导出递归读取真实脚本的本地数据，空记录优先于旧inline且不读取账号或云端', async () => {
  const source = desktop()
  records.set('script-storage:one', {})
  records.set('script-storage:two', { count: 22, nested: { city: '杭州' } })
  records.set('session', { token: '不要导出' })
  const result = await exportScriptBackup(source)
  const children = result.navConfig[0]!.children as Record<string, Json>[]
  expect(children[0]!.config).toEqual({ scriptStorage: {} })
  expect((children[1]!.children as Record<string, Json>[])[0]!.config).toEqual({ scriptStorage: { count: 22, nested: { city: '杭州' } } })
  expect((source.navConfig[0]!.children as Record<string, Json>[])[0]!.config).toEqual({ scriptStorage: { count: 1 } })
  expect(
    vi
      .mocked(readStore)
      .mock.calls.map(([key]) => key)
      .sort(),
  ).toEqual(['script-storage:one', 'script-storage:two'])
})

it('独立记录缺失才回退inline，损坏或读取失败阻止导出', async () => {
  expect((await exportScriptBackup(desktop())).navConfig).toEqual(desktop().navConfig)
  records.set('script-storage:one', null)
  await expect(exportScriptBackup(desktop())).rejects.toThrow()
  vi.mocked(readStore).mockRejectedValueOnce(Error('读取失败'))
  await expect(exportScriptBackup(desktop())).rejects.toThrow('读取失败')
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
