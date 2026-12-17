import { expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import catalog from '../src/media-assets.json'
import {
  createClientInit,
  createManifestManager,
  INIT_WINDOW,
  normalizeInitComponents,
  validateMediaManifest,
  type InitState,
  type ManifestState,
} from '../src/media-manifest'

/** 和发布工具保持相同规范字段顺序，为实际变动的素材计算清单版本。 */
function newer() {
  const next = structuredClone(catalog)
  const asset = next.assets[0]!,
    before = asset.sha256
  asset.sha256 = 'a'.repeat(64)
  asset.url = asset.url.replace(before, asset.sha256)
  next.version = createHash('sha256').update(JSON.stringify(next.assets)).digest('hex')
  return next
}
const nextVersion = newer().version

/** 两个管理器共享落盘状态与锁，模拟多个标签及后台重启，而非复用单例内存。 */
function fixture() {
  let state: ManifestState | undefined
  let now = 100000
  let queue = Promise.resolve<unknown>(undefined)
  const next = newer()
  const deps = {
    read: vi.fn(async () => structuredClone(state)),
    write: vi.fn(async (next: ManifestState) => {
      state = structuredClone(next)
    }),
    fetch: vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify(next), { headers: { 'Content-Type': 'application/json', ETag: '"v1"' } }),
    ),
    now: () => now,
    lock: <T>(_key: string, operation: () => Promise<T>): Promise<T> => {
      const result = queue.then(operation)
      queue = result.catch(() => undefined)
      return result
    },
    changed: vi.fn(),
  }
  return {
    deps,
    advance: (ms: number) => {
      now += ms
    },
    manager: () => createManifestManager(deps),
    state: () => state,
  }
}

it('没有通知或同版本时，跨年恢复与获取素材都不请求清单', async () => {
  const f = fixture(),
    manager = f.manager()
  await manager.restore()
  f.advance(365 * 86400000)
  await manager.get(catalog.assets[0]!.path)
  await manager.notify('')
  await manager.notify(catalog.version)
  expect(f.deps.fetch).not.toHaveBeenCalled()
})

it('多个标签收到同一新版通知只取一次清单，其他页恢复后不重复请求', async () => {
  const f = fixture(),
    version = nextVersion
  await Promise.all([f.manager().notify(version), f.manager().notify(version), f.manager().notify(version)])
  expect(f.deps.fetch).toHaveBeenCalledTimes(1)
  await f.manager().notify(version)
  expect(f.deps.fetch).toHaveBeenCalledTimes(1)
  expect(String(f.deps.fetch.mock.calls[0]?.[0])).toBe(catalog.base + 'manifest-' + version + '.json')
})

it('通知后新版摘要存盘，现有页面读取其他标签写入的索引', async () => {
  const f = fixture(),
    oldPage = f.manager()
  await oldPage.restore()
  const next = structuredClone(catalog)
  next.version = nextVersion
  const asset = next.assets[0]!,
    before = asset.sha256
  asset.sha256 = 'b'.repeat(64)
  asset.url = asset.url.replace(before, asset.sha256)
  next.version = createHash('sha256').update(JSON.stringify(next.assets)).digest('hex')
  f.deps.fetch.mockResolvedValueOnce(new Response(JSON.stringify(next), { headers: { 'Content-Type': 'application/json' } }))
  await f.manager().notify(next.version)
  await oldPage.reload()
  expect((await oldPage.get(asset.path))?.sha256).toBe(asset.sha256)
  expect(oldPage.version()).toBe(next.version)
})

it('错误索引保留旧版本；相同通知的失败退避跨标签生效', async () => {
  const f = fixture()
  await f.manager().notify(nextVersion)
  f.deps.fetch.mockResolvedValueOnce(new Response('<html>bad</html>', { headers: { 'Content-Type': 'text/html' } }))
  expect(await f.manager().notify('b'.repeat(64))).toBe(false)
  await f.manager().notify('b'.repeat(64))
  expect(f.deps.fetch).toHaveBeenCalledTimes(2)
  expect(f.state()?.manifest?.version).toBe(nextVersion)
})

it('通知版本与下载内容不一致不能提交', async () => {
  const f = fixture()
  expect(await f.manager().notify('b'.repeat(64))).toBe(false)
  expect(f.state()?.manifest).toBeUndefined()
})

it('拒绝跨源、执行资源、路径穿越、伪造类型、重复项与超限文件', () => {
  for (const mutate of [
    (next: typeof catalog) => {
      next.base = 'https://evil.test/'
    },
    (next: typeof catalog) => {
      next.assets[0]!.path = '/media/app.js'
    },
    (next: typeof catalog) => {
      next.assets[0]!.url = '../app.svg'
    },
    (next: typeof catalog) => {
      next.assets[0]!.type = 'text/html'
    },
    (next: typeof catalog) => {
      next.assets.push(next.assets[0]!)
    },
    (next: typeof catalog) => {
      next.assets[0]!.size = 100000000
    },
  ]) {
    const next = structuredClone(catalog)
    mutate(next)
    expect(() => validateMediaManifest(next)).toThrow()
  }
  expect(validateMediaManifest(catalog).assets).toHaveLength(212)
})

it('无法写入检查窗口时不自动请求，避免存储故障造成每页重试', async () => {
  const f = fixture()
  f.deps.write.mockRejectedValue(Error('quota'))
  expect(await f.manager().notify(nextVersion)).toBe(false)
  expect(f.deps.fetch).not.toHaveBeenCalled()
})

/** init 仅由正常页面初始化调用，独立实例共享持久窗口与锁。 */
it('连续开页只请求一次init；过窗口后正常初始化才再请求', async () => {
  const f = fixture()
  let state: InitState | undefined
  const request = vi.fn(async () => ({ mediaVersion: catalog.version }))
  const notify = vi.fn(async () => {})
  const deps = {
    ...f.deps,
    read: async () => state,
    write: async (value: InitState) => {
      state = value
    },
    request,
    notify,
  }
  await Promise.all([createClientInit(deps)(), createClientInit(deps)(), createClientInit(deps)()])
  expect(request).toHaveBeenCalledTimes(1)
  f.advance(INIT_WINDOW)
  expect(request).toHaveBeenCalledTimes(1)
  await createClientInit(deps)()
  expect(request).toHaveBeenCalledTimes(2)
})

it('init空版本/失败不触发资源检查；失败也防止连续开页请求风暴', async () => {
  const f = fixture()
  let state: InitState | undefined
  const request = vi.fn(async () => ({ mediaVersion: '' }))
  const notify = vi.fn(async () => {})
  const deps = {
    ...f.deps,
    read: async () => state,
    write: async (value: InitState) => {
      state = value
    },
    request,
    notify,
  }
  await createClientInit(deps)()
  await createClientInit(deps)()
  expect(request).toHaveBeenCalledTimes(1)
  expect(notify).not.toHaveBeenCalled()
  f.advance(INIT_WINDOW)
  request.mockRejectedValue(Error('offline'))
  await createClientInit(deps)()
  await createClientInit(deps)()
  expect(request).toHaveBeenCalledTimes(2)
  expect(notify).not.toHaveBeenCalled()
})

it('不保存或广播已移除的独立壁纸版本', async () => {
  const f = fixture()
  let state: InitState | undefined
  const notify = vi.fn(async () => {})
  const wallpaperVersion = 'c'.repeat(64)
  const request = vi.fn(async () => ({ mediaVersion: '', wallpaperVersion }))
  const deps = {
    ...f.deps,
    read: async () => state,
    write: async (value: InitState) => {
      state = value
    },
    request,
    notify,
  }
  await createClientInit(deps)()
  await createClientInit(deps)()
  expect(request).toHaveBeenCalledTimes(1)
  expect(notify).not.toHaveBeenCalled()
  expect(state).not.toHaveProperty('wallpaperVersion')
  expect(f.deps.fetch).not.toHaveBeenCalled()
})

it('版本字段相同但内容被改动的清单不得落盘或恢复', async () => {
  const f = fixture(),
    altered = newer()
  altered.assets[0]!.size++
  f.deps.fetch.mockResolvedValueOnce(new Response(JSON.stringify(altered), { headers: { 'Content-Type': 'application/json' } }))
  expect(await f.manager().notify(altered.version)).toBe(false)
  expect(f.state()?.manifest).toBeUndefined()
  await f.deps.write({ manifest: altered })
  const restarted = f.manager()
  await restarted.restore()
  expect(restarted.version()).toBe(catalog.version)
})

it('init 组件清单丢弃非法条目并保留可用版本与摘要', () => {
  expect(
    normalizeInitComponents([
      { id: 'p-a', version: '1.2.0', sha256: 'a'.repeat(64), hasPackage: true, openSource: false },
      { id: 'bad id', version: '1.0.0', sha256: '' },
      { id: 'p-b', version: 'x', sha256: '' },
      { id: 'p-c', version: '1.0.0', sha256: 'not-a-hash' },
      { id: 'p-c', version: '2.0.0', sha256: '' },
      { id: 'p-d', version: '', sha256: '' },
    ]),
  ).toEqual([
    { id: 'p-a', version: '1.2.0', sha256: 'a'.repeat(64), hasPackage: true, openSource: false },
    { id: 'p-c', version: '2.0.0', sha256: '', hasPackage: false, openSource: true },
    { id: 'p-d', version: '', sha256: '', hasPackage: false, openSource: true },
  ])
  expect(normalizeInitComponents('bad')).toBeUndefined()
})

it('公开组件超过两千项时仍保留完整版本清单', () => {
  const components = Array.from({ length: 2001 }, (_, i) => ({
    id: 'p-' + i,
    version: '1.0.0',
    sha256: 'a'.repeat(64),
    hasPackage: false,
    openSource: true,
  }))
  expect(normalizeInitComponents(components)).toEqual(components)
})
