import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * xTab AI 客户端参考实现（单文件、无第三方依赖，Node.js 22+）。
 * 所有会话信息都通过命令行参数传入，客户端不保存任何本地会话文件；
 * 管理令牌默认从桥接写入的 ~/.xtab-ai/state.json 读取。
 *
 * 典型顺序：pair -> wait -> command -> disconnect。
 * 在线状态由桥接维护，不需要常驻心跳进程；heartbeat 仅用于手动续期。
 * 任务结束后必须主动执行 disconnect，不能只依赖桥接进程退出。
 */
export const AI_CLIENT_VERSION = '1.1.0'
export const AI_BRIDGE_DEFAULT_PORT = 17333

const DEFAULT_COMMAND_TIMEOUT = 30000
const MIN_COMMAND_TIMEOUT = 5000
const MAX_COMMAND_TIMEOUT = 120000
const DEFAULT_HEARTBEAT_INTERVAL = 3000
const REQUEST_TIMEOUT = 15000
const INTENT_KINDS = new Set(['widget', 'desktop', 'page', 'other'])

const COMMANDS = new Set([
  'hello',
  'browsers',
  'status',
  'pair',
  'wait',
  'heartbeat',
  'keepalive',
  'events',
  'intent',
  'intents',
  'command',
  'disconnect',
  'help',
])
const GLOBAL_FLAGS = new Set(['port', 'url', 'token', 'state', 'browser', 'client-id', 'client-name', 'model', 'help', 'verbose'])
const COMMAND_FLAGS = {
  events: new Set(['after']),
  wait: new Set(['timeout', 'request']),
  keepalive: new Set(['interval']),
  intent: new Set(['kind', 'target', 'summary', 'release']),
  command: new Set(['method', 'params', 'params-file', 'timeout', 'output']),
}

class UsageError extends Error {}

class ApiError extends Error {
  constructor(status, data) {
    super(data && typeof data === 'object' && data.error ? String(data.error) : 'HTTP ' + status)
    this.status = status
    this.data = data
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function print(value) {
  console.log(JSON.stringify(value, null, 2))
}

function parseArgs(argv) {
  const args = { _: [] }
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index]
    if (!value.startsWith('--')) {
      args._.push(value)
      continue
    }
    const equal = value.indexOf('=')
    if (equal > 2) {
      args[value.slice(2, equal)] = value.slice(equal + 1)
      continue
    }
    const key = value.slice(2)
    const next = argv[index + 1]
    if (next === undefined || next.startsWith('--')) {
      args[key] = true
      continue
    }
    args[key] = next
    index += 1
  }
  return args
}

function validateFlags(args) {
  const command = args._[0] || ''
  const allowed = COMMAND_FLAGS[command] || new Set()
  for (const key of Object.keys(args)) {
    if (key === '_') continue
    if (!GLOBAL_FLAGS.has(key) && !allowed.has(key)) throw new UsageError('未知参数 --' + key)
  }
  if (args._.length > 1) throw new UsageError('只能指定一个命令：' + args._.join(' '))
}

function field(value, name, limit) {
  if (typeof value !== 'string' || !value.trim()) throw new UsageError('缺少 ' + name)
  const text = value.trim()
  if (text.length > limit) throw new UsageError(name + ' 超过 ' + limit + ' 个字符')
  if (/[\u0000-\u001f\u007f]/.test(text)) throw new UsageError(name + ' 不能包含控制字符')
  return text
}

function optionalText(value, name) {
  if (value === undefined) return ''
  if (typeof value !== 'string' || !value.trim()) throw new UsageError(name + ' 需要非空字符串')
  return value.trim()
}

function tokenOf(args) {
  if (typeof args.token === 'string' && args.token.trim()) return args.token.trim()
  if (args.token !== undefined) throw new UsageError('--token 需要非空字符串')
  const file = path.resolve(optionalText(args.state, '--state') || path.join(os.homedir(), '.xtab-ai', 'state.json'))
  try {
    const state = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (state && typeof state.adminToken === 'string' && state.adminToken) return state.adminToken
  } catch {
    /* 交给下面统一提示，读取失败不能当作令牌为空继续请求。 */
  }
  throw new Error('缺少管理令牌：请传 --token，或确认桥接已启动并写入 ' + file)
}

function baseUrlOf(args) {
  const url = optionalText(args.url, '--url')
  if (url) return url.replace(/\/+$/, '')
  const port = args.port === undefined ? AI_BRIDGE_DEFAULT_PORT : Number(args.port)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new UsageError('--port 必须是 1–65535 的整数')
  return 'http://127.0.0.1:' + port + '/xtab-ai'
}

function identityOf(args) {
  return {
    id: field(args['client-id'], '--client-id', 128),
    name: field(args['client-name'], '--client-name', 80),
    model: field(args.model, '--model', 160),
  }
}

function browserOf(args, required = true) {
  if (args.browser === undefined) {
    if (required) throw new UsageError('缺少 --browser（提示词中的当前 xTab 识别码）')
    return ''
  }
  return field(args.browser, '--browser', 128)
}

async function request(base, pathname, options = {}) {
  const { method = 'GET', headers = {}, body, timeout = REQUEST_TIMEOUT } = options
  let response
  try {
    response = await fetch(base + pathname, {
      method,
      headers: body === undefined ? headers : { ...headers, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    })
  } catch (error) {
    throw new Error('无法连接本机桥接：' + String(error?.message || error) + '；请确认 xtab-ai.mjs 已启动，--port/--url 与设置页一致')
  }
  const raw = await response.text()
  let data
  try {
    data = raw ? JSON.parse(raw) : {}
  } catch {
    data = raw
  }
  if (!response.ok) throw new ApiError(response.status, data)
  return data
}

function managementHeaders(args, browserId = '') {
  const identity = identityOf(args)
  return {
    Authorization: 'Bearer ' + tokenOf(args),
    'X-XTab-Client-Id': identity.id,
    // 名称和模型允许非 ASCII；按接入页约定编码，桥接会自动解码。
    'X-XTab-Client-Name': encodeURIComponent(identity.name),
    'X-XTab-Client-Model': encodeURIComponent(identity.model),
    ...(browserId ? { 'X-XTab-Browser-Id': browserId } : {}),
  }
}

function manage(args, pathname, options = {}) {
  return request(baseUrlOf(args), pathname, { ...options, headers: managementHeaders(args, options.browserId || '') })
}

function paramsOf(args) {
  if (args.params !== undefined && args['params-file'] !== undefined) throw new UsageError('--params 与 --params-file 只能选一个')
  let raw = args.params
  if (args['params-file'] !== undefined) {
    const file = optionalText(args['params-file'], '--params-file')
    raw = fs.readFileSync(path.resolve(file), 'utf8')
  }
  if (raw === undefined) return {}
  let value
  try {
    value = JSON.parse(String(raw))
  } catch (error) {
    throw new UsageError('params 不是有效 JSON：' + String(error?.message || error))
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new UsageError('params 必须是 JSON 对象')
  return value
}

async function hello(args) {
  print(await request(baseUrlOf(args), '/hello'))
  return 0
}

async function browsers(args) {
  const browserId = browserOf(args, false)
  const query = browserId ? '?browserId=' + encodeURIComponent(browserId) : ''
  print(await manage(args, '/browsers' + query, { browserId }))
  return 0
}

async function status(args) {
  const browserId = browserOf(args, false)
  const query = browserId ? '?browserId=' + encodeURIComponent(browserId) : ''
  print(await manage(args, '/status' + query, { browserId }))
  return 0
}

async function pair(args) {
  const browserId = browserOf(args)
  try {
    print(await manage(args, '/pairing/request', { method: 'POST', browserId, body: { browserId } }))
    return 0
  } catch (error) {
    // 已经配对不算失败：提示直接进入 wait，不再重复申请。
    if (error instanceof ApiError && error.status === 409 && error.data && error.data.paired === true) {
      print(error.data)
      return 0
    }
    throw error
  }
}

async function waitForBrowser(args) {
  const browserId = browserOf(args)
  const identity = identityOf(args)
  const requestId = optionalText(args.request, '--request')
  const timeout = args.timeout === undefined ? 600 : Number(args.timeout)
  if (!Number.isFinite(timeout) || timeout <= 0) throw new UsageError('--timeout 需要大于 0 的秒数')
  const deadline = Date.now() + timeout * 1000
  while (Date.now() < deadline) {
    // 传入申请 ID 时先等用户逐个确认本次客户端的申请；被拒绝或过期立即失败。
    if (requestId) {
      const status = await manage(args, '/pairing/status?requestId=' + encodeURIComponent(requestId), { browserId })
      if (status.status === 'rejected') throw new Error('用户已拒绝本次连接申请；如需继续必须重新申请')
      if (status.status === 'expired' || status.status === 'replaced') throw new Error('连接申请已失效，请重新调用 pair')
      // 等待期间不请求 /browsers，避免把尚未确认的客户端提前登记为在线。
      if (status.status === 'pending') {
        await sleep(1000)
        continue
      }
    }
    const data = await manage(args, '/browsers?browserId=' + encodeURIComponent(browserId), { browserId })
    const hit = (Array.isArray(data.browsers) ? data.browsers : []).find((item) => item && item.id === browserId)
    // /browsers 会顺带登记身份；clients 里出现本会话才说明 AI 已在线。
    const online = hit && Array.isArray(hit.clients) && hit.clients.some((client) => client && client.id === identity.id)
    if (online) {
      print(hit)
      return 0
    }
    await sleep(1000)
  }
  throw new Error('等待浏览器连接超时：' + browserId + '；请确认用户已在 xTab 中允许连接')
}

async function heartbeat(args) {
  const browserId = browserOf(args)
  print(await manage(args, '/client/heartbeat', { method: 'POST', browserId, body: { browserId } }))
  return 0
}

/** 可选：显式常驻心跳。桥接已自动维护心跳，正常接入不再需要运行本命令。 */
async function keepalive(args) {
  const browserId = browserOf(args)
  const interval = args.interval === undefined ? DEFAULT_HEARTBEAT_INTERVAL : Number(args.interval)
  if (!Number.isFinite(interval) || interval < 1000) throw new UsageError('--interval 至少 1000ms')
  const clientId = identityOf(args).id
  let running = true
  let first = true
  const stop = async (signal) => {
    if (!running) return
    running = false
    try {
      await manage(args, '/client/disconnect', { method: 'POST', body: { browserId, clientId }, timeout: 2000 })
      console.error('收到 ' + signal + '，已注销 AI 会话')
    } catch (error) {
      console.error('收到 ' + signal + '，注销失败：' + String(error?.message || error))
    }
    process.exit(0)
  }
  process.once('SIGINT', () => void stop('SIGINT'))
  process.once('SIGTERM', () => void stop('SIGTERM'))
  while (running) {
    const data = await manage(args, '/client/heartbeat', { method: 'POST', browserId, body: { browserId } })
    if (first) {
      print({ keepalive: true, browserId, client: data.client || null, expiresAt: data.expiresAt || 0, interval })
      first = false
    } else if (args.verbose) {
      print(data)
    }
    await sleep(interval)
  }
  return 0
}

async function intent(args) {
  const browserId = browserOf(args)
  const release = args.release === true
  const kind = optionalText(args.kind, '--kind')
  if (kind && !INTENT_KINDS.has(kind)) throw new UsageError('--kind 只能是 widget / desktop / page / other')
  const target = optionalText(args.target, '--target')
  const summary = optionalText(args.summary, '--summary')
  if (!release && (!kind || !target)) throw new UsageError('声明操作需要 --kind 与 --target；释放可省略，省略时释放本客户端全部声明')
  const body = { browserId, ...(kind ? { kind } : {}), ...(target ? { target } : {}), ...(!release && summary ? { summary } : {}) }
  const data = await manage(args, release ? '/client/intent/release' : '/client/intent', {
    method: 'POST',
    browserId,
    body,
  })
  print(data)
  return 0
}

async function intents(args) {
  const browserId = browserOf(args)
  print(await manage(args, '/client/intents?browserId=' + encodeURIComponent(browserId), { browserId }))
  return 0
}

async function events(args) {
  const browserId = browserOf(args)
  const after = args.after === undefined ? 0 : Number(args.after)
  if (!Number.isSafeInteger(after) || after < 0) throw new UsageError('--after 需要非负整数')
  const query = '/events?after=' + after + '&browserId=' + encodeURIComponent(browserId)
  print(await manage(args, query, { browserId }))
  return 0
}

async function runCommand(args) {
  const browserId = browserOf(args)
  const method = field(args.method, '--method', 80)
  const params = paramsOf(args)
  const output = optionalText(args.output, '--output')
  const timeout = args.timeout === undefined ? DEFAULT_COMMAND_TIMEOUT : Number(args.timeout)
  if (!Number.isFinite(timeout) || timeout < MIN_COMMAND_TIMEOUT || timeout > MAX_COMMAND_TIMEOUT)
    throw new UsageError('--timeout 需要在 ' + MIN_COMMAND_TIMEOUT + '–' + MAX_COMMAND_TIMEOUT + 'ms 之间')
  const ack = await manage(args, '/command', {
    method: 'POST',
    browserId,
    body: { browserId, method, params, timeoutMs: timeout },
  })
  if (!ack || !Number.isSafeInteger(ack.seq) || typeof ack.id !== 'string') {
    throw new Error('桥接没有返回命令序号：' + JSON.stringify(ack))
  }
  // 其他 AI 客户端正在修改同一目标时只提示，不阻断；由当前 AI 决定是否先与用户确认。
  if (Array.isArray(ack.conflicts) && ack.conflicts.length) {
    console.error(
      '注意：其他 AI 客户端正在修改同一目标：' +
        ack.conflicts
          .map((item) => (item.client ? item.client.name + ' / ' + (item.client.model || '模型未上报') : '未知客户端') + '：' + (item.summary || item.target))
          .join('；'),
    )
  }
  // 202 只代表已排队；持续读取事件，直到拿到同一 commandSeq 的 result。
  const deadline = Date.now() + timeout + 15000
  let cursor = 0
  while (Date.now() < deadline) {
    const data = await manage(args, '/events?after=' + cursor + '&browserId=' + encodeURIComponent(browserId), { browserId })
    if (Number.isSafeInteger(data.cursor)) cursor = data.cursor
    for (const event of Array.isArray(data.events) ? data.events : []) {
      if (!event || (event.browserId && event.browserId !== browserId)) continue
      if (event.type === 'pairing' && event.action === 'unpaired') throw new Error('用户已在 xTab 中断开连接，命令未完成')
      if (event.type !== 'result' || Number(event.commandSeq) !== ack.seq) continue
      if (event.ok === true) {
        const value = event.value === undefined ? null : event.value
        if (output) {
          const file = path.resolve(output)
          fs.mkdirSync(path.dirname(file), { recursive: true })
          const text = JSON.stringify(value, null, 2) + '\n'
          fs.writeFileSync(file, text)
          print({ saved: file, bytes: Buffer.byteLength(text) })
        } else {
          print(value)
        }
        return 0
      }
      console.error(JSON.stringify({ ok: false, commandSeq: ack.seq, method, error: event.error || '命令执行失败' }, null, 2))
      return 1
    }
    await sleep(500)
  }
  console.error(JSON.stringify({ ok: false, commandSeq: ack.seq, method, error: '等待命令结果超时' }, null, 2))
  return 1
}

async function disconnect(args) {
  const browserId = browserOf(args)
  const clientId = identityOf(args).id
  print(await manage(args, '/client/disconnect', { method: 'POST', body: { browserId, clientId } }))
  return 0
}

function helpText() {
  return [
    'xTab AI 客户端 ' + AI_CLIENT_VERSION + '（单文件参考实现，Node.js 22+）',
    '',
    '用法：',
    '  node xtab-ai-client.mjs <命令> [选项]',
    '',
    '命令：',
    '  hello        读取桥接版本与待确认的申请（不需要管理令牌）',
    '  browsers     列出已连接浏览器',
    '  status       读取桥接状态、事件游标和待执行命令数',
    '  pair         申请连接；未允许过的客户端需用户在 xTab 弹窗确认，已允许过的同名客户端自动确认',
    '  wait         轮询到目标浏览器连接，并登记当前客户端身份；--request 传申请 ID 时先等确认',
    '  heartbeat    手动续期一次在线状态（可选，桥接已自动维护心跳）',
    '  keepalive    显式常驻心跳（可选；桥接已自动维护，不会再有 3 秒进程要求）',
    '  events       读取事件；--after 传上次返回的 cursor',
    '  intent       声明当前正在修改的目标，广播给其他 AI 客户端',
    '  intents      查看同一浏览器下所有客户端的操作声明',
    '  command      提交命令并等待同一 commandSeq 的 result',
    '  disconnect   注销当前 AI 会话，立即离线；任务结束后必须主动调用',
    '',
    '身份（除 hello/help 外必填）：',
    '  --client-id <id>        本次 AI 对话固定的 UUID，后续请求复用',
    '  --client-name <名称>    实际客户端名称，例如 Trae、Codex、Cursor',
    '  --model <模型>          实际模型名称或 ID，不得猜测',
    '  --browser <browserId>   提示词中的 xTab 识别码；browsers/status 可省略',
    '',
    '连接选项：',
    '  --port <端口>           默认 17333',
    '  --url <地址>            直接指定 http://127.0.0.1:端口/xtab-ai',
    '  --token <令牌>          默认从 ~/.xtab-ai/state.json 读取',
    '  --state <文件>          桥接状态文件路径',
    '',
    '命令选项：',
    '  command --method <method> [--params <JSON> | --params-file <文件>] [--timeout <毫秒>] [--output <文件>]',
    '  events --after <游标>',
    '  wait --timeout <秒> [--request <申请 ID>]   --request 时等待该客户端申请被用户确认',
    '  keepalive --interval <毫秒>     可选，默认 3000，最小 1000',
    '  intent --kind <widget|desktop|page|other> --target <目标> --summary <摘要>',
    '  intent --release [--kind <类型>] [--target <目标>]   释放声明，省略时释放全部',
    '',
    '示例：',
    '  node xtab-ai-client.mjs pair --browser BROWSER_ID --client-id CLIENT_UUID --client-name Trae --model MODEL',
    '  node xtab-ai-client.mjs wait --request REQUEST_ID --browser BROWSER_ID --client-id CLIENT_UUID --client-name Trae --model MODEL',
    '  node xtab-ai-client.mjs intent --kind widget --target ITEM_ID --summary "重构组件脚本" --browser BROWSER_ID --client-id CLIENT_UUID --client-name Trae --model MODEL',
    '  node xtab-ai-client.mjs command --method widget.list --params "{}" --browser BROWSER_ID --client-id CLIENT_UUID --client-name Trae --model MODEL',
    '  node xtab-ai-client.mjs command --method widget.create --params-file params.json --browser BROWSER_ID --client-id CLIENT_UUID --client-name Trae --model MODEL',
    '  node xtab-ai-client.mjs disconnect --browser BROWSER_ID --client-id CLIENT_UUID --client-name Trae --model MODEL',
  ].join('\n')
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv)
  if (args.help || args._[0] === 'help' || args._.length === 0) {
    console.log(helpText())
    return 0
  }
  validateFlags(args)
  const command = args._[0]
  if (!COMMANDS.has(command)) throw new UsageError('未知命令：' + command)
  switch (command) {
    case 'hello':
      return hello(args)
    case 'browsers':
      return browsers(args)
    case 'status':
      return status(args)
    case 'pair':
      return pair(args)
    case 'wait':
      return waitForBrowser(args)
    case 'heartbeat':
      return heartbeat(args)
    case 'keepalive':
      return keepalive(args)
    case 'events':
      return events(args)
    case 'intent':
      return intent(args)
    case 'intents':
      return intents(args)
    case 'command':
      return runCommand(args)
    case 'disconnect':
      return disconnect(args)
    default:
      throw new UsageError('未知命令：' + command)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
    .then((code) => {
      process.exitCode = code
    })
    .catch((error) => {
      if (error instanceof UsageError) {
        console.error('参数错误：' + error.message)
        console.error('')
        console.error(helpText())
        process.exitCode = 2
        return
      }
      if (error instanceof ApiError) {
        console.error(JSON.stringify({ status: error.status, error: error.message, data: error.data }, null, 2))
        process.exitCode = 1
        return
      }
      console.error(String(error?.message || error))
      process.exitCode = 1
    })
}
