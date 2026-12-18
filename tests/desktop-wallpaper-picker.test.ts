import { describe, expect, it, vi } from 'vitest'
import { createDesktop } from '../src/native-model'
import {
  applyDesktopWallpaper,
  defaultWallpaperLibraries,
  favoriteWallpaperLibrary,
  loadWallpaperLibraries,
  loadWallpaperPage,
  mergeFavoriteWallpapers,
  normalizeUploadedWallpapers,
  normalizeWallpaperLibraries,
  normalizeWallpaperPage,
  switchDesktopWallpaper,
  type WallpaperItem,
  type WallpaperLibrary,
  type WallpaperPickerService,
} from '../src/desktop/wallpaper-picker'

/** 用明确服务响应验证选图、数据源配置与异常，不访问真实网络。 */
function service(request: WallpaperPickerService['request']): WallpaperPickerService {
  return { request, upload: vi.fn(), commons: vi.fn(async () => ({ items: [], hasMore: false })) }
}

describe('自有桌面壁纸库', () => {
  it('壁纸库配置只保留标量参数，并在取图时传给摄影图库', async () => {
    const list = normalizeWallpaperLibraries({
      libraries: [
        { id: 'a', name: '摄影图库', source: 'picsum', config: { url: 'https://mirror.example/list', days: 4, bad: { nested: true } } },
      ],
    })
    expect(list[0].config).toEqual({ url: 'https://mirror.example/list', days: 4 })
    const request = vi.fn(async () => ({ status: 'ok', data: [], hasMore: false }))
    await loadWallpaperPage('picsum', 1, service(request), '', false, 'updateTime', undefined, list[0])
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'picsum', libraryId: 'a', url: 'https://mirror.example/list' }),
    )
  })

  it('壁纸库 ID 随必应/抖音请求下发，开源图库使用配置关键词', async () => {
    const calls: Record<string, unknown>[] = []
    const adapter = service(
      vi.fn(async (params) => {
        calls.push(params)
        return { status: 'ok', data: [], count: 0 }
      }),
    )
    const bing: WallpaperLibrary = { id: 'lib-1', name: '必应', category: 'bing', officialSource: 'xtab', config: { url: 'https://mirror.example/api' } }
    await loadWallpaperPage('bing', 1, adapter, '', false, 'updateTime', undefined, bing)
    expect(calls[calls.length - 1]).toMatchObject({ action: 'bing', libraryId: 'lib-1' })
    const douyin: WallpaperLibrary = { id: 'lib-2', name: '抖音', category: 'video', officialSource: 'douyin', config: { sort: 'latest' } }
    await loadWallpaperPage('video', 1, adapter, '', false, 'useTotal', { source: 'douyin', cursor: 0, tag: '0', type: 'all' }, douyin)
    expect(calls[calls.length - 1]).toMatchObject({ action: 'douyin', libraryId: 'lib-2' })
    const commons = vi.fn(async (_page: number, _size: number, config?: Record<string, unknown>) => {
      expect(config).toMatchObject({ keyword: 'mountain' })
      return { items: [], hasMore: false }
    })
    adapter.commons = commons
    const library: WallpaperLibrary = { id: 'lib-3', name: '开源', category: 'commons', officialSource: 'xtab', config: { keyword: 'mountain' } }
    await loadWallpaperPage('commons', 1, adapter, '', false, 'updateTime', undefined, library)
    expect(commons).toHaveBeenCalled()
  })

  it('官方视频保留封面且分页按后端 count 判断', () => {
    const result = normalizeWallpaperPage(
      { data: [{ _id: 'a', url: 'https://example.com/a.mp4', thumb: 'https://example.com/a.jpg' }], count: 17 },
      'video',
      1,
      16,
    )
    expect(result.items[0]).toMatchObject({ id: 'a', type: 2, src: 'https://example.com/a.mp4', thumb: 'https://example.com/a.jpg' })
    expect(result.hasMore).toBe(true)
    expect(() => normalizeWallpaperPage({ status: 'unavailable', message: '请登录' }, 'favorites', 1, 16)).toThrow('请登录')
  })

  it('官方维护排序传原版 sortKey，卡片保留删除标识和创建日期', async () => {
    const request = vi.fn(async () => ({
      data: [{ _id: 'official-id', url: 'https://example.com/video.mp4', createTime: '2026-12-12 20:00:00' }],
      count: 1,
    }))
    const result = await loadWallpaperPage('video', 1, service(request), '', false, 'useTotal')
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ action: 'official', sortKey: 'useTotal', size: 16 }))
    expect(result.items[0]).toMatchObject({ id: 'official-id', createTime: '2026-12-12 20:00:00', type: 2 })
  })

  it('选图不修改输入桌面，保留遮罩/模糊/自动分类且重置自动时间', () => {
    const desktop = createDesktop()
    desktop.baseConfig.wallpaper = { src: 'old', mask: 0.4, blur: 6, time: 99, autoCategory: ['nature'] }
    const next = applyDesktopWallpaper(desktop, { id: 'green', src: '#008b7d', thumb: '#008b7d', name: '', type: 3, source: 'color' })
    expect(next.baseConfig.wallpaper).toEqual({
      src: '#008b7d',
      thumb: '#008b7d',
      name: '',
      type: 3,
      source: 'color',
      mask: 0.4,
      blur: 6,
      time: 0,
      autoCategory: ['nature'],
    })
    expect(desktop.baseConfig.wallpaper).toEqual({ src: 'old', mask: 0.4, blur: 6, time: 99, autoCategory: ['nature'] })
  })

  it('轮换忽略本地分类，应用后端媒体信息，接口不可用时保持当前图片', async () => {
    const desktop = createDesktop()
    desktop.baseConfig.wallpaper = { src: 'https://example.com/old.jpg', name: '旧名', time: 3, autoCategory: ['nature', 'bing'] }
    const request = vi.fn(async () => ({
      data: 'https://example.com/new.jpg',
      thumb: 'https://example.com/new-thumb.jpg',
      type: 2,
      source: 'official',
      name: '官方视频',
    }))
    const next = await switchDesktopWallpaper(desktop, service(request))
    expect(next.baseConfig.wallpaper).toMatchObject({
      src: 'https://example.com/new.jpg',
      name: '官方视频',
      time: 3,
      type: 2,
      source: 'official',
    })
    expect(request).toHaveBeenCalledWith({ action: 'random' })
    await expect(
      switchDesktopWallpaper(
        desktop,
        service(async () => ({ data: null, status: 'unavailable' })),
      ),
    ).resolves.toBe(desktop)
    expect(desktop.baseConfig.wallpaper).toMatchObject({ src: 'https://example.com/old.jpg' })
  })

  it('动态菜单映射数据源并丢弃未知来源、重复 ID 与内置收藏', () => {
    const list = normalizeWallpaperLibraries({
      libraries: [
        { id: 'a', name: '官方精选', source: 'official' },
        { id: 'b', name: '抖音壁纸', source: 'douyin' },
        { id: 'a', name: '重复 ID', source: 'bing' },
        { id: 'c', name: '未知来源', source: 'evil' },
        { id: 'd', name: '我的收藏', source: 'favorites' },
        { id: '', name: '空 ID', source: 'bing' },
      ],
    })
    expect(list).toEqual([
      { id: 'a', name: '官方精选', category: 'video', officialSource: 'xtab' },
      { id: 'b', name: '抖音壁纸', category: 'video', officialSource: 'douyin' },
    ])
  })

  it('菜单接口失败时抛出错误，调用方可回退内置菜单且不含我的收藏', async () => {
    const request = vi.fn(async () => {
      throw Error('菜单不可用')
    })
    await expect(loadWallpaperLibraries(service(request))).rejects.toThrow('菜单不可用')
    expect(defaultWallpaperLibraries).toHaveLength(7)
    expect(defaultWallpaperLibraries.some((item) => item.category === 'userCollect')).toBe(false)
    expect(favoriteWallpaperLibrary).toMatchObject({ name: '我的收藏', category: 'userCollect' })
  })

  it('我的收藏合并上传壁纸，地址重复只保留收藏记录并标记上传项', () => {
    const favorite: WallpaperItem = {
      id: 'fav-1',
      src: 'https://cdn.example/a.jpg',
      thumb: 'https://cdn.example/a.jpg',
      name: '已收藏',
      type: 1,
      source: 'wallhaven',
    }
    const uploads = normalizeUploadedWallpapers({
      items: [
        { id: 'u1', url: 'https://cdn.example/a.jpg', thumb: 'https://cdn.example/a.jpg', name: '重复上传', type: 4 },
        { id: 'u2', url: 'https://cdn.example/b.mp4', thumb: 'https://cdn.example/b.jpg', name: '上传视频', type: 2 },
      ],
    })
    expect(uploads.map((item) => item.id)).toEqual(['u1', 'u2'])
    const merged = mergeFavoriteWallpapers([favorite], uploads)
    expect(merged.map((item) => item.id)).toEqual(['fav-1', 'u2'])
    expect(merged[0]!.mine).toBeUndefined()
    expect(merged[1]).toMatchObject({ id: 'u2', source: 'custom', mine: true, type: 2 })
    // 上传列表结构异常时只丢掉上传项，不阻断收藏展示。
    expect(normalizeUploadedWallpapers({ status: 'unavailable' })).toEqual([])
  })
})
