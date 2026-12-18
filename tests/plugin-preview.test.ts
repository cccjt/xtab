import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as packageStore from '../native/plugin-package-store.js'
import { captureElementPreview, loadPluginPreview, PLUGIN_PREVIEW_PATH } from '../src/plugin-preview'

vi.mock('../native/plugin-package-store.js', () => ({ readPluginFile: vi.fn() }))

const image = 'data:image/webp;base64,UklGRg=='
beforeEach(() => {
  vi.mocked(packageStore.readPluginFile).mockReset()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('商城卡片优先读取组件包内截图，缓存缺失时可下载后再读', async () => {
  vi.mocked(packageStore.readPluginFile).mockResolvedValue(image as never)
  expect(await loadPluginPreview('p-demo')).toBe(image)
  expect(packageStore.readPluginFile).toHaveBeenCalledWith('p-demo', PLUGIN_PREVIEW_PATH, 'dataurl')

  vi.mocked(packageStore.readPluginFile)
    .mockRejectedValueOnce(Error('插件包尚未下载'))
    .mockResolvedValueOnce(image as never)
  const download = vi.fn(async () => ({ id: 'p-demo' }))
  expect(await loadPluginPreview('p-demo', download)).toBe(image)
  expect(download).toHaveBeenCalledOnce()
})

it('截图缺失、格式非法或下载失败时回退，不影响列表展示', async () => {
  vi.mocked(packageStore.readPluginFile).mockRejectedValue(Error('插件包尚未下载'))
  const download = vi.fn(async () => ({}))
  expect(await loadPluginPreview('p-demo', download)).toBeNull()
  expect(download).toHaveBeenCalledOnce()

  vi.mocked(packageStore.readPluginFile).mockResolvedValue('data:text/plain;base64,YQ==' as never)
  expect(await loadPluginPreview('p-demo')).toBeNull()
  expect(await loadPluginPreview('../bad')).toBeNull()
  expect(await loadPluginPreview('p-demo', async () => Promise.reject(Error('离线')))).toBeNull()
})

it('按可见元素裁剪标签页截图为 WebP，越界与无扩展能力时跳过', async () => {
  const drawImage = vi.fn()
  const close = vi.fn()
  const capture = vi.fn((_windowId: number, _options: unknown, callback: (url?: string) => void) => callback('data:image/png;base64,AA=='))
  vi.stubGlobal('chrome', {
    tabs: { captureVisibleTab: capture },
    windows: { WINDOW_ID_CURRENT: -2 },
    runtime: {},
  })
  vi.stubGlobal('innerWidth', 100)
  vi.stubGlobal('innerHeight', 50)
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ blob: async () => new Blob(['png']) })),
  )
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => ({ width: 200, height: 100, close })),
  )
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ drawImage }),
    toBlob: (callback: (blob: Blob | null) => void) => callback(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' })),
  }
  vi.stubGlobal('document', { createElement: vi.fn(() => canvas) })
  const visible = { left: 10, top: 5, right: 60, bottom: 45, width: 50, height: 40, getBoundingClientRect: () => visible }
  const bytes = await captureElementPreview(visible as any)
  expect([...bytes!]).toEqual([1, 2, 3])
  expect(canvas.width).toBe(100)
  expect(canvas.height).toBe(80)
  expect(drawImage).toHaveBeenCalledWith(expect.anything(), 20, 10, 100, 80, 0, 0, 100, 80)
  expect(close).toHaveBeenCalled()

  capture.mockClear()
  const clipped = { left: -1, top: 5, right: 60, bottom: 45, width: 61, height: 40, getBoundingClientRect: () => clipped }
  expect(await captureElementPreview(clipped as any)).toBeNull()
  expect(capture).not.toHaveBeenCalled()

  vi.stubGlobal('chrome', {})
  expect(await captureElementPreview(visible as any)).toBeNull()
})
