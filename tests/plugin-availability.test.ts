import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
  vi.useRealTimers()
})

it.each([200, 404, 410, 503])('仅明确的410可确认删除（HTTP %s），HEAD不下载包且短时合并确认', async (status) => {
  const fetcher = vi.fn(async () => new Response(null, { status }))
  vi.stubGlobal('fetch', fetcher)
  const { isCloudPluginDeleted } = await import('../src/plugin-availability')
  const values = await Promise.all([isCloudPluginDeleted('p-demo'), isCloudPluginDeleted('p-demo')])
  expect(values).toEqual([status === 410, status === 410])
  expect(fetcher).toHaveBeenCalledOnce()
  expect(fetcher.mock.calls[0]).toEqual([
    'https://api.ycwlsoft.com/xtab/plugin/runtime?id=p-demo',
    expect.objectContaining({ method: 'HEAD', credentials: 'omit', cache: 'no-store', redirect: 'error' }),
  ])
  expect(await isCloudPluginDeleted('local-demo')).toBe(false)
  expect(fetcher).toHaveBeenCalledOnce()
})

it('网络失败不误删，短时退避后能重新确认', async () => {
  vi.useFakeTimers()
  const fetcher = vi
    .fn()
    .mockRejectedValueOnce(Error('offline'))
    .mockResolvedValue(new Response(null, { status: 410 }))
  vi.stubGlobal('fetch', fetcher)
  const { isCloudPluginDeleted } = await import('../src/plugin-availability')
  expect(await isCloudPluginDeleted('p-demo')).toBe(false)
  expect(await isCloudPluginDeleted('p-demo')).toBe(false)
  expect(fetcher).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(30001)
  expect(await isCloudPluginDeleted('p-demo')).toBe(true)
  expect(fetcher).toHaveBeenCalledTimes(2)
})
