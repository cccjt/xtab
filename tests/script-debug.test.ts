import { afterEach, expect, it } from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'
import { createHmac } from 'node:crypto'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const cleanups: Array<() => void> = []
afterEach(() => {
  cleanups.splice(0).forEach((fn) => fn())
})

// 使用真实客户端协议，只替代网络边界以精确制造断线和重复投递。
function client(fetchImpl: any, extra: any = {}) {
  const ctx = vm.createContext({
    allowLocalDebug: () => () => {},
    crypto,
    TextEncoder,
    URL,
    AbortController,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    ...extra,
  })
  vm.runInContext(
    fs
      .readFileSync('native/script-debug.js', 'utf8')
      .replace(/^import .*;\r?\n/gm, '')
      .replaceAll('export ', '') + '\nglobalThis.create = createDebugSession;',
    ctx,
  )
  const calls: any[] = [],
    states: any[] = []
  const session = ctx.create({
    token: 'test-token',
    port: 17321,
    fetchImpl,
    retryMs: 5,
    onCommand: async (command: any) => {
      calls.push(command)
      return { code: 'ok' }
    },
    onState: (state: any) => states.push(state),
    ...extra,
  })
  cleanups.push(() => session.stop())
  return { session, calls, states, ctx, setCommandHook: ctx.setDebugCommandHook, setEndHook: ctx.setDebugEndHook }
}
const proof = (url: string, token = 'test-token') =>
  createHmac('sha256', token).update(new URL(url).searchParams.get('challenge')!).digest('hex')
const until = async (check: () => boolean) => {
  for (let i = 0; i < 100; i++) {
    if (check()) return
    await new Promise((r) => setTimeout(r, 5))
  }
  throw Error('等待超时')
}

it('HTTP 验证服务身份后执行命令，重复命令只执行一次并回传结果', async () => {
  const events: any[] = []
  const ui = client(async (url: string, init: any) => {
    if (url.includes('/hello')) return Response.json({ protocol: 'xtab-debug/1', transport: 'http', proof: proof(url) })
    expect(init.headers.Authorization).toBe('Bearer test-token')
    if (url.endsWith('/exchange')) {
      events.push(...JSON.parse(init.body).events)
      await new Promise((r) => setTimeout(r, 5))
      return Response.json({
        commands: [
          { id: '1', seq: 1, method: 'status' },
          { id: '1', seq: 1, method: 'status' },
        ],
      })
    }
    throw Error(url)
  })
  ui.session.start()
  await until(() => events.some((e) => e.type === 'result'))
  expect(ui.calls).toHaveLength(1)
  expect(events.find((e) => e.type === 'result')).toMatchObject({ id: '1', ok: true, value: { code: 'ok' } })
  ui.session.stop()
  expect(ui.states.at(-1).status).toBe('closed')
})

it('命令钩子可以补充结果，会话停止时执行外部清理', async () => {
  const events: any[] = []
  const ui = client(async (url: string, init: any) => {
    if (url.includes('/hello')) return Response.json({ protocol: 'xtab-debug/1', transport: 'http', proof: proof(url) })
    if (url.endsWith('/exchange')) {
      events.push(...JSON.parse(init.body).events)
      return Response.json({ commands: [{ id: 'hook', seq: 1, method: 'status' }] })
    }
    throw Error(url)
  })
  let ended = false
  ui.setEndHook(() => {
    ended = true
  })
  ui.setCommandHook(async (_command: any, _signal: any, run: () => Promise<any>) => ({ ...(await run()), desktop: ['card'] }))
  ui.session.start()
  await until(() => events.some((event) => event.type === 'result'))
  expect(events.find((event) => event.type === 'result')).toMatchObject({ id: 'hook', value: { code: 'ok', desktop: ['card'] } })
  ui.session.stop()
  expect(ended).toBe(true)
})

it('错误握手不发送密钥或执行命令，停止后不重连', async () => {
  let requests = 0
  const ui = client(async (url: string, init: any) => {
    requests++
    expect(init.headers?.Authorization).toBeUndefined()
    return Response.json({ protocol: 'xtab-debug/1', transport: 'http', proof: proof(url, 'wrong') })
  })
  ui.session.start()
  await until(() => ui.states.some((s) => s.status === 'waiting'))
  ui.session.stop()
  const before = requests
  await new Promise((r) => setTimeout(r, 25))
  expect(requests).toBe(before)
  expect(ui.calls).toEqual([])
})

it('慢命令重复投递在入队前合并，不积累重复结果', async () => {
  let release!: () => void,
    polls = 0
  const events: any[] = []
  const ui = client(
    async (url: string, init: any) => {
      if (url.includes('/hello')) return Response.json({ protocol: 'xtab-debug/1', transport: 'http', proof: proof(url) })
      events.push(...JSON.parse(init.body).events)
      polls++
      return Response.json({ commands: polls <= 3 ? Array.from({ length: 100 }, () => ({ id: 'slow', seq: 1, method: 'run' })) : [] })
    },
    {
      onCommand: () =>
        new Promise<void>((resolve) => {
          release = resolve
        }),
    },
  )
  ui.session.start()
  await until(() => polls >= 3)
  release()
  await until(() => events.length > 0)
  expect(events.filter((e) => e.id === 'slow')).toHaveLength(1)
})

it('关闭期间到达的 HTTP 响应不能执行旧命令', async () => {
  let release: any
  const ui = client(async (url: string) => {
    if (url.includes('/hello')) return Response.json({ protocol: 'xtab-debug/1', transport: 'http', proof: proof(url) })
    return new Promise((resolve) => {
      release = resolve
    })
  })
  ui.session.start()
  await until(() => !!release)
  ui.session.stop()
  release(Response.json({ commands: [{ id: 'old', seq: 1, method: 'source.set' }] }))
  await new Promise((r) => setTimeout(r, 10))
  expect(ui.calls).toEqual([])
})

// 使用真正 TCP/HTTP 和 WebSocket 往返，覆盖服务与浏览器客户端同一协议。
for (const mode of ['http', 'websocket'])
  it(`${mode} 本地服务鉴权、源码往返与结果丢失后的重连去重`, async () => {
    const { createDebugServer } = await import(/* @vite-ignore */ pathToFileURL(process.cwd() + '/public/dev/xtab-debug.mjs').href)
    const require = createRequire(import.meta.url)
    const { WebSocketServer } = require('ws')
    const server = await createDebugServer({ token: 'test-token', origin: 'https://xtab.ycwlsoft.com', port: 0, mode, WebSocketServer })
    cleanups.push(server.close)
    const base = `http://127.0.0.1:${server.port}/xtab-debug`
    expect((await fetch(base + '/events')).status).toBe(401)
    expect((await fetch(base + '/hello?challenge=x', { headers: { Origin: 'https://unrelated.example' } })).status).toBe(403)
    const headers = { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' }
    let dropped = false
    // 丢弃第一次结果传输，服务仍持有命令，重连必须重发结果而不能重跑源码。
    class InterruptedSocket extends WebSocket {
      override send(data: string) {
        const message = JSON.parse(data)
        if (!dropped && message.events?.some((e: any) => e.type === 'result')) {
          dropped = true
          this.close()
          return
        }
        super.send(data)
      }
    }
    const interruptedFetch = async (url: string, init: any) => {
      if (!dropped && url.endsWith('/exchange') && JSON.parse(init.body).events.some((e: any) => e.type === 'result')) {
        dropped = true
        throw Error('模拟断线')
      }
      return fetch(url, init)
    }
    const ui = client(interruptedFetch, { port: server.port, WebSocketImpl: InterruptedSocket })
    ui.session.start()
    await until(() => ui.states.some((s) => s.status === 'connected'))
    const command = await fetch(base + '/command', {
      method: 'POST',
      headers,
      body: JSON.stringify({ method: 'source.set', params: { code: 'hello' } }),
    }).then((r) => r.json())
    await until(() => ui.calls.length === 1)
    let events: any[] = []
    for (let i = 0; i < 50 && !events.some((e) => e.type === 'result'); i++) {
      events = (await fetch(base + '/events', { headers }).then((r) => r.json())).events
      await new Promise((r) => setTimeout(r, 25))
    }
    expect(ui.calls[0]).toMatchObject({ id: command.id, method: 'source.set', params: { code: 'hello' } })
    expect(events.find((e) => e.type === 'result')).toMatchObject({ id: command.id, ok: true })
    expect(dropped).toBe(true)
    expect(ui.calls).toHaveLength(1)
    expect(ui.states.filter((s) => s.status === 'connected')).toHaveLength(2)
    ui.session.stop()
  })
