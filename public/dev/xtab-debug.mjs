import http from 'node:http'
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { pathToFileURL } from 'node:url'

// 单文件参考服务；HTTP 无依赖，WebSocket 模式按需加载 ws。
export async function createDebugServer({ token, port, origin, mode = 'http', WebSocketServer, idleMs = 15 * 60 * 1000 }) {
  if (!token || !origin || !Number.isInteger(port) || port < 0 || port > 65535 || !['http', 'websocket'].includes(mode)) throw Error('需要 token、port、origin，mode 为 http 或 websocket')
  const commands = new Map(), history = [], waits = new Set(), sockets = new Set()
  let commandSeq = 0, eventSeq = 0, browserSeq = 0, browserSession = '', lastBrowser = 0, lastActivity = Date.now(), closed = false
  const equal = (a, b) => typeof a === 'string' && Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b))
  const auth = (req) => equal(req.headers.authorization, `Bearer ${token}`)
  const allowedOrigin = (req) => !req.headers.origin || req.headers.origin === origin
  const address = () => server.address()?.port
  const allowedHost = (req) => req.headers.host === `127.0.0.1:${address()}`
  const json = (res, status, body) => { if (!res.destroyed && !res.writableEnded) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)) } }
  // 请求体上限只保护本地协议进程，不改变组件源码存储规则。
  async function body(req) {
    let size = 0; const chunks = []
    for await (const chunk of req) { size += chunk.length; if (size > 32 * 1024 * 1024) throw Error('请求超过 32 MiB'); chunks.push(chunk) }
    return JSON.parse(Buffer.concat(chunks).toString() || '{}')
  }
  function bind(session) {
    if (typeof session !== 'string' || !session || (browserSession && browserSession !== session)) throw Error('会话不匹配，请使用当前窗口的启动参数重启服务')
    browserSession = session; lastBrowser = lastActivity = Date.now()
  }
  // 以浏览器事件序号去重；AI 消费游标独立，断线重传不会重复日志。
  function accept(events, session) {
    if (!Array.isArray(events)) throw Error('events 必须为数组')
    for (const event of events) {
      if (!event || event.session !== session || !Number.isSafeInteger(event.seq) || event.seq <= browserSeq) continue
      browserSeq = event.seq
      if (event.type === 'result') commands.delete(event.commandSeq)
      history.push({ ...event, cursor: ++eventSeq }); if (history.length > 512) history.shift()
    }
  }
  function dispatch() {
    for (const send of [...waits]) send()
    for (const ws of sockets) if (ws.authenticated && ws.readyState === 1) ws.send(JSON.stringify({ type: 'commands', commands: [...commands.values()] }))
  }
  const server = http.createServer(async (req, res) => {
    try {
      if (!allowedHost(req) || !allowedOrigin(req)) { json(res, 403, { error: 'Host 或 Origin 不匹配' }); return }
      if (req.headers.origin) res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Vary', 'Origin')
      if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
        res.setHeader('Access-Control-Allow-Private-Network', 'true')
        res.writeHead(204); res.end(); return
      }
      const url = new URL(req.url, 'http://127.0.0.1')
      if (req.method === 'GET' && url.pathname === '/xtab-debug/hello') {
        const challenge = url.searchParams.get('challenge')
        if (!challenge || challenge.length > 200) { json(res, 400, { error: '缺少 challenge' }); return }
        json(res, 200, { protocol: 'xtab-debug/1', transport: mode, proof: createHmac('sha256', token).update(challenge).digest('hex') }); return
      }
      if (!auth(req)) { json(res, 401, { error: '连接密钥不匹配' }); return }
      lastActivity = Date.now()
      if (req.method === 'POST' && url.pathname === '/xtab-debug/command') {
        const data = await body(req)
        if (!['editor.open', 'source.get', 'source.set', 'status', 'run', 'stop', 'view', 'resize', 'desktop.list', 'desktop.attach', 'desktop.detach', 'desktop.view'].includes(data.method)) { json(res, 400, { error: '不支持的调试方法' }); return }
        if (commands.size >= 100) { json(res, 429, { error: '请先等待已提交命令完成' }); return }
        const command = { id: randomUUID(), seq: ++commandSeq, method: data.method, params: data.params || {} }
        commands.set(command.seq, command); dispatch(); json(res, 202, command); return
      }
      if (req.method === 'GET' && url.pathname === '/xtab-debug/events') {
        const after = Number(url.searchParams.get('after') || 0)
        json(res, 200, { events: history.filter(e => e.cursor > after), cursor: eventSeq, dropped: !!history.length && after < history[0].cursor - 1, connected: Date.now() - lastBrowser < 15000 }); return
      }
      if (req.method === 'POST' && url.pathname === '/xtab-debug/exchange' && mode === 'http') {
        const data = await body(req); bind(data.session); accept(data.events, data.session)
        let timer
        const send = () => { clearTimeout(timer); waits.delete(send); json(res, 200, { ack: browserSeq, commands: [...commands.values()] }) }
        if (commands.size) send()
        else { waits.add(send); timer = setTimeout(send, 750); res.on('close', () => { clearTimeout(timer); waits.delete(send) }) }
        return
      }
      json(res, 404, { error: '接口不存在' })
    } catch (error) { json(res, 400, { error: error.message }) }
  })
  let wss
  if (mode === 'websocket') {
    const Server = WebSocketServer || (await import('ws')).WebSocketServer
    wss = new Server({ noServer: true, maxPayload: 32 * 1024 * 1024, perMessageDeflate: false })
    server.on('upgrade', (req, socket, head) => {
      if (!allowedHost(req) || !allowedOrigin(req) || req.url !== '/xtab-debug/socket') { socket.destroy(); return }
      wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws))
    })
    wss.on('connection', ws => {
      sockets.add(ws); const timer = setTimeout(() => ws.terminate(), 5000)
      ws.on('error', () => ws.terminate())
      ws.on('close', () => { clearTimeout(timer); sockets.delete(ws) })
      ws.on('message', raw => {
        try {
          const data = JSON.parse(raw.toString())
          if (!ws.authenticated) {
            if (data.type !== 'auth' || !equal(data.token, token)) { ws.close(1008, 'authentication failed'); return }
            bind(data.session); ws.session = data.session; ws.authenticated = true; clearTimeout(timer)
            ws.send(JSON.stringify({ type: 'ready' })); dispatch(); return
          }
          bind(ws.session)
          if (data.type === 'ping') ws.send(JSON.stringify({ type: 'pong' }))
          if (data.type === 'events') { accept(data.events, ws.session); ws.send(JSON.stringify({ type: 'ack', seq: browserSeq })) }
        } catch { ws.close(1008, 'invalid message') }
      })
    })
  }
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve) })
  const expiry = setInterval(() => { if (Date.now() - lastActivity > idleMs) close() }, 10000); expiry.unref()
  // 结束后立即释放长轮询和全部连接，不作为常驻后台程序安装。
  function close() { if (closed) return; closed = true; clearInterval(expiry); for (const send of [...waits]) send(); for (const ws of sockets) ws.terminate(); wss?.close(); server.closeAllConnections(); server.close() }
  return { port: address(), close }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, i, all) => value.startsWith('--') ? [...pairs, [value.slice(2), all[i + 1]]] : pairs, []))
  try {
    const app = await createDebugServer({ token: args.token, origin: args.origin, port: Number(args.port), mode: args.mode || 'http' })
    console.log(JSON.stringify({ url: `http://127.0.0.1:${app.port}/xtab-debug`, mode: args.mode || 'http', ready: true }))
    for (const event of ['SIGINT', 'SIGTERM']) process.on(event, () => app.close())
  } catch (error) { console.error(error.code === 'ERR_MODULE_NOT_FOUND' ? 'WebSocket 模式需要在此文件目录安装 ws：npm install ws；或选择 --mode http。' : error.message); process.exitCode = 1 }
}
