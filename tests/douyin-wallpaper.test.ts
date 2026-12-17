import { describe, expect, it, vi } from 'vitest'
import { loadWallpaperPage, normalizeWallpaperPage, type WallpaperItem } from '../src/desktop/wallpaper-picker'
import { resolveWallpaperItem } from '../src/desktop/wallpaper-item-media'

describe('抖音实时壁纸', () => {
  it('官方内来源切换使用真实游标和筛选，不使用页面偏移猜测', async () => {
    const request = vi.fn(async () => ({ data: [], hasMore: true, cursor: 37, tags: [{ id: '2', name: '自然风光' }] }))
    const result = await loadWallpaperPage('video', 2, { request, upload: vi.fn() }, '', false, 'useTotal', {
      source: 'douyin',
      cursor: 19,
      tag: '2',
      type: 'dynamic',
    })
    expect(request).toHaveBeenCalledWith({ action: 'douyin', cursor: 19, size: 16, tag: '2', type: 'dynamic', sort: 'hot' })
    expect(result).toMatchObject({ hasMore: true, cursor: 37, tags: [{ id: '2', name: '自然风光' }] })
  })

  it('保留同一作品备用媒体和作者，抖音静态图不默认当成视频', () => {
    const result = normalizeWallpaperPage(
      {
        data: [
          {
            id: '1',
            url: 'https://p3.douyinpic.com/a.webp',
            type: 1,
            urls: ['https://p3.douyinpic.com/a.webp', 'https://p9.douyinpic.com/a.webp'],
            author: '作者',
            sourceUrl: 'https://www.douyin.com/video/123',
            source: 'douyin',
          },
        ],
        hasMore: false,
      },
      'douyin',
      1,
      16,
    )
    expect(result.items[0]).toMatchObject({ type: 1, source: 'douyin', author: '作者', urls: expect.any(Array) })
  })

  const item: WallpaperItem = {
    id: 'a',
    src: 'https://v26.douyinvod.com/a',
    thumb: 'https://p3.douyinpic.com/a',
    type: 2,
    source: 'douyin',
    name: '测试',
    urls: ['https://v26.douyinvod.com/a', 'https://v11.douyinvod.com/a'],
  }

  it('主地址403后尝试备用，保存成功候选而非失败地址或blob地址', async () => {
    const resolve = vi.fn().mockRejectedValueOnce(Error('403')).mockResolvedValueOnce({ src: 'blob:video', thumb: 'blob:cover', type: 2 })
    const result = await resolveWallpaperItem(item, 'guest', resolve)
    expect(result.item.src).toBe(item.urls![1])
    expect(result.media.src).toBe('blob:video')
    expect(item.src).toBe(item.urls![0])
    expect(resolve).toHaveBeenCalledTimes(2)
  })

  it('所有候选失败时抛错，不修改原选择', async () => {
    await expect(resolveWallpaperItem(item, 'guest', vi.fn().mockRejectedValue(Error('不可用')))).rejects.toThrow('不可用')
    expect(item.src).toBe(item.urls![0])
  })

  it('同一地址去重，非抖音来源不使用附带的候选地址', async () => {
    const resolve = vi.fn().mockRejectedValue(Error('不可用'))
    await expect(resolveWallpaperItem({ ...item, source: 'custom' }, 'guest', resolve)).rejects.toThrow()
    expect(resolve).toHaveBeenCalledTimes(1)
  })
})
