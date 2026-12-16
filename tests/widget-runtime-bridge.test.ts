import { expect, it, vi } from 'vitest'
import { createWidgetRuntimeBridge, installWidgetRuntimeReceiver } from '../src/widget-runtime-bridge'

function browser() {
  let listener: any
  const api = {
    runtime: {
      id: 'self',
      getURL: (p: string) => 'chrome-extension://self/' + p,
      getContexts: vi.fn(async () => [{ tabId: 7, documentUrl: 'chrome-extension://self/newtab.html' }]),
      sendMessage: vi.fn(async (message: any): Promise<any> => ({
        ok: true,
        requestId: message.requestId,
        tabId: 7,
        data: { itemId: message.params.itemId },
      })),
      onMessage: {
        addListener: vi.fn((fn) => {
          listener = fn
        }),
        removeListener: vi.fn(),
      },
    },
    tabs: { get: vi.fn(async (id: number) => ({ id, url: 'chrome://newtab/' })), getCurrent: async () => ({ id: 7 }) },
  }
  return { api, receive: (...args: any[]) => listener(...args) }
}

it('仅向指定 xTab 页面发送运行时控制，拒绝错误页面与错误响应', async () => {
  const b = browser(),
    command = createWidgetRuntimeBridge(b.api)
  expect(await command('widget.detail.open', { tabId: 7, itemId: 'one' })).toEqual({ tabId: 7, itemId: 'one' })
  expect(b.api.runtime.sendMessage).toHaveBeenCalledTimes(1)
  await expect(command('widget.detail.open', { tabId: 8, itemId: 'one' })).rejects.toThrow('xTab')
  await expect(command('widget.detail.open', { tabId: 7, itemId: 'one', options: { fullscreen: 'true' } })).rejects.toThrow('fullscreen')
  b.api.runtime.sendMessage.mockResolvedValue({ ok: true, tabId: 8, data: {} })
  await expect(command('widget.runtime.status', { tabId: 7, itemId: 'one' })).rejects.toThrow('响应')
})

it('旧浏览器通过精确扩展 URL 校验，不能把任意 newtab 或相似路径当作目标', async () => {
  const b = browser()
  ;(b.api.runtime as any).getContexts = undefined
  b.api.tabs.get.mockResolvedValue({ id: 7, url: 'chrome-extension://self/newtab.html?x=1' })
  await expect(createWidgetRuntimeBridge(b.api)('widget.detail.close', { tabId: 7, itemId: 'one' })).resolves.toMatchObject({ tabId: 7 })
  b.api.tabs.get.mockResolvedValue({ id: 7, url: 'chrome-extension://self/newtab.html.evil' })
  await expect(createWidgetRuntimeBridge(b.api)('widget.detail.close', { tabId: 7, itemId: 'one' })).rejects.toThrow('xTab')
})

it('页面只响应可信后台发给自身的消息，异步回执带请求标识并可注销', async () => {
  const b = browser(),
    execute = vi.fn(async () => ({ itemId: 'one', detail: { open: true } })),
    respond = vi.fn()
  const stop = await installWidgetRuntimeReceiver(b.api, execute)
  const message = {
    type: 'xtab:widget-runtime',
    requestId: 'r1',
    tabId: 7,
    method: 'widget.detail.open',
    params: { tabId: 7, itemId: 'one' },
  }
  expect(b.receive({ ...message, tabId: 8 }, { id: 'self' }, respond)).toBe(false)
  expect(b.receive(message, { id: 'other' }, respond)).toBe(false)
  expect(b.receive(message, { id: 'self', tab: { id: 7 } }, respond)).toBe(false)
  expect(execute).not.toHaveBeenCalled()
  expect(b.receive(message, { id: 'self' }, respond)).toBe(true)
  await vi.waitFor(() =>
    expect(respond).toHaveBeenCalledWith({ ok: true, requestId: 'r1', tabId: 7, data: { itemId: 'one', detail: { open: true } } }),
  )
  stop()
  expect(b.api.runtime.onMessage.removeListener).toHaveBeenCalledTimes(1)
})
