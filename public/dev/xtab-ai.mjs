import http from 'node:http'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/**
 * xTab AI 桥接参考服务。
 * 浏览器（扩展后台或网页版）主动连接 127.0.0.1；AI 通过本文件的 HTTP API 下发命令。
 * 无第三方依赖：WebSocket 握手与帧解析在文件内实现。
 */
export const AI_BRIDGE_PROTOCOL = 'xtab-ai/1'
export const AI_BRIDGE_NAME = 'xTab AI Bridge'
export const AI_BRIDGE_VERSION = '1.5.0'
// AI 会话在线状态由心跳维持：连接期间每 3 秒调用一次 /client/heartbeat。
// 心跳停止 10 秒后自动清理，xTab 立即切回等待上报，不会长期保留已断开的客户端。
const CLIENT_TTL_MS = 10000
// 给用户留出阅读配对信息的时间；需求方不要求 AI 为配对确认建立心跳任务。
const PAIRING_TTL_MS = 10 * 60 * 1000
// 同一时间只允许一个 AI 客户端：在线会话与待确认的申请都占用连接名额。
// 连接期间由 /client/heartbeat 续期；其他管理请求也会携带身份并刷新最近活动时间。
// 每次管理请求或心跳必须上报 X-XTab-Client-Id / Name / Model，目标由 query、请求体或身份头指定。
// 名称与模型支持 encodeURIComponent 编码，便于传中文等非 ASCII 字符。
const CLIENT_HEADERS = {
  browserId: 'x-xtab-browser-id',
  id: 'x-xtab-client-id',
  name: 'x-xtab-client-name',
  model: 'x-xtab-client-model',
}
export const AI_DEFAULT_PORT = 17333

const METHODS = new Set([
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
  'status',
  'desktop.list',
  'desktop.groups',
  'widget.list',
  'widget.get',
  'widget.detail.open',
  'widget.detail.close',
  'widget.detail.update',
  'widget.runtime.status',
  'widget.create',
  'widget.update',
  'widget.publish',
  'widget.delete',
  'desktop.add',
  'desktop.remove',
  'url.create',
  'screenshot',
])
const MAX_BODY = 8 * 1024 * 1024
const MAX_EVENT_BYTES = 16 * 1024 * 1024
const MAX_EVENTS = 512
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
const WS_MAX_MESSAGE = 16 * 1024 * 1024

function equalText(a, b) {
  return typeof a === 'string' && typeof b === 'string' && Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

function tokenOf(req) {
  const value = String(req.headers.authorization || '')
  return /^Bearer\s+(.+)$/i.exec(value)?.[1] || ''
}

function defaultStateFile() {
  return path.join(os.homedir(), '.xtab-ai', 'state.json')
}

function loadState(file) {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (value && typeof value === 'object' && typeof value.bridgeId === 'string' && typeof value.adminToken === 'string') {
      return {
        version: 1,
        bridgeId: value.bridgeId,
        adminToken: value.adminToken,
        tokens: value.tokens && typeof value.tokens === 'object' ? value.tokens : {},
      }
    }
  } catch {
    /* 首次运行或文件损坏时重新生成。 */
  }
  return { version: 1, bridgeId: randomUUID(), adminToken: randomBytes(24).toString('hex'), tokens: {} }
}

function saveState(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 })
}

function browserInfo(value) {
  if (!value || typeof value !== 'object') throw Error('缺少浏览器身份')
  const id = String(value.id || '').trim()
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id) || ['__proto__', 'prototype', 'constructor'].includes(id))
    throw Error('浏览器身份无效')
  const text = (key, max = 100) => String(value[key] || '').slice(0, max)
  return {
    id,
    label: text('label') || '浏览器',
    browser: text('browser', 40),
    version: text('version', 40),
    platform: text('platform', 80),
    kind: value.kind === 'web' ? 'web' : 'extension',
    extensionVersion: text('extensionVersion', 40),
  }
}

/** 极简 RFC6455 服务端：只处理 JSON 文本帧、分片、ping/pong 与 close。 */
class WsPeer {
  constructor(socket, { onMessage, onClose }) {
    this.socket = socket
    this.onMessage = onMessage
    this.onClose = onClose
    this.buffer = Buffer.alloc(0)
    this.fragments = []
    this.fragmentOpcode = 0
    this.closed = false
    socket.setNoDelay?.(true)
    socket.on('data', (chunk) => {
      this.buffer = Buffer.concat([this.buffer, chunk])
      this.parse()
    })
    socket.on('error', () => this.destroy())
    socket.on('close', () => this.destroy())
  }
  parse() {
    while (!this.closed && this.buffer.length >= 2) {
      const first = this.buffer[0]
      const second = this.buffer[1]
      const fin = (first & 0x80) !== 0
      const opcode = first & 0x0f
      const masked = (second & 0x80) !== 0
      let length = second & 0x7f
      let offset = 2
      if (length === 126) {
        if (this.buffer.length < 4) return
        length = this.buffer.readUInt16BE(2)
        offset = 4
      } else if (length === 127) {
        if (this.buffer.length < 10) return
        const high = this.buffer.readUInt32BE(2)
        const low = this.buffer.readUInt32BE(6)
        if (high !== 0 || low > WS_MAX_MESSAGE) {
          this.close(1009, 'message too large')
          return
        }
        length = low
        offset = 10
      }
      if (length > WS_MAX_MESSAGE) {
        this.close(1009, 'message too large')
        return
      }
      const maskLength = masked ? 4 : 0
      if (this.buffer.length < offset + maskLength + length) return
      let payload = this.buffer.subarray(offset + maskLength, offset + maskLength + length)
      if (masked) {
        const mask = this.buffer.subarray(offset, offset + 4)
        const copy = Buffer.from(payload)
        for (let index = 0; index < copy.length; index++) copy[index] ^= mask[index & 3]
        payload = copy
      }
      this.buffer = this.buffer.subarray(offset + maskLength + length)
      if (opcode === 0x8) {
        this.close(1000)
        return
      }
      if (opcode === 0x9) {
        this.sendFrame(0xa, payload)
        continue
      }
      if (opcode === 0xa) continue
      if (opcode === 0x1 || opcode === 0x2) {
        if (fin) {
          const full = this.fragments.length ? Buffer.concat([...this.fragments, payload]) : payload
          this.fragments = []
          this.onMessage(full.toString('utf8'))
        } else {
          this.fragmentOpcode = opcode
          this.fragments = [payload]
        }
        continue
      }
      if (opcode === 0x0) {
        if (!this.fragmentOpcode) {
          this.close(1002, 'unexpected continuation')
          return
        }
        this.fragments.push(payload)
        if (fin) {
          const full = Buffer.concat(this.fragments)
          this.fragments = []
          this.fragmentOpcode = 0
          this.onMessage(full.toString('utf8'))
        }
        continue
      }
      this.close(1002, 'unsupported frame')
      return
    }
  }
  sendFrame(opcode, payload) {
    if (this.closed || !this.socket.writable) return
    const length = payload.length
    let header
    if (length < 126) {
      header = Buffer.from([0x80 | opcode, length])
    } else if (length < 65536) {
      header = Buffer.alloc(4)
      header[0] = 0x80 | opcode
      header[1] = 126
      header.writeUInt16BE(length, 2)
    } else {
      header = Buffer.alloc(10)
      header[0] = 0x80 | opcode
      header[1] = 127
      header.writeUInt32BE(0, 2)
      header.writeUInt32BE(length, 6)
    }
    try {
      this.socket.write(Buffer.concat([header, payload]))
    } catch {
      this.destroy()
    }
  }
  sendJson(value) {
    this.sendFrame(0x1, Buffer.from(JSON.stringify(value)))
  }
  close(code = 1000, reason = '') {
    if (this.closed) return
    const payload = Buffer.alloc(2 + Buffer.byteLength(reason))
    payload.writeUInt16BE(code, 0)
    payload.write(reason, 2)
    this.sendFrame(0x8, payload)
    this.destroy()
  }
  destroy() {
    if (this.closed) return
    this.closed = true
    try {
      this.socket.destroy()
    } catch {
      /* 已关闭。 */
    }
    this.onClose?.()
  }
}

export async function createAiBridgeServer(options = {}) {
  const host = options.host || '127.0.0.1'
  const requestedPort = Number.isInteger(options.port) ? options.port : AI_DEFAULT_PORT
  const stateFile = options.stateFile || defaultStateFile()
  const logger = options.logger === false ? null : options.logger || console
  const state = loadState(stateFile)
  const pairId = randomUUID()
  const startedAt = Date.now()
  let adminToken = state.adminToken
  if (options.adminToken) {
    adminToken = String(options.adminToken)
    state.adminToken = adminToken
    saveState(stateFile, state)
  } else {
    saveState(stateFile, state)
  }
  const browsers = new Map()
  // 待用户确认的连接申请（browserId -> { requestId, client, requestedAt }）；显式申请才创建。
  const pairingRequests = new Map()
  // 用户主动断开的浏览器，后续命令返回明确提示，必须重新申请连接。
  const released = new Map()
  const pending = new Map()
  const timers = new Map()
  const completed = new Set()
  const history = []
  const waiters = new Set()
  let commandSeq = 0
  let eventSeq = 0
  let historyBytes = 0
  let closed = false
  let server
  let sweeper

  const address = () => server.address()?.port
  const allowedHost = (req) => {
    const port = address()
    return req.headers.host === host + ':' + port || req.headers.host === 'localhost:' + port
  }
  const allowedOrigin = (origin) => {
    if (!origin) return true
    if (/^(?:chrome|moz)-extension:\/\//i.test(origin)) return true
    if (origin === 'https://xtab.ycwlsoft.com' || origin === 'https://www.ycwlsoft.com') return true
    return /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(origin)
  }
  const json = (res, status, body) => {
    if (!res || res.destroyed || res.writableEnded) return
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify(body))
  }
  async function body(req) {
    let size = 0
    const chunks = []
    for await (const chunk of req) {
      size += chunk.length
      if (size > MAX_BODY) throw Error('请求超过 8 MiB')
      chunks.push(chunk)
    }
    return JSON.parse(Buffer.concat(chunks).toString() || '{}')
  }
  const admin = (req) => equalText(tokenOf(req), adminToken)
  const browserToken = (browserId) => state.tokens[browserId]?.token || ''
  const browserAuth = (req, browserId) => equalText(tokenOf(req), browserToken(browserId))

  /** 校验客户端自报字段，不截断名称或把对象当作可展示文本。 */
  function clientField(value, field, limit, optional = false) {
    if (optional && (value === undefined || value === null)) return ''
    if (typeof value !== 'string' || value.length > limit || /[\u0000-\u001f\u007f]/.test(value) || (!optional && !value.trim()))
      throw Error(field + ' 无效')
    return value.trim()
  }

  function headerText(req, key) {
    const value = req.headers[key]
    if (Array.isArray(value)) return String(value[0] || '').trim()
    return String(value || '').trim()
  }

  function decodeHeaderText(value) {
    try {
      return decodeURIComponent(value)
    } catch {
      return value
    }
  }

  function clientFromHeaders(req) {
    // 首次接入和后续请求使用相同的必填校验，不能用会话 ID 或历史模型代填。
    return {
      id: clientField(headerText(req, CLIENT_HEADERS.id), 'x-xtab-client-id', 128),
      name: clientField(decodeHeaderText(headerText(req, CLIENT_HEADERS.name)), 'x-xtab-client-name', 80),
      model: clientField(decodeHeaderText(headerText(req, CLIENT_HEADERS.model)), 'x-xtab-client-model', 160),
    }
  }

  /** 409 需要保留明确的冲突语义，不能与身份校验失败共用 400。 */
  function conflict(message) {
    const error = Error(message)
    error.status = 409
    return error
  }

  function describeClient(client) {
    return client ? client.name + ' / ' + (client.model || '模型未上报') : '未知客户端'
  }

  /** 同一时间只允许一个 AI 客户端：在线会话和待确认的申请都算占用。 */
  function activeClient(clientId = '') {
    const now = Date.now()
    for (const entry of browsers.values()) {
      for (const client of entry.clients.values()) {
        if (client.id !== clientId && now - client.lastSeen < CLIENT_TTL_MS) return client
      }
    }
    for (const request of pairingRequests.values()) {
      if (request.client.id !== clientId && now - request.requestedAt < PAIRING_TTL_MS) return request.client
    }
    return null
  }

  /** 读取仍有效的连接申请；过期申请按不存在处理。 */
  function currentPairingRequest(browserId) {
    const request = browserId ? pairingRequests.get(browserId) : null
    if (!request) return null
    if (Date.now() - request.requestedAt >= PAIRING_TTL_MS) {
      pairingRequests.delete(browserId)
      return null
    }
    return request
  }

  /** 管理请求先校验完整身份；未连接的浏览器不再登记待配对身份，只能通过显式申请连接。 */
  function touchClientFromHeaders(req, browserIdHint = '') {
    const input = clientFromHeaders(req)
    const browserId = browserIdHint || headerText(req, CLIENT_HEADERS.browserId)
    if (browserId) clientField(browserId, 'browserId', 128)
    const other = activeClient(input.id)
    if (other) throw conflict('同一时间只允许一个 AI 客户端连接，当前：' + describeClient(other))
    const list = [...browsers.values()]
    const entry = browserId ? browsers.get(browserId) : list.length === 1 ? list[0] : null
    if (!entry) return
    // 同一客户端切换目标浏览器时只保留一个在线会话。
    for (const item of list) if (item !== entry) item.clients.delete(input.id)
    const now = Date.now()
    const expired = expireClients(entry, now)
    const previous = entry.clients.get(input.id)
    const model = input.model
    const changed = !previous || previous.name !== input.name || previous.model !== model
    const client = { id: input.id, name: input.name, model, connectedAt: previous?.connectedAt ?? now, lastSeen: now }
    entry.clients.set(input.id, client)
    if (changed || expired) broadcastBrowsers()
  }

  /** 清理失联会话；只操作所属浏览器，不能影响其他浏览器的同名会话。 */
  function expireClients(entry, now = Date.now(), ttl = CLIENT_TTL_MS) {
    let changed = false
    for (const [id, client] of entry.clients) {
      if (now - client.lastSeen >= ttl) {
        entry.clients.delete(id)
        changed = true
      }
    }
    return changed
  }

  function browserList() {
    return [...browsers.values()]
      .map((entry) => ({
        ...entry.info,
        connectedAt: entry.connectedAt,
        lastSeen: entry.lastSeen,
        activeAt: entry.activeAt,
        transport: entry.transport,
        clients: [...entry.clients.values()].filter((client) => Date.now() - client.lastSeen < CLIENT_TTL_MS),
      }))
      .sort((a, b) => b.lastSeen - a.lastSeen)
  }

  function pushEvent(event) {
    const row = { ...event, cursor: ++eventSeq, time: Date.now() }
    history.push(row)
    historyBytes += Buffer.byteLength(JSON.stringify(row))
    while (history.length > MAX_EVENTS || historyBytes > MAX_EVENT_BYTES) {
      const removed = history.shift()
      historyBytes -= Buffer.byteLength(JSON.stringify(removed))
    }
    for (const wake of [...waiters]) wake()
  }

  function broadcastBrowsers() {
    const list = browserList()
    for (const entry of browsers.values()) {
      if (entry.transport === 'websocket' && entry.ws) entry.ws.sendJson({ type: 'browsers', browsers: list })
      else wakeHttp(entry)
    }
  }

  function dropBrowserCommands(browserId, upTo = 0, reason = '') {
    for (const [seq, command] of pending) {
      if (command.browserId !== browserId || (upTo && seq > upTo)) continue
      clearTimeout(timers.get(seq))
      timers.delete(seq)
      pending.delete(seq)
      completed.add(seq)
      browsers.get(browserId)?.delivered?.delete(seq)
      pushEvent({
        type: 'result',
        id: command.id,
        commandSeq: seq,
        method: command.method,
        browserId,
        ok: false,
        error: reason || '浏览器已断开，命令未完成',
      })
    }
  }

  function commandsFor(browserId) {
    return [...pending.values()].filter((command) => command.browserId === browserId)
  }

  function claimCommands(entry) {
    const delivered = entry.delivered || (entry.delivered = new Set())
    const commands = commandsFor(entry.info.id).filter((command) => !delivered.has(command.seq))
    for (const command of commands) delivered.add(command.seq)
    return commands
  }

  function sendCommands(entry) {
    if (!entry) return
    if (entry.transport === 'websocket' && entry.ws) {
      const commands = claimCommands(entry)
      if (commands.length) entry.ws.sendJson({ type: 'commands', commands })
      return
    }
    wakeHttp(entry)
  }

  function wakeHttp(entry) {
    for (const wake of [...(entry.httpWaiters || [])]) wake()
  }

  function resultFromBrowser(entry, data) {
    const seq = Number(data.commandSeq)
    if (!Number.isSafeInteger(seq) || seq < 1) return
    if (completed.has(seq)) return
    const command = pending.get(seq)
    if (!command || command.browserId !== entry.info.id) return
    clearTimeout(timers.get(seq))
    timers.delete(seq)
    pending.delete(seq)
    entry.delivered?.delete(seq)
    completed.add(seq)
    while (completed.size > 1024) completed.delete(completed.values().next().value)
    entry.activeAt = Date.now()
    pushEvent({
      type: 'result',
      id: String(data.id || command.id),
      commandSeq: seq,
      method: command.method,
      browserId: entry.info.id,
      ok: data.ok === true,
      ...(data.ok === true ? { value: data.value } : { error: String(data.error || '命令执行失败') }),
    })
  }

  function acceptEvents(entry, events, session) {
    if (!Array.isArray(events)) return
    for (const event of events) {
      if (!event || typeof event !== 'object' || !Number.isSafeInteger(event.seq) || event.seq <= (entry.eventSeq || 0)) continue
      entry.eventSeq = event.seq
      if (event.type === 'result') resultFromBrowser(entry, event)
    }
  }

  function upsertBrowser(info, session, transport) {
    // 已有令牌直接重连同样结束待配对阶段，不能在后续断线时恢复旧身份。
    pairingRequests.delete(info.id)
    released.delete(info.id)
    let entry = browsers.get(info.id)
    if (entry && entry.transport !== transport) {
      if (entry.ws) entry.ws.close(4000, 'transport changed')
      entry.ws = null
    }
    if (!entry) {
      entry = {
        info,
        session: session || randomUUID(),
        transport,
        connectedAt: Date.now(),
        lastSeen: Date.now(),
        activeAt: 0,
        eventSeq: 0,
        delivered: new Set(),
        httpWaiters: new Set(),
        clients: new Map(),
      }
      browsers.set(info.id, entry)
      pushEvent({ type: 'browser', action: 'connected', browserId: info.id, browser: { ...info }, transport })
    } else {
      entry.info = { ...entry.info, ...info }
      entry.lastSeen = Date.now()
      if (session && entry.session !== session) {
        // 页面或后台重建后必须重新登记身份，不能继承前一浏览器会话的客户端。
        entry.clients.clear()
        entry.session = session
      }
    }
    broadcastBrowsers()
    return entry
  }

  function removeBrowser(entry, reason) {
    if (!entry || browsers.get(entry.info.id) !== entry) return
    if (entry.ws) entry.ws.close(1001, reason || 'disconnected')
    browsers.delete(entry.info.id)
    pushEvent({ type: 'browser', action: 'disconnected', browserId: entry.info.id, browser: { ...entry.info }, reason: reason || '' })
    broadcastBrowsers()
  }

  function authenticateWs(peer, data) {
    const info = browserInfo(data.browser)
    const token = browserToken(info.id)
    if (!token || !equalText(data.token, token)) {
      peer.sendJson({ type: 'pairRequired' })
      setTimeout(() => peer.close(1008, 'pair required'), 30)
      return
    }
    const previous = browsers.get(info.id)
    const sessionChanged = !!(previous && previous.session && data.session && data.session !== previous.session)
    const entry = upsertBrowser(info, String(data.session || ''), 'websocket')
    if (sessionChanged) {
      entry.eventSeq = 0
      dropBrowserCommands(info.id, 0, '浏览器会话已重建，命令未完成')
    }
    if (entry.ws && entry.ws !== peer) entry.ws.close(4000, 'replaced')
    entry.ws = peer
    entry.lastSeen = Date.now()
    entry.session = String(data.session || entry.session)
    const lastCommand = Number(data.lastCommand || 0)
    if (Number.isSafeInteger(lastCommand) && lastCommand > 0)
      dropBrowserCommands(info.id, lastCommand, '命令在浏览器重连前已执行，结果未回传')
    entry.delivered = new Set()
    peer.sendJson({ type: 'ready', browserId: info.id })
    peer.sendJson({ type: 'browsers', browsers: browserList() })
    sendCommands(entry)
    pushEvent({ type: 'browser', action: 'authenticated', browserId: info.id, browser: { ...info }, transport: 'websocket' })
  }

  server = http.createServer(async (req, res) => {
    try {
      if (!allowedHost(req)) {
        json(res, 403, { error: 'Host 不匹配，只允许 127.0.0.1' })
        return
      }
      const origin = String(req.headers.origin || '')
      if (!allowedOrigin(origin)) {
        json(res, 403, { error: 'Origin 不匹配' })
        return
      }
      if (origin) res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Vary', 'Origin')
      if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Content-Type, Authorization, X-XTab-Browser-Id, X-XTab-Client-Id, X-XTab-Client-Name, X-XTab-Client-Model',
        )
        res.setHeader('Access-Control-Allow-Private-Network', 'true')
        res.writeHead(204)
        res.end()
        return
      }
      const url = new URL(req.url, 'http://127.0.0.1')
      if (req.method === 'GET' && url.pathname === '/xtab-ai/hello') {
        const request = currentPairingRequest(String(url.searchParams.get('browserId') || ''))
        json(res, 200, {
          protocol: AI_BRIDGE_PROTOCOL,
          bridgeId: state.bridgeId,
          pairId,
          port: address(),
          name: AI_BRIDGE_NAME,
          version: AI_BRIDGE_VERSION,
          startedAt,
          browsers: browsers.size,
          pairingRequest: request
            ? { requestId: request.requestId, client: { ...request.client }, requestedAt: request.requestedAt }
            : null,
        })
        return
      }
      if (req.method === 'POST' && url.pathname === '/xtab-ai/pairing/request') {
        if (!admin(req)) {
          json(res, 401, { error: '管理令牌无效' })
          return
        }
        const data = await body(req)
        const input = clientFromHeaders(req)
        const browserId = headerText(req, CLIENT_HEADERS.browserId) || String(data.browserId || '')
        clientField(browserId, 'browserId', 128)
        if (state.tokens[browserId]) {
          json(res, 409, { error: '该浏览器已完成配对，无需重复申请连接', paired: true })
          return
        }
        const other = activeClient(input.id)
        if (other) {
          json(res, 409, { error: '同一时间只允许一个 AI 客户端连接，当前：' + describeClient(other) })
          return
        }
        const request = { requestId: randomUUID(), client: input, requestedAt: Date.now() }
        // 单客户端：新申请替换所有旧申请，避免残留其他浏览器或旧身份的待确认项。
        pairingRequests.clear()
        pairingRequests.set(browserId, request)
        released.delete(browserId)
        pushEvent({ type: 'pairing', action: 'requested', browserId, requestId: request.requestId, client: { ...input } })
        json(res, 200, { requestId: request.requestId, browserId, expiresAt: request.requestedAt + PAIRING_TTL_MS })
        return
      }
      if (req.method === 'POST' && url.pathname === '/xtab-ai/pairing/reject') {
        const data = await body(req)
        if (!equalText(data.pairId, pairId)) {
          json(res, 409, { error: '配对码已失效' })
          return
        }
        const info = browserInfo(data.browser)
        const request = currentPairingRequest(info.id)
        if (!request || !equalText(data.requestId, request.requestId)) {
          json(res, 200, { rejected: false })
          return
        }
        pairingRequests.delete(info.id)
        pushEvent({ type: 'pairing', action: 'rejected', browserId: info.id, requestId: request.requestId, client: { ...request.client } })
        json(res, 200, { rejected: true })
        return
      }
      if (req.method === 'POST' && url.pathname === '/xtab-ai/pair') {
        const data = await body(req)
        if (!equalText(data.pairId, pairId)) {
          json(res, 409, { error: '配对码已失效，请重新启动 AI 桥接' })
          return
        }
        const info = browserInfo(data.browser)
        const request = currentPairingRequest(info.id)
        if (!request || !equalText(data.requestId, request.requestId)) {
          json(res, 409, { error: '连接申请已失效，请在 AI 客户端重新申请连接' })
          return
        }
        const token = randomBytes(24).toString('hex')
        state.tokens[info.id] = { token, label: info.label, createdAt: new Date().toISOString() }
        saveState(stateFile, state)
        pairingRequests.delete(info.id)
        released.delete(info.id)
        const existing = browsers.get(info.id)
        if (existing?.ws) existing.ws.close(4000, 'paired again')
        json(res, 200, { token, bridgeId: state.bridgeId })
        pushEvent({ type: 'browser', action: 'paired', browserId: info.id, browser: { ...info } })
        pushEvent({ type: 'pairing', action: 'paired', browserId: info.id, requestId: request.requestId, client: { ...request.client } })
        return
      }
      if (req.method === 'POST' && url.pathname === '/xtab-ai/exchange') {
        const data = await body(req)
        const info = browserInfo(data.browser)
        if (!browserAuth(req, info.id)) {
          json(res, 401, { error: '浏览器凭据无效，请重新配对' })
          return
        }
        const previous = browsers.get(info.id)
        const sessionChanged = !!(previous && previous.session && data.session && data.session !== previous.session)
        const entry = upsertBrowser(info, String(data.session || ''), 'http')
        if (sessionChanged) {
          entry.eventSeq = 0
          entry.delivered = new Set()
          dropBrowserCommands(info.id, 0, '浏览器会话已重建，命令未完成')
        }
        entry.lastSeen = Date.now()
        entry.session = String(data.session || entry.session)
        acceptEvents(entry, data.events || [], String(data.session || ''))
        const lastCommand = Number(data.lastCommand || 0)
        if (Number.isSafeInteger(lastCommand) && lastCommand > 0)
          dropBrowserCommands(info.id, lastCommand, '命令在浏览器重连前已执行，结果未回传')
        const respond = () => {
          entry.httpWaiters.delete(respond)
          clearTimeout(timer)
          json(res, 200, { ack: entry.eventSeq || 0, commands: claimCommands(entry), browsers: browserList() })
        }
        const timer = setTimeout(respond, 750)
        entry.httpWaiters.add(respond)
        res.on('close', () => {
          clearTimeout(timer)
          entry.httpWaiters.delete(respond)
        })
        if (commandsFor(info.id).some((command) => !entry.delivered.has(command.seq))) respond()
        return
      }
      if (req.method === 'POST' && url.pathname === '/xtab-ai/unpair') {
        const data = await body(req)
        const info = browserInfo(data.browser)
        if (!browserAuth(req, info.id)) {
          json(res, 401, { error: '浏览器凭据无效' })
          return
        }
        delete state.tokens[info.id]
        saveState(stateFile, state)
        const request = pairingRequests.get(info.id)
        pairingRequests.delete(info.id)
        const entry = browsers.get(info.id)
        // 先取消排队命令并通知 AI，再移除浏览器通道。
        dropBrowserCommands(info.id, 0, '用户已在 xTab 中断开连接，命令未执行')
        if (entry) {
          browsers.delete(info.id)
          if (entry.ws) entry.ws.close(4000, 'unpaired')
          pushEvent({ type: 'browser', action: 'unpaired', browserId: info.id, browser: { ...entry.info } })
          broadcastBrowsers()
        }
        const client = request?.client || (entry ? [...entry.clients.values()][0] : null) || null
        released.set(info.id, { at: Date.now(), clientId: client?.id || '' })
        pushEvent({
          type: 'pairing',
          action: 'unpaired',
          browserId: info.id,
          client,
          reason: 'xTab 用户主动断开连接；请立即停止操作，如需继续必须重新申请连接',
        })
        json(res, 200, { unpaired: true })
        return
      }
      // xTab 侧的用户重置：清除本浏览器残留配对、待确认申请和内存中的 AI 占用。
      // 不执行任何命令，也不影响其他浏览器的配对令牌；之后 AI 必须重新申请并经用户确认。
      if (req.method === 'POST' && url.pathname === '/xtab-ai/reset') {
        const data = await body(req)
        if (!equalText(data.pairId, pairId)) {
          json(res, 409, { error: '配对码已失效，请刷新 xTab 后重试' })
          return
        }
        const info = browserInfo(data.browser)
        const hadToken = !!state.tokens[info.id]
        if (hadToken) {
          delete state.tokens[info.id]
          saveState(stateFile, state)
        }
        // 单客户端名额按客户端身份计算，残留的在线身份和待确认申请都一并释放。
        const hadRequests = pairingRequests.size > 0
        pairingRequests.clear()
        for (const entry of browsers.values()) entry.clients.clear()
        const entry = browsers.get(info.id)
        if (entry) {
          dropBrowserCommands(info.id, 0, 'xTab 已重置 AI 连接，命令未完成')
          browsers.delete(info.id)
          if (entry.ws) entry.ws.close(4000, 'reset')
          pushEvent({ type: 'browser', action: 'unpaired', browserId: info.id, browser: { ...entry.info }, reason: 'xTab 已重置 AI 连接' })
        }
        released.set(info.id, { at: Date.now(), clientId: '' })
        if (hadToken || hadRequests || entry) {
          pushEvent({
            type: 'pairing',
            action: 'unpaired',
            browserId: info.id,
            client: null,
            reason: 'xTab 用户重置了 AI 连接；请立即停止操作，如需继续必须重新申请连接',
          })
        }
        broadcastBrowsers()
        json(res, 200, { reset: true, clearedPairing: hadToken })
        return
      }
      // 任务结束时主动移除当前会话；登记与更新仅通过正常管理请求的身份头完成。
      if (req.method === 'POST' && url.pathname === '/xtab-ai/client/disconnect') {
        if (!admin(req)) {
          json(res, 401, { error: '管理令牌无效' })
          return
        }
        const data = await body(req)
        const browserId = clientField(data.browserId, 'browserId', 128)
        const entry = browsers.get(browserId)
        const waiting = pairingRequests.get(browserId)
        if (!entry && !waiting) {
          json(res, 409, { error: '目标浏览器未连接' })
          return
        }
        const clientId = clientField(data.clientId, 'clientId', 128)
        // 注销同时清理在线会话与匹配的连接申请，避免离线/重连交错时残留另一份记录。
        entry?.clients.delete(clientId)
        if (waiting && waiting.client.id === clientId) pairingRequests.delete(browserId)
        broadcastBrowsers()
        json(res, 200, { disconnected: true })
        return
      }
      // AI 会话心跳：连接期间定时续期在线身份；停止心跳超过 TTL 后自动断开。
      if (req.method === 'POST' && url.pathname === '/xtab-ai/client/heartbeat') {
        if (!admin(req)) {
          json(res, 401, { error: '管理令牌无效' })
          return
        }
        const data = await body(req)
        const browserId = clientField(
          headerText(req, CLIENT_HEADERS.browserId) || String(data.browserId || ''),
          'browserId',
          128,
        )
        const entry = browsers.get(browserId)
        if (!entry) {
          json(res, 409, { error: '目标浏览器未连接', browserId })
          return
        }
        touchClientFromHeaders(req, browserId)
        const client = entry.clients.get(clientFromHeaders(req).id)
        json(res, 200, {
          ok: true,
          browserId,
          client: client ? { ...client } : null,
          expiresAt: client ? client.lastSeen + CLIENT_TTL_MS : 0,
        })
        return
      }
      if (req.method === 'GET' && url.pathname === '/xtab-ai/browsers') {
        if (!admin(req)) {
          json(res, 401, { error: '管理令牌无效' })
          return
        }
        touchClientFromHeaders(req, String(url.searchParams.get('browserId') || ''))
        json(res, 200, { browsers: browserList(), bridge: { bridgeId: state.bridgeId, pairId, port: address(), name: AI_BRIDGE_NAME, version: AI_BRIDGE_VERSION } })
        return
      }
      if (req.method === 'GET' && url.pathname === '/xtab-ai/events') {
        if (!admin(req)) {
          json(res, 401, { error: '管理令牌无效' })
          return
        }
        const after = Number(url.searchParams.get('after') || 0)
        if (!Number.isSafeInteger(after) || after < 0) {
          json(res, 400, { error: 'after 无效' })
          return
        }
        const filter = String(url.searchParams.get('browserId') || '')
        touchClientFromHeaders(req, filter)
        const respond = () => {
          waiters.delete(respond)
          clearTimeout(timer)
          const rows = history.filter((event) => event.cursor > after && (!filter || event.browserId === filter))
          json(res, 200, {
            events: rows,
            cursor: eventSeq,
            dropped: !!history.length && after < history[0].cursor - 1,
            browsers: browserList(),
          })
        }
        const timer = setTimeout(respond, 750)
        waiters.add(respond)
        res.on('close', () => {
          clearTimeout(timer)
          waiters.delete(respond)
        })
        if (history.some((event) => event.cursor > after)) respond()
        return
      }
      if (req.method === 'POST' && url.pathname === '/xtab-ai/command') {
        if (!admin(req)) {
          json(res, 401, { error: '管理令牌无效' })
          return
        }
        const data = await body(req)
        const method = String(data.method || '')
        if (!METHODS.has(method)) {
          json(res, 400, { error: '不支持的 AI 命令：' + method })
          return
        }
        let browserId = String(data.browserId || '')
        if (!browserId) {
          const list = browserList()
          if (list.length !== 1) {
            json(res, list.length ? 400 : 409, {
              error: list.length ? '存在多个已连接浏览器，请用 browserId 指定目标' : '没有已连接的 xTab 浏览器，请先打开 xTab 并申请连接',
              browsers: list,
            })
            return
          }
          browserId = list[0].id
        }
        if (!browsers.has(browserId)) {
          const pendingRequest = currentPairingRequest(browserId)
          const releasedInfo = released.get(browserId)
          json(res, 409, {
            error: pendingRequest
              ? '等待用户在 xTab 中允许连接'
              : releasedInfo
                ? '用户已在 xTab 中断开连接；如需继续，请重新调用 /pairing/request 申请连接'
                : '目标浏览器未连接',
            browsers: browserList(),
            ...(pendingRequest ? { pairingPending: true } : {}),
            ...(releasedInfo ? { released: true } : {}),
          })
          return
        }
        touchClientFromHeaders(req, browserId)
        if (pending.size >= 100) {
          json(res, 429, { error: '待执行命令过多，请先读取结果' })
          return
        }
        const timeoutMs = Math.min(120000, Math.max(5000, Number(data.timeoutMs) || 30000))
        const command = {
          id: randomUUID(),
          seq: ++commandSeq,
          browserId,
          method,
          params: data.params && typeof data.params === 'object' ? data.params : {},
          createdAt: Date.now(),
        }
        const timer = setTimeout(() => {
          if (!pending.has(command.seq)) return
          timers.delete(command.seq)
          pending.delete(command.seq)
          completed.add(command.seq)
          pushEvent({
            type: 'result',
            id: command.id,
            commandSeq: command.seq,
            method: command.method,
            browserId,
            ok: false,
            error: '命令超时（' + Math.round(timeoutMs / 1000) + ' 秒），请检查浏览器是否仍在前台或刷新 xTab 后重试',
          })
        }, timeoutMs)
        timer.unref?.()
        timers.set(command.seq, timer)
        pending.set(command.seq, command)
        const entry = browsers.get(browserId)
        entry.activeAt = Date.now()
        sendCommands(entry)
        broadcastBrowsers()
        json(res, 202, { id: command.id, seq: command.seq, browserId, method })
        return
      }
      if (req.method === 'GET' && url.pathname === '/xtab-ai/status') {
        if (!admin(req)) {
          json(res, 401, { error: '管理令牌无效' })
          return
        }
        touchClientFromHeaders(req, String(url.searchParams.get('browserId') || ''))
        json(res, 200, {
          protocol: AI_BRIDGE_PROTOCOL,
          bridgeId: state.bridgeId,
          pairId,
          port: address(),
          startedAt,
          browsers: browserList(),
          pending: pending.size,
          cursor: eventSeq,
        })
        return
      }
      json(res, 404, { error: '接口不存在' })
    } catch (error) {
      json(res, Number(error?.status) || 400, { error: String(error?.message || error) })
    }
  })

  server.on('upgrade', (req, socket, head) => {
    try {
      if (!allowedHost(req) || !allowedOrigin(String(req.headers.origin || '')) || req.url !== '/xtab-ai/socket') {
        socket.destroy()
        return
      }
      const key = String(req.headers['sec-websocket-key'] || '')
      if (!key || String(req.headers['sec-websocket-version'] || '') !== '13') {
        socket.destroy()
        return
      }
      const accept = createHash('sha1').update(key + WS_GUID).digest('base64')
      socket.write(
        'HTTP/1.1 101 Switching Protocols\r\n' +
          'Upgrade: websocket\r\n' +
          'Connection: Upgrade\r\n' +
          'Sec-WebSocket-Accept: ' +
          accept +
          '\r\n\r\n',
      )
      let entry = null
      const peer = new WsPeer(socket, {
        onMessage: (text) => {
          let data
          try {
            data = JSON.parse(text)
          } catch {
            peer.close(1002, 'invalid json')
            return
          }
          if (!entry) {
            if (data?.type !== 'auth') {
              peer.sendJson({ type: 'pairRequired' })
              setTimeout(() => peer.close(1008, 'auth required'), 30)
              return
            }
            try {
              authenticateWs(peer, data)
              entry = [...browsers.values()].find((item) => item.ws === peer)
            } catch {
              peer.close(1008, 'invalid browser')
            }
            return
          }
          entry.lastSeen = Date.now()
          if (data?.type === 'ping') {
            peer.sendJson({ type: 'pong' })
            return
          }
          if (data?.type === 'result') {
            resultFromBrowser(entry, data)
            sendCommands(entry)
            return
          }
          if (data?.type === 'events') acceptEvents(entry, data.events || [], entry.session)
        },
        onClose: () => {
          if (!entry) return
          if (entry.ws === peer) {
            entry.ws = null
            browsers.delete(entry.info.id)
            pushEvent({ type: 'browser', action: 'disconnected', browserId: entry.info.id, browser: { ...entry.info } })
            broadcastBrowsers()
          }
        },
      })
      socket.on('error', () => peer.destroy())
    } catch {
      socket.destroy()
    }
  })

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(requestedPort, host, resolve)
  })
  if (logger) {
    const message = {
      type: 'xtab-ai-bridge',
      url: 'http://' + host + ':' + address() + '/xtab-ai',
      port: address(),
      adminToken,
      bridgeId: state.bridgeId,
      pairId,
      stateFile,
      protocol: AI_BRIDGE_PROTOCOL,
    }
    logger.log(JSON.stringify(message))
    logger.log('xTab AI 桥接已启动：' + message.url)
    logger.log('配对码：' + pairId.slice(0, 8) + '（申请连接时在 xTab 桌面确认）')
    logger.log('管理令牌：' + adminToken)
    logger.log('在 xTab 设置中开启「AI 连接」，然后调用 /pairing/request 申请连接并在桌面弹窗中确认；按 Ctrl+C 结束。')
  }
  // 清理周期要短于心跳 TTL，停止心跳后能在约 10~15 秒内把「已断开」同步到 xTab。
  sweeper = setInterval(() => {
    const now = Date.now()
    // 连接申请过期后自动释放，不写入持久化配对文件。
    for (const [id, request] of pairingRequests) {
      if (now - request.requestedAt >= PAIRING_TTL_MS) pairingRequests.delete(id)
    }
    for (const [id, info] of released) {
      if (now - info.at >= PAIRING_TTL_MS) released.delete(id)
    }
    for (const entry of [...browsers.values()]) {
      if (expireClients(entry, now)) broadcastBrowsers()
      if (entry.transport === 'http' && now - entry.lastSeen > 60000) {
        browsers.delete(entry.info.id)
        pushEvent({ type: 'browser', action: 'disconnected', browserId: entry.info.id, browser: { ...entry.info }, reason: 'HTTP 心跳超时' })
        broadcastBrowsers()
      }
    }
  }, 5000)
  sweeper.unref?.()

  function close() {
    if (closed) return
    closed = true
    clearInterval(sweeper)
    for (const wake of [...waiters]) wake()
    for (const timer of timers.values()) clearTimeout(timer)
    timers.clear()
    pending.clear()
    for (const entry of browsers.values()) {
      if (entry.ws) entry.ws.close(1001, 'bridge closed')
    }
    browsers.clear()
    pairingRequests.clear()
    released.clear()
    server.closeAllConnections?.()
    server.close()
  }

  return {
    port: address(),
    url: 'http://' + host + ':' + address() + '/xtab-ai',
    adminToken,
    bridgeId: state.bridgeId,
    pairId,
    stateFile,
    close,
  }
}

function parseArgs(argv) {
  const pairs = {}
  for (let index = 0; index < argv.length; index++) {
    const value = argv[index]
    if (!value.startsWith('--')) continue
    const key = value.slice(2)
    const next = argv[index + 1]
    if (next && !next.startsWith('--')) {
      pairs[key] = next
      index++
    } else pairs[key] = true
  }
  return pairs
}

async function existingBridge(port) {
  try {
    const response = await fetch('http://127.0.0.1:' + port + '/xtab-ai/hello', { signal: AbortSignal.timeout(1200) })
    if (!response.ok) return null
    const data = await response.json()
    return data?.protocol === AI_BRIDGE_PROTOCOL ? data : null
  } catch {
    return null
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = parseArgs(process.argv.slice(2))
  const port = Number(args.port || AI_DEFAULT_PORT)
  const stateFile = args.state ? path.resolve(String(args.state)) : defaultStateFile()
  try {
    const app = await createAiBridgeServer({ port, stateFile })
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => app.close())
  } catch (error) {
    if (error?.code === 'EADDRINUSE') {
      const existing = await existingBridge(port)
      if (existing) {
        console.error('端口 ' + port + ' 上已经有一个 xTab AI 桥接在运行，请直接使用它；管理令牌见状态文件：' + stateFile)
      } else {
        console.error('端口 ' + port + ' 已被其他程序占用，请用 --port 换一个端口，并在 xTab 设置里改成同一个端口。')
      }
    } else {
      console.error(String(error?.message || error))
    }
    process.exitCode = 1
  }
}
