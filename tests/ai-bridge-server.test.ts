import { expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
// @ts-expect-error 参考服务是可直接下载运行的单文件 mjs，没有单独类型声明
import { createAiBridgeServer } from '../public/dev/xtab-ai.mjs'

const WebSocketImpl = (globalThis as any).WebSocket
const testIdentity = { 'X-XTab-Client-Id': 'test-chat', 'X-XTab-Client-Name': 'TestClient', 'X-XTab-Client-Model': 'test-model' }

/** 通过真实管理请求预先上报身份，再读取浏览器实际确认的版本。 */
async function preparePairing(base: string, app: any, browserId: string) {
  await fetch(base + '/browsers?browserId=' + browserId, { headers: { Authorization: 'Bearer ' + app.adminToken, ...testIdentity } })
  return (await fetch(base + '/hello?browserId=' + browserId).then((response) => response.json())).pairingRevision
}

it('配对前按目标浏览器展示客户端和模型，缺失、过期或身份变化必须重新确认', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xtab-ai-pairing-'))
  const app = await createAiBridgeServer({ port: 0, stateFile: path.join(dir, 'state.json'), logger: false })
  const base = `http://127.0.0.1:${app.port}/xtab-ai`
  const admin = { Authorization: 'Bearer ' + app.adminToken, ...testIdentity }
  const hello = (id = 'target') => fetch(base + '/hello?browserId=' + id).then((response) => response.json())
  const pair = (pairingRevision = '') =>
    fetch(base + '/pair', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairId: app.pairId, browser: { id: 'target', label: 'Chrome', kind: 'web' }, pairingRevision }),
    })
  const clock = vi.spyOn(Date, 'now')
  try {
    expect((await pair()).status).toBe(409)
    expect((await hello()).pairingClients).toEqual([])
    expect((await fetch(base + '/browsers?browserId=target', { headers: { ...admin, Authorization: 'Bearer wrong' } })).status).toBe(401)
    expect((await hello()).pairingClients).toEqual([])
    await fetch(base + '/browsers?browserId=target', { headers: admin })
    const first = await hello()
    expect(first.pairingClients).toMatchObject([{ id: 'test-chat', name: 'TestClient', model: 'test-model' }])
    expect(first.pairingRevision).toBeTruthy()
    expect((await hello('other')).pairingClients).toEqual([])
    expect((await fetch(base + '/hello').then((response) => response.json())).pairingClients).toEqual([])
    await fetch(base + '/browsers?browserId=other', { headers: admin })
    const cancelled = await fetch(base + '/client/disconnect', {
      method: 'POST',
      headers: { ...admin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ browserId: 'other', clientId: 'test-chat' }),
    })
    expect(cancelled.status).toBe(200)
    expect((await hello('other')).pairingClients).toEqual([])
    expect((await hello()).pairingRevision).toBe(first.pairingRevision)
    // 同一身份的普通请求不使用户正在确认的弹窗失效；切换模型则必须重新确认。
    await fetch(base + '/browsers?browserId=target', { headers: admin })
    expect((await hello()).pairingRevision).toBe(first.pairingRevision)
    await fetch(base + '/browsers?browserId=target', { headers: { ...admin, 'X-XTab-Client-Model': 'next-model' } })
    const changed = await hello()
    expect(changed.pairingClients[0].model).toBe('next-model')
    expect((await pair(first.pairingRevision)).status).toBe(409)
    clock.mockReturnValue(Date.now() + 10 * 60 * 1000 + 1)
    expect((await hello()).pairingClients).toEqual([])
    expect((await pair(changed.pairingRevision)).status).toBe(409)
    await fetch(base + '/browsers?browserId=target', { headers: admin })
    const current = await hello()
    const accepted = await pair(current.pairingRevision)
    expect(accepted.status).toBe(200)
    expect((await accepted.json()).token).toBeTruthy()
  } finally {
    clock.mockRestore()
    app.close()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

it('已有令牌重连后注销会话，再次断线不能恢复离线期间的待配对身份', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xtab-ai-repair-'))
  const app = await createAiBridgeServer({ port: 0, stateFile: path.join(dir, 'state.json'), logger: false })
  const base = `http://127.0.0.1:${app.port}/xtab-ai`
  const admin = { Authorization: 'Bearer ' + app.adminToken, ...testIdentity }
  const browser = { id: 'target', label: 'Chrome', kind: 'web' }
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  try {
    const pairingRevision = await preparePairing(base, app, browser.id)
    const paired = await fetch(base + '/pair', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ browser, pairId: app.pairId, pairingRevision }),
    }).then((response) => response.json())
    // 浏览器离线期间登记，随后直接使用已有令牌恢复通道，不再经过 /pair。
    await fetch(base + '/browsers?browserId=target', { headers: admin })
    await fetch(base + '/exchange', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + paired.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ browser, session: 'restored', events: [] }),
    })
    await fetch(base + '/browsers?browserId=target', { headers: admin })
    await fetch(base + '/client/disconnect', {
      method: 'POST',
      headers: { ...admin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ browserId: 'target', clientId: 'test-chat' }),
    })
    clock.mockReturnValue(now + 60001)
    await vi.advanceTimersByTimeAsync(15000)
    const hello = await fetch(base + '/hello?browserId=target').then((response) => response.json())
    expect(hello.browsers).toBe(0)
    expect(hello.pairingClients).toEqual([])
    expect(hello.pairingRevision).toBe('')
  } finally {
    clock.mockRestore()
    app.close()
    vi.useRealTimers()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

it('首次接入和后续管理请求必须同时上报会话、客户端与模型，拒绝请求不登记或下发命令', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xtab-ai-required-identity-'))
  const app = await createAiBridgeServer({ port: 0, stateFile: path.join(dir, 'state.json'), logger: false })
  const base = `http://127.0.0.1:${app.port}/xtab-ai`
  const auth = { Authorization: 'Bearer ' + app.adminToken, 'Content-Type': 'application/json' }
  const identity = { 'X-XTab-Client-Id': 'chat', 'X-XTab-Client-Name': 'Codex', 'X-XTab-Client-Model': 'model-a' }
  const browser = { id: 'target', label: 'Chrome', kind: 'web' }
  try {
    const paired = await fetch(base + '/pair', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ pairId: app.pairId, browser, pairingRevision: await preparePairing(base, app, browser.id) }),
    }).then((response) => response.json())
    const exchange = () =>
      fetch(base + '/exchange', {
        method: 'POST',
        headers: { ...auth, Authorization: 'Bearer ' + paired.token },
        body: JSON.stringify({ browser, session: 'session', events: [] }),
      }).then((response) => response.json())
    await exchange()
    // 身份为空、缺字段、编码后空白或控制字符时，所有管理入口均应拒绝。
    const invalid: Record<string, string>[] = [
      {},
      ...Object.keys(identity).flatMap((key) => {
        const missing: Record<string, string> = { ...identity }
        delete missing[key]
        return [missing, { ...identity, [key]: ' ' }]
      }),
      { ...identity, 'X-XTab-Client-Model': '%20' },
      { ...identity, 'X-XTab-Client-Name': '%00' },
    ]
    for (const headers of invalid) {
      for (const route of ['/browsers', '/status', '/events', '/command']) {
        const response = await fetch(base + route, {
          method: route === '/command' ? 'POST' : 'GET',
          headers: { ...auth, ...headers },
          ...(route === '/command' ? { body: JSON.stringify({ browserId: 'target', method: 'status' }) } : {}),
        })
        expect(response.status, route + ' ' + JSON.stringify(headers)).toBe(400)
        expect((await response.json()).error).toMatch(/x-xtab-client-/i)
      }
    }
    const untouched = await exchange()
    expect(untouched.browsers[0].clients).toEqual([])
    expect(untouched.commands).toEqual([])
    const connected = await fetch(base + '/browsers?browserId=target', { headers: { ...auth, ...identity } })
    expect(connected.status).toBe(200)
    expect((await connected.json()).browsers[0].clients).toMatchObject([{ id: 'chat', name: 'Codex', model: 'model-a' }])
    // 已登记也不能靠旧模型通过后续请求，避免切换模型后显示过时身份。
    const incomplete = await fetch(base + '/command', {
      method: 'POST',
      headers: { ...auth, 'X-XTab-Client-Id': 'chat', 'X-XTab-Client-Name': 'Codex' },
      body: JSON.stringify({ browserId: 'target', method: 'status' }),
    })
    expect(incomplete.status).toBe(400)
    expect((await exchange()).commands).toEqual([])
  } finally {
    app.close()
    await fs.rm(dir, { recursive: true, force: true })
  }
}, 15000)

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
  const admin = { Authorization: 'Bearer ' + app.adminToken, 'Content-Type': 'application/json', ...testIdentity }
  const sockets: any[] = []
  try {
    const hello = await fetch(base + '/hello').then((response) => response.json())
    expect(hello).toMatchObject({ protocol: 'xtab-ai/1', port: app.port })
    expect(hello.pairId).toBe(app.pairId)

    const pair = async (id: string, label: string) =>
      fetch(base + '/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairId: app.pairId,
          browser: { id, label, browser: 'chrome', version: '131', kind: 'extension' },
          pairingRevision: await preparePairing(base, app, id),
        }),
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
    const registerHttp = await fetch(base + '/browsers?browserId=b3', {
      headers: {
        ...admin,
        'X-XTab-Client-Id': httpIdentity.id,
        'X-XTab-Client-Name': httpIdentity.name,
        'X-XTab-Client-Model': httpIdentity.model,
      },
    })
    expect(registerHttp.status).toBe(200)
    const httpCommand = await fetch(base + '/command', {
      method: 'POST',
      headers: {
        ...admin,
        'X-XTab-Client-Id': httpIdentity.id,
        'X-XTab-Client-Name': httpIdentity.name,
        'X-XTab-Client-Model': httpIdentity.model,
      },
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

it('客户端身份随管理请求更新，按浏览器和会话隔离，支持模型切换、退出及空闲清理', async () => {
  // 仅推进清理周期，HTTP/WebSocket 的真实 I/O 与等待超时仍使用真实时钟。
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xtab-ai-identity-'))
  const app = await createAiBridgeServer({ port: 0, stateFile: path.join(dir, 'state.json'), logger: false })
  const base = `http://127.0.0.1:${app.port}/xtab-ai`
  const admin = { Authorization: 'Bearer ' + app.adminToken, 'Content-Type': 'application/json', ...testIdentity }
  const sockets: any[] = []
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  const post = (route: string, data: any, headers = admin) => fetch(base + route, { method: 'POST', headers, body: JSON.stringify(data) })
  // 使用正常管理请求登记身份，无需额外保活请求。
  const register = (browserId: string, client: { id: string; name: string; model: string }, headers = admin) =>
    fetch(base + '/browsers?browserId=' + browserId, {
      headers: { ...headers, 'X-XTab-Client-Id': client.id, 'X-XTab-Client-Name': client.name, 'X-XTab-Client-Model': client.model },
    })
  // 只检查快照，不把检查会话登记到目标浏览器。
  const list = () =>
    fetch(base + '/browsers', { headers: { ...admin, 'X-XTab-Browser-Id': 'inspector-offline' } }).then((response) => response.json())
  try {
    for (const id of ['target', 'other']) {
      const browser = { id, label: 'Chrome', browser: 'chrome', kind: 'extension' }
      const pair = await post('/pair', { pairId: app.pairId, browser, pairingRevision: await preparePairing(base, app, id) }).then(
        (response) => response.json(),
      )
      const ws = openSocket(`ws://127.0.0.1:${app.port}/xtab-ai/socket`)
      sockets.push(ws.socket)
      await ws.opened
      const ready = nextMessage(ws.socket, (message) => message.type === 'ready')
      ws.socket.send(JSON.stringify({ type: 'auth', token: pair.token, browser, session: id }))
      await ready
    }
    const client = { id: 'chat-a', name: 'Codex', model: 'model-a' }
    // 旧心跳入口已移除，不能再登记身份；鉴权与非法身份校验由正常管理接口处理。
    expect((await post('/client', { browserId: 'target', client })).status).toBe(404)
    expect((await register('target', client, { ...admin, Authorization: 'Bearer invalid' })).status).toBe(401)
    await register('offline', client)
    await register('target', { ...client, name: 'x'.repeat(81) })
    await register('target', { ...client, model: 'x'.repeat(161) })
    expect((await list()).browsers.every((b: any) => b.clients.length === 0)).toBe(true)
    const broadcast = nextMessage(
      sockets[0],
      (message) => message.type === 'browsers' && message.browsers.some((b: any) => b.clients?.length),
    )
    const registered = await register('target', client)
    expect(registered.status).toBe(200)
    expect((await registered.json()).browsers.find((b: any) => b.id === 'target').clients).toMatchObject([client])
    expect((await broadcast).browsers.find((b: any) => b.id === 'target').clients).toMatchObject([client])
    await register('target', { id: 'chat-b', name: 'Cursor', model: 'cursor-model' })
    await register('other', { id: 'chat-a', name: 'Other', model: 'other-model' })
    const first = (await list()).browsers
    expect(first.find((b: any) => b.id === 'target').clients).toHaveLength(2)
    expect(first.find((b: any) => b.id === 'other').clients).toMatchObject([{ name: 'Other' }])
    clock.mockReturnValue(now + 60000)
    await register('target', { ...client, model: 'model-b' })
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
    // 注销仍校验管理令牌、目标与会话字段，且允许重复注销。
    expect(
      (await post('/client/disconnect', { browserId: 'target', clientId: 'chat-a' }, { ...admin, Authorization: 'Bearer invalid' })).status,
    ).toBe(401)
    expect((await post('/client/disconnect', { clientId: 'chat-a' })).status).toBe(400)
    // 尚未连接的目标也可以注销已登记的待配对身份。
    expect((await post('/client/disconnect', { browserId: 'offline', clientId: 'chat-a' })).status).toBe(200)
    expect((await post('/client/disconnect', { browserId: 'never-registered', clientId: 'chat-a' })).status).toBe(409)
    expect((await post('/client/disconnect', { browserId: 'target', clientId: '' })).status).toBe(400)
    expect((await post('/client/disconnect', { browserId: 'target', clientId: 'chat-a' })).status).toBe(200)
    // 会话数量有界；不能登记的新身份必须拒绝，已有会话仍可更新。
    for (let index = 0; index < 16; index++) expect((await register('target', { ...client, id: 'cap-' + index })).status).toBe(200)
    expect((await register('target', client)).status).toBe(400)
    expect((await list()).browsers.find((b: any) => b.id === 'target').clients).toHaveLength(16)
    expect((await list()).browsers.find((b: any) => b.id === 'target').clients.some((c: any) => c.id === client.id)).toBe(false)
    await register('target', { ...client, id: 'cap-0', model: 'updated' })
    expect((await list()).browsers.find((b: any) => b.id === 'target').clients.find((c: any) => c.id === 'cap-0').model).toBe('updated')
  } finally {
    clock.mockRestore()
    for (const socket of sockets) socket.close()
    app.close()
    vi.useRealTimers()
    await fs.rm(dir, { recursive: true, force: true })
  }
}, 15000)

it('管理请求头可自动登记、更新客户端身份，注销不重新登记，空闲后操作可恢复身份', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xtab-ai-header-identity-'))
  const app = await createAiBridgeServer({ port: 0, stateFile: path.join(dir, 'state.json'), logger: false })
  const base = `http://127.0.0.1:${app.port}/xtab-ai`
  const admin = { Authorization: 'Bearer ' + app.adminToken, 'Content-Type': 'application/json', ...testIdentity }
  const sockets: any[] = []
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  const connect = async (id: string) => {
    const browser = { id, label: 'Chrome', browser: 'chrome', kind: 'extension' }
    const pair = await fetch(base + '/pair', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairId: app.pairId, browser, pairingRevision: await preparePairing(base, app, id) }),
    }).then((response) => response.json())
    const ws = openSocket(`ws://127.0.0.1:${app.port}/xtab-ai/socket`)
    sockets.push(ws.socket)
    await ws.opened
    const ready = nextMessage(ws.socket, (message) => message.type === 'ready')
    ws.socket.send(JSON.stringify({ type: 'auth', token: pair.token, browser, session: id }))
    await ready
  }
  const list = () =>
    fetch(base + '/browsers', { headers: { ...admin, 'X-XTab-Browser-Id': 'inspector-offline' } }).then((response) => response.json())
  const targetClients = async (id = 'target') => (await list()).browsers.find((b: any) => b.id === id)?.clients || []
  const identity = { 'X-XTab-Client-Id': 'header-a', 'X-XTab-Client-Name': 'Codex', 'X-XTab-Client-Model': 'model-a' }
  try {
    await connect('target')
    // 单浏览器且未指定浏览器时，任意管理请求带身份头即自动登记。
    expect((await fetch(base + '/status', { headers: { ...admin, ...identity } })).status).toBe(200)
    expect(await targetClients()).toMatchObject([{ id: 'header-a', name: 'Codex', model: 'model-a', connectedAt: now, lastSeen: now }])

    // /events 请求同样续期；名称支持 encodeURIComponent 编码，模型每次明确上报。
    clock.mockReturnValue(now + 60000)
    const events = await fetch(base + '/events?after=0&browserId=target', {
      headers: { ...admin, ...identity, 'X-XTab-Client-Name': encodeURIComponent('测试客户端') },
    }).then((response) => response.json())
    expect(events.browsers.find((b: any) => b.id === 'target').clients[0]).toMatchObject({
      id: 'header-a',
      name: '测试客户端',
      model: 'model-a',
      connectedAt: now,
      lastSeen: now + 60000,
    })

    // 多个浏览器时必须用 query、X-XTab-Browser-Id 或命令体指定目标，不能模糊登记。
    await connect('other')
    clock.mockReturnValue(now + 120000)
    await fetch(base + '/status', { headers: { ...admin, ...identity } })
    expect(await targetClients()).toMatchObject([{ id: 'header-a', lastSeen: now + 60000 }])
    expect(await targetClients('other')).toEqual([])

    await fetch(base + '/status?browserId=other', { headers: { ...admin, ...identity } })
    expect(await targetClients('other')).toMatchObject([{ id: 'header-a', name: 'Codex', model: 'model-a', lastSeen: now + 120000 }])

    await fetch(base + '/status', {
      headers: { ...admin, 'X-XTab-Browser-Id': 'target', 'X-XTab-Client-Id': 'header-b', 'X-XTab-Client-Name': 'Cursor' },
    })
    expect((await targetClients()).find((client: any) => client.id === 'header-b')).toMatchObject({
      name: 'Cursor',
      model: 'test-model',
      connectedAt: now + 120000,
      lastSeen: now + 120000,
    })

    // 非法身份头明确拒绝，不能产生新的客户端登记。
    const bad = await fetch(base + '/status', {
      headers: { ...admin, 'X-XTab-Client-Id': 'bad', 'X-XTab-Client-Name': 'x'.repeat(81) },
    })
    expect(bad.status).toBe(400)
    expect((await list()).browsers.every((b: any) => !b.clients?.some((client: any) => client.id === 'bad'))).toBe(true)

    // POST /command 也自动登记，且命令正常下发/回传。
    const commandsPromise = nextMessage(
      sockets[0],
      (message) => message.type === 'commands' && message.commands.some((command: any) => command.method === 'status'),
    )
    const commandResponse = await fetch(base + '/command', {
      method: 'POST',
      headers: { ...admin, 'X-XTab-Client-Id': 'header-c', 'X-XTab-Client-Name': 'CommandClient' },
      body: JSON.stringify({ browserId: 'target', method: 'status', params: {} }),
    })
    const command = await commandResponse.json()
    expect(commandResponse.status).toBe(202)
    await commandsPromise
    sockets[0].send(JSON.stringify({ type: 'result', id: command.id, commandSeq: command.seq, ok: true, value: { ok: 1 } }))
    await waitForEvent(base, admin, (event) => event.type === 'result' && event.commandSeq === command.seq)
    expect((await targetClients()).find((client: any) => client.id === 'header-c')).toMatchObject({
      name: 'CommandClient',
      model: 'test-model',
      lastSeen: now + 120000,
    })

    // 其他会话也随管理请求登记；注销时即使带身份头也不会被重新登记。
    await fetch(base + '/status?browserId=target', {
      headers: { ...admin, 'X-XTab-Client-Id': 'chat-a', 'X-XTab-Client-Name': 'Claude Code', 'X-XTab-Client-Model': 'model-x' },
    })
    expect((await targetClients()).map((client: any) => client.id).sort()).toEqual(['chat-a', 'header-a', 'header-b', 'header-c'])
    const disconnect = await fetch(base + '/client/disconnect', {
      method: 'POST',
      headers: { ...admin, ...identity },
      body: JSON.stringify({ browserId: 'target', clientId: 'header-a' }),
    })
    expect(disconnect.status).toBe(200)
    expect((await targetClients()).map((client: any) => client.id).sort()).toEqual(['chat-a', 'header-b', 'header-c'])

    // 超过 TTL 后带身份头的管理请求会重新登记并刷新 connectedAt。
    clock.mockReturnValue(now + 240000)
    await fetch(base + '/status?browserId=target', { headers: { ...admin, ...identity } })
    expect((await targetClients()).find((client: any) => client.id === 'header-a')).toMatchObject({
      connectedAt: now + 240000,
      lastSeen: now + 240000,
    })
  } finally {
    clock.mockRestore()
    for (const socket of sockets) socket.close()
    app.close()
    await fs.rm(dir, { recursive: true, force: true })
  }
}, 15000)
