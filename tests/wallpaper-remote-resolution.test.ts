import { afterEach, expect, it, vi } from 'vitest'
import { hasCachedRemoteMedia, resolveRemoteMedia, resolvedRemoteMediaMime, rememberOfficialMediaAlias } from '../src/remote-media-cache'
import { resolvePickerWallpaper } from '../src/desktop/wallpaper-local'
import { officialPreviewId, resolveWallpaperPreview } from '../src/desktop/wallpaper-preview'

vi.mock('../src/remote-media-cache', () => ({
  hasCachedRemoteMedia: vi.fn(),
  resolveRemoteMedia: vi.fn(),
  resolvedRemoteMediaMime: vi.fn(async () => ''),
  rememberOfficialMediaAlias: vi.fn(async () => {}),
}))
afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})
const official = 'https://api.ycwlsoft.com/xtab/wallpapers/official/media/' + 'a'.repeat(32)

it('刷新使用配置地址，缺少缓存、签名过期或下载403都不单独请求resolve', async () => {
  browser()
  vi.mocked(hasCachedRemoteMedia).mockResolvedValue(false)
  vi.mocked(resolveRemoteMedia).mockResolvedValue('blob:configured')
  const request = vi.fn().mockResolvedValue({ url: official + '?e=9999999999' })
  const wall = Object.freeze({ src: official + '?e=1', type: 1 })
  await resolveWallpaperPreview(wall, false, request, 'account:1')
  expect(resolveRemoteMedia).toHaveBeenCalledWith(wall.src, 'account:1')
  vi.mocked(resolveRemoteMedia).mockRejectedValueOnce(Error('403'))
  await expect(resolveWallpaperPreview(wall, false, request, 'account:1')).rejects.toThrow('403')
  expect(request).not.toHaveBeenCalled()
  expect(wall.src).toBe(official + '?e=1')
})

it('桌面只读模式不续签、不等待未缓存封面，主媒体直接使用本地文件', async () => {
  browser()
  vi.mocked(resolveRemoteMedia).mockImplementation(async (url, _owner, cacheOnly) => {
    if (!cacheOnly) return new Promise(() => {})
    return url.includes('/media/') ? 'blob:cached-video' : ''
  })
  vi.mocked(resolvedRemoteMediaMime).mockResolvedValue('video/mp4')
  const request = vi.fn(() => new Promise(() => {}))
  expect(
    await resolveWallpaperPreview(
      { src: official + '?e=1', thumb: official.replace('/media/', '/cover/'), type: 2 },
      false,
      request,
      'account:1',
      true,
    ),
  ).toEqual({ src: 'blob:cached-video', thumb: '', type: 2 })
  expect(request).not.toHaveBeenCalled()
  expect(hasCachedRemoteMedia).not.toHaveBeenCalled()
  expect(resolveRemoteMedia).toHaveBeenCalledTimes(2)
  expect(vi.mocked(resolveRemoteMedia).mock.calls.every((args) => args[2] === true)).toBe(true)
})

it('桌面只读缺失不能回退远程URL，预览下载行为保持可用', async () => {
  browser()
  vi.stubGlobal('location', { protocol: 'https:' })
  vi.mocked(resolveRemoteMedia).mockResolvedValue('')
  expect(await resolvePickerWallpaper({ src: 'https://example.com/uncached.jpg' }, 'guest', true)).toEqual({ src: '', thumb: '' })
})
/** 浏览器端真实解析链，替换下载边界以验证签名与账号语义。 */
function browser() {
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('location', { protocol: 'chrome-extension:' })
  vi.mocked(resolvedRemoteMediaMime).mockResolvedValue('')
}

it.each([
  [1, 'video/mp4', 2],
  [2, 'image/png', 1],
])('官方同ID替换后旧type=%s按实际%s渲染为%s，快照不改', async (savedType, mime, renderedType) => {
  browser()
  vi.mocked(hasCachedRemoteMedia).mockResolvedValue(true)
  vi.mocked(resolveRemoteMedia).mockResolvedValue('blob:actual')
  vi.mocked(resolvedRemoteMediaMime).mockResolvedValue(String(mime))
  const wall = Object.freeze({ src: official + '?v=old&e=1', thumb: '', type: savedType })
  const request = vi.fn()
  const result = await resolveWallpaperPreview(wall, false, request, 'account:1')
  expect(result.type).toBe(renderedType)
  expect(wall.type).toBe(savedType)
  expect(resolvedRemoteMediaMime).toHaveBeenCalledWith(wall.src, 'account:1')
  expect(request).not.toHaveBeenCalled()
})

it('缓存命中即使官方签名过期也不再领票，主媒体和封面不重复下载', async () => {
  browser()
  vi.mocked(hasCachedRemoteMedia).mockResolvedValue(true)
  vi.mocked(resolveRemoteMedia).mockResolvedValue('blob:cached')
  const request = vi.fn()
  expect(await resolveWallpaperPreview({ src: official + '?e=1', thumb: official + '?e=1', type: 2 }, false, request, 'account:1')).toEqual(
    { src: 'blob:cached', thumb: '', type: 2 },
  )
  expect(request).not.toHaveBeenCalled()
  expect(resolveRemoteMedia).toHaveBeenCalledExactlyOnceWith(official + '?e=1', 'account:1')
})

it('只有显式下载允许申请新地址，下载403也不重复续期', async () => {
  browser()
  vi.mocked(hasCachedRemoteMedia).mockResolvedValue(false)
  vi.mocked(resolveRemoteMedia).mockResolvedValue('blob:new')
  const request = vi.fn().mockResolvedValue({ url: official + '?e=9999999999&s=new', type: 1 })
  await resolveWallpaperPreview({ src: official + '?e=1', type: 1 }, true, request, 'account:1')
  expect(resolveRemoteMedia).toHaveBeenCalledWith(official + '?e=9999999999&s=new', 'account:1')
  expect(rememberOfficialMediaAlias).toHaveBeenCalledWith(official + '?e=1', official + '?e=9999999999&s=new', 'account:1')
  vi.mocked(resolveRemoteMedia).mockRejectedValueOnce(Error('403'))
  await expect(resolveWallpaperPreview({ src: official + '?e=9999999999&s=old', type: 1 }, true, request, 'account:1')).rejects.toThrow(
    '403',
  )
  expect(request).toHaveBeenCalledTimes(2)
})

it('视频续期更换主媒体和封面版本时，两个旧地址都保留跨页缓存别名', async () => {
  browser()
  vi.mocked(hasCachedRemoteMedia).mockResolvedValue(false)
  vi.mocked(resolveRemoteMedia).mockResolvedValue('blob:renewed')
  const thumb = official.replace('/media/', '/cover/')
  const request = vi.fn().mockResolvedValue({ url: official + '?v=new', thumb: thumb + '?v=new', type: 2 })
  await resolveWallpaperPreview({ src: official + '?v=old&e=1', thumb: thumb + '?v=old&e=1', type: 2 }, true, request, 'account:1')
  expect(rememberOfficialMediaAlias).toHaveBeenCalledWith(official + '?v=old&e=1', official + '?v=new', 'account:1')
  expect(rememberOfficialMediaAlias).toHaveBeenCalledWith(thumb + '?v=old&e=1', thumb + '?v=new', 'account:1')
})

it('旧快照只归一化路径，不请求resolve或改写配置中的签名', async () => {
  browser()
  vi.mocked(hasCachedRemoteMedia).mockResolvedValue(false)
  vi.mocked(resolveRemoteMedia).mockResolvedValue('blob:renewed')
  const id = 'b'.repeat(32)
  const legacy = `https://api.ycwlsoft.com/app/xtab/wallpapers/official/media/${id}?e=1796635800&f=old&s=old`
  const fresh = `https://api.ycwlsoft.com/xtab/wallpapers/official/media/${id}?e=9999999999&s=new`
  const request = vi.fn().mockResolvedValue({ url: fresh, type: 1 })
  expect(officialPreviewId(legacy)).toBe(id)
  await resolveWallpaperPreview({ src: legacy, type: 1 }, false, request, 'account:1')
  expect(request).not.toHaveBeenCalled()
  expect(resolveRemoteMedia).toHaveBeenCalledWith(legacy.replace('/app/xtab/', '/xtab/'), 'account:1')
  expect(vi.mocked(resolveRemoteMedia).mock.calls.some(([url]) => String(url).includes('/app/xtab'))).toBe(false)
})

it('扩展缓存下载失败抛错保留配置，网页CORS受限可继续使用原地址', async () => {
  browser()
  vi.mocked(resolveRemoteMedia).mockRejectedValue(Error('cors'))
  const wallpaper = Object.freeze({ src: 'https://third-party.test/image.png' })
  await expect(resolvePickerWallpaper(wallpaper, 'guest')).rejects.toThrow('cors')
  vi.stubGlobal('location', { protocol: 'https:' })
  expect(await resolvePickerWallpaper(wallpaper, 'guest')).toEqual({ src: wallpaper.src, thumb: '' })
  expect(wallpaper.src).toBe('https://third-party.test/image.png')
})
