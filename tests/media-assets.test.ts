import { afterEach, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import catalog from '../src/media-assets.json'
import { createMediaResolver } from '../src/media-assets'

afterEach(() => vi.useRealTimers())
const item = catalog.assets.find((asset) => asset.path === '/media/catalog/002.svg')!
const bytes = fs.readFileSync('public' + item.path)

/** 用真实发布素材和可跨实例共享的存储，验证校验与离线重启语义。 */
function fixture(options: Record<string, unknown> = {}) {
  const saved = new Map<string, Blob>()
  const deps = {
    extension: () => true,
    read: vi.fn(async (key: string) => saved.get(key)),
    write: vi.fn(async (key: string, value: Blob) => {
      saved.set(key, value)
    }),
    fetch: vi.fn<typeof fetch>(async () => new Response(bytes, { headers: { 'content-type': item.type } })),
    objectUrl: vi.fn(() => 'blob:verified'),
    ...options,
  }
  return { saved, deps, resolve: createMediaResolver(deps) }
}

it('只解析精确清单的本地路径，外链、默认素材及网页版保持原样', async () => {
  const { resolve, deps } = fixture()
  for (const value of [
    'https://elsewhere.test' + item.path,
    '/media/catalog/001.png',
    'data:image/png,a',
    'blob:any',
    '/media/catalog/missing.svg',
  ]) {
    expect(await resolve(value)).toBe(value)
  }
  expect(deps.fetch).not.toHaveBeenCalled()
  expect(await createMediaResolver({ ...deps, extension: () => false })(item.path)).toBe(item.path)
})

it('合并同页请求并校验后持久化；新页面实例断网时从缓存恢复', async () => {
  const { resolve, deps } = fixture()
  expect(await Promise.all([resolve(item.path), resolve('/xtab/catalog/002.svg?v=1')])).toEqual(['blob:verified', 'blob:verified'])
  expect(deps.fetch).toHaveBeenCalledTimes(1)
  expect(deps.fetch.mock.calls[0]![0]).toBe(catalog.base + item.url)
  expect(deps.write).toHaveBeenCalledTimes(1)
  deps.fetch.mockRejectedValue(new Error('offline'))
  expect(await createMediaResolver(deps)(item.path)).toBe('blob:verified')
  expect(deps.fetch).toHaveBeenCalledTimes(1)
})

it('壁纸只读模式缺失时返回空，已有旧版时直接显示且不启动新版下载', async () => {
  const f = fixture()
  expect(await f.resolve(item.path, true)).toBe('')
  expect(f.deps.fetch).not.toHaveBeenCalled()
  await f.resolve(item.path)
  f.deps.fetch.mockClear()
  const next = createMediaResolver({ ...f.deps, asset: async () => ({ ...item, sha256: 'f'.repeat(64) }) })
  expect(await next(item.path, true)).toBe('blob:verified')
  expect(f.deps.fetch).not.toHaveBeenCalled()
})

it('错误内容、HTML、错误状态均不入库，也不退回未校验的远程URL', async () => {
  for (const response of [
    new Response('bad'),
    new Response(bytes, { headers: { 'content-type': 'text/html' } }),
    new Response('', { status: 404 }),
  ]) {
    const { resolve, deps } = fixture({ fetch: vi.fn(async () => response) })
    expect(await resolve(item.path)).toBe('')
    expect(deps.write).not.toHaveBeenCalled()
    expect(deps.objectUrl).not.toHaveBeenCalled()
  }
})

it('坏缓存重新下载；存储配额不足仍可显示已校验资源', async () => {
  const { resolve, saved, deps } = fixture({
    write: vi.fn(async () => {
      throw Error('quota')
    }),
  })
  saved.set(item.sha256, new Blob(['corrupt']))
  expect(await resolve(item.path)).toBe('blob:verified')
  expect(deps.fetch).toHaveBeenCalledTimes(1)
})

it('下载超时有界失败，不会永远等待', async () => {
  vi.useFakeTimers()
  const { resolve } = fixture({ fetch: vi.fn(() => new Promise(() => {})) })
  const result = resolve(item.path)
  await vi.advanceTimersByTimeAsync(15_000)
  expect(await result).toBe('')
})

it('不同资源最多4个同时下载', async () => {
  let active = 0,
    maximum = 0
  const { resolve } = fixture({
    fetch: vi.fn(async () => {
      active++
      maximum = Math.max(maximum, active)
      await new Promise((done) => setTimeout(done, 5))
      active--
      return new Response('', { status: 404 })
    }),
  })
  await Promise.all(catalog.assets.slice(0, 15).map((asset) => resolve(asset.path)))
  expect(maximum).toBe(4)
})

it('已缓存图标绕过下载队列和跨页下载锁，同页缓存读取也合并', async () => {
  const blocked: (() => void)[] = []
  const lock = vi.fn(async <T>(_key: string, action: () => Promise<T>) => {
    await new Promise<void>((resolve) => blocked.push(resolve))
    return action()
  })
  const { resolve, saved, deps } = fixture({ lock })
  const cold = catalog.assets
    .filter((asset) => asset.sha256 !== item.sha256)
    .slice(0, 4)
    .map((asset) => resolve(asset.path))
  await vi.waitFor(() => expect(blocked).toHaveLength(4))
  saved.set(item.sha256, new Blob([bytes], { type: item.type }))
  let result: string[] | undefined
  void Promise.all([resolve(item.path), resolve(item.path)]).then((value) => {
    result = value
  })
  try {
    await vi.waitFor(() => expect(result).toEqual(['blob:verified', 'blob:verified']), { timeout: 300 })
    expect(lock).toHaveBeenCalledTimes(4)
    expect(deps.read.mock.calls.filter(([key]) => key === item.sha256)).toHaveLength(1)
  } finally {
    for (const release of blocked) release()
    await Promise.all(cold)
  }
})

it('两个独立标签在共享锁中重查缓存，首次相同素材只下载一次', async () => {
  let queue = Promise.resolve<unknown>(undefined)
  const lock = <T>(_key: string, operation: () => Promise<T>): Promise<T> => {
    const next = queue.then(operation)
    queue = next.catch(() => undefined)
    return next
  }
  const { deps } = fixture({ lock })
  expect(await Promise.all([createMediaResolver(deps)(item.path), createMediaResolver(deps)(item.path)])).toEqual([
    'blob:verified',
    'blob:verified',
  ])
  expect(deps.fetch).toHaveBeenCalledTimes(1)
})

it('云端有新版时立即显示旧缓存，新版完整校验落盘后才切换', async () => {
  const nextBytes = Buffer.concat([bytes, Buffer.from('\n')])
  const nextHash = createHash('sha256').update(nextBytes).digest('hex')
  const next = { ...item, size: nextBytes.length, sha256: nextHash, url: item.url.replace(item.sha256, nextHash) }
  let deliver: ((value: Response) => void) | undefined
  const published = vi.fn(async () => {})
  const changed = vi.fn()
  const { resolve, saved } = fixture({
    asset: async () => next,
    current: async () => item,
    publish: published,
    changed,
    objectUrl: (blob: Blob) => 'blob:' + blob.size,
    fetch: vi.fn(
      () =>
        new Promise<Response>((done) => {
          deliver = done
        }),
    ),
  })
  saved.set(item.sha256, new Blob([bytes], { type: item.type }))
  expect(await resolve(item.path)).toBe('blob:' + bytes.length)
  await vi.waitFor(() => expect(deliver).toBeTypeOf('function'))
  deliver!(new Response(nextBytes, { headers: { 'Content-Type': item.type } }))
  await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1))
  expect(published).toHaveBeenCalledWith(next)
  expect(saved.get(nextHash)?.size).toBe(nextBytes.length)
  expect(await resolve(item.path)).toBe('blob:' + nextBytes.length)
})

it('失败退避持久共享；新版错误不覆盖旧缓存', async () => {
  const retries = new Map<string, { at: number; failures: number }>()
  const nextHash = 'f'.repeat(64)
  const next = { ...item, sha256: nextHash, url: item.url.replace(item.sha256, nextHash) }
  const fail = vi.fn(async (key: string, retry: { at: number; failures: number }) => {
    retries.set(key, retry)
  })
  const { deps, saved } = fixture({
    asset: async () => next,
    current: async () => item,
    retry: async (key: string) => retries.get(key),
    fail,
    fetch: vi.fn(async () => new Response('bad', { status: 503 })),
  })
  saved.set(item.sha256, new Blob([bytes], { type: item.type }))
  expect(await createMediaResolver(deps)(item.path)).toBe('blob:verified')
  await vi.waitFor(() => expect(fail).toHaveBeenCalledOnce())
  expect(await createMediaResolver(deps)(item.path)).toBe('blob:verified')
  await Promise.resolve()
  expect(deps.fetch).toHaveBeenCalledTimes(1)
  expect(saved.has(nextHash)).toBe(false)
})
