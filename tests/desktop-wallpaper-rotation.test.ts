import { describe, expect, it, vi } from 'vitest'
import { createDesktop } from '../src/native-model'
import { createWallpaperRotation } from '../src/desktop/wallpaper-rotation'
import type { WallpaperPickerService } from '../src/desktop/wallpaper-picker'

/** 验证原版打开页的到期检查，不引入轮询和后台跨日任务。 */
describe('壁纸启动更新', () => {
  it('每日必应只替换原版字段，并保留下载期间其他桌面修改', async () => {
    let desktop = createDesktop()
    desktop.baseConfig.wallpaper = { src: 'old', type: 0, mask: 0.4, time: 0, source: 'previous' }
    const request = vi.fn(async () => ({ fullSrc: 'https://bing.com/today.jpg', enddate: '20261212' }))
    const change = vi.fn((next) => {
      desktop = next
    })
    const rotation = createWallpaperRotation({
      desktop: () => desktop,
      change,
      namespace: 'test',
      service: { request, upload: vi.fn() } as WallpaperPickerService,
      preload: async () => {
        desktop.baseConfig.title = '下载期间编辑'
      },
      readTime: () => 0,
      writeTime: vi.fn(),
    })
    await rotation.tick()
    expect(request).toHaveBeenCalledWith({ action: 'bingToday' })
    expect(desktop.baseConfig.wallpaper).toEqual({
      src: 'https://bing.com/today.jpg',
      thumb: 'https://bing.com/today.jpg',
      type: 0,
      name: '20261212',
      mask: 0.4,
      time: 0,
      source: 'previous',
    })
    expect(desktop.baseConfig.title).toBe('下载期间编辑')
    await rotation.tick()
    expect(request).toHaveBeenCalledTimes(1)
    rotation.dispose()
  })

  it('随机接口未接通也记录已检查时间，既不清空图片也不追加其他图库请求', async () => {
    const desktop = createDesktop()
    desktop.baseConfig.wallpaper = { src: 'old', type: 1, time: 1, autoCategory: ['nature', 'bing'] }
    const change = vi.fn(),
      writeTime = vi.fn(),
      request = vi.fn(async () => ({ data: null, status: 'unavailable' }))
    const rotation = createWallpaperRotation({
      desktop: () => desktop,
      change,
      namespace: 'test',
      now: () => 7200001,
      service: { request, upload: vi.fn() },
      readTime: () => 0,
      writeTime,
      preload: vi.fn(),
    })
    await rotation.tick()
    expect(writeTime).toHaveBeenCalledWith(7200001)
    expect(request).toHaveBeenCalledWith({ action: 'random' })
    expect(change).not.toHaveBeenCalled()
    await rotation.tick()
    expect(request).toHaveBeenCalledTimes(1)
    rotation.dispose()
  })

  it('设置变化从操作时刻计时，请求完成前用户换图时丢弃旧结果', async () => {
    const desktop = createDesktop()
    desktop.baseConfig.wallpaper = { src: 'old', type: 1, time: 1 }
    const change = vi.fn(),
      writeTime = vi.fn()
    let now = 7200001
    const rotation = createWallpaperRotation({
      desktop: () => desktop,
      change,
      namespace: 'test',
      now: () => now,
      service: {
        request: async () => ({ data: 'remote', thumb: 'remote-thumb', type: 1, source: 'official', name: '官方图片' }),
        upload: vi.fn(),
      },
      readTime: () => 0,
      writeTime,
      preload: async () => {
        desktop.baseConfig.wallpaper = { src: '#fff', type: 3, time: 0 }
      },
    })
    desktop.baseConfig.wallpaper = { src: 'old', type: 1, time: 2 }
    rotation.configured()
    expect(writeTime).toHaveBeenCalledWith(now)
    now += 7200001
    await rotation.tick()
    expect(change).not.toHaveBeenCalled()
    expect(desktop.baseConfig.wallpaper).toMatchObject({ src: '#fff', type: 3 })
    rotation.dispose()
  })
})

it.each([
  [false, 1],
  [true, 1],
  [false, 0],
] as const)('官方轮换正确预加载，关闭时丢弃响应，已有必应不覆盖后台策略：%s/%s', async (disable, type) => {
  let desktop = createDesktop()
  desktop.baseConfig.wallpaper = { src: 'old', type, time: 1, autoCategory: ['bing'], mask: 0.4 }
  const change = vi.fn((next) => {
    desktop = next
  })
  const preload = vi.fn(async (item) => {
    expect(item).toMatchObject({ src: 'official.mp4', type: 2, name: '官方视频', source: 'official' })
    if (disable) (desktop.baseConfig.wallpaper as Record<string, unknown>).time = 0
  })
  const rotation = createWallpaperRotation({
    desktop: () => desktop,
    change,
    namespace: 'test',
    now: () => 7200001,
    readTime: () => 0,
    writeTime: vi.fn(),
    preload,
    service: {
      request: async () => ({ data: 'official.mp4', thumb: 'cover.jpg', type: 2, name: '官方视频', source: 'official' }),
      upload: vi.fn(),
    },
  })
  await rotation.tick()
  expect(preload).toHaveBeenCalledTimes(1)
  if (disable) expect(change).not.toHaveBeenCalled()
  else
    expect(desktop.baseConfig.wallpaper).toMatchObject({
      src: 'official.mp4',
      type: 2,
      name: '官方视频',
      source: 'official',
      mask: 0.4,
      time: 1,
    })
  rotation.dispose()
})
