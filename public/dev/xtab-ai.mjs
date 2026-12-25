import http from 'node:http'
import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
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
export const AI_BRIDGE_VERSION = '1.6.0'
// 心跳由桥接维护：客户端首次管理请求即上线，桥接每 10 秒为其续期。
// 在线状态与桥接进程生命周期一致：桥接退出时全部结束，不会出现「桥接还在、心跳没了」。
// 手动 /client/heartbeat 仍然保留；显式 /client/disconnect 立即离线。同一浏览器允许多个客户端。
const CLIENT_HEARTBEAT_MS = 10000
// 给用户留出逐个阅读配对信息的时间；配对确认不依赖 AI 心跳。
const PAIRING_TTL_MS = 10 * 60 * 1000
// 已确认/拒绝/过期结果保留一段时间，供 AI 查询自己的申请结果；不写入状态文件。
const PAIRING_RESULT_TTL_MS = 10 * 60 * 1000
// 每个浏览器最多保留的待确认申请与操作声明数量，避免异常客户端无限累积。
const MAX_PAIRING_REQUESTS = 16
const MAX_INTENTS = 64
const INTENT_KINDS = new Set(['widget', 'desktop', 'page', 'other'])
// browser.call 无法判断读写语义，只对常见写入前缀自动补声明，避免读取类调用产生噪音。
const WRITE_BROWSER_API =
  /^(?:set|remove|clear|create|update|delete|add|move|execute|send|open|close|reload|goBack|goForward|duplicate|highlight|attach|detach|install|uninstall|enable|disable|reset|save|write|put|post|patch|download)/i
// 多个 AI 客户端通过 /client/intent 声明自己正在修改的目标；桥接只广播和提示冲突，不阻断命令。
// 每次管理请求必须上报 X-XTab-Client-Id / Name / Model，目标由 query、请求体或身份头指定；
// 桥接会按请求活动自动续期在线状态，/client/heartbeat 仅作为可选的手动续期。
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
  'page.antiDebug',
  'mouse.move',
  'mouse.click',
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
const MAX_BODY = 32 * 1024 * 1024
const MAX_EVENT_BYTES = 16 * 1024 * 1024
const MAX_EVENTS = 512
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
const WS_MAX_MESSAGE = 32 * 1024 * 1024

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
  // 配对码只用于本机桌面确认，使用 4 位纯数字便于口述和输入。
  const pairId = String(randomInt(0, 10000)).padStart(4, '0')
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
  // 待用户确认的连接申请（requestId -> { requestId, browserId, client, requestedAt }）。
  // 每个客户端单独一条，同一浏览器可同时有多条；显式申请才创建。
  const pairingRequests = new Map()
  // 已经处理完的申请结果（requestId -> { status, browserId, client, resolvedAt }），只保留内存。
  const pairingResults = new Map()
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
      if (size > MAX_BODY) throw Error('请求超过 32 MiB')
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

  /** 待确认申请按提出时间排序；只返回目标浏览器仍有效的申请。 */
  function pairingList(browserId) {
    const now = Date.now()
    return [...pairingRequests.values()]
      .filter((request) => request.browserId === browserId && now - request.requestedAt < PAIRING_TTL_MS)
      .sort((a, b) => a.requestedAt - b.requestedAt)
      .slice(0, MAX_PAIRING_REQUESTS)
  }

  /** 结束一条申请并记录结果，供 AI 查询自己的申请是否被允许、拒绝或过期。 */
  function resolvePairing(request, status) {
    if (!request) return
    pairingRequests.delete(request.requestId)
    pairingResults.set(request.requestId, {
      status,
      browserId: request.browserId,
      client: { ...request.client },
      resolvedAt: Date.now(),
    })
    while (pairingResults.size > 256) pairingResults.delete(pairingResults.keys().next().value)
  }

  function pairingView(request) {
    return request
      ? { requestId: request.requestId, browserId: request.browserId, client: { ...request.client }, requestedAt: request.requestedAt }
      : null
  }

  /** 管理请求先校验完整身份；同一浏览器允许多个客户端，各自独立登记与续期。 */
  function touchClientFromHeaders(req, browserIdHint = '') {
    const input = clientFromHeaders(req)
    const browserId = browserIdHint || headerText(req, CLIENT_HEADERS.browserId)
    if (browserId) clientField(browserId, 'browserId', 128)
    const list = [...browsers.values()]
    const entry = browserId ? browsers.get(browserId) : list.length === 1 ? list[0] : null
    if (!entry) return null
    // 同一客户端切换目标浏览器时只保留一个在线会话。
    for (const item of list) if (item !== entry) item.clients.delete(input.id)
    const now = Date.now()
    const previous = entry.clients.get(input.id)
    const changed = !previous || previous.name !== input.name || previous.model !== input.model
    // lastSeen 由桥接心跳续期，客户端会随桥接进程一起结束，不做空闲过期。
    const client = {
      id: input.id,
      name: input.name,
      model: input.model,
      connectedAt: previous?.connectedAt ?? now,
      lastSeen: now,
    }
    entry.clients.set(input.id, client)
    if (changed) broadcastBrowsers()
    return client
  }

  function intentKey(clientId, kind, target) {
    return clientId + '\u0000' + kind + '\u0000' + target
  }

  /** 客户端注销或浏览器重置后不再保留其声明，避免其他 AI 看到已经失效的目标。 */
  function pruneIntents(entry) {
    for (const [key, intent] of entry.intents) if (!entry.clients.has(intent.client.id)) entry.intents.delete(key)
  }

  /** 超出上限时优先丢弃最早的自动声明，再丢弃最早的显式声明。 */
  function trimIntents(entry) {
    while (entry.intents.size > MAX_INTENTS) {
      let oldest = null
      for (const [key, intent] of entry.intents) {
        if (!oldest || (intent.auto && !oldest.intent.auto) || (intent.auto === oldest.intent.auto && intent.updatedAt < oldest.intent.updatedAt))
          oldest = { key, intent }
      }
      if (!oldest) break
      entry.intents.delete(oldest.key)
    }
  }

  function intentList(entry) {
    pruneIntents(entry)
    return [...entry.intents.values()].sort((a, b) => b.updatedAt - a.updatedAt)
  }

  /** 同一浏览器、同一类型下目标相同或任一方为全范围时视为可能冲突；只提示不阻断。 */
  function intentConflicts(entry, clientId, kind, target) {
    return intentList(entry).filter(
      (intent) => intent.client.id !== clientId && intent.kind === kind && (intent.target === '*' || target === '*' || intent.target === target),
    )
  }

  function declareIntent(entry, client, kind, target, summary, auto = false) {
    const key = intentKey(client.id, kind, target)
    const previous = entry.intents.get(key)
    const now = Date.now()
    const intent = {
      id: previous?.id || randomUUID(),
      client: { id: client.id, name: client.name, model: client.model },
      kind,
      target,
      summary,
      auto,
      declaredAt: previous?.declaredAt || now,
      updatedAt: now,
    }
    entry.intents.set(key, intent)
    trimIntents(entry)
    pushEvent({
      type: 'intent',
      action: previous ? 'updated' : 'declared',
      browserId: entry.info.id,
      client: { ...intent.client },
      intent: { ...intent },
    })
    return { intent, conflicts: intentConflicts(entry, client.id, kind, target) }
  }

  /** 客户端未主动声明时，按写命令自动补充一条可广播的操作声明。 */
  function autoIntentOf(method, params) {
    const text = (value, limit = 200) => String(value ?? '').slice(0, limit)
    const target = (value) => (value === undefined || value === null || value === '' ? '*' : text(value))
    const name = text(params?.name || '', 80)
    switch (method) {
      case 'widget.create':
        return {
          kind: 'widget',
          target: params?.pluginId ? text(params.pluginId) : name ? 'name:' + name : '*',
          summary: '创建组件' + (name ? '：' + name : ''),
        }
      case 'widget.update':
        return { kind: 'widget', target: target(params?.itemId || params?.pluginId), summary: '修改组件' }
      case 'widget.publish':
        return { kind: 'widget', target: target(params?.pluginId || params?.itemId), summary: '提交组件审核' }
      case 'widget.delete':
        return { kind: 'widget', target: target(params?.itemId || params?.pluginId), summary: '删除组件' }
      case 'desktop.add':
        return { kind: 'desktop', target: target(params?.itemId || params?.pluginId || params?.groupId), summary: '添加到桌面' }
      case 'desktop.remove':
        return { kind: 'desktop', target: target(params?.itemId || params?.groupId), summary: '从桌面移除' }
      case 'url.create':
        return {
          kind: 'desktop',
          target: params?.url ? text(params.url) : '*',
          summary: '创建网址图标' + (name ? '：' + name : ''),
        }
      case 'page.evaluate':
        return { kind: 'page', target: target(params?.tabId), summary: '执行页面脚本' }
      case 'page.antiDebug':
        return { kind: 'page', target: target(params?.tabId), summary: '注入通用反调试与登录弹窗自动关闭' }
      case 'mouse.move':
      case 'mouse.click':
        return { kind: 'page', target: target(params?.tabId), summary: method === 'mouse.click' ? '拟人化鼠标点击' : '拟人化鼠标移动' }
      case 'debugger.command':
        return { kind: 'page', target: target(params?.tabId), summary: '调试命令' + (params?.method ? '：' + text(params.method, 80) : '') }
      case 'browser.call': {
        const api = String(params?.api || '')
        if (!WRITE_BROWSER_API.test(api)) return null
        return { kind: 'page', target: api ? 'api:' + text(api, 80) : '*', summary: '浏览器写入：' + text(api, 80) }
      }
      default:
        return null
    }
  }

  function browserList() {
    return [...browsers.values()]
      .map((entry) => ({
        ...entry.info,
        connectedAt: entry.connectedAt,
        lastSeen: entry.lastSeen,
        activeAt: entry.activeAt,
        transport: entry.transport,
        clients: [...entry.clients.values()],
        intents: intentList(entry),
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
      // 配对申请按浏览器分别下发，已连接时也能立即看到其他客户端的新申请。
      const payload = { type: 'browsers', browsers: list, pairingRequests: pairingList(entry.info.id) }
      if (entry.transport === 'websocket' && entry.ws) entry.ws.sendJson(payload)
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
        intents: new Map(),
      }
      browsers.set(info.id, entry)
      pushEvent({ type: 'browser', action: 'connected', browserId: info.id, browser: { ...info }, transport })
    } else {
      entry.info = { ...entry.info, ...info }
      entry.lastSeen = Date.now()
      if (session && entry.session !== session) {
        // 页面或后台重建后必须重新登记身份，不能继承前一浏览器会话的客户端与声明。
        entry.clients.clear()
        entry.intents.clear()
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
    if (Number.isSafeInteger(lastCommand) && lastCommand > 0) {
      // 桥接重启后接续已认证浏览器的执行进度，避免重新下发使用过的序号。
      commandSeq = Math.max(commandSeq, lastCommand)
      dropBrowserCommands(info.id, lastCommand, '命令在浏览器重连前已执行，结果未回传')
    }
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
        const requests = pairingList(String(url.searchParams.get('browserId') || ''))
        json(res, 200, {
          protocol: AI_BRIDGE_PROTOCOL,
          bridgeId: state.bridgeId,
          pairId,
          port: address(),
          name: AI_BRIDGE_NAME,
          version: AI_BRIDGE_VERSION,
          startedAt,
          browsers: browsers.size,
          // 旧宿主只读取 pairingRequest；新宿主读取 pairingRequests 逐个确认多个客户端。
          pairingRequest: pairingView(requests[0] || null),
          pairingRequests: requests.map((request) => pairingView(request)),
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
        // 每个客户端单独确认：同一客户端重新申请只替换自己的旧申请，其他客户端保留。
        for (const request of pairingRequests.values()) {
          if (request.browserId === browserId && request.client.id === input.id) resolvePairing(request, 'replaced')
        }
        const pendingForBrowser = pairingList(browserId)
        if (pendingForBrowser.length >= MAX_PAIRING_REQUESTS) resolvePairing(pendingForBrowser[0], 'expired')
        const request = { requestId: randomUUID(), browserId, client: input, requestedAt: Date.now() }
        pairingRequests.set(request.requestId, request)
        released.delete(browserId)
        pushEvent({ type: 'pairing', action: 'requested', browserId, requestId: request.requestId, client: { ...input } })
        broadcastBrowsers()
        json(res, 200, {
          requestId: request.requestId,
          browserId,
          expiresAt: request.requestedAt + PAIRING_TTL_MS,
          pending: pairingList(browserId).length,
        })
        return
      }
      if (req.method === 'POST' && url.pathname === '/xtab-ai/pairing/reject') {
        const data = await body(req)
        if (!equalText(data.pairId, pairId)) {
          json(res, 409, { error: '配对码已失效' })
          return
        }
        const info = browserInfo(data.browser)
        const request = pairingRequests.get(String(data.requestId || ''))
        if (!request || request.browserId !== info.id || !equalText(data.requestId, request.requestId)) {
          json(res, 200, { rejected: false })
          return
        }
        resolvePairing(request, 'rejected')
        pushEvent({ type: 'pairing', action: 'rejected', browserId: info.id, requestId: request.requestId, client: { ...request.client } })
        broadcastBrowsers()
        json(res, 200, { rejected: true })
        return
      }
      if (req.method === 'GET' && url.pathname === '/xtab-ai/pairing/status') {
        if (!admin(req)) {
          json(res, 401, { error: '管理令牌无效' })
          return
        }
        // 只校验身份格式，不登记在线状态；申请结果在被确认前也要能查询。
        clientFromHeaders(req)
        const requestId = String(url.searchParams.get('requestId') || '')
        clientField(requestId, 'requestId', 128)
        const pendingRequest = pairingRequests.get(requestId)
        const result = pairingResults.get(requestId)
        json(res, 200, {
          requestId,
          status: pendingRequest ? 'pending' : result?.status || 'unknown',
          browserId: pendingRequest?.browserId || result?.browserId || '',
          client: pendingRequest ? { ...pendingRequest.client } : result?.client || null,
        })
        return
      }
      if (req.method === 'POST' && url.pathname === '/xtab-ai/pair') {
        const data = await body(req)
        if (!equalText(data.pairId, pairId)) {
          json(res, 409, { error: '配对码已失效，请重新启动 AI 桥接' })
          return
        }
        const info = browserInfo(data.browser)
        const request = pairingRequests.get(String(data.requestId || ''))
        if (!request || request.browserId !== info.id || !equalText(data.requestId, request.requestId)) {
          json(res, 409, { error: '连接申请已失效，请在 AI 客户端重新申请连接' })
          return
        }
        // 浏览器已配对时复用现有令牌：确认新客户端不打断已有连接，也不重新发令牌。
        const existingToken = state.tokens[info.id]?.token
        let token = existingToken
        if (!token) {
          token = randomBytes(24).toString('hex')
          state.tokens[info.id] = { token, label: info.label, createdAt: new Date().toISOString() }
          saveState(stateFile, state)
        }
        resolvePairing(request, 'approved')
        released.delete(info.id)
        json(res, 200, { token, bridgeId: state.bridgeId, reused: !!existingToken })
        pushEvent({ type: 'browser', action: 'paired', browserId: info.id, browser: { ...info } })
        pushEvent({ type: 'pairing', action: 'paired', browserId: info.id, requestId: request.requestId, client: { ...request.client } })
        broadcastBrowsers()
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
        if (Number.isSafeInteger(lastCommand) && lastCommand > 0) {
          // HTTP 回退与 WebSocket 使用同一递增序号，迟到进度不能令其回退。
          commandSeq = Math.max(commandSeq, lastCommand)
          dropBrowserCommands(info.id, lastCommand, '命令在浏览器重连前已执行，结果未回传')
        }
        const respond = () => {
          entry.httpWaiters.delete(respond)
          clearTimeout(timer)
          json(res, 200, {
            ack: entry.eventSeq || 0,
            commands: claimCommands(entry),
            browsers: browserList(),
            pairingRequests: pairingList(info.id),
          })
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
        const pendingRequests = [...pairingRequests.values()].filter((request) => request.browserId === info.id)
        for (const request of pendingRequests) resolvePairing(request, 'rejected')
        const entry = browsers.get(info.id)
        const clients = entry ? [...entry.clients.values()] : pendingRequests.map((request) => ({ ...request.client }))
        // 先取消排队命令并通知 AI，再移除浏览器通道。
        dropBrowserCommands(info.id, 0, '用户已在 xTab 中断开连接，命令未执行')
        if (entry) {
          browsers.delete(info.id)
          if (entry.ws) entry.ws.close(4000, 'unpaired')
          pushEvent({ type: 'browser', action: 'unpaired', browserId: info.id, browser: { ...entry.info } })
          broadcastBrowsers()
        }
        released.set(info.id, { at: Date.now(), clientId: clients[0]?.id || '' })
        // 每个在线客户端都会收到断开通知，避免多客户端时只通知其中一个。
        for (const client of clients.length ? clients : [null]) {
          pushEvent({
            type: 'pairing',
            action: 'unpaired',
            browserId: info.id,
            client: client ? { ...client } : null,
            reason: 'xTab 用户主动断开连接；请立即停止操作，如需继续必须重新申请连接',
          })
        }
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
        // 多客户端下重置只清理当前浏览器：它的待确认申请、在线身份与声明，不影响其他浏览器。
        const pendingRequests = [...pairingRequests.values()].filter((request) => request.browserId === info.id)
        const hadRequests = pendingRequests.length > 0
        for (const request of pendingRequests) resolvePairing(request, 'expired')
        const entry = browsers.get(info.id)
        if (entry) {
          entry.clients.clear()
          entry.intents.clear()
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
        const clientId = clientField(data.clientId, 'clientId', 128)
        const waiting = [...pairingRequests.values()].filter(
          (request) => request.browserId === browserId && request.client.id === clientId,
        )
        if (!entry && !waiting.length) {
          json(res, 409, { error: '目标浏览器未连接' })
          return
        }
        // 注销同时清理在线会话、声明与匹配的连接申请，避免离线/重连交错时残留记录。
        entry?.clients.delete(clientId)
        if (entry) for (const [key, intent] of entry.intents) if (intent.client.id === clientId) entry.intents.delete(key)
        for (const request of waiting) resolvePairing(request, 'rejected')
        broadcastBrowsers()
        json(res, 200, { disconnected: true })
        return
      }
      // 可选的手动续期；桥接已按请求活动自动续期，不再要求常驻心跳进程。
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
          expiresAt: client ? client.lastSeen + CLIENT_HEARTBEAT_MS : 0,
        })
        return
      }
      // 多 AI 客户端协作：声明自己正在修改的目标并广播给其他客户端；只提示冲突，不阻断命令。
      if (req.method === 'POST' && url.pathname === '/xtab-ai/client/intent') {
        if (!admin(req)) {
          json(res, 401, { error: '管理令牌无效' })
          return
        }
        const data = await body(req)
        const browserId = headerText(req, CLIENT_HEADERS.browserId) || String(data.browserId || '')
        if (!browserId) {
          json(res, 400, { error: '缺少 browserId' })
          return
        }
        const entry = browsers.get(browserId)
        if (!entry) {
          json(res, 409, { error: '目标浏览器未连接', browserId })
          return
        }
        const client = touchClientFromHeaders(req, browserId)
        const kind = clientField(data.kind, 'kind', 20)
        if (!INTENT_KINDS.has(kind)) {
          json(res, 400, { error: '不支持的声明类型：' + kind })
          return
        }
        const target = clientField(data.target, 'target', 200)
        const summary = clientField(data.summary, 'summary', 300, true) || ''
        const declared = declareIntent(entry, client, kind, target, summary)
        broadcastBrowsers()
        json(res, 200, {
          intent: { ...declared.intent },
          conflicts: declared.conflicts.map((intent) => ({ ...intent })),
          intents: intentList(entry),
        })
        return
      }
      if (req.method === 'POST' && url.pathname === '/xtab-ai/client/intent/release') {
        if (!admin(req)) {
          json(res, 401, { error: '管理令牌无效' })
          return
        }
        const data = await body(req)
        const browserId = headerText(req, CLIENT_HEADERS.browserId) || String(data.browserId || '')
        if (!browserId) {
          json(res, 400, { error: '缺少 browserId' })
          return
        }
        const entry = browsers.get(browserId)
        if (!entry) {
          json(res, 409, { error: '目标浏览器未连接', browserId })
          return
        }
        const client = touchClientFromHeaders(req, browserId)
        const kind = data.kind === undefined || data.kind === '' ? '' : clientField(data.kind, 'kind', 20)
        if (kind && !INTENT_KINDS.has(kind)) {
          json(res, 400, { error: '不支持的声明类型：' + kind })
          return
        }
        const target = data.target === undefined || data.target === '' ? '' : clientField(data.target, 'target', 200)
        let released = 0
        for (const [key, intent] of entry.intents) {
          if (intent.client.id !== client.id || (kind && intent.kind !== kind) || (target && intent.target !== target)) continue
          entry.intents.delete(key)
          released++
          pushEvent({ type: 'intent', action: 'released', browserId, client: { ...intent.client }, intent: { ...intent } })
        }
        if (released) broadcastBrowsers()
        json(res, 200, { released, intents: intentList(entry) })
        return
      }
      if (req.method === 'GET' && url.pathname === '/xtab-ai/client/intents') {
        if (!admin(req)) {
          json(res, 401, { error: '管理令牌无效' })
          return
        }
        // 只校验身份，不登记在线状态；查询声明不应产生新的在线客户端。
        clientFromHeaders(req)
        const browserId = String(url.searchParams.get('browserId') || '')
        clientField(browserId, 'browserId', 128)
        const entry = browsers.get(browserId)
        if (!entry) {
          json(res, 409, { error: '目标浏览器未连接', browserId })
          return
        }
        json(res, 200, { browserId, intents: intentList(entry), clients: [...entry.clients.values()] })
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
          const pairingPending = pairingList(browserId).length > 0
          const releasedInfo = released.get(browserId)
          json(res, 409, {
            error: pairingPending
              ? '等待用户在 xTab 中允许连接'
              : releasedInfo
                ? '用户已在 xTab 中断开连接；如需继续，请重新调用 /pairing/request 申请连接'
                : '目标浏览器未连接',
            browsers: browserList(),
            ...(pairingPending ? { pairingPending: true } : {}),
            ...(releasedInfo ? { released: true } : {}),
          })
          return
        }
        const client = touchClientFromHeaders(req, browserId)
        if (pending.size >= 100) {
          json(res, 429, { error: '待执行命令过多，请先读取结果' })
          return
        }
        const params = data.params && typeof data.params === 'object' ? data.params : {}
        const entry = browsers.get(browserId)
        // 未显式声明时按写命令自动补一条声明，并把其他客户端的重叠声明作为提示返回，不阻断命令。
        let intent = null
        let conflicts = []
        const spec = autoIntentOf(method, params)
        if (spec && client) {
          const existing = intentList(entry).find(
            (item) =>
              item.client.id === client.id &&
              item.kind === spec.kind &&
              (item.target === spec.target || item.target === '*' || spec.target === '*'),
          )
          if (existing) {
            intent = existing
            conflicts = intentConflicts(entry, client.id, spec.kind, spec.target)
          } else {
            for (const [key, item] of entry.intents) if (item.client.id === client.id && item.auto) entry.intents.delete(key)
            const declared = declareIntent(entry, client, spec.kind, spec.target, spec.summary, true)
            intent = declared.intent
            conflicts = declared.conflicts
          }
        }
        const timeoutMs = Math.min(120000, Math.max(5000, Number(data.timeoutMs) || 30000))
        const command = {
          id: randomUUID(),
          seq: ++commandSeq,
          browserId,
          method,
          params,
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
        entry.activeAt = Date.now()
        sendCommands(entry)
        broadcastBrowsers()
        json(res, 202, {
          id: command.id,
          seq: command.seq,
          browserId,
          method,
          ...(intent ? { intent: { ...intent }, conflicts } : {}),
        })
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
    logger.log('配对码：' + pairId + '（4 位数字，申请连接时在 xTab 桌面确认）')
    logger.log('管理令牌：' + adminToken)
    logger.log('在 xTab 设置中开启「AI 连接」，然后调用 /pairing/request 申请连接并在桌面弹窗中确认；多个 AI 客户端可分别申请。按 Ctrl+C 结束。')
  }
  // 心跳由桥接托管：这里只负责空闲超时、申请过期和浏览器通道失联，不要求 AI 维持常驻心跳进程。
  sweeper = setInterval(() => {
    const now = Date.now()
    // 连接申请过期后自动释放并记录结果，不写入持久化配对文件。
    for (const request of [...pairingRequests.values()]) {
      if (now - request.requestedAt >= PAIRING_TTL_MS) resolvePairing(request, 'expired')
    }
    for (const [id, info] of pairingResults) {
      if (now - info.resolvedAt >= PAIRING_RESULT_TTL_MS) pairingResults.delete(id)
    }
    for (const [id, info] of released) {
      if (now - info.at >= PAIRING_TTL_MS) released.delete(id)
    }
    for (const entry of [...browsers.values()]) {
      // 桥接维护心跳：已登记客户端的 lastSeen 由桥接持续续期，AI 不再需要常驻心跳进程。
      // 在线状态与桥接进程同生命周期，不做空闲过期，避免出现「桥接还在、心跳没了」。
      for (const client of entry.clients.values()) {
        if (now - client.lastSeen >= CLIENT_HEARTBEAT_MS) client.lastSeen = now
      }
      if (entry.transport === 'http' && now - entry.lastSeen > 60000) {
        browsers.delete(entry.info.id)
        pushEvent({ type: 'browser', action: 'disconnected', browserId: entry.info.id, browser: { ...entry.info }, reason: 'HTTP 浏览器通道超时' })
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
    pairingResults.clear()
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
