import { beforeEach, expect, it, vi } from 'vitest'
import { createDesktop } from '../src/native-model'
import type { LocalDocument } from '../src/sync'
import { readStore } from '../src/storage'
import { operateComponentStorage } from '../src/component-config-storage'

vi.mock('../src/storage', () => ({ readStore: vi.fn() }))
const component = 'weather-instance'
let document: LocalDocument
beforeEach(() => {
  vi.mocked(readStore).mockReset().mockResolvedValue(undefined)
  document = { snapshot: createDesktop(), version: 1, baseRevision: 0, dirty: false }
  document.snapshot.navConfig[0].children = [
    { id: component, type: 'component', component: 'xtabScript', name: '天气', config: { pluginId: 'p-7b98e5524bd64d52bbcb80bb' } },
  ]
})

it('天气读取唯一配置默认值，写入不影响其他实例且不保存实况', async () => {
  const first = await operateComponentStorage(document, { component, kind: 'config', action: 'get', key: 'preferences' })
  expect(first.result).toMatchObject({ autoLocate: true })
  expect(document.snapshot.componentConfig?.instances).toHaveProperty(component)
  await expect(
    operateComponentStorage(document, {
      component,
      kind: 'config',
      action: 'set',
      key: 'preferences',
      value: { autoLocate: true, now: { tmp: 20 } },
    }),
  ).rejects.toThrow('天气')
})

it('B站优化版网页插件配置接受主题、面板与旧键迁移标记，拒绝业务键与非法值', async () => {
  vi.mocked(readStore).mockImplementation(async (key: string) =>
    (key === 'pagePlugins' ? [{ id: 'p-d91737422ffa4961be3de7f9', source: '' }] : undefined) as never,
  )
  const page = 'page-p-d91737422ffa4961be3de7f9'
  const rect = { left: 10, top: 20, width: 800, height: 600 }
  const accepted: Array<[string, any]> = [
    ['listTheme', 'dark'],
    ['playerTheme', 'light'],
    ['playbackMode', 'last'],
    ['playbackLayout', 'original'],
    ['cardWidth', 420],
    ['playbackLast', 'pip'],
    ['playerPanel', 570],
    ['playerRect', rect],
    ['legacyMigrated:listTheme', true],
    ['legacyMigrated:playerRect', true],
  ]
  for (const [key, value] of accepted)
    await expect(operateComponentStorage(document, { component: page, kind: 'config', action: 'set', key, value })).resolves.toBeDefined()
  expect((await operateComponentStorage(document, { component: page, kind: 'config', action: 'get', key: 'listTheme' })).result).toBe('dark')
  expect((await operateComponentStorage(document, { component: page, kind: 'config', action: 'get', key: 'playerRect' })).result).toEqual(rect)
  for (const [key, value] of [
    ['listTheme', 'blue'],
    ['playbackMode', 'unknown'],
    ['cardWidth', '420'],
    ['cardWidth', 100],
    ['playerPanel', -1],
    ['playerRect', { left: 1, top: 2, width: 0, height: 3 }],
    ['legacyMigrated:listTheme', 'yes'],
    ['legacyMigrated:unknown', true],
    ['now', { tmp: 20 }],
  ] as Array<[string, any]>)
    await expect(operateComponentStorage(document, { component: page, kind: 'config', action: 'set', key, value })).rejects.toThrow('组件')
})

it('旧天气偏好迁移只保留城市配置，读取失败不覆写', async () => {
  vi.mocked(readStore).mockRejectedValueOnce(Error('读取失败'))
  await expect(operateComponentStorage(document, { component, kind: 'config', action: 'get', key: 'preferences' })).rejects.toThrow(
    '读取失败',
  )
  expect((document.snapshot.componentConfig?.instances as any)?.[component]).toBeUndefined()
  vi.mocked(readStore)
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce({
      preferences: {
        autoLocate: false,
        autoLocateChosen: true,
        recentCities: [{ location: { coords: '116,39', name: '北京' }, now: { tmp: 20 } }],
        now: { tmp: 25 },
      },
    })
  const result = await operateComponentStorage(document, { component, kind: 'config', action: 'get', key: 'preferences' })
  expect(result.result).toMatchObject({ autoLocate: false, recentCities: [{ location: { coords: '116,39', name: '北京' } }] })
  expect(JSON.stringify(result.result)).not.toContain('tmp')
})

it('删除配置后不会在重读时恢复默认，未安装实例不能访问', async () => {
  await operateComponentStorage(document, { component, kind: 'config', action: 'remove', key: 'preferences' })
  expect((await operateComponentStorage(document, { component, kind: 'config', action: 'get', key: 'preferences' })).result).toBeNull()
  await expect(
    operateComponentStorage(document, { component: 'forged', kind: 'config', action: 'get', key: 'preferences' }),
  ).rejects.toThrow('组件')
})

it('分享详情页以 share-<pluginId> 隔离读写公开组件默认配置，不能伪造本机标识', async () => {
  const shared = 'share-p-7b98e5524bd64d52bbcb80bb'
  const first = await operateComponentStorage(document, { component: shared, kind: 'config', action: 'get', key: 'preferences' })
  expect(first.result).toMatchObject({ autoLocate: true })
  await expect(
    operateComponentStorage(document, {
      component: shared,
      kind: 'config',
      action: 'set',
      key: 'preferences',
      value: { autoLocate: false, autoLocateChosen: true, recentCities: [], cacheTtlMs: 7200000 },
    }),
  ).resolves.toMatchObject({ changed: true })
  const saved = await operateComponentStorage(document, { component: shared, kind: 'config', action: 'get', key: 'preferences' })
  expect(saved.result).toMatchObject({ autoLocate: false, autoLocateChosen: true })
  // 未安装实例与伪造分享命名空间仍被拒绝。
  await expect(
    operateComponentStorage(document, { component: 'share-local-abc', kind: 'config', action: 'get', key: 'preferences' }),
  ).rejects.toThrow('组件')
  await expect(
    operateComponentStorage(document, { component: 'share-forged', kind: 'config', action: 'get', key: 'preferences' }),
  ).rejects.toThrow('组件')
})

it.each([
  ['p-7b98e5524bd64d52bbcb80bb', ''],
  ['p-7f967b23ab974582b38566ae', ''],
  ['p-90e9f29331b94c4f9fbbac80', ''],
  ['p-32d72fc788094a7ca827f910', ''],
  ['p-d91737422ffa4961be3de7f9', ''],
  ['p-2d84dc698262433ba19dc79a', ''],
  ['p-e8aa2714d7d449c29266a116', ''],
  ['', 'xtab-open-clock'],
  ['', 'xtab-open-search'],
])('官方组件 %s %s 的默认配置能通过真实存储校验写回', async (pluginId, scriptUid) => {
  const item: any = (document.snapshot.navConfig[0].children as any[])[0]
  item.config = { pluginId, scriptUid }
  const { result } = await operateComponentStorage(document, { component, kind: 'config', action: 'poll' })
  for (const [key, value] of Object.entries((result as any).values)) {
    await expect(operateComponentStorage(document, { component, kind: 'config', action: 'set', key, value })).resolves.toMatchObject({
      changed: false,
    })
  }
})

it('搜索配置接受结果增强并拒绝非法字段与越界规则', async () => {
  const item: any = (document.snapshot.navConfig[0].children as any[])[0]
  item.config = { scriptUid: 'xtab-open-search' }
  const { result } = await operateComponentStorage(document, { component, kind: 'config', action: 'get', key: 'engines' })
  const engines = result as Record<string, any>
  expect(engines.enhance).toMatchObject({ redirect: false, blockHide: true, blockRules: [], customCss: '' })
  const next = {
    ...engines,
    enhance: {
      ...engines.enhance,
      updatedAt: 200,
      redirect: true,
      blockEnabled: true,
      blockRules: ['zhihu.com', '# 注释'],
      customCss: '#content_left{max-width:960px}',
    },
  }
  await expect(operateComponentStorage(document, { component, kind: 'config', action: 'set', key: 'engines', value: next })).resolves.toMatchObject({
    changed: true,
  })
  for (const enhance of [
    { ...next.enhance, redirect: 'yes' },
    { ...next.enhance, unknown: true },
    { ...next.enhance, blockRules: ['x'.repeat(201)] },
    { ...next.enhance, blockRules: Array.from({ length: 201 }, (_, index) => 'site' + index + '.com') },
    { ...next.enhance, customCss: 'a'.repeat(20001) },
  ])
    await expect(
      operateComponentStorage(document, { component, kind: 'config', action: 'set', key: 'engines', value: { ...next, enhance } }),
    ).rejects.toThrow('搜索配置')
})

it('备忘录正文使用独立通道，不能写入配置', async () => {
  const item: any = (document.snapshot.navConfig[0].children as any[])[0]
  item.config.pluginId = 'p-32d72fc788094a7ca827f910'
  await expect(
    operateComponentStorage(document, { component, kind: 'config', action: 'set', key: 'notes:v1', value: { notes: [] } }),
  ).rejects.toThrow('配置')
  await operateComponentStorage(document, {
    component,
    kind: 'notes',
    action: 'set',
    key: 'notes:v1',
    value: { version: 1, notes: [{ id: 'one', title: '标题', content: '正文', ct: 1, ut: 1, fixed: false }] },
  })
  expect(JSON.stringify(document.snapshot.componentConfig)).not.toContain('正文')
  expect((await operateComponentStorage(document, { component, kind: 'notes', action: 'get', key: 'notes:v1' })).result).toMatchObject({
    version: 1,
    notes: [{ id: 'one', content: '正文' }],
  })
})

it('旧备忘录尚未初始化本地键时，直接从当前实例备份迁移正文', async () => {
  const item: any = (document.snapshot.navConfig[0].children as any[])[0]
  item.config = {
    pluginId: 'p-32d72fc788094a7ca827f910',
    scriptStorage: { 'notes:v1': { version: 1, notes: [{ id: 'backup', title: '保留', content: '旧正文' }] } },
  }
  const first = await operateComponentStorage(document, { component, kind: 'notes', action: 'get', key: 'notes:v1' })
  expect(first.result).toMatchObject({ notes: [{ id: 'backup', content: '旧正文' }] })
  await operateComponentStorage(document, { component, kind: 'notes', action: 'remove', key: 'notes:v1' })
  expect((await operateComponentStorage(document, { component, kind: 'notes', action: 'get', key: 'notes:v1' })).result).toEqual({
    version: 1,
    notes: [],
  })
})
