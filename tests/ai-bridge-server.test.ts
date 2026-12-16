import { expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
// @ts-expect-error 参考服务是可直接下载运行的单文件 mjs，没有单独类型声明
import { createAiBridgeServer } from '../public/dev/xtab-ai.mjs'

const WebSocketImpl = (globalThis as any).WebSocket

function openSocket(url: string) {
  const socket = new WebSocketImpl(url)
  const opened = new Promise<void>((resolve, reject) => {
    socket.addEventListener('open', () => resolve(), { once: true })
    socket.addEventListener('error', (error: any) => reject(error), { once: true })
  })
  return { socket, opened }
}

function nextMessage(socket: any, predicate: (data: any) => boolean, timeout = 3000): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.removeEventListener('message', onMessage)
      reject(Error('等待 WebSocket 消息超时'))
    }, timeout)
    const onMessage = (event: any) => {
      let data: any
      try {
        data = JSON.parse(String(event.data))
      } catch {
        return
      }
      if (!predicate(data)) return
      clearTimeout(timer)
      socket.removeEventListener('message', onMessage)
      resolve(data)
    }
    socket.addEventListener('message', onMessage)
  })
}

async function waitForEvent(base: string, headers: Record<string, string>, predicate: (event: any) => boolean, after = 0) {
  let cursor = after
  for (let attempt = 0; attempt < 12; attempt++) {
    const response = await fetch(base + '/events?after=' + cursor, { headers })
    const data = await response.json()
    const found = data.events.find(predicate)
    if (found) return found
    cursor = data.cursor
  }
  throw Error('等待桥接事件超时')
}

it('桥接服务支持配对、WebSocket 命令、多浏览器与 HTTP 退回', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xtab-ai-'))
  const app = await createAiBridgeServer({
    port: 0,
    stateFile: path.join(dir, 'state.json'),
    logger: false,
  })
  const base = 'http://127.0.0.1:' + app.port + '/xtab-ai'
  const admin = { Authorization: 'Bearer ' + app.adminToken, 'Content-Type': 'application/json' }
  const sockets: any[] = []
  try {
    const hello = await fetch(base + '/hello').then((response) => response.json())
    expect(hello).toMatchObject({ protocol: 'xtab-ai/1', port: app.port })
    expect(hello.pairId).toBe(app.pairId)

    const pair = (id: string, label: string) =>
      fetch(base + '/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pairId: app.pairId, browser: { id, label, browser: 'chrome', version: '131', kind: 'extension' } }),
      }).then((response) => response.json())

    const first = await pair('b1', 'Chrome')
    expect(first.token).toBeTruthy()

    const ws1 = openSocket('ws://127.0.0.1:' + app.port + '/xtab-ai/socket')
    sockets.push(ws1.socket)
    await ws1.opened
    const ready = nextMessage(ws1.socket, (data) => data.type === 'ready')
    ws1.socket.send(
      JSON.stringify({
        type: 'auth',
        token: first.token,
        browser: { id: 'b1', label: 'Chrome', browser: 'chrome', version: '131', kind: 'extension' },
        session: 's1',
        lastCommand: 0,
      }),
    )
    await ready

    // 即使只连了一个浏览器，显式识别码不存在时也不能回退到该浏览器。
    const missingTarget = await fetch(base + '/command', {
      method: 'POST',
      headers: admin,
      body: JSON.stringify({ browserId: 'offline-profile', method: 'status', params: {} }),
    })
    expect(missingTarget.status).toBe(409)
    expect(await missingTarget.json()).toMatchObject({ error: '目标浏览器未连接' })

    const commandsPromise = nextMessage(ws1.socket, (data) => data.type === 'commands')
    const commandResponse = await fetch(base + '/command', {
      method: 'POST',
      headers: admin,
      body: JSON.stringify({ browserId: 'b1', method: 'status', params: {} }),
    })
    const command = await commandResponse.json()
    expect(commandResponse.status, JSON.stringify(command)).toBe(202)
    expect(command.browserId).toBe('b1')
    const commands = await commandsPromise
    expect(commands.commands[0]).toMatchObject({ id: command.id, method: 'status' })
    ws1.socket.send(JSON.stringify({ type: 'result', id: command.id, commandSeq: command.seq, ok: true, value: { ok: 1 } }))
    const result = await waitForEvent(base, admin, (event) => event.type === 'result' && event.commandSeq === command.seq)
    expect(result).toMatchObject({ ok: true, value: { ok: 1 }, browserId: 'b1' })

    // 新工具必须真正通过服务端白名单和 WebSocket 到达浏览器。
    for (const method of [
      'browser.capabilities',
      'browser.call',
      'browser.subscribe',
      'browser.unsubscribe',
      'browser.events',
      'debugger.attach',
      'debugger.command',
      'debugger.detach',
      'page.evaluate',
      'page.dom',
      'page.screenshot',
      'widget.detail.open',
      'widget.detail.close',
      'widget.detail.update',
      'widget.runtime.status',
    ]) {
      const received = nextMessage(ws1.socket, (data) => data.type === 'commands')
      const response = await fetch(base + '/command', {
        method: 'POST',
        headers: admin,
        body: JSON.stringify({ browserId: 'b1', method, params: { tabId: 7 } }),
      })
      expect(response.status).toBe(202)
      const queued = await response.json()
      expect((await received).commands.some((item: any) => item.id === queued.id && item.method === method)).toBe(true)
      ws1.socket.send(JSON.stringify({ type: 'result', id: queued.id, commandSeq: queued.seq, ok: true, value: { method } }))
      expect(await waitForEvent(base, admin, (event) => event.commandSeq === queued.seq)).toMatchObject({ value: { method } })
    }

    const second = await pair('b2', 'Edge')
    const ws2 = openSocket('ws://127.0.0.1:' + app.port + '/xtab-ai/socket')
    sockets.push(ws2.socket)
    await ws2.opened
    const ready2 = nextMessage(ws2.socket, (data) => data.type === 'ready')
    ws2.socket.send(
      JSON.stringify({
        type: 'auth',
        token: second.token,
        browser: { id: 'b2', label: 'Edge', browser: 'edge', version: '131', kind: 'extension' },
        session: 's2',
        lastCommand: 0,
      }),
    )
    await ready2

    const ambiguous = await fetch(base + '/command', {
      method: 'POST',
      headers: admin,
      body: JSON.stringify({ method: 'status', params: {} }),
    })
    expect(ambiguous.status).toBe(400)
    const ambiguousBody = await ambiguous.json()
    expect(ambiguousBody.browsers.length).toBe(2)

    const targetCommands = nextMessage(ws2.socket, (data) => data.type === 'commands')
    const target = await fetch(base + '/command', {
      method: 'POST',
      headers: admin,
      body: JSON.stringify({ browserId: 'b2', method: 'desktop.groups', params: {} }),
    }).then((response) => response.json())
    const commands2 = await targetCommands
    expect(commands2.commands[0].id).toBe(target.id)
    ws2.socket.send(JSON.stringify({ type: 'result', id: target.id, commandSeq: target.seq, ok: false, error: '测试错误' }))
    const failed = await waitForEvent(base, admin, (event) => event.type === 'result' && event.commandSeq === target.seq)
    expect(failed).toMatchObject({ ok: false, error: '测试错误', browserId: 'b2' })

    const third = await pair('b3', '网页版')
    const exchange = (body: any) =>
      fetch(base + '/exchange', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + third.token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((response) => response.json())
    const idle = await exchange({
      browser: { id: 'b3', label: '网页版', browser: 'chrome', version: '131', kind: 'web' },
      session: 'h1',
      events: [],
      lastCommand: 0,
    })
    expect(idle.ack).toBe(0)
    // HTTP 连接必须收到同一份身份列表，不能只更新 WebSocket 浏览器。
    const httpIdentity = { id: 'http-chat', name: 'Cursor', model: 'http-model' }
    const registerHttp = await fetch(base + '/client', {
      method: 'POST',
      headers: admin,
      body: JSON.stringify({ browserId: 'b3', client: httpIdentity }),
    })
    expect(registerHttp.status).toBe(200)
    const httpCommand = await fetch(base + '/command', {
      method: 'POST',
      headers: admin,
      body: JSON.stringify({ browserId: 'b3', method: 'status', params: {} }),
    }).then((response) => response.json())
    const delivered = await exchange({
      browser: { id: 'b3', label: '网页版', browser: 'chrome', version: '131', kind: 'web' },
      session: 'h1',
      events: [],
      lastCommand: 0,
    })
    expect(delivered.commands[0].id).toBe(httpCommand.id)
    expect(delivered.browsers.find((browser: any) => browser.id === 'b3').clients).toMatchObject([httpIdentity])
    await exchange({
      browser: { id: 'b3', label: '网页版', browser: 'chrome', version: '131', kind: 'web' },
      session: 'h1',
      events: [{ type: 'result', id: httpCommand.id, commandSeq: httpCommand.seq, ok: true, value: { http: true }, seq: 1, session: 'h1' }],
      lastCommand: httpCommand.seq,
    })
    const httpResult = await waitForEvent(base, admin, (event) => event.type === 'result' && event.commandSeq === httpCommand.seq)
    expect(httpResult).toMatchObject({ ok: true, value: { http: true }, browserId: 'b3' })
    const reconnected = await exchange({
      browser: { id: 'b3', label: '网页版', browser: 'chrome', version: '131', kind: 'web' },
      session: 'h2',
      events: [],
      lastCommand: httpCommand.seq,
    })
    expect(reconnected.browsers.find((browser: any) => browser.id === 'b3').clients).toEqual([])

    const bad = openSocket('ws://127.0.0.1:' + app.port + '/xtab-ai/socket')
    sockets.push(bad.socket)
    await bad.opened
    const pairRequired = nextMessage(bad.socket, (data) => data.type === 'pairRequired')
    bad.socket.send(
      JSON.stringify({ type: 'auth', token: 'bad-token', browser: { id: 'bad', label: 'Bad', kind: 'extension' }, session: 'bad' }),
    )
    await pairRequired
  } finally {
    for (const socket of sockets) {
      try {
        socket.close()
      } catch {
        /* 已关闭。 */
      }
    }
    app.close()
    await fs.rm(dir, { recursive: true, force: true })
  }
}, 20000)

it('客户端身份按浏览器和会话隔离，支持心跳、模型切换、退出及超时', async () => {
  // 仅推进清理周期，HTTP/WebSocket 的真实 I/O 与等待超时仍使用真实时钟。
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xtab-ai-identity-'))
  const app = await createAiBridgeServer({ port: 0, stateFile: path.join(dir, 'state.json'), logger: false })
  const base = `http://127.0.0.1:${app.port}/xtab-ai`
  const admin = { Authorization: 'Bearer ' + app.adminToken, 'Content-Type': 'application/json' }
  const sockets: any[] = []
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  const post = (route: string, data: any, headers = admin) => fetch(base + route, { method: 'POST', headers, body: JSON.stringify(data) })
  const list = () => fetch(base + '/browsers', { headers: admin }).then((response) => response.json())
  try {
    for (const id of ['target', 'other']) {
      const browser = { id, label: 'Chrome', browser: 'chrome', kind: 'extension' }
      const pair = await post('/pair', { pairId: app.pairId, browser }).then((response) => response.json())
      const ws = openSocket(`ws://127.0.0.1:${app.port}/xtab-ai/socket`)
      sockets.push(ws.socket)
      await ws.opened
      const ready = nextMessage(ws.socket, (message) => message.type === 'ready')
      ws.socket.send(JSON.stringify({ type: 'auth', token: pair.token, browser, session: id }))
      await ready
    }
    const client = { id: 'chat-a', name: 'Codex', model: 'model-a' }
    expect((await post('/client', { browserId: 'target', client }, { ...admin, Authorization: 'Bearer invalid' })).status).toBe(401)
    expect((await post('/client', { client })).status).toBe(400)
    expect((await post('/client', { browserId: 'offline', client })).status).toBe(409)
    expect((await post('/client', { browserId: 'target', client: { ...client, name: ' ' } })).status).toBe(400)
    expect((await post('/client', { browserId: 'target', client: { ...client, model: 'x'.repeat(161) } })).status).toBe(400)
    const broadcast = nextMessage(
      sockets[0],
      (message) => message.type === 'browsers' && message.browsers.some((b: any) => b.clients?.length),
    )
    const registered = await post('/client', { browserId: 'target', client })
    expect(registered.status).toBe(200)
    expect(await registered.json()).toMatchObject({ client, heartbeatMs: 30000, expiresInMs: 90000 })
    expect((await broadcast).browsers.find((b: any) => b.id === 'target').clients).toMatchObject([client])
    await post('/client', { browserId: 'target', client: { id: 'chat-b', name: 'Cursor', model: '' } })
    await post('/client', { browserId: 'other', client: { id: 'chat-a', name: 'Other', model: 'other-model' } })
    const first = (await list()).browsers
    expect(first.find((b: any) => b.id === 'target').clients).toHaveLength(2)
    expect(first.find((b: any) => b.id === 'other').clients).toMatchObject([{ name: 'Other' }])
    clock.mockReturnValue(now + 60000)
    await post('/client', { browserId: 'target', client: { ...client, model: 'model-b' } })
    let target = (await list()).browsers.find((b: any) => b.id === 'target')
    expect(target.clients.find((c: any) => c.id === 'chat-a')).toMatchObject({ model: 'model-b', connectedAt: now, lastSeen: now + 60000 })
    clock.mockReturnValue(now + 90001)
    const expiredBroadcast = nextMessage(
      sockets[0],
      (message) =>
        message.type === 'browsers' &&
        message.browsers.find((b: any) => b.id === 'target')?.clients?.length === 1 &&
        message.browsers.find((b: any) => b.id === 'other')?.clients?.length === 0,
    )
    await vi.advanceTimersByTimeAsync(15000)
    await expiredBroadcast
    target = (await list()).browsers.find((b: any) => b.id === 'target')
    expect(target.clients).toHaveLength(1)
    expect(target.clients[0].id).toBe('chat-a')
    expect((await post('/client/disconnect', { browserId: 'target', clientId: 'chat-a' })).status).toBe(200)
    expect((await list()).browsers.find((b: any) => b.id === 'target').clients).toEqual([])
    // 会话数量有界；达到上限时已有会话仍可刷新心跳。
    for (let index = 0; index < 16; index++)
      expect((await post('/client', { browserId: 'target', client: { ...client, id: 'cap-' + index } })).status).toBe(200)
    expect((await post('/client', { browserId: 'target', client })).status).toBe(429)
    expect((await post('/client', { browserId: 'target', client: { ...client, id: 'cap-0' } })).status).toBe(200)
  } finally {
    clock.mockRestore()
    for (const socket of sockets) socket.close()
    app.close()
    vi.useRealTimers()
    await fs.rm(dir, { recursive: true, force: true })
  }
}, 15000)
