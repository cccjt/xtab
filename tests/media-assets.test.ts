import { afterEach, expect, it, vi } from 'vitest'
import fs from 'node:fs'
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
