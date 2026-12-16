import { describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import SettingsWallpaper from '../src/desktop/settings-wallpaper.vue'
import { normalizeWallpaperPage } from '../src/desktop/wallpaper-picker'
import { previewPoster, resolveWallpaperPreview } from '../src/desktop/wallpaper-preview'

describe('当前壁纸媒体预览', () => {
  it('视频媒体地址不作为封面，独立图片封面保持可用', () => {
    expect(previewPoster('/a.mp4', '/a.mp4', 2)).toBe('')
    expect(previewPoster('/a.mp4', '/other.mp4?version=1', 2)).toBe('')
    expect(previewPoster('/a.mp4', '/cover.jpg', 2)).toBe('/cover.jpg')
    expect(previewPoster('/a.jpg', '', 1)).toBe('/a.jpg')
  })

  it('过期官方图片沿用配置地址，不单独请求或改写用户快照', async () => {
    const id = 'a'.repeat(32)
    const wall = Object.freeze({ src: `/xtab/wallpapers/official/media/${id}?e=1`, thumb: '', type: 1 })
    const request = vi
      .fn()
      .mockResolvedValue({ url: `https://api.ycwlsoft.com/xtab/wallpapers/official/media/${id}?e=9999999999`, type: 1 })
    const media = await resolveWallpaperPreview(wall, false, request)
    expect(request).not.toHaveBeenCalled()
    expect(media.thumb).toBe(media.src)
    expect(media.src).toContain('e=1')
    expect(wall.src).toContain('e=1')
  })

  it('官方下载强制重新签发，即使旧签名时间未过期', async () => {
    const id = 'b'.repeat(32)
    const src = `https://api.ycwlsoft.com/xtab/wallpapers/official/media/${id}?e=9999999999&s=invalid`
    const request = vi.fn().mockResolvedValue({ url: src.replace('invalid', 'new'), type: 2 })
    await resolveWallpaperPreview({ src, type: 2 }, false, request)
    expect(request).not.toHaveBeenCalled()
    const media = await resolveWallpaperPreview({ src, thumb: src, type: 2 }, true, request)
    expect(media.src).toContain('s=new')
    expect(media.thumb).toBe('')
  })
  it('无封面视频使用 video，而不是让 img 解码 MP4', async () => {
    const html = await renderToString(
      h(SettingsWallpaper, { data: { type: 2, src: 'https://example.com/a.mp4', thumb: 'https://example.com/a.mp4' } }),
    )
    expect(html).toContain('<video')
    expect(html).not.toContain('<img')
  })

  it('历史字符串类型的纯色继续渲染背景', async () => {
    const html = await renderToString(h(SettingsWallpaper, { data: { type: '3', src: '#abc' } }))
    expect(html).toContain('background:#abc')
    expect(html).not.toContain('<img')
  })

  it('官方图片遵循服务端类型，旧版缺省条目保持 MP4', () => {
    const page = normalizeWallpaperPage(
      {
        data: [
          { id: 'image', url: '/a.jpg', type: 1 },
          { id: 'video', url: '/a.mp4', type: 2 },
          { id: 'legacy', url: '/legacy.mp4' },
        ],
      },
      'video',
      1,
      20,
    )
    expect(page.items.map((item) => item.type)).toEqual([1, 2, 2])
  })
})
