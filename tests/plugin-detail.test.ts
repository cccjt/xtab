import { beforeEach, expect, it, vi } from 'vitest'
import { api } from '../src/auth'
import { readCloudPluginDetail } from '../src/plugin-detail'
import { OFFICIAL_CLOUD_PLUGIN_IDS } from '../src/desktop/official-cloud-plugin-ids'

vi.mock('../src/auth', async (original) => ({ ...(await original<typeof import('../src/auth')>()), api: vi.fn() }))
beforeEach(() => {
  vi.mocked(api).mockReset()
})

it('有已发布快照的作者待审版本仍读取公开快照', async () => {
  vi.mocked(api).mockImplementation(async (path) =>
    path.endsWith('/mine')
      ? ({ list: [{ id: 'p-own', published: false, liveVersion: '1.0.0', version: '2.0.0', source: '// draft' }] } as never)
      : ({ id: 'p-own', version: '1.0.0', source: '// live' } as never),
  )
  await expect(readCloudPluginDetail('p-own', 'owner')).resolves.toMatchObject({ source: '// live' })
})

it('不同账号的并发查询不会复用另一个账号的私有源码', async () => {
  vi.mocked(api).mockImplementation(async (path, token) =>
    path.endsWith('/mine')
      ? ({ list: token === 'owner' ? [{ id: 'p-own', published: false, liveVersion: '', source: '// private' }] : [] } as never)
      : ({ id: 'p-own', source: '// public' } as never),
  )
  const [own, other, guest] = await Promise.all([
    readCloudPluginDetail('p-own', 'owner'),
    readCloudPluginDetail('p-own', 'other'),
    readCloudPluginDetail('p-own'),
  ])
  expect(own.source).toBe('// private')
  expect(other.source).toBe('// public')
  expect(guest.source).toBe('// public')
})

it('官方插件直接查公开详情；作者接口失败不阻断普通公开插件', async () => {
  vi.mocked(api).mockImplementation(async (path) => {
    if (path.endsWith('/mine')) throw Error('offline')
    return { source: '// public' } as never
  })
  await readCloudPluginDetail(OFFICIAL_CLOUD_PLUGIN_IDS.calendar, 'owner')
  expect(api).toHaveBeenCalledTimes(1)
  await expect(readCloudPluginDetail('p-other', 'owner')).resolves.toMatchObject({ source: '// public' })
})

it('合并同一作者的并发查询，后续查询重新读取发布状态', async () => {
  vi.mocked(api).mockResolvedValue({ list: [{ id: 'p-own', published: false, liveVersion: '', source: '// draft' }] })
  await Promise.all([readCloudPluginDetail('p-own', 'owner'), readCloudPluginDetail('p-own', 'owner')])
  expect(api).toHaveBeenCalledTimes(1)
  await readCloudPluginDetail('p-own', 'owner')
  expect(api).toHaveBeenCalledTimes(2)
})
