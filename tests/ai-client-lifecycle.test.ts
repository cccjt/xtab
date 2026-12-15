import { afterEach, expect, it, vi } from 'vitest'
import { createAiBridgeClient } from '../src/ai-client'
import { defaultAiBridgeSettings } from '../src/ai-protocol'

const store = vi.hoisted(() => new Map<string, any>())
vi.mock('../src/storage', () => ({
  readStore: async (key: string) => structuredClone(store.get(key)),
  writeStore: async (key: string, value: any) => {
    store.set(key, structuredClone(value))
  },
}))
// 仅替换持久化/插件业务端口；使用真实客户端和命令路由。
vi.mock('../src/ai-defaults', () => ({ createDefaultDeps: (options: any) => options }))

class Socket {
  static instance: Socket
  readyState = 1
  onopen: any
  onclose: any
  onerror: any
  onmessage: any
  messages: any[] = []
  constructor() {
    Socket.instance = this
  }
  send(value: string) {
    this.messages.push(JSON.parse(value))
  }
  close() {
    this.readyState = 3
  }
  receive(value: any) {
    this.onmessage?.({ data: JSON.stringify(value) })
  }
}
const cleanups: Array<() => void> = []
afterEach(() => {
  cleanups.splice(0).forEach((fn) => fn())
  vi.useRealTimers()
  vi.unstubAllGlobals()
  store.clear()
})

async function connected(execute: (method: string, params: any) => Promise<any>) {
  vi.useFakeTimers()
  vi.stubGlobal('navigator', { userAgent: 'Chrome/130', platform: 'Win32' })
  store.set('aiBridge', { ...defaultAiBridgeSettings('browser'), enabled: true, token: 'test-token', bridgeId: 'bridge' })
  const reset = vi.fn(async () => {})
  const fetchImpl: any = vi.fn(async () => ({ ok: true, json: async () => ({ protocol: 'xtab-ai/1', bridgeId: 'bridge', port: 17333 }) }))
  const client = createAiBridgeClient({
    mode: 'extension',
    onState() {},
    WebSocketImpl: Socket as any,
    fetchImpl,
    browserTools: { execute, reset },
  })
  cleanups.push(() => client.stop())
  await client.start()
  await vi.advanceTimersByTimeAsync(0)
  Socket.instance.onopen?.()
  Socket.instance.receive({ type: 'ready' })
  return { client, socket: Socket.instance, reset, fetchImpl }
}

it('关闭连接时取消等待清理的命令，释放浏览器工具并保持 disabled 状态', async () => {
  let finish!: () => void
  const execute = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      }),
  )
  const { client, socket, reset } = await connected(execute)
  socket.receive({ type: 'commands', commands: [{ seq: 1, id: '1', method: 'browser.call', params: {} }] })
  await vi.advanceTimersByTimeAsync(0)
  expect(execute).toHaveBeenCalledTimes(1)
  await client.updateSettings({ enabled: false })
  socket.receive({ type: 'commands', commands: [{ seq: 2, id: '2', method: 'browser.call', params: {} }] })
  finish()
  await vi.advanceTimersByTimeAsync(7000)
  expect(execute).toHaveBeenCalledTimes(1)
  expect(reset).toHaveBeenCalled()
  expect(client.getState().status).toBe('disabled')
})

it('页面等待 Fetch 拦截请求时仍可执行继续请求命令', async () => {
  let resume!: () => void
  const execute = vi.fn(async (method: string) => {
    if (method === 'page.evaluate')
      return new Promise<void>((resolve) => {
        resume = resolve
      })
    if (method === 'debugger.command') resume()
    return { continued: true }
  })
  const { socket } = await connected(execute)
  socket.receive({ type: 'commands', commands: [{ seq: 1, id: 'eval', method: 'page.evaluate', params: {} }] })
  await vi.advanceTimersByTimeAsync(0)
  socket.receive({ type: 'commands', commands: [{ seq: 2, id: 'continue', method: 'debugger.command', params: {} }] })
  await vi.advanceTimersByTimeAsync(0)
  expect(
    socket.messages
      .filter((item) => item.type === 'result')
      .map((item) => item.id)
      .sort(),
  ).toEqual(['continue', 'eval'])
})

it('撤销配对等待网络时也不能重新连接或执行后续命令', async () => {
  const execute = vi.fn(async () => ({}))
  const { client, socket, fetchImpl } = await connected(execute)
  let finish!: (value: any) => void
  fetchImpl.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  const pending = client.unpair()
  await vi.advanceTimersByTimeAsync(3500)
  expect(Socket.instance).toBe(socket)
  expect(client.getState().status).not.toBe('connected')
  finish({ ok: true })
  await pending
  expect((await client.getSettings()).paired).toBe(false)
})
