import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { api } from '../src/auth'
vi.mock('../src/auth', () => ({ api: vi.fn(), ApiError: class extends Error {} }))
beforeEach(() => {
  vi.resetModules()
  vi.mocked(api).mockReset()
})
afterEach(() => vi.unstubAllGlobals())
const row = { id: '42', author: '摄影师', width: 4000, height: 3000, download_url: 'https://evil.example/image' }
/** 实际执行列表适配，拒绝上游注入地址并保证固定 ID 选图。 */
it('匿名获取分页，原图与缩略图使用相同 ID，并合并缓存请求', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValue(
      new Response(JSON.stringify([row]), { headers: { Link: '<https://picsum.photos/v2/list?page=3&limit=24>; rel="next"' } }),
    )
  vi.stubGlobal('fetch', fetcher)
  const { picsumList } = await import('../src/picsum')
  const [a, b] = await Promise.all([picsumList(2, 24), picsumList(2, 24)])
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(a).toEqual(b)
  expect(fetcher.mock.calls[0][0]).toBe('https://picsum.photos/v2/list?page=2&limit=24')
  expect(fetcher.mock.calls[0][1]).toMatchObject({ credentials: 'omit', redirect: 'error' })
  expect(a.data[0]).toMatchObject({
    _id: 'picsum-42',
    raw: 'https://picsum.photos/id/42/1920/1440',
    thumb: 'https://picsum.photos/id/42/480/270',
    name: '摄影师',
    type: 1,
  })
  expect(a.hasMore).toBe(true)
  await picsumList(2, 24)
  expect(fetcher).toHaveBeenCalledTimes(1)
})
it('末页停止翻页，过滤非法 ID 和无效尺寸', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(new Response(JSON.stringify([row, { ...row, id: '../bad' }, { ...row, id: '2', width: 0 }]))),
  )
  const { picsumList } = await import('../src/picsum')
  const a = await picsumList(9, 24)
  expect(a.hasMore).toBe(false)
  expect(a.data).toHaveLength(1)
})
it('直连失败回落固定后端；失败不缓存，允许重试', async () => {
  const fetcher = vi.fn().mockRejectedValue(Error('offline'))
  vi.stubGlobal('fetch', fetcher)
  vi.mocked(api).mockRejectedValueOnce(Error('failed'))
  const { picsumList } = await import('../src/picsum')
  await expect(picsumList(1, 24)).rejects.toThrow()
  vi.mocked(api).mockResolvedValue({ status: 'ok', data: [], page: 1, hasMore: false })
  expect((await picsumList(1, 24)).data).toEqual([])
  expect(fetcher).toHaveBeenCalledTimes(2)
  expect(api).toHaveBeenLastCalledWith('/app/xtab/widgets/wallpapers/picsum/list', undefined, undefined, { page: '1', size: '24' })
})
it('无效上游响应不能伪装为空图库', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}')))
  vi.mocked(api).mockResolvedValue({ status: 'unavailable', data: [] })
  const { picsumList } = await import('../src/picsum')
  await expect(picsumList(1, 24)).rejects.toThrow()
})
