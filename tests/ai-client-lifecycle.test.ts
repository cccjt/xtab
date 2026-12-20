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

it('已认证通道存活时单次探测失败不切换为等待状态，通道断开才回到等待', async () => {
  const { client, socket, fetchImpl } = await connected(async () => ({}))
  expect(client.getState().status).toBe('awaiting-client')
  // 心跳通道仍认证成功时，探测偶发失败不能把状态切成等待，避免界面在等待与已连接之间闪烁。
  fetchImpl.mockRejectedValue(Error('本机桥接探测失败'))
  await vi.advanceTimersByTimeAsync(60000)
  expect(client.getState().status).toBe('awaiting-client')
  socket.onclose?.()
  expect(client.getState().status).toBe('waiting')
})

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

it('重置连接清空本机配对并通知桥接释放残留占用', async () => {
  store.set('aiBridge', { ...defaultAiBridgeSettings('browser'), enabled: true, token: 'test-token', bridgeId: 'bridge' })
  const calls: string[] = []
  const fetchImpl: any = vi.fn(async (url: string) => {
    calls.push(String(url))
    if (new URL(url).pathname.endsWith('/hello'))
      return { ok: true, status: 200, json: async () => ({ protocol: 'xtab-ai/1', bridgeId: 'bridge', port: 17333, pairId: 'pair-1' }) }
    return { ok: true, status: 200, json: async () => ({ reset: true }) }
  })
  const client = createAiBridgeClient({ mode: 'extension', onState() {}, fetchImpl })
  cleanups.push(() => client.stop())
  expect(await client.resetConnection()).toEqual({ reset: true, outdated: false })
  expect(calls.some((url) => url.endsWith('/xtab-ai/reset'))).toBe(true)
  expect((await client.getSettings()).paired).toBe(false)
  expect(store.get('aiBridge')).toMatchObject({ token: '', bridgeId: '', resetPending: false })
  expect(client.getState().status).toBe('waiting')
})

it('桥接未运行时保留重置待办，桥接出现后自动补发', async () => {
  vi.useFakeTimers()
  store.set('aiBridge', { ...defaultAiBridgeSettings('browser'), enabled: true, token: 'test-token', bridgeId: 'bridge' })
  let online = false
  const fetchImpl: any = vi.fn(async (url: string) => {
    if (!online) throw Error('本机桥接未启动')
    if (new URL(url).pathname.endsWith('/hello'))
      return { ok: true, status: 200, json: async () => ({ protocol: 'xtab-ai/1', bridgeId: 'bridge', port: 17333, pairId: 'pair-1' }) }
    return { ok: true, status: 200, json: async () => ({ reset: true }) }
  })
  const client = createAiBridgeClient({ mode: 'extension', onState() {}, fetchImpl })
  cleanups.push(() => client.stop())
  await client.start()
  await vi.advanceTimersByTimeAsync(0)
  expect(await client.resetConnection()).toEqual({ reset: false, outdated: false })
  expect(store.get('aiBridge').resetPending).toBe(true)
  expect((await client.getSettings()).paired).toBe(false)
  online = true
  client.wake()
  await vi.advanceTimersByTimeAsync(0)
  expect(fetchImpl.mock.calls.some(([url]: any[]) => String(url).endsWith('/xtab-ai/reset'))).toBe(true)
  expect(store.get('aiBridge').resetPending).toBe(false)
  expect(client.getState().status).toBe('waiting')
})

it('本机桥接未启动时按指数退避探测，不再固定每 3 秒请求', async () => {
  vi.useFakeTimers()
  store.set('aiBridge', { ...defaultAiBridgeSettings('browser'), enabled: true })
  const fetchImpl = vi.fn(async () => {
    throw Error('本机桥接未启动')
  })
  const client = createAiBridgeClient({ mode: 'extension', onState() {}, fetchImpl })
  cleanups.push(() => client.stop())
  await client.start()
  await vi.advanceTimersByTimeAsync(0)
  expect(fetchImpl).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(3000)
  expect(fetchImpl).toHaveBeenCalledTimes(2)
  // 第二次失败后等待 6 秒，仍保持原来的 3 秒节奏就会在这里多请求一次。
  await vi.advanceTimersByTimeAsync(5999)
  expect(fetchImpl).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(1)
  expect(fetchImpl).toHaveBeenCalledTimes(3)
})

it('拒绝连接申请后同一申请不重复弹窗，AI 重新申请或重新开启开关后再次确认', async () => {
  vi.useFakeTimers()
  store.set('aiBridge', { ...defaultAiBridgeSettings('browser'), enabled: true })
  let request: any = { requestId: 'request-a', client: { id: 'chat', name: 'Codex', model: 'model-a' } }
  const fetchImpl: any = vi.fn(async (url: string) => {
    if (String(url).endsWith('/pairing/reject')) return { ok: true, json: async () => ({ rejected: true }) }
    return {
      ok: true,
      json: async () => ({ protocol: 'xtab-ai/1', bridgeId: 'bridge', port: 17333, pairId: 'pair-a', pairingRequest: request }),
    }
  })
  const client = createAiBridgeClient({ mode: 'extension', onState() {}, fetchImpl, WebSocketImpl: Socket as any })
  cleanups.push(() => client.stop())
  await client.start()
  await vi.advanceTimersByTimeAsync(0)
  expect(client.getState().status).toBe('pairing')
  expect(client.getState().bridge?.pairingRequest?.requestId).toBe('request-a')
  await client.rejectPairing()
  // 拒绝时通知桥接，后续轮询仍返回同一申请也不再弹窗。
  expect(fetchImpl.mock.calls.some(([url]: any[]) => String(url).endsWith('/pairing/reject'))).toBe(true)
  client.wake()
  await vi.advanceTimersByTimeAsync(0)
  expect(client.getState().status).toBe('waiting')
  // AI 重新申请产生新 ID，自动再次弹出确认。
  request = { requestId: 'request-b', client: { id: 'chat', name: 'Codex', model: 'model-a' } }
  client.wake()
  await vi.advanceTimersByTimeAsync(0)
  expect(client.getState().status).toBe('pairing')
  expect(client.getState().bridge?.pairingRequest?.requestId).toBe('request-b')
  // 重新开启「允许 AI 连接」总开关清除拒绝记录，同一申请可再次弹出确认。
  await client.rejectPairing()
  await client.updateSettings({ enabled: false })
  await client.updateSettings({ enabled: true })
  await vi.advanceTimersByTimeAsync(10)
  expect(client.getState().status).toBe('pairing')
})

it('网页版本机桥接探测走 Worker，未启动桥接时不在主线程发起失败请求', async () => {
  vi.useFakeTimers()
  store.set('aiBridge', { ...defaultAiBridgeSettings('browser'), enabled: true })
  const fetchImpl = vi.fn(async () => {
    throw Error('主线程不应直接探测本机桥接')
  })
  const workers: FakeWorker[] = []
  class FakeWorker {
    onmessage: ((event: any) => void) | null = null
    onerror: ((event: any) => void) | null = null
    messages: any[] = []
    terminated = false
    constructor(public url: string) {
      workers.push(this)
    }
    postMessage(value: any) {
      this.messages.push(value)
      queueMicrotask(() => this.onmessage?.({ data: { ok: false, status: 0, error: 'Failed to fetch' } }))
    }
    terminate() {
      this.terminated = true
    }
  }
  const client = createAiBridgeClient({ mode: 'web', onState() {}, fetchImpl, WorkerImpl: FakeWorker as any })
  cleanups.push(() => client.stop())
  await client.start()
  await vi.advanceTimersByTimeAsync(0)
  expect(fetchImpl).not.toHaveBeenCalled()
  expect(workers).toHaveLength(1)
  expect(workers[0]!.messages[0]).toMatchObject({ url: 'http://127.0.0.1:17333/xtab-ai/hello?browserId=browser', timeout: 2500 })
  expect(workers[0]!.terminated).toBe(true)
  expect(client.getState().status).toBe('waiting')
})

it('网页版 Worker 探测到本机桥接后继续进入配对流程', async () => {
  vi.useFakeTimers()
  store.set('aiBridge', { ...defaultAiBridgeSettings('browser'), enabled: true })
  const fetchImpl = vi.fn()
  class FakeWorker {
    onmessage: ((event: any) => void) | null = null
    onerror: ((event: any) => void) | null = null
    postMessage() {
      queueMicrotask(() =>
        this.onmessage?.({
          data: {
            ok: true,
            status: 200,
            data: {
              protocol: 'xtab-ai/1',
              bridgeId: 'bridge',
              port: 17333,
              pairId: 'pair-1234',
              pairingRequest: { requestId: 'request-1', client: { id: 'chat', name: 'Codex', model: 'model-a' } },
            },
          },
        }),
      )
    }
    terminate() {}
  }
  const client = createAiBridgeClient({ mode: 'web', onState() {}, fetchImpl, WorkerImpl: FakeWorker as any })
  cleanups.push(() => client.stop())
  await client.start()
  await vi.advanceTimersByTimeAsync(0)
  expect(fetchImpl).not.toHaveBeenCalled()
  expect(client.getState().status).toBe('pairing')
  expect(client.getState().bridge?.pairId).toBe('pair-1234')
  expect(client.getState().bridge).toMatchObject({
    pairingRequest: { requestId: 'request-1', client: { id: 'chat', name: 'Codex', model: 'model-a' } },
  })
})

it.each(['extension', 'web'] as const)('%s 配准确认绑定申请 ID，缺失时阻止请求、变化时要求重新确认', async (mode) => {
  vi.useFakeTimers()
  vi.stubGlobal('navigator', { userAgent: 'Chrome/159', platform: 'Win32' })
  store.set('aiBridge', { ...defaultAiBridgeSettings('browser'), enabled: true })
  let request: any = null
  const requests: any[] = []
  const fetchImpl: any = vi.fn(async (url: string, options: any) => {
    if (new URL(url).pathname.endsWith('/hello')) {
      expect(new URL(url).searchParams.get('browserId')).toBe('browser')
      return { ok: true, json: async () => ({ protocol: 'xtab-ai/1', bridgeId: 'bridge', port: 17333, pairId: 'pair', pairingRequest: request }) }
    }
    requests.push(JSON.parse(options.body))
    return { ok: true, json: async () => ({ token: 'test-token', bridgeId: 'bridge' }) }
  })
  const client = createAiBridgeClient({ mode, onState() {}, fetchImpl, WebSocketImpl: Socket as any })
  cleanups.push(() => client.stop())
  await client.start()
  await vi.advanceTimersByTimeAsync(0)
  // 没有申请时不能提交配对。
  await expect(client.pair()).rejects.toThrow('申请')
  expect(requests).toHaveLength(0)
  request = { requestId: 'request-a', client: { id: 'chat', name: 'Codex', model: 'model-a' } }
  client.wake()
  await vi.advanceTimersByTimeAsync(0)
  const confirmation = { bridgeId: 'bridge', pairId: 'pair', browserId: 'browser', requestId: 'request-a' }
  // 申请变化后，旧页面展示的确认不能覆盖后台的新申请。
  request = { requestId: 'request-b', client: { id: 'chat', name: 'Codex', model: 'model-b' } }
  client.wake()
  await vi.advanceTimersByTimeAsync(0)
  await expect(client.pair(confirmation)).rejects.toThrow('连接申请已变化')
  expect(requests).toHaveLength(0)
  await client.pair({ ...confirmation, requestId: 'request-b' })
  expect(requests[0]).toMatchObject({ requestId: 'request-b', browser: { id: 'browser' } })
  expect((await client.getSettings()).paired).toBe(true)
})

it('已配对后仍展示其他客户端的配对申请队列，逐个确认不打断现有连接', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('navigator', { userAgent: 'Chrome/130', platform: 'Win32' })
  store.set('aiBridge', { ...defaultAiBridgeSettings('browser'), enabled: true, token: 'test-token', bridgeId: 'bridge' })
  const queue = [
    { requestId: 'request-a', browserId: 'browser', client: { id: 'chat-a', name: 'Codex', model: 'model-a' } },
    { requestId: 'request-b', browserId: 'browser', client: { id: 'chat-b', name: 'Cursor', model: 'model-b' } },
  ]
  const pairBodies: any[] = []
  const fetchImpl: any = vi.fn(async (url: string, options: any) => {
    if (String(url).endsWith('/pair')) {
      pairBodies.push(JSON.parse(options.body))
      return { ok: true, json: async () => ({ token: 'test-token', bridgeId: 'bridge', reused: true }) }
    }
    return {
      ok: true,
      json: async () => ({ protocol: 'xtab-ai/1', bridgeId: 'bridge', port: 17333, pairId: 'pair', pairingRequests: queue }),
    }
  })
  const client = createAiBridgeClient({ mode: 'extension', onState() {}, fetchImpl, WebSocketImpl: Socket as any })
  cleanups.push(() => client.stop())
  await client.start()
  await vi.advanceTimersByTimeAsync(0)
  Socket.instance.onopen?.()
  Socket.instance.receive({ type: 'ready' })
  // 已连接时 hello 仍返回队列，并随 WebSocket 广播即时更新。
  expect(client.getState().status).toBe('awaiting-client')
  expect(client.getState().bridge?.pairingRequests?.map((item: any) => item.requestId)).toEqual(['request-a', 'request-b'])
  await client.pair({ bridgeId: 'bridge', pairId: 'pair', browserId: 'browser', requestId: 'request-a' })
  expect(pairBodies[0]).toMatchObject({ requestId: 'request-a' })
  expect(client.getState().bridge?.pairingRequests?.map((item: any) => item.requestId)).toEqual(['request-b'])
  // 确认第二个客户端时继续复用同一浏览器连接，不切回等待或重建通道。
  expect(client.getState().status).toBe('awaiting-client')
  Socket.instance.receive({
    type: 'browsers',
    browsers: [{ id: 'browser', clients: [{ id: 'chat-a', name: 'Codex', model: 'model-a' }] }],
    pairingRequests: [{ requestId: 'request-c', browserId: 'browser', client: { id: 'chat-c', name: 'Trae', model: 'model-c' } }],
  })
  expect(client.getState().bridge?.pairingRequests?.map((item: any) => item.requestId)).toEqual(['request-c'])
  await client.pair({ bridgeId: 'bridge', pairId: 'pair', browserId: 'browser', requestId: 'request-c' })
  expect(pairBodies).toHaveLength(2)
  expect(client.getState().bridge?.pairingRequests).toEqual([])
})

it('WebSocket 身份广播只显示本机客户端，注销或断开后清空', async () => {
  const { client, socket } = await connected(vi.fn())
  expect(client.getState().status).toBe('awaiting-client')
  expect(client.getState().sessionStartedAt).toBe(0)
  await vi.advanceTimersByTimeAsync(1000)
  const connectedAt = Date.now()
  socket.receive({
    type: 'browsers',
    browsers: [
      { id: 'other', clients: [{ id: 'wrong', name: 'Wrong', model: 'other-model' }] },
      { id: 'browser', clients: [{ id: 'chat', name: 'Codex', model: 'model-a', connectedAt }, null, { name: 'malformed' }] },
    ],
  })
  expect(client.getState().clients).toMatchObject([{ id: 'chat', name: 'Codex', model: 'model-a' }])
  expect(client.getState().status).toBe('connected')
  expect(client.getState().sessionStartedAt).toBe(connectedAt)
  socket.receive({ type: 'browsers', browsers: [{ id: 'browser', clients: [] }] })
  expect(client.getState().clients).toEqual([])
  expect(client.getState().status).toBe('awaiting-client')
  expect(client.getState().sessionStartedAt).toBe(0)
  socket.receive({ type: 'browsers', browsers: [{ id: 'browser', clients: [{ id: 'chat', name: 'Codex' }] }] })
  expect(client.getState().clients).toEqual([])
  expect(client.getState().status).toBe('awaiting-client')
  // 注销后重新登记按新会话计时，不能沿用浏览器通道或上一会话的时间。
  await vi.advanceTimersByTimeAsync(1000)
  socket.receive({
    type: 'browsers',
    browsers: [{ id: 'browser', clients: [{ id: 'next', name: 'Cursor', model: 'model-b', connectedAt: Date.now() }] }],
  })
  expect(client.getState().status).toBe('connected')
  expect(client.getState().sessionStartedAt).toBe(connectedAt + 1000)
  client.stop()
  expect(client.getState().clients).toEqual([])
})

it('HTTP 回退也接收本机客户端身份，省略列表时不保留旧身份或短暂发布旧的已连接状态', async () => {
  vi.useFakeTimers()
  store.set('aiBridge', { ...defaultAiBridgeSettings('browser'), enabled: true, token: 'token', bridgeId: 'bridge' })
  let clients: any[] | undefined = [{ id: 'chat', name: 'Cursor', model: 'http-model' }]
  const states: any[] = []
  const fetchImpl: any = vi.fn(async (url: string) => {
    // 真实 exchange 是长轮询；模拟等待以避免立即响应造成无界微任务循环。
    if (!new URL(url).pathname.endsWith('/hello')) await new Promise((resolve) => setTimeout(resolve, 750))
    return {
      ok: true,
      json: async () =>
        new URL(url).pathname.endsWith('/hello')
          ? { protocol: 'xtab-ai/1', bridgeId: 'bridge', port: 17333 }
          : { ack: 0, browsers: [{ id: 'browser', clients }], commands: [] },
    }
  })
  const client = createAiBridgeClient({
    mode: 'web',
    onState: (state) => states.push(state),
    fetchImpl,
    WebSocketImpl: class {
      constructor() {
        throw Error('无 WebSocket')
      }
    } as any,
  })
  cleanups.push(() => client.stop())
  await client.start()
  await vi.advanceTimersByTimeAsync(750)
  expect(client.getState().clients).toMatchObject([{ name: 'Cursor', model: 'http-model' }])
  expect(client.getState().status).toBe('connected')
  states.length = 0
  clients = undefined
  await vi.advanceTimersByTimeAsync(1000)
  expect(client.getState().clients).toEqual([])
  expect(client.getState().status).toBe('awaiting-client')
  expect(states.every((state) => state.status === 'awaiting-client')).toBe(true)
})

it('HTTP 断线后迟到命令完成不能恢复已连接状态或缓存身份', async () => {
  vi.useFakeTimers()
  store.set('aiBridge', { ...defaultAiBridgeSettings('browser'), enabled: true, token: 'token', bridgeId: 'bridge' })
  let offline = false
  let finish!: () => void
  const execute = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      }),
  )
  const fetchImpl: any = vi.fn(async (url: string) => {
    if (!new URL(url).pathname.endsWith('/hello')) await new Promise((resolve) => setTimeout(resolve, 750))
    if (offline) throw Error('桥接已退出')
    return {
      ok: true,
      json: async () =>
        new URL(url).pathname.endsWith('/hello')
          ? { protocol: 'xtab-ai/1', bridgeId: 'bridge', port: 17333 }
          : {
              ack: 0,
              browsers: [{ id: 'browser', clients: [{ id: 'chat', name: 'Codex', model: 'model-a' }] }],
              commands: [{ seq: 1, id: '1', method: 'browser.call', params: {} }],
            },
    }
  })
  const client = createAiBridgeClient({
    mode: 'web',
    onState() {},
    fetchImpl,
    browserTools: { execute, reset: vi.fn() },
    WebSocketImpl: class {
      constructor() {
        throw Error('无 WebSocket')
      }
    } as any,
  })
  cleanups.push(() => client.stop())
  await client.start()
  await vi.advanceTimersByTimeAsync(750)
  expect(execute).toHaveBeenCalledOnce()
  offline = true
  await vi.advanceTimersByTimeAsync(750)
  expect(client.getState().status).toBe('waiting')
  finish()
  await vi.advanceTimersByTimeAsync(6001)
  expect(client.getState().status).toBe('waiting')
  expect(client.getState().clients).toEqual([])
  expect(client.getState().browsers).toEqual([])
})

it('撤销配对后丢弃在途 HTTP 响应，不能恢复旧客户端身份', async () => {
  vi.useFakeTimers()
  store.set('aiBridge', { ...defaultAiBridgeSettings('browser'), enabled: true, token: 'token', bridgeId: 'bridge' })
  let complete!: (value: any) => void
  const fetchImpl: any = vi.fn(async (url: string) => {
    if (url.endsWith('/exchange'))
      return new Promise((resolve) => {
        complete = resolve
      })
    return { ok: true, json: async () => ({ protocol: 'xtab-ai/1', bridgeId: 'bridge', port: 17333 }) }
  })
  const client = createAiBridgeClient({
    mode: 'web',
    onState() {},
    fetchImpl,
    WebSocketImpl: class {
      constructor() {
        throw Error('无 WebSocket')
      }
    } as any,
  })
  cleanups.push(() => client.stop())
  await client.start()
  await vi.advanceTimersByTimeAsync(0)
  await client.unpair()
  expect(client.getState().paired).toBe(false)
  complete({
    ok: true,
    json: async () => ({
      ack: 0,
      browsers: [{ id: 'browser', clients: [{ id: 'old', name: 'Codex', model: 'old-model' }] }],
      commands: [],
    }),
  })
  await vi.advanceTimersByTimeAsync(0)
  expect(client.getState().status).toBe('waiting')
  expect(client.getState().clients).toEqual([])
})

it('首次允许成功后按客户端名称记住信任，同名客户端新对话自动确认不再弹窗', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('navigator', { userAgent: 'Chrome/159', platform: 'Win32' })
  store.set('aiBridge', { ...defaultAiBridgeSettings('browser'), enabled: true })
  let request: any = { requestId: 'request-a', browserId: 'browser', client: { id: 'chat-1', name: 'Codex', model: 'model-a' } }
  const pairBodies: any[] = []
  const states: any[] = []
  const fetchImpl: any = vi.fn(async (url: string, options: any) => {
    if (String(url).includes('/hello')) {
      return {
        ok: true,
        json: async () => ({
          protocol: 'xtab-ai/1',
          bridgeId: 'bridge',
          port: 17333,
          pairId: 'pair',
          pairingRequests: request ? [request] : [],
        }),
      }
    }
    pairBodies.push(JSON.parse(options.body))
    return { ok: true, json: async () => ({ token: 'token-1', bridgeId: 'bridge' }) }
  })
  const client = createAiBridgeClient({
    mode: 'extension',
    onState: (state) => states.push(state),
    fetchImpl,
    WebSocketImpl: Socket as any,
  })
  cleanups.push(() => client.stop())
  await client.start()
  await vi.advanceTimersByTimeAsync(0)
  expect(client.getState().status).toBe('pairing')
  expect(client.getState().bridge?.pairingRequest?.requestId).toBe('request-a')
  // 首次手动允许并配对成功：写入同名信任记录。
  await client.pair({ bridgeId: 'bridge', pairId: 'pair', browserId: 'browser', requestId: 'request-a' })
  expect(pairBodies.map((body) => body.requestId)).toEqual(['request-a'])
  expect(store.get('aiBridge').trustedClients).toMatchObject([{ name: 'Codex', model: 'model-a' }])
  // 新对话更换会话 ID 与模型，只要客户端名称相同就自动确认，不进入待确认状态。
  states.length = 0
  request = { requestId: 'request-b', browserId: 'browser', client: { id: 'chat-2', name: 'Codex', model: 'model-b' } }
  client.wake()
  await vi.advanceTimersByTimeAsync(0)
  expect(pairBodies.map((body) => body.requestId)).toEqual(['request-a', 'request-b'])
  expect(states.some((state) => state.status === 'pairing')).toBe(false)
  expect(states.some((state) => state.bridge?.pairingRequest?.requestId === 'request-b')).toBe(false)
  expect(client.getState().bridge?.pairingRequests).toEqual([])
  expect(client.getState().paired).toBe(true)
  // 未信任过的客户端名称仍进入原有弹窗确认流程。
  request = { requestId: 'request-c', browserId: 'browser', client: { id: 'chat-3', name: 'Cursor', model: 'model-c' } }
  client.wake()
  await vi.advanceTimersByTimeAsync(0)
  expect(pairBodies).toHaveLength(2)
  expect(client.getState().bridge?.pairingRequest?.requestId).toBe('request-c')
})

it('已连接时广播收到的同名信任申请自动确认且不打断连接，未信任申请仍弹窗', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('navigator', { userAgent: 'Chrome/159', platform: 'Win32' })
  store.set('aiBridge', {
    ...defaultAiBridgeSettings('browser'),
    enabled: true,
    token: 'test-token',
    bridgeId: 'bridge',
    trustedClients: [{ name: 'Codex', model: 'model-a', approvedAt: 1 }],
  })
  const pairBodies: any[] = []
  const states: any[] = []
  const fetchImpl: any = vi.fn(async (url: string, options: any) => {
    if (String(url).endsWith('/pair')) {
      pairBodies.push(JSON.parse(options.body))
      return { ok: true, json: async () => ({ token: 'test-token', bridgeId: 'bridge', reused: true }) }
    }
    return {
      ok: true,
      json: async () => ({ protocol: 'xtab-ai/1', bridgeId: 'bridge', port: 17333, pairId: 'pair', pairingRequests: [] }),
    }
  })
  const client = createAiBridgeClient({
    mode: 'extension',
    onState: (state) => states.push(state),
    fetchImpl,
    WebSocketImpl: Socket as any,
  })
  cleanups.push(() => client.stop())
  await client.start()
  await vi.advanceTimersByTimeAsync(0)
  Socket.instance.onopen?.()
  Socket.instance.receive({ type: 'ready' })
  expect(client.getState().status).toBe('awaiting-client')
  states.length = 0
  const trusted = { requestId: 'request-w', browserId: 'browser', client: { id: 'chat-2', name: 'Codex', model: 'model-b' } }
  Socket.instance.receive({ type: 'browsers', browsers: [], pairingRequests: [trusted] })
  // 自动确认在途时不暴露弹窗申请。
  expect(client.getState().bridge?.pairingRequests).toEqual([])
  await vi.advanceTimersByTimeAsync(0)
  expect(pairBodies.map((body) => body.requestId)).toEqual(['request-w'])
  expect(client.getState().status).toBe('awaiting-client')
  expect(states.some((state) => state.bridge?.pairingRequest?.requestId === 'request-w')).toBe(false)
  // 未信任客户端仍按队列弹窗且不会自动提交配对。
  const untrusted = { requestId: 'request-u', browserId: 'browser', client: { id: 'chat-3', name: 'Cursor', model: 'model-c' } }
  Socket.instance.receive({ type: 'browsers', browsers: [], pairingRequests: [untrusted] })
  await vi.advanceTimersByTimeAsync(0)
  expect(pairBodies).toHaveLength(1)
  expect(client.getState().bridge?.pairingRequest?.requestId).toBe('request-u')
})

it('信任客户端的自动确认失败两次后回退手动弹窗，用户拒绝会移除信任记录', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('navigator', { userAgent: 'Chrome/159', platform: 'Win32' })
  store.set('aiBridge', {
    ...defaultAiBridgeSettings('browser'),
    enabled: true,
    trustedClients: [{ name: 'Codex', model: 'model-a', approvedAt: 1 }],
  })
  const request = { requestId: 'request-fail', browserId: 'browser', client: { id: 'chat', name: 'Codex', model: 'model-a' } }
  const pairBodies: any[] = []
  const fetchImpl: any = vi.fn(async (url: string, options: any) => {
    if (String(url).endsWith('/pair')) {
      pairBodies.push(JSON.parse(options.body))
      return { ok: false, status: 409, json: async () => ({ error: '连接申请已失效，请在 AI 客户端重新申请连接' }) }
    }
    if (String(url).endsWith('/pairing/reject')) return { ok: true, json: async () => ({ rejected: true }) }
    return {
      ok: true,
      json: async () => ({ protocol: 'xtab-ai/1', bridgeId: 'bridge', port: 17333, pairId: 'pair', pairingRequests: [request] }),
    }
  })
  const client = createAiBridgeClient({ mode: 'extension', onState() {}, fetchImpl, WebSocketImpl: Socket as any })
  cleanups.push(() => client.stop())
  await client.start()
  await vi.advanceTimersByTimeAsync(0)
  // 第一次失效后唤醒并再次自动尝试，仍失败后保留申请由用户手动确认。
  expect(pairBodies).toHaveLength(2)
  expect(client.getState().status).toBe('pairing')
  expect(client.getState().bridge?.pairingRequest?.requestId).toBe('request-fail')
  await client.rejectPairing()
  expect(store.get('aiBridge').trustedClients).toEqual([])
  expect(client.getState().status).toBe('waiting')
})

it('断开并撤销配对时清空所有信任记录，之后同名客户端仍需手动允许', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('navigator', { userAgent: 'Chrome/159', platform: 'Win32' })
  store.set('aiBridge', {
    ...defaultAiBridgeSettings('browser'),
    enabled: true,
    token: 'test-token',
    bridgeId: 'bridge',
    trustedClients: [
      { name: 'Codex', model: 'model-a', approvedAt: 1 },
      { name: 'Trae', model: 'model-b', approvedAt: 2 },
    ],
  })
  let request: any = null
  const pairBodies: any[] = []
  const fetchImpl: any = vi.fn(async (url: string, options: any) => {
    if (String(url).endsWith('/unpair')) return { ok: true, json: async () => ({ ok: true }) }
    if (String(url).endsWith('/pair')) {
      pairBodies.push(JSON.parse(options.body))
      return { ok: true, json: async () => ({ token: 'test-token', bridgeId: 'bridge' }) }
    }
    return {
      ok: true,
      json: async () => ({ protocol: 'xtab-ai/1', bridgeId: 'bridge', port: 17333, pairId: 'pair', pairingRequests: request ? [request] : [] }),
    }
  })
  const client = createAiBridgeClient({ mode: 'extension', onState() {}, fetchImpl, WebSocketImpl: Socket as any })
  cleanups.push(() => client.stop())
  await client.start()
  await vi.advanceTimersByTimeAsync(0)
  await client.unpair()
  expect(store.get('aiBridge').trustedClients).toEqual([])
  // 撤销后同一客户端重新申请必须再次弹窗，不能自动配对。
  request = { requestId: 'request-again', browserId: 'browser', client: { id: 'chat-new', name: 'Codex', model: 'model-a' } }
  client.wake()
  await vi.advanceTimersByTimeAsync(0)
  expect(pairBodies).toEqual([])
  expect(client.getState().status).toBe('pairing')
  expect(client.getState().bridge?.pairingRequest?.requestId).toBe('request-again')
})

it('重置连接同样清空信任记录', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('navigator', { userAgent: 'Chrome/159', platform: 'Win32' })
  store.set('aiBridge', {
    ...defaultAiBridgeSettings('browser'),
    enabled: true,
    trustedClients: [{ name: 'Codex', model: 'model-a', approvedAt: 1 }],
  })
  const fetchImpl: any = vi.fn(async (url: string) => {
    if (String(url).endsWith('/reset')) return { ok: true, json: async () => ({ reset: true }) }
    return {
      ok: true,
      json: async () => ({ protocol: 'xtab-ai/1', bridgeId: 'bridge', port: 17333, pairId: 'pair', pairingRequests: [] }),
    }
  })
  const client = createAiBridgeClient({ mode: 'extension', onState() {}, fetchImpl, WebSocketImpl: Socket as any })
  cleanups.push(() => client.stop())
  await client.start()
  await vi.advanceTimersByTimeAsync(0)
  await client.resetConnection()
  expect(store.get('aiBridge').trustedClients).toEqual([])
})
