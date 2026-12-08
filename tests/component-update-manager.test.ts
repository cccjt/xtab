import { describe, it, expect, vi, afterEach } from 'vitest'
import { createUpdateManager } from '../src/component-updates/manager'
import { createUpdateStore } from '../src/component-updates/store'
import { memoryTransactions } from './helpers/component-update-store'
import { index, release, signingFixture } from './helpers/component-update-fixture'
import type { UpdateState } from '../src/component-updates/types'

const installed = [{ id: 'weather', version: '1.0.0' }]
/** 外部网络与时钟可控，签名验证和事务状态仍运行真实实现。 */
async function setup(initial: Partial<UpdateState> = {}) {
  const signer = await signingFixture()
  let now = 1000000
  let online = true
  const store = createUpdateStore(memoryTransactions(initial), () => now)
  const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify(await signer.sign(index())), { headers: { ETag: '"v1"' } }))
  const options = {
    store,
    keys: [signer.key],
    url: 'https://xtab.ycwlsoft.com/component-updates/v1/stable/index.json',
    hostSdk: 1,
    fetch: fetcher,
    now: () => now,
    random: () => 0.5,
    online: () => online,
  }
  return {
    signer,
    store,
    fetcher,
    options,
    manager: createUpdateManager(options),
    advance: (ms: number) => {
      now += ms
    },
    offline: () => {
      online = false
    },
  }
}
afterEach(() => vi.useRealTimers())
describe('统一检查管理器', () => {
  it('33 组件与 10 个并发调用只发一个固定 GET', async () => {
    const s = await setup()
    const many = Array.from({ length: 33 }, (_, i) => ({ id: i ? 'c' + i : 'weather', version: '1.0.0' }))
    const results = await Promise.all(Array.from({ length: 10 }, () => s.manager.checkUpdates('manual', many)))
    expect(results.every((x) => x.status === 'available')).toBe(true)
    expect(s.fetcher).toHaveBeenCalledTimes(1)
    expect(s.fetcher.mock.calls[0][0]).toBe(s.options.url)
    expect(s.fetcher.mock.calls[0][1]).toMatchObject({ method: 'GET', credentials: 'omit', redirect: 'error' })
    expect(await s.store.readUpdateState()).toMatchObject({ etag: '"v1"', lastSuccess: 1000000, nextCheckAt: 22600000, failureCount: 0 })
  })
  it('不同管理器通过租约合并，不靠单对象 Promise 掩盖竞争', async () => {
    const s = await setup()
    const other = createUpdateManager(s.options)
    await Promise.all([s.manager.checkUpdates('manual', installed), other.checkUpdates('manual', installed)])
    expect(s.fetcher).toHaveBeenCalledTimes(1)
  })
  it('304 使用有效本地清单并携带 ETag', async () => {
    const s = await setup()
    await s.manager.checkUpdates('manual', installed)
    s.advance(60000)
    s.fetcher.mockResolvedValueOnce(new Response(null, { status: 304 }))
    expect((await s.manager.checkUpdates('manual', installed)).status).toBe('available')
    expect(new Headers(s.fetcher.mock.calls[1][1]?.headers).get('If-None-Match')).toBe('"v1"')
    expect(s.fetcher).toHaveBeenCalledTimes(2)
  })
  it('无本地清单的 304 只允许一次无条件恢复，恢复失败则退避', async () => {
    const s = await setup({ etag: 'orphan' })
    s.fetcher.mockResolvedValue(new Response(null, { status: 304 }))
    expect((await s.manager.checkUpdates('manual', installed)).status).toBe('unavailable')
    expect(s.fetcher).toHaveBeenCalledTimes(2)
    expect(new Headers(s.fetcher.mock.calls[1][1]?.headers).has('If-None-Match')).toBe(false)
    expect(await s.store.readUpdateState()).toMatchObject({ failureCount: 1, nextCheckAt: 1300000 })
  })
  it('明确离线和无安装登记均不产生请求', async () => {
    const s = await setup()
    expect((await s.manager.checkUpdates('automatic', [])).status).toBe('current')
    s.offline()
    expect((await s.manager.checkUpdates('manual', installed)).status).toBe('offline')
    expect(s.fetcher).not.toHaveBeenCalled()
  })
  it.each([401, 500])('HTTP %s 保留最后成功清单/ETag', async (status) => {
    const s = await setup()
    await s.manager.checkUpdates('manual', installed)
    s.advance(60000)
    s.fetcher.mockResolvedValue(new Response(null, { status }))
    const result = await s.manager.checkUpdates('manual', installed)
    expect(result.status).toBe('unavailable')
    expect(result.candidates).toHaveLength(1)
    expect((await s.store.readUpdateState()).etag).toBe('"v1"')
  })
  it.each([
    [429, '3600'],
    [503, 'Thu, 01 Jan 1970 01:16:40 GMT'],
  ])('HTTP %s 遵守 Retry-After %s', async (status, header) => {
    const s = await setup()
    s.fetcher.mockResolvedValue(new Response(null, { status: Number(status), headers: { 'Retry-After': String(header) } }))
    await s.manager.checkUpdates('manual', installed)
    s.advance(60000)
    expect((await s.manager.checkUpdates('manual', installed)).status).toBe('deferred')
    expect(s.fetcher).toHaveBeenCalledTimes(1)
    expect((await s.store.readUpdateState()).nextCheckAt).toBe(4600000)
  })
  it('坏签名和超大流式响应不替换有效清单', async () => {
    const s = await setup()
    await s.manager.checkUpdates('manual', installed)
    s.advance(60000)
    s.fetcher.mockResolvedValueOnce(
      new Response(JSON.stringify({ ...(await s.signer.sign(index([], 2))), signature: 'bad' }), { headers: { ETag: '"bad"' } }),
    )
    expect((await s.manager.checkUpdates('manual', installed)).status).toBe('unavailable')
    s.advance(300000)
    s.fetcher.mockResolvedValueOnce(new Response('x'.repeat(262145)))
    expect((await s.manager.checkUpdates('manual', installed)).status).toBe('unavailable')
    expect(await s.store.readUpdateState()).toMatchObject({ etag: '"v1"', index: { revision: 1 } })
  })
  it('持久化提交失败不接受新 ETag，并保留前置退避保护', async () => {
    const s = await setup()
    await s.manager.checkUpdates('manual', installed)
    s.advance(60000)
    const original = s.store.commitUpdateResult
    vi.spyOn(s.store, 'commitUpdateResult').mockImplementation(async (owner, revision, patch) => {
      if (patch.envelope) throw new Error('quota')
      return original(owner, revision, patch)
    })
    s.fetcher.mockResolvedValueOnce(
      new Response(JSON.stringify(await s.signer.sign(index([release('weather', '3.0.0')], 2))), { headers: { ETag: '"v2"' } }),
    )
    expect((await s.manager.checkUpdates('manual', installed)).status).toBe('unavailable')
    expect(await s.store.readUpdateState()).toMatchObject({ etag: '"v1"', index: { revision: 1 }, failureCount: 1 })
  })
  it('20 秒超时终止假在线请求，不留下进行中的 Promise', async () => {
    const s = await setup()
    vi.useFakeTimers()
    s.fetcher.mockImplementation(
      (_url, options) => new Promise((_, reject) => options?.signal?.addEventListener('abort', () => reject(new Error('aborted')))),
    )
    const pending = s.manager.checkUpdates('manual', installed)
    await vi.advanceTimersByTimeAsync(20000)
    expect((await pending).status).toBe('unavailable')
    expect((await s.store.readUpdateState()).lease).toBeUndefined()
  })
  it('没有生产信任根时禁用，不访问任何猜测地址', async () => {
    const s = await setup()
    const manager = createUpdateManager({ ...s.options, keys: [] })
    expect((await manager.checkUpdates('manual', installed)).status).toBe('disabled')
    expect(s.fetcher).not.toHaveBeenCalled()
  })
})
