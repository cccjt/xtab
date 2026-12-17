import { afterEach, expect, it, vi } from 'vitest'
const mock = vi.hoisted(() => ({ widget: vi.fn() }))
vi.mock('../src/coordinator', () => ({ dispatch: vi.fn() }))
vi.mock('../src/widget-service', () => ({ widgetService: mock.widget }))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
  mock.widget.mockReset()
})

it('Chromium 送审携带的 ZIP 直接经宿主服务上传，不被后台 JSON 消息丢弃', async () => {
  const sendMessage = vi.fn(async () => ({ ok: true, data: {} }))
  vi.stubGlobal('chrome', { runtime: { id: 'extension', sendMessage } })
  mock.widget.mockResolvedValue({ plugin: { id: 'p-demo', status: 2 } })
  const { requestWidget } = await import('../src/bridge')
  const file = new Blob(['package bytes'], { type: 'application/zip' })
  const result = await requestWidget({
    type: 'widgetService',
    key: 'user:1',
    service: 'plugin',
    params: { action: 'publish', packageFile: file },
  })
  expect(result).toEqual({ plugin: { id: 'p-demo', status: 2 } })
  expect(sendMessage).not.toHaveBeenCalled()
  expect(mock.widget.mock.calls[0][0].params.packageFile).toBe(file)
  await requestWidget({ type: 'widgetService', key: 'user:1', service: 'plugin', params: { action: 'mine' } })
  expect(sendMessage).toHaveBeenCalledOnce()
})
