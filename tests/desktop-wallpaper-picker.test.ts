import { describe, expect, it, vi } from 'vitest'
import { createDesktop } from '../src/native-model'
import {
  applyDesktopWallpaper,
  loadWallpaperPage,
  normalizeWallpaperPage,
  switchDesktopWallpaper,
  type WallpaperPickerService,
} from '../src/desktop/wallpaper-picker'

/** 用明确服务响应验证选图、混合来源和异常，不访问真实网络。 */
function service(request: WallpaperPickerService['request']): WallpaperPickerService {
  return { request, upload: vi.fn(), commons: vi.fn(async () => ({ items: [], hasMore: false })) }
}

describe('自有桌面壁纸库', () => {
  it('混合图库保留成功来源及原始身份，个别源失败不填充假图片', async () => {
    const adapter = service(
      vi.fn(async (params) => {
        if (params.action === 'wallhaven') throw Error('上游不可用')
        return {
          status: 'ok',
          data: [{ _id: 'bing-1', raw: 'https://www.bing.com/th?id=1', thumb: 'https://www.bing.com/thumb', name: '必应今日' }],
          count: 1,
        }
      }),
    )
    const result = await loadWallpaperPage('mixed', 1, adapter)
    expect(result.items).toHaveLength(1)
    expect(result.items[0]).toMatchObject({ id: 'bing-1', source: 'bing', label: '必应', name: '必应今日' })
    expect(result.hasMore).toBe(false)
  })

  it('混合图库全部请求失败时明确报错', async () => {
    const adapter = service(
      vi.fn(async () => {
        throw Error('不可用')
      }),
    )
    adapter.commons = async () => {
      throw Error('不可用')
    }
    await expect(loadWallpaperPage('mixed', 1, adapter)).rejects.toThrow('壁纸加载失败')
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
})
