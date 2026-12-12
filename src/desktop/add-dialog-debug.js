import { SCRIPT_AI_PROMPT } from '../../native/script-model.js'
import { allowLocalDebug } from '../../native/network-policy.js'
// 本机调试协议：连接随编辑会话存活，隐藏弹窗仍可恢复，不进入桌面或账号存储。
export const DEBUG_PROTOCOL = 'xtab-debug/1'
// 桌面卡片调试通过统一钩子接入，不改变原有命令处理流程。
let commandHook = null
let endHook = null
/** 注册命令钩子：桌面调试可接管 desktop.* 并补充状态；返回 undefined 时仍走原处理器。 */
export function setDebugCommandHook(fn) {
  commandHook = typeof fn === 'function' ? fn : null
} /** 注册会话结束钩子：恢复桌面卡片已保存的源码。 */
export function setDebugEndHook(fn) {
  endHook = typeof fn === 'function' ? fn : null
}

export function createDebugSession({
  onCommand,
  onState = () => {},
  token = crypto.randomUUID() + crypto.randomUUID(),
  port = 17321 + (crypto.getRandomValues(new Uint32Array(1))[0] % 10000),
  fetchImpl = globalThis.fetch,
  WebSocketImpl = globalThis.WebSocket,
  retryMs = 3000,
}) {
  const session = crypto.randomUUID(),
    base = `http://127.0.0.1:${port}/xtab-debug`
  const lifetime = new AbortController(),
    requests = new Set(),
    events = [],
    results = new Map(),
    queued = new Set()
  let started = false,
    closed = false,
    sequence = 0,
    lastCommand = 0,
    serial = Promise.resolve(),
    socket,
    flushTimer,
    ack = 0,
    revoke
  const state = (status, message = '') => onState({ status, message, port })
  // 单会话最多保留 512 条事件，序号缺口可让接收者识别缓冲截断。
  function publish(event) {
    if (closed) return
    events.push({ ...event, seq: ++sequence, session, time: Date.now() })
    if (events.length > 512) events.shift()
    flush()
  }
  function flush() {
    if (closed || !socket || socket.readyState !== 1 || !socket.authenticated || flushTimer) return
    flushTimer = setTimeout(() => {
      flushTimer = null
      if (!closed && socket?.readyState === 1 && socket.authenticated && socket.bufferedAmount < 1024 * 1024)
        socket.send(JSON.stringify({ type: 'events', events: events.filter((e) => e.seq > ack), lastCommand }))
    }, 50)
  }
  // 每个操作串行执行；已完成序号永不重跑，重连时可重发对应结果。
  function receive(commands) {
    if (!Array.isArray(commands)) return
    for (const command of commands.slice(0, 100)) {
      if (
        closed ||
        !command ||
        !Number.isSafeInteger(command.seq) ||
        command.seq < 1 ||
        typeof command.id !== 'string' ||
        typeof command.method !== 'string'
      )
        continue
      if (command.seq <= lastCommand) {
        const cached = results.get(command.seq)
        publish(
          cached?.id === command.id
            ? cached
            : {
                type: 'result',
                id: command.id,
                commandSeq: command.seq,
                ok: false,
                error: '命令序号已使用；服务重启后请返回组件列表再打开编辑器',
              },
        )
        continue
      }
      // 在入队前去重并限制待执行数量，慢操作不会积累重复闭包和源码。
      if (queued.has(command.seq) || queued.size >= 100) continue
      queued.add(command.seq)
      serial = serial
        .then(async () => {
          if (closed) return
          if (command.seq <= lastCommand) throw Error('命令序号必须递增')
          let result
          try {
            const execute = () => onCommand(command, lifetime.signal)
            const value = commandHook ? await commandHook(command, lifetime.signal, execute, session) : await execute()
            result = { type: 'result', id: command.id, commandSeq: command.seq, ok: true, value }
          } catch (error) {
            result = { type: 'result', id: command.id, commandSeq: command.seq, ok: false, error: String(error?.message || error) }
          }
          if (closed) return
          lastCommand = command.seq
          results.set(command.seq, result)
          if (results.size > 512) results.delete(results.keys().next().value)
          publish(result)
        })
        .catch(() => {})
        .finally(() => queued.delete(command.seq))
    }
  }
  function acknowledge(value) {
    if (!Number.isSafeInteger(value) || value < ack || value > sequence) return
    ack = value
    while (events[0]?.seq <= ack) events.shift()
  }
  // 每个请求可单独超时；关闭窗口会同时取消握手和长轮询。
  async function request(path, body, timeout = 15000) {
    const controller = new AbortController()
    requests.add(controller)
    const timer = setTimeout(() => controller.abort(), timeout)
    try {
      const response = await fetchImpl(base + path, {
        method: body ? 'POST' : 'GET',
        headers: body ? { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } : {},
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
      })
      if (!response.ok) throw Error(`本地服务 HTTP ${response.status}`)
      return await response.json()
    } finally {
      clearTimeout(timer)
      requests.delete(controller)
    }
  }
  function pause(ms) {
    return new Promise((resolve) => {
      if (closed) return resolve()
      const done = () => {
        clearTimeout(timer)
        lifetime.signal.removeEventListener('abort', done)
        resolve()
      }
      const timer = setTimeout(done, ms)
      lifetime.signal.addEventListener('abort', done, { once: true })
    })
  }
  async function handshake() {
    const challenge = crypto.randomUUID(),
      hello = await request('/hello?challenge=' + challenge, null, 2500)
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(token), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const proof = Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(challenge))), (v) =>
      v.toString(16).padStart(2, '0'),
    ).join('')
    if (hello.protocol !== DEBUG_PROTOCOL || hello.proof !== proof || !['http', 'websocket'].includes(hello.transport))
      throw Error('本地服务与当前窗口的连接凭据不匹配')
    return hello.transport
  }
  async function http() {
    state('connected', 'HTTP')
    while (!closed) {
      const batch = events.slice(),
        sent = batch.at(-1)?.seq || ack
      const response = await request('/exchange', { session, events: batch, lastCommand })
      if (closed) return
      acknowledge(Math.min(response.ack ?? sent, sent))
      receive(response.commands)
      await pause(50)
    }
  }
  // WebSocket 认证前不发送日志；心跳会检测进程或网络静默断开。
  function websocket() {
    return new Promise((resolve, reject) => {
      if (!WebSocketImpl) {
        reject(Error('浏览器不支持 WebSocket'))
        return
      }
      const ws = new WebSocketImpl(base.replace('http:', 'ws:') + '/socket')
      socket = ws
      let lastSeen = Date.now(),
        heartbeat,
        authTimer
      const finish = () => {
        clearTimeout(authTimer)
        clearInterval(heartbeat)
        clearTimeout(flushTimer)
        flushTimer = null
        if (socket === ws) socket = null
        ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null
        try {
          ws.close()
        } catch {}
        resolve()
      }
      authTimer = setTimeout(finish, 5000)
      ws.onopen = () => {
        if (closed) {
          finish()
          return
        }
        ws.send(JSON.stringify({ type: 'auth', token, session, lastCommand }))
      }
      ws.onmessage = (event) => {
        if (closed) {
          finish()
          return
        }
        try {
          const data = JSON.parse(event.data)
          lastSeen = Date.now()
          if (data.type === 'ready') {
            ws.authenticated = true
            clearTimeout(authTimer)
            state('connected', 'WebSocket')
            flush()
            if (!heartbeat)
              heartbeat = setInterval(() => {
                if (Date.now() - lastSeen > 15000) {
                  finish()
                  return
                }
                if (ws.readyState === 1) {
                  ws.send(JSON.stringify({ type: 'ping' }))
                  flush()
                }
              }, 5000)
          }
          if (!ws.authenticated) return
          if (data.type === 'commands') receive(data.commands)
          if (data.type === 'ack') acknowledge(data.seq)
        } catch {
          finish()
        }
      }
      ws.onerror = finish
      ws.onclose = finish
    })
  }
  async function connect() {
    while (!closed) {
      let message = ''
      try {
        const transport = await handshake()
        if (closed) return
        if (transport === 'http') await http()
        else await websocket()
      } catch (error) {
        message = String(error?.message || error)
      }
      if (closed) return
      state('waiting', message)
      await pause(retryMs)
    }
  }
  return {
    token,
    port,
    session,
    publish,
    start() {
      if (started || closed) return
      started = true
      revoke = allowLocalDebug(port)
      state('waiting')
      void connect()
    },
    stop() {
      if (closed) return
      closed = true
      try {
        endHook?.()
      } catch {}
      revoke?.()
      lifetime.abort()
      for (const request of requests) request.abort()
      requests.clear()
      clearTimeout(flushTimer)
      if (socket) {
        socket.onclose?.()
      }
      events.length = 0
      results.clear()
      queued.clear()
      state('closed')
    },
  }
}

// 复制内容只提供任务、当前连接参数和官网文档地址。
export function scriptDebugPrompt(session, origin) {
  // 帮助只保留任务说明与当前会话参数，开发及调试流程统一查阅官网文档。
  return `${SCRIPT_AI_PROMPT}\n当前调试会话：${JSON.stringify({ port: session.port, token: session.token, origin })}`
}
