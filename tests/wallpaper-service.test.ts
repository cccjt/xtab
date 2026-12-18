import { afterEach, expect, it, vi } from 'vitest'
import { api } from '../src/auth'
import { readStore } from '../src/storage'
import { wallpaperService, uploadWallpaper } from '../src/wallpaper-service'
vi.mock('../src/auth', () => ({
  api: vi.fn(),
  ApiError: class ApiError extends Error {
    constructor(
      message: string,
      public status: number,
    ) {
      super(message)
    }
  },
}))
vi.mock('../src/storage', () => ({ readStore: vi.fn() }))
afterEach(() => vi.resetAllMocks())
const session = { token: 'secret', profile: { userId: '1' } }
it('抖音列表使用自有公开接口且限定游标与枚举，不读取用户会话', async () => {
  vi.mocked(api).mockResolvedValue({ data: [], cursor: 16, hasMore: true })
  await wallpaperService({ action: 'douyin', cursor: 16, size: 100, tag: '2', type: 'dynamic', sort: 'hot' })
  expect(api).toHaveBeenCalledWith('/xtab/widgets/wallpapers/douyin/list', undefined, undefined, {
    cursor: '16',
    size: '20',
    tag: '2',
    type: 'dynamic',
    sort: 'hot',
  })
  expect(readStore).not.toHaveBeenCalled()
  await wallpaperService({ action: 'douyin', cursor: -1, tag: 'https://evil.example', type: 'other', sort: 'other' })
  expect(api).toHaveBeenLastCalledWith('/xtab/widgets/wallpapers/douyin/list', undefined, undefined, {
    cursor: '0',
    size: '16',
    tag: '0',
    type: 'all',
    sort: 'latest',
  })
})
// 权限接口公开可读，但登录用户必须携带当前令牌才能被服务端识别。
it.each([true, false])('官方壁纸权限查询携带会话并保留服务端权限结果：admin=%s', async (admin) => {
  vi.mocked(readStore).mockResolvedValue(session)
  vi.mocked(api).mockResolvedValue({ admin })
  await expect(wallpaperService({ action: 'officialPermission' })).resolves.toEqual({ admin })
  expect(api).toHaveBeenCalledWith('/xtab/wallpapers/official/permission', session.token)
})
it('访客可匿名查询官方壁纸权限，不触发登录错误', async () => {
  vi.mocked(readStore).mockResolvedValue(null)
  vi.mocked(api).mockResolvedValue({ admin: false })
  await expect(wallpaperService({ action: 'officialPermission' })).resolves.toEqual({ admin: false })
  expect(api).toHaveBeenCalledWith('/xtab/wallpapers/official/permission', undefined)
})
it('网页版壁纸列表只走自有公开接口', async () => {
  vi.mocked(api).mockResolvedValue({ data: [], count: 0 })
  await wallpaperService({ action: 'bing', page: 2, size: 120 })
  expect(api).toHaveBeenCalledWith('/xtab/widgets/wallpapers/bing/list', undefined, undefined, { page: '2', size: '100' })
  await wallpaperService({ action: 'wallhaven', page: 1, size: 24, category: 'landscape', sort: 'toplist', seed: '123' })
  expect(api).toHaveBeenCalledWith('/xtab/widgets/wallpapers/wallhaven/list', undefined, undefined, {
    page: '1',
    size: '24',
    category: 'landscape',
    sort: 'toplist',
    seed: '123',
  })
})
/** 壁纸库菜单公开只读，访客无需登录即可获取左侧导航。 */
it('壁纸库菜单走公开接口且不读取会话', async () => {
  const menus = { libraries: [{ id: 'a', name: '官方壁纸', source: 'official', sort: 10 }] }
  vi.mocked(api).mockResolvedValue(menus)
  await expect(wallpaperService({ action: 'libraries' })).resolves.toEqual(menus)
  expect(api).toHaveBeenCalledWith('/xtab/wallpapers/libraries')
  expect(readStore).not.toHaveBeenCalled()
})
it('收藏图片地址补全自有域名并保持渐变', async () => {
  vi.mocked(readStore).mockResolvedValue(session)
  vi.mocked(api).mockResolvedValue({
    count: 2,
    data: [
      {
        _id: 'a',
        type: 1,
        raw: '/xtab/wallpapers/images/0123456789abcdef0123456789abcdef',
        thumb: '/xtab/wallpapers/images/0123456789abcdef0123456789abcdef',
      },
      { _id: 'b', type: 3, raw: 'linear-gradient(0deg,#fff 0%,#000 100%)', thumb: 'linear-gradient(0deg,#fff 0%,#000 100%)' },
    ],
  })
  const result: any = await wallpaperService({ action: 'favorites', page: 1, size: 16 })
  expect(api).toHaveBeenCalledWith('/xtab/wallpapers/favorites', 'secret', undefined, { page: '1', size: '16' })
  expect(result.data[0].raw).toBe('https://api.ycwlsoft.com/xtab/wallpapers/images/0123456789abcdef0123456789abcdef')
  expect(result.data[1].raw).toBe('linear-gradient(0deg,#fff 0%,#000 100%)')
})
it('收藏与自定义列表都要求登录并拒绝未知来源', async () => {
  vi.mocked(readStore).mockResolvedValue(null)
  await expect(wallpaperService({ action: 'favorites' })).rejects.toThrow('请先登录')
  vi.mocked(readStore).mockResolvedValue(session)
  await expect(wallpaperService({ action: 'favorite', source: 'evil', raw: 'https://evil.example/x.jpg' })).rejects.toThrow('壁纸来源无效')
  vi.mocked(api).mockResolvedValue({ msg: '收藏成功' })
  await wallpaperService({
    action: 'favorite',
    source: 'wallhaven',
    name: '壁纸',
    type: 1,
    raw: 'https://w.wallhaven.cc/full/ab/wallhaven-abcd.jpg',
    thumb: 'https://th.wallhaven.cc/lg/ab/ab.jpg',
  })
  expect(api).toHaveBeenCalledWith('/xtab/wallpapers/favorites', 'secret', {
    source: 'wallhaven',
    id: '',
    name: '壁纸',
    type: 1,
    raw: 'https://w.wallhaven.cc/full/ab/wallhaven-abcd.jpg',
    thumb: 'https://th.wallhaven.cc/lg/ab/ab.jpg',
  })
})
it('自定义壁纸上传使用 multipart 且不把令牌写进表单', async () => {
  vi.mocked(readStore).mockResolvedValue(session)
  const request = vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({
        code: 200,
        data: {
          id: '0123456789abcdef0123456789abcdef',
          url: '/xtab/wallpapers/images/0123456789abcdef0123456789abcdef',
          name: '自定义壁纸',
        },
      }),
    ),
  )
  vi.stubGlobal('fetch', request)
  const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xdb])], 'wallpaper.jpg', { type: 'image/jpeg' })
  const result = await uploadWallpaper(file)
  expect(result.url).toBe('https://api.ycwlsoft.com/xtab/wallpapers/images/0123456789abcdef0123456789abcdef')
  const [url, options] = request.mock.calls[0]
  expect(url).toBe('https://api.ycwlsoft.com/xtab/wallpapers/upload')
  expect(options.headers).toEqual({
    Authorization: 'Bearer secret',
    'X-XTab-Client': 'web',
    'X-XTab-Version': expect.stringMatching(/^\d+\.\d+\.\d+$/),
  })
  expect(options.body).toBeInstanceOf(FormData)
})
/** 摄影图库收藏沿用现有账号鉴权，不向第三方发送令牌。 */
it('Picsum 收藏发送到自有后端', async () => {
  vi.mocked(readStore).mockResolvedValue(session)
  vi.mocked(api).mockResolvedValue({ msg: '收藏成功' })
  await wallpaperService({ action: 'favorite', source: 'picsum', raw: 'https://picsum.photos/id/42/4000/3000', name: '作者' })
  expect(api).toHaveBeenCalledWith(
    '/xtab/wallpapers/favorites',
    'secret',
    expect.objectContaining({ source: 'picsum', raw: 'https://picsum.photos/id/42/4000/3000' }),
  )
})
/** 桌面保存的官方壁纸只有十分钟签名，渲染前按 ID 续期；地址补全自有域名。 */
it('官方壁纸续期携带匿名票据并补全域名', async () => {
  const id = '0123456789abcdef0123456789abcdef'
  vi.mocked(api).mockImplementation(async (path: string) =>
    path.endsWith('/ticket')
      ? { ticket: 'ticket-value', expires: Math.floor(Date.now() / 1000) + 1800 }
      : {
          url: `/xtab/wallpapers/official/media/${id}?e=99&f=fp&s=sig`,
          thumb: `/xtab/wallpapers/official/cover/${id}?e=99&f=fp&s=sig`,
        },
  )
  const result: any = await wallpaperService({ action: 'officialResolve', id })
  expect(api).toHaveBeenCalledWith(
    '/xtab/wallpapers/official/resolve',
    undefined,
    undefined,
    { id },
    { headers: { 'X-Xtab-Ticket': 'ticket-value' } },
  )
  expect(result.url).toBe(`https://api.ycwlsoft.com/xtab/wallpapers/official/media/${id}?e=99&f=fp&s=sig`)
  expect(result.thumb).toBe(`https://api.ycwlsoft.com/xtab/wallpapers/official/cover/${id}?e=99&f=fp&s=sig`)
  await expect(wallpaperService({ action: 'officialResolve', id: '../../etc/passwd' })).rejects.toThrow('壁纸标识无效')
})

it('轮换只请求后端策略，忽略客户端分类并保留后端媒体类型', async () => {
  vi.mocked(api).mockImplementation(async (path: string) =>
    path.endsWith('/ticket')
      ? { ticket: 'ticket-value', expires: Math.floor(Date.now() / 1000) + 1800 }
      : { data: '/xtab/wallpapers/official/media/example?s=signed', thumb: '', type: 2, source: 'official', name: '动态壁纸' },
  )
  const result = await wallpaperService({ action: 'random', category: 'bing', source: 'douyin' })
  expect(api).toHaveBeenCalledWith('/xtab/wallpapers/random', undefined, undefined, {}, { headers: { 'X-Xtab-Ticket': 'ticket-value' } })
  expect(result).toEqual({
    data: 'https://api.ycwlsoft.com/xtab/wallpapers/official/media/example?s=signed',
    thumb: '',
    type: 2,
    source: 'official',
    name: '动态壁纸',
  })
  expect(readStore).not.toHaveBeenCalled()
})
