import { beforeEach, expect, it, vi } from 'vitest'
// @ts-expect-error 打包工具是原生 Node ESM。
import { buildZip } from '../tools/build-browser-packages.mjs'
import { api, apiBinary } from '../src/auth'
import { readStore } from '../src/storage'
import { readPluginPackageRecord, savePluginPackage } from '../native/plugin-package-store.js'
import { fetchPluginRuntime, invalidatePluginRuntime } from '../src/plugin-package-service'

vi.mock('../src/auth', () => ({ api: vi.fn(), apiBinary: vi.fn(), apiForm: vi.fn() }))
vi.mock('../src/storage', () => ({ readStore: vi.fn() }))
vi.mock('../native/plugin-package-store.js', () => ({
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
