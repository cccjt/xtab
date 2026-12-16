import { afterEach, beforeEach, expect, it, vi } from 'vitest'
// @ts-expect-error 打包工具是原生 Node ESM。
import { buildZip } from '../tools/build-browser-packages.mjs'
import { api, apiBinary, ApiError } from '../src/auth'
import { readStore } from '../src/storage'
import { readPluginPackageRecord, savePluginPackage, withPluginPackageLock } from '../native/plugin-package-store.js'
import {
  fetchPluginRuntime,
  fetchPluginRuntimeDirect,
  readCachedPluginRuntime,
  invalidatePluginRuntime,
} from '../src/plugin-package-service'

vi.mock('../src/auth', async (original) => ({
  ...(await original<typeof import('../src/auth')>()),
  api: vi.fn(),
  apiBinary: vi.fn(),
  apiForm: vi.fn(),
}))
vi.mock('../src/storage', () => ({ readStore: vi.fn() }))
vi.mock('../native/plugin-package-store.js', async (original) => ({
  ...(await original<typeof import('../native/plugin-package-store.js')>()),
  readPluginPackageRecord: vi.fn(),
  savePluginPackage: vi.fn(),
}))

const ID = 'p-cloud'
function packageBuffer(version: string, source: string) {
  const buffer = buildZip([
    { name: 'manifest.json', data: Buffer.from(JSON.stringify({ name: '测试', version, entry: 'main.js' })) },
    { name: 'main.js', data: Buffer.from(source) },
  ])
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer
}
function cachedRecord(version: string, source: string) {
  const buffer = packageBuffer(version, source)
  return {
    key: ID,
    blob: new Blob([buffer]),
    size: buffer.byteLength,
    digest: '',
    entry: 'main.js',
    version,
    openSource: true,
    savedAt: Date.now(),
  }
}

beforeEach(() => {
  invalidatePluginRuntime(ID)
  invalidatePluginRuntime('p-source')
  invalidatePluginRuntime('local-abc')
  vi.mocked(api).mockReset()
  vi.mocked(apiBinary).mockReset()
  vi.mocked(readStore).mockReset()
  vi.mocked(readStore).mockResolvedValue(null as never)
  vi.mocked(readPluginPackageRecord).mockReset()
  vi.mocked(savePluginPackage).mockReset()
})

afterEach(() => vi.useRealTimers())

it('预览仍等待详情时已持有包锁，后台删除立即延后而非等网络或提前清掉缓存', async () => {
  let finish!: (value: unknown) => void
  let started!: () => void
  const ready = new Promise<void>((resolve) => {
    started = resolve
  })
  vi.mocked(api).mockImplementation(() => {
    started()
    return new Promise((resolve) => {
      finish = resolve
    }) as never
  })
  vi.mocked(apiBinary).mockResolvedValue({ buffer: packageBuffer('1.0.0', '// current') } as never)
  const runtime = fetchPluginRuntime(ID)
  await ready
  const remove = vi.fn(async () => {})
  await expect(withPluginPackageLock(ID, remove, true)).rejects.toThrow('稍后清理')
  expect(remove).not.toHaveBeenCalled()
  finish({ id: ID, version: '1.0.0', liveVersion: '1.0.0', published: true, hasPackage: true, openSource: true })
  await runtime
  await withPluginPackageLock(ID, remove, true)
  expect(remove).toHaveBeenCalledOnce()
})

it('发布版本列表已确认新源码时，旧 ZIP manifest 不导致下次刷新重复下载', async () => {
  vi.mocked(readPluginPackageRecord).mockResolvedValue(null)
  vi.mocked(apiBinary).mockResolvedValue({ buffer: packageBuffer('1.0.0', '// published 2.0.0') } as never)
  vi.mocked(savePluginPackage).mockImplementation(async (_id, buffer, meta) => {
    vi.mocked(readPluginPackageRecord).mockResolvedValue({ ...cachedRecord('1.0.0', ''), ...meta, blob: new Blob([buffer]) } as never)
  })
  expect(await fetchPluginRuntimeDirect(ID, '2.0.0')).toMatchObject({ version: '2.0.0' })
  invalidatePluginRuntime(ID)
  expect(await readCachedPluginRuntime(ID)).toMatchObject({ version: '2.0.0' })
  expect(await fetchPluginRuntimeDirect(ID, '2.0.0')).toMatchObject({ version: '2.0.0' })
  expect(apiBinary).toHaveBeenCalledTimes(1)
  expect(api).not.toHaveBeenCalled()
})

it('列表落后于本机缓存时不下载也不降级返回版本', async () => {
  vi.mocked(readPluginPackageRecord).mockResolvedValue(cachedRecord('3.0.0', '// newer') as never)
  expect(await fetchPluginRuntimeDirect(ID, '2.0.0')).toMatchObject({ version: '3.0.0' })
  expect(apiBinary).not.toHaveBeenCalled()
  expect(api).not.toHaveBeenCalled()
})

it('未知版本缓存仍需按发布清单更新，显式重试绕过失败冷却', async () => {
  vi.mocked(readPluginPackageRecord).mockResolvedValue(cachedRecord('', '// unknown') as never)
  vi.mocked(apiBinary)
    .mockRejectedValueOnce(new ApiError('暂不可用', 503))
    .mockResolvedValue({ buffer: packageBuffer('2.0.0', '// new') } as never)
  await expect(fetchPluginRuntimeDirect(ID, '2.0.0')).rejects.toThrow('暂不可用')
  await expect(fetchPluginRuntimeDirect(ID, '2.0.0')).rejects.toThrow('暂不可用')
  expect(apiBinary).toHaveBeenCalledTimes(1)
  await expect(fetchPluginRuntimeDirect(ID, '2.0.0', true, '', true)).resolves.toMatchObject({ version: '2.0.0' })
  expect(apiBinary).toHaveBeenCalledTimes(2)
})

it('两个独立页面检查同一新版本时锁内复用持久缓存，只下载一次', async () => {
  let queue: Promise<unknown> = Promise.resolve()
  vi.stubGlobal('navigator', {
    locks: {
      request: (_key: string, run: () => Promise<unknown>) => {
        const task = queue.then(run)
        queue = task.catch(() => undefined)
        return task
      },
    },
  })
  try {
    vi.mocked(readPluginPackageRecord).mockResolvedValue(null)
    vi.mocked(apiBinary).mockResolvedValue({ buffer: packageBuffer('2.0.0', '// new') } as never)
    vi.mocked(savePluginPackage).mockImplementation(async (_id, buffer, meta) => {
      vi.mocked(readPluginPackageRecord).mockResolvedValue({ ...cachedRecord('2.0.0', ''), ...meta, blob: new Blob([buffer]) } as never)
    })
    vi.resetModules()
    const otherPage = await import('../src/plugin-package-service')
    const results = await Promise.all([fetchPluginRuntimeDirect(ID, '2.0.0'), otherPage.fetchPluginRuntimeDirect(ID, '2.0.0')])
    expect(results.map((value) => value.version)).toEqual(['2.0.0', '2.0.0'])
    expect(apiBinary).toHaveBeenCalledTimes(1)
    expect(api).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllGlobals()
  }
})

it('作者请求在途时退出登录，不向游客复用私有运行源码；游客失败也不阻塞作者', async () => {
  let finishMine!: (value: unknown) => void
  let startedMine!: () => void
  const started = new Promise<void>((resolve) => {
    startedMine = resolve
  })
  vi.mocked(readStore).mockResolvedValue({ token: 'private-owner' } as never)
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === '/xtab/plugin/mine') {
      startedMine()
      return (await new Promise<unknown>((resolve) => {
        finishMine = resolve
      })) as never
    }
    throw new ApiError('未发布', 404)
  })
  const owner = fetchPluginRuntime(ID)
  await started
  vi.mocked(readStore).mockResolvedValue(null as never)
  const guest = fetchPluginRuntime(ID)
  finishMine({ list: [{ id: ID, version: '1.0.0', liveVersion: '', published: false, source: '// private', hasPackage: false }] })
  await expect(owner).rejects.toThrow('继续使用本机已安装源码')
  await expect(guest).rejects.toThrow('未发布')
  vi.mocked(readStore).mockResolvedValue({ token: 'private-owner' } as never)
  vi.mocked(api).mockResolvedValue({
    list: [{ id: ID, version: '1.0.0', liveVersion: '', published: false, source: '// private', hasPackage: false }],
  })
  await expect(fetchPluginRuntime(ID)).rejects.toThrow('继续使用本机已安装源码')
})

it.each([true, false])('作者未发布的云端草稿保留已安装内容，不请求公开详情或运行包（有缓存：%s）', async (cached) => {
  vi.mocked(readPluginPackageRecord).mockResolvedValue(cached ? (cachedRecord('1.0.0', '// installed') as never) : null)
  vi.mocked(readStore).mockResolvedValue({ token: 'draft-owner' } as never)
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === '/xtab/plugin/mine')
      return { list: [{ id: ID, version: '1.0.0', liveVersion: '', published: false, source: '// own draft', hasPackage: true }] } as never
    throw new ApiError('插件不存在或未发布', 404)
  })
  if (cached) await expect(fetchPluginRuntime(ID)).resolves.toMatchObject({ source: '// installed', version: '1.0.0' })
  else await expect(fetchPluginRuntime(ID)).rejects.toThrow('继续使用本机已安装源码')
  expect(vi.mocked(api).mock.calls.map(([path]) => path)).toEqual(['/xtab/plugin/mine'])
  expect(apiBinary).not.toHaveBeenCalled()
})

it('已确认退役的日历编号等待迁移时保留缓存且不请求失效接口', async () => {
  vi.mocked(readPluginPackageRecord).mockResolvedValue(cachedRecord('1.0.2', '// old calendar') as never)
  vi.mocked(api).mockRejectedValue(new ApiError('插件不存在或未发布', 404))
  await expect(fetchPluginRuntime('p-16dac78d7d6c4a9ea58ec6cb')).resolves.toMatchObject({ source: '// old calendar' })
  expect(api).not.toHaveBeenCalled()
  expect(apiBinary).not.toHaveBeenCalled()
})

it.each([404, 503])('详情返回 %i 时不继续下载，连续初始化只发起一次失败请求，冷却后可恢复', async (status) => {
  vi.useFakeTimers()
  const error = new ApiError('组件暂不可用', status)
  vi.mocked(readPluginPackageRecord).mockResolvedValue(null)
  vi.mocked(api).mockRejectedValue(error)
  vi.mocked(apiBinary).mockRejectedValue(error)
  for (let index = 0; index < 35; index++) await expect(fetchPluginRuntime(ID)).rejects.toBe(error)
  expect(api).toHaveBeenCalledTimes(1)
  expect(apiBinary).not.toHaveBeenCalled()
  vi.advanceTimersByTime(5 * 60_000 + 1)
  vi.mocked(api).mockResolvedValue({ version: '2.0.0', source: '// restored', hasPackage: false })
  await expect(fetchPluginRuntime(ID)).resolves.toMatchObject({ source: '// restored' })
  expect(api).toHaveBeenCalledTimes(2)
})

it('详情失败时保留本地包，超过正常校验间隔也不重复请求失效组件', async () => {
  vi.useFakeTimers()
  vi.mocked(readPluginPackageRecord).mockResolvedValue(cachedRecord('1.0.0', '// cached') as never)
  vi.mocked(api).mockRejectedValue(new ApiError('未发布', 404))
  await expect(fetchPluginRuntime(ID)).resolves.toMatchObject({ source: '// cached' })
  vi.advanceTimersByTime(15_000)
  await expect(fetchPluginRuntime(ID)).resolves.toMatchObject({ source: '// cached' })
  expect(api).toHaveBeenCalledTimes(1)
  expect(apiBinary).not.toHaveBeenCalled()
})

it('下载返回 503 时合并并发请求并冷却，主动失效后立即重试', async () => {
  const error = new ApiError('繁忙', 503)
  vi.mocked(readPluginPackageRecord).mockResolvedValue(null)
  vi.mocked(api).mockResolvedValue({ version: '2.0.0', hasPackage: true })
  vi.mocked(apiBinary).mockRejectedValue(error)
  await Promise.all(Array.from({ length: 8 }, () => expect(fetchPluginRuntime(ID)).rejects.toBe(error)))
  await expect(fetchPluginRuntime(ID)).rejects.toBe(error)
  expect(apiBinary).toHaveBeenCalledTimes(1)
  vi.mocked(apiBinary).mockResolvedValue({ buffer: packageBuffer('2.0.0', '// recovered'), type: 'application/zip' })
  // 手动重试取消失败冷却，不要求用户刷新页面清空模块状态。
  await expect(fetchPluginRuntime(ID, '', true, true)).resolves.toMatchObject({ source: '// recovered' })
  expect(apiBinary).toHaveBeenCalledTimes(2)
})

it('本机草稿缺少资源包时明确失败，不请求云端不存在的编号', async () => {
  vi.mocked(readPluginPackageRecord).mockResolvedValue(null)
  await expect(fetchPluginRuntime('local-abc')).rejects.toThrow()
  expect(api).not.toHaveBeenCalled()
  expect(apiBinary).not.toHaveBeenCalled()
})

it('发现云端发布新版本后下载运行包并按包内真实版本刷新缓存', async () => {
  vi.mocked(readPluginPackageRecord).mockResolvedValue(cachedRecord('1.0.0', '// old source') as never)
  vi.mocked(api).mockResolvedValue({
    id: ID,
    version: '2.0.0',
    liveVersion: '2.0.0',
    hasPackage: true,
    openSource: true,
    packageSha256: '',
  })
  vi.mocked(apiBinary).mockResolvedValue({ buffer: packageBuffer('2.0.0', '// new source'), type: 'application/zip' })

  const runtime = await fetchPluginRuntime(ID, '1.0.0', true)
  expect(runtime).toMatchObject({ version: '2.0.0', source: '// new source' })
  expect(apiBinary).toHaveBeenCalledOnce()
  expect(savePluginPackage).toHaveBeenCalledWith(
    ID,
    expect.any(ArrayBuffer),
    expect.objectContaining({ version: '2.0.0', entry: 'main.js' }),
    expect.objectContaining({ source: '// new source', files: expect.any(Map) }),
  )
})

it('云端版本与缓存一致时不重复下载运行包', async () => {
  vi.mocked(readPluginPackageRecord).mockResolvedValue(cachedRecord('2.0.0', '// same source') as never)
  vi.mocked(api).mockResolvedValue({
    id: ID,
    version: '2.0.0',
    liveVersion: '2.0.0',
    source: '// same source',
    hasPackage: true,
    openSource: true,
  })

  const runtime = await fetchPluginRuntime(ID, '1.0.0', true)
  expect(runtime).toMatchObject({ version: '2.0.0', source: '// same source' })
  expect(apiBinary).not.toHaveBeenCalled()
})

it('离线或云端请求失败时继续使用最后成功缓存', async () => {
  vi.mocked(readPluginPackageRecord).mockResolvedValue(cachedRecord('1.0.0', '// cached source') as never)
  vi.mocked(api).mockRejectedValue(Error('offline'))

  const runtime = await fetchPluginRuntime(ID, '1.0.0', true)
  expect(runtime).toMatchObject({ version: '1.0.0', source: '// cached source' })
  expect(apiBinary).not.toHaveBeenCalled()
})

it('没有资源包的云端脚本只返回新源码，不覆盖本机已有资源包', async () => {
  vi.mocked(readPluginPackageRecord).mockResolvedValue(null)
  vi.mocked(api).mockResolvedValue({
    id: 'p-source',
    version: '3.0.0',
    liveVersion: '3.0.0',
    source: '// source only 3.0.0',
    hasPackage: false,
    openSource: true,
  })

  const runtime = await fetchPluginRuntime('p-source', '1.0.0', true)
  expect(runtime).toMatchObject({ version: '3.0.0', source: '// source only 3.0.0', size: 0 })
  expect(apiBinary).not.toHaveBeenCalled()
  expect(savePluginPackage).not.toHaveBeenCalled()
})

it('本机插件标识只读本地缓存，不请求云端', async () => {
  vi.mocked(readPluginPackageRecord).mockResolvedValue(cachedRecord('1.0.0', '// local') as never)
  const runtime = await fetchPluginRuntime('local-abc', '1.0.0', true)
  expect(runtime.source).toBe('// local')
  expect(api).not.toHaveBeenCalled()
  expect(apiBinary).not.toHaveBeenCalled()
})
