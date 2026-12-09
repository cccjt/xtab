import { afterEach, expect, it, vi } from 'vitest'
import { scriptNetwork, disposeScriptNetwork } from '../src/script-network'

afterEach(() => {
  disposeScriptNetwork()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
// 显式模拟 fetch 的参数签名，确保类型检查也能验证实际请求选项。
it('直连 HTTP 并保留鉴权头、正文与二进制响应', async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValue(new Response(new Uint8Array([0, 255, 1]), { status: 201, headers: { 'content-type': 'application/octet-stream' } }))
  vi.stubGlobal('fetch', fetch)
  const result = await scriptNetwork({
    requestKey: 'a',
    url: 'http://127.0.0.1/api',
    options: { method: 'POST', headers: { Authorization: 'Bearer own' }, body: [1, 2, 3] },
  })
  expect(fetch).toHaveBeenCalledOnce()
  expect(fetch.mock.calls[0]![0]).toBe('http://127.0.0.1/api')
  expect(fetch.mock.calls[0]![1]).toMatchObject({
    method: 'POST',
    headers: { Authorization: 'Bearer own' },
    body: new Uint8Array([1, 2, 3]),
  })
  expect(result).toMatchObject({ body: [0, 255, 1], status: 201 })
})

it('超时覆盖正文读取，主动取消不等待 Fetch 自行结束', async () => {
  vi.useFakeTimers()
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ status: 200, ok: true, headers: new Headers(), arrayBuffer: () => new Promise(() => {}) })),
  )
  const pending = scriptNetwork({ requestKey: 'a', url: 'https://x.test', options: { timeout: 100 } })
  const check = expect(pending).rejects.toMatchObject({ name: 'TimeoutError' })
  await vi.advanceTimersByTimeAsync(100)
  await check
  const aborted = scriptNetwork({ requestKey: 'b', url: 'https://x.test' })
  const checkAbort = expect(aborted).rejects.toMatchObject({ name: 'AbortError' })
  await scriptNetwork({ action: 'abort', requestKey: 'b' })
  await checkAbort
})

it('超过单次计时器上限的超时按总时长等待，不提前拒绝', async () => {
  vi.useFakeTimers()
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise(() => {})),
  )
  const maximum = 2147483647
  const pending = scriptNetwork({ requestKey: 'long', url: 'https://x.test', options: { timeout: maximum + 200 } })
  let finished = false
  void pending.then(
    () => {
      finished = true
    },
    () => {
      finished = true
    },
  )
  const check = expect(pending).rejects.toMatchObject({ name: 'TimeoutError' })
  await vi.advanceTimersByTimeAsync(maximum)
  expect(finished).toBe(false)
  await vi.advanceTimersByTimeAsync(199)
  expect(finished).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  await check
})

it('销毁取消全部请求，旧请求的 finally 不移除新运行的同名请求', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(() => new Promise(() => {}))
  vi.stubGlobal('fetch', fetch)
  const old = scriptNetwork({ requestKey: 'same', url: 'https://x.test' })
  const oldCheck = expect(old).rejects.toMatchObject({ name: 'AbortError' })
  disposeScriptNetwork()
  const current = scriptNetwork({ requestKey: 'same', url: 'https://x.test' })
  const currentCheck = expect(current).rejects.toMatchObject({ name: 'AbortError' })
  await oldCheck
  await scriptNetwork({ action: 'abort', requestKey: 'same' })
  expect(fetch.mock.calls[1]![1]?.signal?.aborted).toBe(true)
  await currentCheck
})

it('无凭据默认值，HTTP 错误作为响应返回，禁止执行型协议', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response('missing', { status: 404 }))
  vi.stubGlobal('fetch', fetch)
  expect(await scriptNetwork({ requestKey: 'a', url: 'https://x.test' })).toMatchObject({ ok: false })
  expect(fetch.mock.calls[0]![1]).toMatchObject({ credentials: 'omit', redirect: 'follow', mode: 'cors' })
  await expect(scriptNetwork({ requestKey: 'b', url: 'file:///secret' })).rejects.toThrow()
})
