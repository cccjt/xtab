import { expect, it, vi } from 'vitest'
import { createWallpaperCache, wallpaperIdentity, type WallpaperRecord, type WallpaperStore } from '../src/wallpaper-cache'

const first = { type: 1, src: 'https://www.bing.com/one.jpg', thumb: 'https://www.bing.com/one.jpg' }
const second = { type: 2, src: 'https://api.ycwlsoft.com/two.mp4', thumb: 'https://api.ycwlsoft.com/two.jpg' }
/** 模拟原子单槽存储，验证下载结果而非 IndexedDB 的实现细节。 */
function fixture(fetcher = vi.fn(async () => new Response(new Blob(['image'], { type: 'image/jpeg' })))) {
  let wanted = '',
    record: WallpaperRecord | undefined
  const store: WallpaperStore = {
    async select(key) {
      wanted = key
      return record?.key === key ? record : undefined
    },
    async commit(value) {
      if (wanted !== value.key) return false
      record = value
      return true
    },
  }
  return { cache: createWallpaperCache(store, fetcher), fetcher, record: () => record, store }
}

it('首次下载持久保存，新的页面实例命中同一缓存且不访问网络', async () => {
  const f = fixture()
  expect(await f.cache('guest', { action: 'read', wallpaper: first })).toBeNull()
  await f.cache('guest', { action: 'save', wallpaper: first })
  expect(f.fetcher).toHaveBeenCalledTimes(1)
  const nextPage = createWallpaperCache(f.store, f.fetcher)
  expect(await nextPage('guest', { action: 'read', wallpaper: first })).toMatchObject({ src: expect.stringMatching(/^blob:/) })
  expect(f.fetcher).toHaveBeenCalledTimes(1)
  expect(await f.record()?.media.text()).toBe('image')
})

it.each([0, 4])('原生图片类型 %s（旧必应/云端上传）同样下载并命中本地', async (type) => {
  const f = fixture(),
    wallpaper = { ...first, type }
  await f.cache('guest', { action: 'read', wallpaper })
  await f.cache('guest', { action: 'save', wallpaper })
  expect(f.record()?.media.size).toBeGreaterThan(0)
  expect(await f.cache('guest', { action: 'read', wallpaper })).toMatchObject({ src: expect.stringMatching(/^blob:/) })
})

it('只保留当前一份壁纸，视频和封面全部成功才覆盖；403 保留旧缓存', async () => {
  const f = fixture()
  await f.cache('guest', { action: 'read', wallpaper: first })
  await f.cache('guest', { action: 'save', wallpaper: first })
  const previous = f.record()
  await f.cache('guest', { action: 'read', wallpaper: second })
  f.fetcher.mockResolvedValueOnce(new Response('forbidden', { status: 403 }))
  await expect(f.cache('guest', { action: 'save', wallpaper: second })).rejects.toThrow()
  expect(f.record()).toBe(previous)
  f.fetcher.mockImplementation(async () => new Response(new Blob(['new'], { type: 'image/jpeg' })))
  await f.cache('guest', { action: 'save', wallpaper: second })
  expect(f.record()?.key).toBe(wallpaperIdentity('guest', second))
  expect(await f.record()?.cover.text()).toBe('new')
  expect(await f.cache('guest', { action: 'read', wallpaper: first })).toBeNull()
})

it('快速切换壁纸时，迟到的旧下载不能覆盖新选择', async () => {
  let finish!: (response: Response) => void
  const f = fixture()
  f.fetcher.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  await f.cache('guest', { action: 'read', wallpaper: first })
  const old = f.cache('guest', { action: 'save', wallpaper: first })
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
  await f.cache('guest', { action: 'read', wallpaper: second })
  await f.cache('guest', { action: 'save', wallpaper: second })
  finish(new Response(new Blob(['old'], { type: 'image/jpeg' })))
  await old
  expect(f.record()?.key).toBe(wallpaperIdentity('guest', second))
})

it('官方签名变化仍命中同一媒体，账号与普通 URL 查询参数分别隔离', () => {
  const src = 'https://api.ycwlsoft.com/xtab/wallpapers/official/media/0123456789abcdef0123456789abcdef'
  expect(wallpaperIdentity('guest', { src: src + '?e=1', type: 2 })).toBe(wallpaperIdentity('guest', { src: src + '?e=999', type: 2 }))
  expect(wallpaperIdentity('user:1', first)).not.toBe(wallpaperIdentity('guest', first))
  expect(wallpaperIdentity('guest', { ...first, src: first.src + '?id=2' })).not.toBe(wallpaperIdentity('guest', first))
})

it('空文件及错误页不能覆盖缓存，非网络壁纸不触发下载', async () => {
  const f = fixture()
  await f.cache('guest', { action: 'read', wallpaper: first })
  f.fetcher.mockResolvedValueOnce(new Response('<html>error</html>', { headers: { 'Content-Type': 'text/html' } }))
  await expect(f.cache('guest', { action: 'save', wallpaper: first })).rejects.toThrow()
  expect(f.record()).toBeUndefined()
  expect(await f.cache('guest', { action: 'read', wallpaper: { src: '/itab/assets/startup-wallpaper.svg', type: 1 } })).toBeNull()
  expect(await f.cache('guest', { action: 'save', wallpaper: { src: 'blob:local', type: 1 } })).toBeNull()
})
