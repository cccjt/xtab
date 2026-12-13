import { readFileSync } from 'node:fs'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { expect, it, vi } from 'vitest'

/** 渲染正式列表卡片模板，观察进入缓存指令的地址；不使用另写的替代模板。 */
async function renderCard(thumb: string, type = 2) {
  const source = readFileSync('src/desktop/DesktopWallpaperPicker.vue', 'utf8')
  const start = source.indexOf('<div v-else class="d-figure-preview"')
  const end = source.indexOf('<div class="d-image-select"', start)
  const observe = vi.fn()
  const component = {
    template: source.slice(start, end).replace('<div v-else', '<div'),
    directives: {
      observeMedia: {
        getSSRProps(binding: { value: string }) {
          observe(binding.value)
          return {}
        },
      },
    },
    setup: () => ({
      item: { type, src: 'https://example.com/movie.mp4', thumb, name: '示例视频' },
      cardMedia: {},
      index: 0,
      openPreview: vi.fn(),
    }),
  }
  return { html: await renderToString(h(component)), observe }
}

it.each(['', 'https://example.com/movie.mp4'])('无独立封面的列表卡片只显示占位，不登记视频下载：%s', async (thumb) => {
  const { html, observe } = await renderCard(thumb)
  expect(html).not.toContain('<video')
  expect(html).not.toContain('https://example.com/movie.mp4')
  expect(html).toContain('/media/assets/startup-wallpaper.svg')
  expect(observe).not.toHaveBeenCalled()
})

it('视频有独立封面时仅登记封面缓存，不下载主视频', async () => {
  const { html, observe } = await renderCard('https://example.com/cover.jpg')
  expect(html).not.toContain('<video')
  expect(observe).toHaveBeenCalledExactlyOnceWith('https://example.com/cover.jpg')
})

it.each([1, 2])('正式大预览模板按解析媒体类型%s渲染，不沿用列表中的过时类型', async (actualType) => {
  const source = readFileSync('src/desktop/DesktopWallpaperPicker.vue', 'utf8')
  const start = source.indexOf('<div v-if="currentPreview.type === 3"')
  const end = source.indexOf('<button class="wallpaper-preview-left"', start)
  const component = {
    template: source.slice(start, end),
    setup: () => ({
      currentPreview: { type: actualType === 1 ? 2 : 1, src: 'https://example.com/stale-media', name: '已更新媒体' },
      previewMedia: { type: actualType, src: 'blob:actual-media', thumb: '' },
    }),
  }
  const html = await renderToString(h(component))
  expect(html.includes('<video')).toBe(actualType === 2)
  expect(html.includes('<img')).toBe(actualType === 1)
  expect(html).toContain('blob:actual-media')
})
