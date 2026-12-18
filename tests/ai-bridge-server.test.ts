import { expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
// @ts-expect-error 参考服务是可直接下载运行的单文件 mjs，没有单独类型声明
import { createAiBridgeServer } from '../public/dev/xtab-ai.mjs'

const WebSocketImpl = (globalThis as any).WebSocket
const testIdentity = { 'X-XTab-Client-Id': 'test-chat', 'X-XTab-Client-Name': 'TestClient', 'X-XTab-Client-Model': 'test-model' }
const cursorIdentity = { 'X-XTab-Client-Id': 'other-chat', 'X-XTab-Client-Name': 'Cursor', 'X-XTab-Client-Model': 'cursor-model' }

const temp = () => fs.mkdtemp(path.join(os.tmpdir(), 'xtab-ai-'))
const adminOf = (app: any, identity: Record<string, string> = testIdentity) => ({
  Authorization: 'Bearer ' + app.adminToken,
  'Content-Type': 'application/json',
  ...identity,
})
const helloOf = (base: string, browserId = 'target') => fetch(base + '/hello?browserId=' + browserId).then((response) => response.json())

/** 调用显式连接申请接口；只有申请后桌面才会弹出配对确认。 */
async function requestPairing(base: string, app: any, browserId: string, identity: Record<string, string> = testIdentity) {
  const response = await fetch(base + '/pairing/request', {
    method: 'POST',
    headers: adminOf(app, identity),
    body: JSON.stringify({ browserId }),
  })
  return { response, body: await response.json().catch(() => ({})) }
}

/** 依次申请并允许，返回 /pair 的响应体。 */
async function pairBrowser(base: string, app: any, browserId: string, label = 'Chrome', identity: Record<string, string> = testIdentity) {
  const { body } = await requestPairing(base, app, browserId, identity)
  const response = await fetch(base + '/pair', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pairId: app.pairId, browser: { id: browserId, label, kind: 'web' }, requestId: body.requestId }),
  })
  return response.json()
}

it('AI 显式申请连接后桌面才有待确认申请，同一时间只允许一个客户端', async () => {
  const dir = await temp()
  const app = await createAiBridgeServer({ port: 0, stateFile: path.join(dir, 'state.json'), logger: false })
  const base = `http://127.0.0.1:${app.port}/xtab-ai`
  const pair = (requestId: string, browserId = 'target') =>
    fetch(base + '/pair', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairId: app.pairId, browser: { id: browserId, label: 'Chrome', kind: 'web' }, requestId }),
    })
  try {
    // 没有申请时不产生待确认身份，也不能配对。
    expect((await helloOf(base)).pairingRequest).toBeNull()
    expect((await pair('missing')).status).toBe(409)
    // 申请必须带管理令牌、完整身份和目标浏览器。
    expect(
      (
        await fetch(base + '/pairing/request', {
          method: 'POST',
          headers: { Authorization: 'Bearer wrong', 'Content-Type': 'application/json', ...testIdentity },
          body: JSON.stringify({ browserId: 'target' }),
        })
      ).status,
    ).toBe(401)
    expect(
      (
        await fetch(base + '/pairing/request', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + app.adminToken, 'Content-Type': 'application/json' },
          body: JSON.stringify({ browserId: 'target' }),
        })
      ).status,
    ).toBe(400)
    expect((await requestPairing(base, app, '')).response.status).toBe(400)
    // 正确申请后只对目标浏览器披露身份。
    const first = await requestPairing(base, app, 'target')
    expect(first.response.status).toBe(200)
    expect(first.body.requestId).toBeTruthy()
    const pending = await helloOf(base)
    expect(pending.pairingRequest).toMatchObject({
      requestId: first.body.requestId,
      client: { id: 'test-chat', name: 'TestClient', model: 'test-model' },
    })
    expect((await helloOf(base, 'other')).pairingRequest).toBeNull()
    // 第二个客户端不能抢在用户确认前占用连接。
    const second = await requestPairing(base, app, 'target', cursorIdentity)
    expect(second.response.status).toBe(409)
    expect(second.body.error).toContain('TestClient')
    // 同一客户端重新申请会生成新 ID，旧的申请失效。
    const renewed = await requestPairing(base, app, 'target')
    expect(renewed.body.requestId).not.toBe(first.body.requestId)
    expect((await pair(first.body.requestId)).status).toBe(409)
    const accepted = await pair(renewed.body.requestId)
    expect(accepted.status).toBe(200)
    expect((await accepted.json()).token).toBeTruthy()
    expect((await helloOf(base)).pairingRequest).toBeNull()
    // 已配对的浏览器无需也不能重复申请。
    const repeated = await requestPairing(base, app, 'target')
    expect(repeated.response.status).toBe(409)
    expect(repeated.body.paired).toBe(true)
  } finally {
    app.close()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

it('拒绝连接申请会通知 AI，后续允许前不能下发命令', async () => {
  const dir = await temp()
  const app = await createAiBridgeServer({ port: 0, stateFile: path.join(dir, 'state.json'), logger: false })
  const base = `http://127.0.0.1:${app.port}/xtab-ai`
  const admin = adminOf(app)
  try {
    const requested = await requestPairing(base, app, 'target')
    const reject = await fetch(base + '/pairing/reject', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairId: app.pairId, browser: { id: 'target', label: 'Chrome', kind: 'web' }, requestId: requested.body.requestId }),
    })
    expect(reject.status).toBe(200)
    expect(await reject.json()).toEqual({ rejected: true })
    expect((await helloOf(base)).pairingRequest).toBeNull()
    const notice = await waitForEvent(base, admin, (event) => event.type === 'pairing' && event.action === 'rejected')
    expect(notice).toMatchObject({ browserId: 'target', client: { id: 'test-chat' } })
    // 拒绝后新的申请仍需要用户确认。
    const next = await requestPairing(base, app, 'target')
    const blocked = await fetch(base + '/command', {
      method: 'POST',
      headers: admin,
      body: JSON.stringify({ browserId: 'target', method: 'status', params: {} }),
    })
    expect(blocked.status).toBe(409)
    expect((await blocked.json()).pairingPending).toBe(true)
    expect((await fetch(base + '/pair', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairId: app.pairId, browser: { id: 'target', label: 'Chrome' }, requestId: next.body.requestId }),
    })).status).toBe(200)
  } finally {
    app.close()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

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

it('用户断开配对先通知 AI 并取消排队命令，重新申请后才能再次连接', async () => {
  const dir = await temp()
  const app = await createAiBridgeServer({ port: 0, stateFile: path.join(dir, 'state.json'), logger: false })
  const base = `http://127.0.0.1:${app.port}/xtab-ai`
  const admin = adminOf(app)
  const browser = { id: 'target', label: 'Chrome', browser: 'chrome', kind: 'extension' }
  const sockets: any[] = []
  try {
    const paired = await pairBrowser(base, app, 'target', 'Chrome')
    const ws = openSocket('ws://127.0.0.1:' + app.port + '/xtab-ai/socket')
    sockets.push(ws.socket)
    await ws.opened
    const ready = nextMessage(ws.socket, (data) => data.type === 'ready')
    ws.socket.send(JSON.stringify({ type: 'auth', token: paired.token, browser, session: 's1' }))
    await ready
    // 当前客户端占用连接；第二个客户端的管理请求直接拒绝。
    expect((await fetch(base + '/browsers?browserId=target', { headers: admin })).status).toBe(200)
    const denied = await fetch(base + '/browsers?browserId=target', { headers: adminOf(app, cursorIdentity) })
    expect(denied.status).toBe(409)
    expect((await denied.json()).error).toContain('TestClient')
    // 排队的命令在断开时取消并通知结果。
    const commandsPromise = nextMessage(ws.socket, (data) => data.type === 'commands')
    const queued = await fetch(base + '/command', {
      method: 'POST',
      headers: admin,
      body: JSON.stringify({ browserId: 'target', method: 'status', params: {} }),
    }).then((response) => response.json())
    await commandsPromise
    // 用户点「断开并撤销配对」：桥接先推送主动断开通知。
    const noticePromise = waitForEvent(base, admin, (event) => event.type === 'pairing' && event.action === 'unpaired')
    const unpaired = await fetch(base + '/unpair', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + paired.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ browser }),
    })
    expect(unpaired.status).toBe(200)
    const notice = await noticePromise
    expect(notice).toMatchObject({ browserId: 'target', client: { id: 'test-chat' }, reason: expect.stringContaining('重新申请') })
    const cancelled = await waitForEvent(base, admin, (event) => event.type === 'result' && event.commandSeq === queued.seq)
    expect(cancelled).toMatchObject({ ok: false, error: expect.stringContaining('断开连接') })
    // 后续命令明确要求重新申请连接。
    const blocked = await fetch(base + '/command', {
      method: 'POST',
      headers: admin,
      body: JSON.stringify({ browserId: 'target', method: 'status', params: {} }),
    })
    expect(blocked.status).toBe(409)
    const blockedBody = await blocked.json()
    expect(blockedBody.released).toBe(true)
    expect(blockedBody.error).toContain('/pairing/request')
    // 同一客户端重新申请后才可再次确认并连接。
    const renewed = await requestPairing(base, app, 'target')
    expect(renewed.response.status).toBe(200)
    const pairedAgain = await fetch(base + '/pair', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairId: app.pairId, browser, requestId: renewed.body.requestId }),
    })
    expect(pairedAgain.status).toBe(200)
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
})

it('xTab 重置连接会删除残留配对令牌、待确认申请和在线占用', async () => {
  const dir = await temp()
  const app = await createAiBridgeServer({ port: 0, stateFile: path.join(dir, 'state.json'), logger: false })
  const base = `http://127.0.0.1:${app.port}/xtab-ai`
  const admin = adminOf(app)
  const browser = { id: 'target', label: 'Chrome', browser: 'chrome', kind: 'extension' }
  const sockets: any[] = []
  const reset = (browserId: string, pairId = app.pairId) =>
    fetch(base + '/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairId, browser: { id: browserId, label: 'Chrome' } }),
    })
  try {
    // 已配对浏览器的令牌留在桥接状态文件里，旧 AI 的待确认申请占用单客户端名额。
    const first = await pairBrowser(base, app, 'target')
    expect((await requestPairing(base, app, 'old-browser')).response.status).toBe(200)
    const blocked = await requestPairing(base, app, 'fresh', cursorIdentity)
    expect(blocked.response.status).toBe(409)
    expect(blocked.body.error).toContain('TestClient')
    // 配对码不匹配时拒绝重置。
    expect((await reset('target', 'wrong-pair')).status).toBe(409)
    expect((await reset('target')).status).toBe(200)
    expect((await helloOf(base, 'old-browser')).pairingRequest).toBeNull()
    // 令牌与申请都已清空，新 AI 可以重新申请并配对。
    const renewed = await requestPairing(base, app, 'target', cursorIdentity)
    expect(renewed.response.status).toBe(200)
    const pairedAgain = await fetch(base + '/pair', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairId: app.pairId, browser, requestId: renewed.body.requestId }),
    }).then((response) => response.json())
    expect(pairedAgain.token).toBeTruthy()
    expect(pairedAgain.token).not.toBe(first.token)

    // 在线身份同样占用名额；重置后立即释放。
    const ws = openSocket('ws://127.0.0.1:' + app.port + '/xtab-ai/socket')
    sockets.push(ws.socket)
    await ws.opened
    const ready = nextMessage(ws.socket, (data) => data.type === 'ready')
    ws.socket.send(JSON.stringify({ type: 'auth', token: pairedAgain.token, browser, session: 'reset-1' }))
    await ready
    const clientA = { 'X-XTab-Client-Id': 'chat-a', 'X-XTab-Client-Name': 'Codex', 'X-XTab-Client-Model': 'model-a' }
    const clientB = { 'X-XTab-Client-Id': 'chat-b', 'X-XTab-Client-Name': 'Cursor', 'X-XTab-Client-Model': 'model-b' }
    const status = (identity: Record<string, string>) => fetch(base + '/status?browserId=target', { headers: { ...admin, ...identity } })
    expect((await status(clientA)).status).toBe(200)
    expect((await status(clientB)).status).toBe(409)
    expect((await reset('target')).status).toBe(200)
    // 重置关闭浏览器通道并清空身份，第二个客户端可以立即接入。
    expect((await status(clientB)).status).toBe(200)
    expect((await requestPairing(base, app, 'target')).response.status).toBe(200)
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
})

it('首次接入和后续管理请求必须同时上报会话、客户端与模型，拒绝请求不登记或下发命令', async () => {
  const dir = await temp()
  const app = await createAiBridgeServer({ port: 0, stateFile: path.join(dir, 'state.json'), logger: false })
  const base = `http://127.0.0.1:${app.port}/xtab-ai`
  const auth = { Authorization: 'Bearer ' + app.adminToken, 'Content-Type': 'application/json' }
  const identity = { 'X-XTab-Client-Id': 'chat', 'X-XTab-Client-Name': 'Codex', 'X-XTab-Client-Model': 'model-a' }
  const browser = { id: 'target', label: 'Chrome', kind: 'web' }
  try {
    const paired = await pairBrowser(base, app, 'target')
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
    // 已登记的客户端切换模型时必须随请求重新上报，不能沿用旧模型。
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

it('桥接服务支持配对、WebSocket 命令、多浏览器与 HTTP 退回', async () => {
  const dir = await temp()
  const app = await createAiBridgeServer({
    port: 0,
    stateFile: path.join(dir, 'state.json'),
    logger: false,
  })
  const base = 'http://127.0.0.1:' + app.port + '/xtab-ai'
  const admin = adminOf(app)
  const sockets: any[] = []
  try {
    const hello = await fetch(base + '/hello').then((response) => response.json())
    expect(hello).toMatchObject({ protocol: 'xtab-ai/1', port: app.port })
    expect(hello.pairId).toBe(app.pairId)
    expect(hello.pairingRequest).toBeNull()

    const first = await pairBrowser(base, app, 'b1', 'Chrome')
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

    const second = await pairBrowser(base, app, 'b2', 'Edge')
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

    const third = await pairBrowser(base, app, 'b3', '网页版')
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
    const registerHttp = await fetch(base + '/browsers?browserId=b3', { headers: admin })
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
    expect(delivered.browsers.find((browser: any) => browser.id === 'b3').clients).toMatchObject([
      { id: 'test-chat', name: 'TestClient', model: 'test-model' },
    ])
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

it('客户端身份随管理请求更新，同一时间只允许一个会话并支持切换目标与空闲清理', async () => {
  // 仅推进清理周期，HTTP/WebSocket 的真实 I/O 与等待超时仍使用真实时钟。
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const dir = await temp()
  const app = await createAiBridgeServer({ port: 0, stateFile: path.join(dir, 'state.json'), logger: false })
  const base = `http://127.0.0.1:${app.port}/xtab-ai`
  const admin = adminOf(app)
  const sockets: any[] = []
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  const post = (route: string, data: any, headers = admin) => fetch(base + route, { method: 'POST', headers, body: JSON.stringify(data) })
  // 使用正常管理请求登记身份；心跳续期由 /client/heartbeat 用例覆盖。
  const register = (browserId: string, client: { id: string; name: string; model: string }, headers = admin) =>
    fetch(base + '/browsers?browserId=' + browserId, {
      headers: { ...headers, 'X-XTab-Client-Id': client.id, 'X-XTab-Client-Name': client.name, 'X-XTab-Client-Model': client.model },
    })
  // 只检查快照，不把检查会话登记到目标浏览器；检查请求也要使用当前占用连接的客户端身份。
  const clientHeaders = (client: { id: string; name: string; model: string }) => ({
    'X-XTab-Client-Id': client.id,
    'X-XTab-Client-Name': client.name,
    'X-XTab-Client-Model': client.model,
  })
  let inspect: Record<string, string> = testIdentity
  const list = () =>
    fetch(base + '/browsers', { headers: { ...admin, ...inspect, 'X-XTab-Browser-Id': 'inspector-offline' } }).then((response) =>
      response.json(),
    )
  try {
    for (const id of ['target', 'other']) {
      const browser = { id, label: 'Chrome', browser: 'chrome', kind: 'extension' }
      const pair = await pairBrowser(base, app, id)
      const ws = openSocket(`ws://127.0.0.1:${app.port}/xtab-ai/socket`)
      sockets.push(ws.socket)
      await ws.opened
      const ready = nextMessage(ws.socket, (message) => message.type === 'ready')
      ws.socket.send(JSON.stringify({ type: 'auth', token: pair.token, browser, session: id }))
      await ready
    }
    const client = { id: 'chat-a', name: 'Codex', model: 'model-a' }
    const otherClient = { id: 'chat-b', name: 'Cursor', model: 'cursor-model' }
    inspect = clientHeaders(client)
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
    // 同一时间只允许一个客户端：第二个客户端直接 409，且不会登记。
    const denied = await register('target', otherClient)
    expect(denied.status).toBe(409)
    expect((await denied.json()).error).toContain('Codex')
    expect((await list()).browsers.find((b: any) => b.id === 'target').clients).toMatchObject([client])
    // 同一客户端可以切换目标浏览器；旧目标不再保留会话。
    await register('other', client)
    const moved = (await list()).browsers
    expect(moved.find((b: any) => b.id === 'target').clients).toEqual([])
    expect(moved.find((b: any) => b.id === 'other').clients).toMatchObject([{ id: 'chat-a' }])
    clock.mockReturnValue(now + 6000)
    await register('other', { ...client, model: 'model-b' })
    const other = (await list()).browsers.find((b: any) => b.id === 'other')
    expect(other.clients[0]).toMatchObject({ model: 'model-b', connectedAt: now, lastSeen: now + 6000 })
    // 心跳停止超过 TTL 后会话被清理，连接名额随之释放。
    clock.mockReturnValue(now + 160000)
    const expiredBroadcast = nextMessage(
      sockets[1],
      (message) =>
        message.type === 'browsers' && message.browsers.find((b: any) => b.id === 'other')?.clients?.length === 0,
    )
    await vi.advanceTimersByTimeAsync(15000)
    await expiredBroadcast
    expect((await list()).browsers.find((b: any) => b.id === 'other').clients).toEqual([])
    inspect = clientHeaders(otherClient)
    expect((await register('other', otherClient)).status).toBe(200)
    expect((await list()).browsers.find((b: any) => b.id === 'other').clients).toMatchObject([{ id: 'chat-b' }])
    // 心跳按身份与目标续期；缺目标、令牌错误或目标离线直接拒绝且不登记。
    const heartbeat = (client: { id: string; name: string; model: string }, browserId = 'other', headers: Record<string, string> = admin) =>
      fetch(base + '/client/heartbeat', {
        method: 'POST',
        headers: { ...headers, ...clientHeaders(client), 'X-XTab-Browser-Id': browserId },
        body: JSON.stringify({ browserId }),
      })
    clock.mockReturnValue(now + 180000)
    const beat = await heartbeat(otherClient)
    expect(beat.status).toBe(200)
    expect((await beat.json()).client).toMatchObject({ id: 'chat-b', lastSeen: now + 180000 })
    expect((await list()).browsers.find((b: any) => b.id === 'other').clients).toMatchObject([
      { id: 'chat-b', lastSeen: now + 180000 },
    ])
    expect((await heartbeat(otherClient, '')).status).toBe(400)
    expect((await heartbeat(otherClient, 'other', { ...admin, Authorization: 'Bearer invalid' })).status).toBe(401)
    expect((await heartbeat(otherClient, 'offline')).status).toBe(409)
    // 心跳停止超过 TTL 后桥接主动广播已断开，xTab 回到等待上报。
    clock.mockReturnValue(now + 220000)
    const stopped = nextMessage(
      sockets[1],
      (message) => message.type === 'browsers' && message.browsers.find((b: any) => b.id === 'other')?.clients?.length === 0,
    )
    await vi.advanceTimersByTimeAsync(5000)
    await stopped
    expect((await list()).browsers.find((b: any) => b.id === 'other').clients).toEqual([])
    // 注销仍校验管理令牌、目标与会话字段，且允许重复注销。
    expect(
      (await post('/client/disconnect', { browserId: 'other', clientId: 'chat-b' }, { ...admin, Authorization: 'Bearer invalid' })).status,
    ).toBe(401)
    expect((await post('/client/disconnect', { clientId: 'chat-b' })).status).toBe(400)
    expect((await post('/client/disconnect', { browserId: 'other', clientId: 'chat-b' })).status).toBe(200)
    expect((await post('/client/disconnect', { browserId: 'other', clientId: 'chat-b' })).status).toBe(200)
    expect((await post('/client/disconnect', { browserId: 'never-registered', clientId: 'chat-b' })).status).toBe(409)
    expect((await post('/client/disconnect', { browserId: 'other', clientId: '' })).status).toBe(400)
  } finally {
    clock.mockRestore()
    for (const socket of sockets) socket.close()
    app.close()
    vi.useRealTimers()
    await fs.rm(dir, { recursive: true, force: true })
  }
}, 15000)

it('管理请求头可自动登记、更新客户端身份，注销不重新登记，空闲后操作可恢复身份', async () => {
  const dir = await temp()
  const app = await createAiBridgeServer({ port: 0, stateFile: path.join(dir, 'state.json'), logger: false })
  const base = `http://127.0.0.1:${app.port}/xtab-ai`
  const admin = adminOf(app)
  const sockets: any[] = []
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  const openBrowser = async (id: string, token: string) => {
    const browser = { id, label: 'Chrome', browser: 'chrome', kind: 'extension' }
    const ws = openSocket(`ws://127.0.0.1:${app.port}/xtab-ai/socket`)
    sockets.push(ws.socket)
    await ws.opened
    const ready = nextMessage(ws.socket, (message) => message.type === 'ready')
    ws.socket.send(JSON.stringify({ type: 'auth', token, browser, session: id }))
    await ready
  }
  const connect = async (id: string) => openBrowser(id, (await pairBrowser(base, app, id)).token)
  const identity = { 'X-XTab-Client-Id': 'header-a', 'X-XTab-Client-Name': 'Codex', 'X-XTab-Client-Model': 'model-a' }
  const list = () =>
    fetch(base + '/browsers', { headers: { ...admin, ...identity, 'X-XTab-Browser-Id': 'inspector-offline' } }).then((response) =>
      response.json(),
    )
  const targetClients = async (id = 'target') => (await list()).browsers.find((b: any) => b.id === id)?.clients || []
  try {
    // 先完成两个浏览器的配对，再逐个连接；单客户端限制只针对 AI 客户端会话。
    const otherPair = await pairBrowser(base, app, 'other')
    await connect('target')
    // 单浏览器且未指定浏览器时，任意管理请求带身份头即自动登记。
    expect((await fetch(base + '/status', { headers: { ...admin, ...identity } })).status).toBe(200)
    expect(await targetClients()).toMatchObject([{ id: 'header-a', name: 'Codex', model: 'model-a', connectedAt: now, lastSeen: now }])

    // /events 请求同样续期；名称支持 encodeURIComponent 编码，模型每次明确上报。
    clock.mockReturnValue(now + 6000)
    const events = await fetch(base + '/events?after=0&browserId=target', {
      headers: { ...admin, ...identity, 'X-XTab-Client-Name': encodeURIComponent('测试客户端') },
    }).then((response) => response.json())
    expect(events.browsers.find((b: any) => b.id === 'target').clients[0]).toMatchObject({
      id: 'header-a',
      name: '测试客户端',
      model: 'model-a',
      connectedAt: now,
      lastSeen: now + 6000,
    })

    // 多个浏览器时必须用 query、X-XTab-Browser-Id 或命令体指定目标，不能模糊登记。
    await openBrowser('other', otherPair.token)
    clock.mockReturnValue(now + 14000)
    await fetch(base + '/status', { headers: { ...admin, ...identity } })
    expect(await targetClients()).toMatchObject([{ id: 'header-a', lastSeen: now + 6000 }])
    expect(await targetClients('other')).toEqual([])

    await fetch(base + '/status?browserId=other', { headers: { ...admin, ...identity } })
    expect(await targetClients('other')).toMatchObject([{ id: 'header-a', name: 'Codex', model: 'model-a', lastSeen: now + 14000 }])

    // 同一时间只允许一个客户端；其他客户端在心跳超时前始终拒绝。
    const denied = await fetch(base + '/status', {
      headers: { ...admin, 'X-XTab-Browser-Id': 'target', 'X-XTab-Client-Id': 'header-b', 'X-XTab-Client-Name': 'Cursor' },
    })
    expect(denied.status).toBe(409)
    expect((await denied.json()).error).toContain('Codex')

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
      headers: { ...admin, ...identity },
      body: JSON.stringify({ browserId: 'target', method: 'status', params: {} }),
    })
    const command = await commandResponse.json()
    expect(commandResponse.status).toBe(202)
    await commandsPromise
    sockets[0].send(JSON.stringify({ type: 'result', id: command.id, commandSeq: command.seq, ok: true, value: { ok: 1 } }))
    await waitForEvent(base, { ...admin, ...identity }, (event) => event.type === 'result' && event.commandSeq === command.seq)
    expect((await targetClients()).find((client: any) => client.id === 'header-a')).toMatchObject({
      name: 'Codex',
      model: 'model-a',
      lastSeen: now + 14000,
    })

    // 注销时即使带身份头也不会被重新登记；注销后其他客户端可以接入。
    const disconnect = await fetch(base + '/client/disconnect', {
      method: 'POST',
      headers: { ...admin, ...identity },
      body: JSON.stringify({ browserId: 'target', clientId: 'header-a' }),
    })
    expect(disconnect.status).toBe(200)
    expect(await targetClients()).toEqual([])
    expect((await fetch(base + '/status', { headers: { ...admin, ...identity } })).status).toBe(200)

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
