/** 本地已配对 AI 的浏览器开发端口。JSON 协议不在扩展后台 eval 代码。 */
export const AI_BROWSER_COMMANDS = [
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
] as const

export interface AiBrowserTools {
  execute(method: string, params: Record<string, any>): Promise<any>
  reset(): Promise<void>
}

type Target = { tabId?: number; targetId?: string; extensionId?: string; sessionId?: string }
type ApiEvent = { addListener: (...args: any[]) => void; removeListener: (listener: (...args: any[]) => void) => void }
const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor', 'caller', 'callee', 'arguments'])
const MAX_RESULT = 6 * 1024 * 1024
const MAX_EVENTS = 512
const MAX_EVENT_BYTES = 4 * 1024 * 1024

function integer(value: unknown, fallback: number, min: number, max: number, name: string) {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw Error(name + ' 超出范围')
  return value
}

function text(value: unknown, name: string, max = 200_000): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw Error(name + ' 必须是非空字符串，且不能超过 ' + max + ' 字符')
  return value
}

function targetOf(params: Record<string, any>): Target {
  const value = params.target || { tabId: params.tabId }
  if (!value || typeof value !== 'object') throw Error('需要 target 或 tabId')
  const target: Target = {}
  if (value.tabId !== undefined) target.tabId = integer(value.tabId, 0, 0, Number.MAX_SAFE_INTEGER, 'tabId')
  if (value.targetId !== undefined) target.targetId = text(value.targetId, 'targetId', 256)
  if (value.extensionId !== undefined) target.extensionId = text(value.extensionId, 'extensionId', 256)
  if (Object.keys(target).length !== 1) throw Error('target 必须且只能指定 tabId、targetId 或 extensionId 之一')
  if (value.sessionId !== undefined) target.sessionId = text(value.sessionId, 'sessionId', 256)
  return target
}

function rootTarget(target: Target): Target {
  const { sessionId: _sessionId, ...root } = target
  return root
}
const targetKey = (target: Target) => JSON.stringify(rootTarget(target))
const messageOf = (error: unknown) => String((error as Error)?.message || error)

function jsonText(value: unknown) {
  return JSON.stringify(value ?? null, (_key, item) => {
    if (typeof item === 'bigint') return String(item)
    if (item instanceof ArrayBuffer || ArrayBuffer.isView(item)) {
      const bytes = item instanceof ArrayBuffer ? new Uint8Array(item) : new Uint8Array(item.buffer, item.byteOffset, item.byteLength)
      if (bytes.byteLength > MAX_RESULT) throw Error('二进制结果过大，请缩小查询')
      let binary = ''
      for (let offset = 0; offset < bytes.length; offset += 32768) binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768))
      return { type: 'binary', encoding: 'base64', data: btoa(binary), byteLength: bytes.byteLength }
    }
    return item
  })
}

/** Promise 超时只结束等待，不声称撤销已产生的浏览器副作用。 */
async function bounded<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(Error('浏览器命令超时；已开始的操作可能仍会完成，请检查状态后再重试')), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

export function createAiBrowserTools(api: any): AiBrowserTools {
  let epoch = 0
  let sequence = 0
  let subscriptionSequence = 0
  let droppedThrough = 0
  let eventBytes = 0
  let listening = false
  const events: Array<{ seq: number; time: number; bytes: number; [key: string]: any }> = []
  const subscriptions = new Map<string, { event: string; source: ApiEvent; listener: (...args: any[]) => void }>()
  const sessions = new Map<string, Target>()
  const attaching = new Map<string, Promise<any>>()

  function resolve(path: string) {
    const parts = text(path, 'api/event', 200).split('.')
    if (parts.length < 2 || parts.length > 5 || parts.some((p) => !/^[a-zA-Z][a-zA-Z0-9]*$/.test(p) || FORBIDDEN.has(p)))
      throw Error('不允许的浏览器 API 路径')
    let owner = api
    for (const part of parts.slice(0, -1)) {
      if (!owner || typeof owner !== 'object' || !Object.hasOwn(owner, part)) throw Error('当前浏览器没有此 API：' + path)
      owner = owner[part]
      if (typeof owner === 'function' || (owner?.addListener && owner?.removeListener)) throw Error('事件请用 browser.subscribe')
    }
    const key = parts.at(-1)!
    if (!owner || typeof owner !== 'object' || !Object.hasOwn(owner, key)) throw Error('当前浏览器没有此 API：' + path)
    return { owner, value: owner[key] }
  }

  function push(value: Record<string, any>) {
    let encoded: string
    try {
      encoded = jsonText(value)
    } catch {
      encoded = JSON.stringify({ type: 'serializationError', message: '事件包含无法序列化的对象' })
    }
    if (encoded.length > 128 * 1024) {
      encoded = jsonText({
        type: value.type,
        source: value.source,
        method: value.method,
        event: value.event,
        truncated: true,
        preview: encoded.slice(0, 32 * 1024),
      })
    }
    const bytes = new TextEncoder().encode(encoded).byteLength
    events.push({ ...JSON.parse(encoded), seq: ++sequence, time: Date.now(), bytes })
    eventBytes += bytes
    while (events.length > MAX_EVENTS || eventBytes > MAX_EVENT_BYTES) {
      const removed = events.shift()!
      eventBytes -= removed.bytes
      droppedThrough = removed.seq
    }
  }

  function onDebugEvent(source: Target, method: string, params: unknown) {
    if (sessions.has(targetKey(source))) push({ type: 'debugger', source, method, params })
  }
  function onDetach(source: Target, reason: string) {
    if (!sessions.delete(targetKey(source))) return
    push({ type: 'debugger', source, method: 'debugger.detached', params: { reason } })
  }
  function listen() {
    if (listening) return
    api.debugger.onEvent.addListener(onDebugEvent)
    api.debugger.onDetach.addListener(onDetach)
    listening = true
  }

  async function raw(path: string, args: any[], callback = false): Promise<any> {
    const { owner, value } = resolve(path)
    if (typeof value !== 'function') throw Error('API 不是可调用方法：' + path)
    if (callback) {
      return new Promise((resolve, reject) => {
        value.apply(owner, [
          ...args,
          (...results: any[]) => {
            const error = api.runtime?.lastError
            if (error) reject(Error(error.message || String(error)))
            else resolve(results.length > 1 ? results : (results[0] ?? null))
          },
        ])
      })
    }
    return (await value.apply(owner, args)) ?? null
  }

  async function attach(target: Target, version = '1.3') {
    if (!api.debugger?.attach) throw Error('当前浏览器不支持 debugger；页面执行、DOM 和 CDP 截图需要 Chromium 扩展')
    if (target.sessionId) throw Error('attach 请使用根目标，子会话由 Target.setAutoAttach 建立')
    const key = targetKey(target)
    if (attaching.has(key)) return attaching.get(key)
    if (sessions.has(key)) return { target, attached: true }
    const started = epoch
    listen()
    const task = (async () => {
      await raw('debugger.attach', [target, version])
      if (started !== epoch) {
        await raw('debugger.detach', [target]).catch(() => undefined)
        throw Error('AI 连接已断开，调试会话已释放')
      }
      sessions.set(key, target)
      const warnings: string[] = []
      for (const method of ['Runtime.enable', 'Log.enable', 'Network.enable']) {
        if (started !== epoch) throw Error('AI 连接已断开')
        try {
          await raw('debugger.sendCommand', [target, method, {}])
        } catch (error) {
          warnings.push(method + ': ' + messageOf(error))
        }
      }
      return { target, attached: true, warnings }
    })()
    attaching.set(key, task)
    try {
      return await task
    } finally {
      if (attaching.get(key) === task) attaching.delete(key)
    }
  }

  async function command(target: Target, method: string, params: any = {}) {
    if (!sessions.has(targetKey(target))) throw Error('目标未由当前 AI 连接调试，请先 debugger.attach')
    if (!params || typeof params !== 'object' || Array.isArray(params)) throw Error('CDP params 必须是对象')
    return raw('debugger.sendCommand', [target, text(method, 'method', 200), params])
  }

  async function detach(target: Target) {
    if (target.sessionId) throw Error('请用 Target.detachFromTarget 解除子会话')
    if (!sessions.has(targetKey(target))) throw Error('目标未由当前 AI 连接调试，请先 debugger.attach')
    await raw('debugger.detach', [target])
    sessions.delete(targetKey(target))
    return { detached: true, target }
  }

  async function call(params: Record<string, any>) {
    const path = text(params.api, 'api', 200)
    const args = params.args === undefined ? [] : params.args
    if (!Array.isArray(args)) throw Error('args 必须是数组')
    // 通用 API 路径也必须经过会话管理，否则断连时会遗留调试会话。
    if (path === 'debugger.attach') return attach(targetOf({ target: args[0] }), args[1])
    if (path === 'debugger.detach') return detach(targetOf({ target: args[0] }))
    if (path === 'debugger.sendCommand') return command(targetOf({ target: args[0] }), args[1], args[2])
    if (path === 'scripting.executeScript' && args[0]?.func !== undefined)
      throw Error('JSON 不能传递函数；运行源码请使用 page.evaluate，注入扩展文件可使用 scripting.executeScript 的 files')
    return raw(path, args, params.callback === true)
  }

  async function capabilities() {
    const methods: string[] = [],
      names: string[] = []
    const seen = new WeakSet<object>()
    function visit(object: any, prefix = '', depth = 0) {
      if (!object || typeof object !== 'object' || seen.has(object) || depth > 3) return
      seen.add(object)
      for (const key of Object.keys(object)) {
        if (FORBIDDEN.has(key)) continue
        const path = prefix ? prefix + '.' + key : key
        let value: any
        try {
          value = object[key]
        } catch {
          continue
        }
        if (typeof value === 'function') {
          if (prefix) methods.push(path)
        } else if (value?.addListener && value?.removeListener) names.push(path)
        else if (value && typeof value === 'object' && !Array.isArray(value)) visit(value, path, depth + 1)
      }
    }
    visit(api)
    return {
      mode: 'extension',
      commands: AI_BROWSER_COMMANDS,
      methods: methods.sort(),
      events: names.sort(),
      permissions: api.permissions?.getAll ? await raw('permissions.getAll', []) : null,
      debugger: typeof api.debugger?.attach === 'function',
      sessions: [...sessions.values()],
      subscriptions: [...subscriptions].map(([id, item]) => ({ id, event: item.event })),
      limits: { resultBytes: MAX_RESULT, eventCount: MAX_EVENTS, eventBytes: MAX_EVENT_BYTES, timeoutMs: 30000 },
    }
  }

  async function run(method: string, params: Record<string, any>) {
    if (method === 'browser.capabilities') return capabilities()
    if (method === 'browser.call') return call(params)
    if (method === 'browser.subscribe') {
      const path = text(params.event, 'event', 200)
      if (path.startsWith('debugger.')) throw Error('debugger 事件由 attach 自动采集，请用 browser.events 读取')
      const { value: source } = resolve(path)
      if (!source?.addListener || !source?.removeListener) throw Error('不是浏览器事件：' + path)
      const extra = params.args === undefined ? [] : params.args
      if (!Array.isArray(extra)) throw Error('args 必须是数组（事件 filter 和 extraInfoSpec）')
      const id = String(++subscriptionSequence)
      const listener = (...args: any[]) => push({ type: 'browser', subscriptionId: id, event: path, args })
      source.addListener(listener, ...extra)
      subscriptions.set(id, { event: path, source, listener })
      return { id, event: path }
    }
    if (method === 'browser.unsubscribe') {
      const id = text(params.id, 'id', 100)
      const item = subscriptions.get(id)
      if (item) {
        item.source.removeListener(item.listener)
        subscriptions.delete(id)
      }
      return { removed: !!item }
    }
    if (method === 'browser.events') {
      const after = integer(params.after, 0, 0, Number.MAX_SAFE_INTEGER, 'after')
      const limit = integer(params.limit, 100, 1, MAX_EVENTS, 'limit')
      const rows = events.filter((item) => item.seq > after).slice(0, limit)
      return {
        events: rows.map(({ bytes: _bytes, ...item }) => item),
        cursor: rows.at(-1)?.seq ?? sequence,
        dropped: after < droppedThrough,
        reset: after > sequence,
      }
    }
    if (method === 'debugger.attach')
      return attach(targetOf(params), params.version === undefined ? '1.3' : text(params.version, 'version', 20))
    if (method === 'debugger.command') return command(targetOf(params), params.method, params.params)
    if (method === 'debugger.detach') return detach(targetOf(params))
    if (!['page.evaluate', 'page.dom', 'page.screenshot'].includes(method)) throw Error('不支持的浏览器命令：' + method)
    const target = targetOf(params)
    const started = epoch
    await attach(rootTarget(target))
    if (started !== epoch) throw Error('AI 连接已断开')
    if (method === 'page.dom')
      return command(target, 'DOM.getDocument', {
        depth: integer(params.depth, -1, -1, 100, 'depth'),
        pierce: params.pierce !== false,
      })
    if (method === 'page.evaluate') {
      const options: Record<string, any> = {
        expression: text(params.expression, 'expression'),
        awaitPromise: params.awaitPromise !== false,
        returnByValue: params.returnByValue !== false,
        timeout: integer(params.timeoutMs, 30000, 1000, 120000, 'timeoutMs'),
      }
      if (params.contextId !== undefined) options.contextId = integer(params.contextId, 0, 1, Number.MAX_SAFE_INTEGER, 'contextId')
      if (params.objectGroup !== undefined) options.objectGroup = text(params.objectGroup, 'objectGroup', 100)
      const result = await command(target, 'Runtime.evaluate', options)
      if (result?.exceptionDetails)
        throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || '页面执行失败')
      return result
    }
    const options: Record<string, any> = { format: 'png', captureBeyondViewport: params.fullPage === true }
    if (params.fullPage === true) {
      const metrics = await command(target, 'Page.getLayoutMetrics')
      const size = metrics.cssContentSize || metrics.contentSize
      if (!size || size.width <= 0 || size.height <= 0) throw Error('页面未返回有效截图尺寸')
      options.clip = { x: size.x || 0, y: size.y || 0, width: size.width, height: size.height, scale: 1 }
    }
    const result = await command(target, 'Page.captureScreenshot', options)
    if (!result?.data) throw Error('浏览器未返回截图数据')
    return { dataUrl: 'data:image/png;base64,' + result.data, target, fullPage: params.fullPage === true }
  }

  async function reset() {
    epoch++
    for (const { source, listener } of subscriptions.values()) {
      try {
        source.removeListener(listener)
      } catch {
        /* 浏览器可能已销毁事件来源。 */
      }
    }
    subscriptions.clear()
    if (listening) {
      api.debugger.onEvent.removeListener(onDebugEvent)
      api.debugger.onDetach.removeListener(onDetach)
      listening = false
    }
    const targets = [...sessions.values()]
    sessions.clear()
    events.length = 0
    eventBytes = 0
    droppedThrough = sequence
    await Promise.allSettled(targets.map((target) => bounded(raw('debugger.detach', [target]), 5000)))
  }

  return {
    reset,
    async execute(method, params) {
      const ms = integer(params.timeoutMs, 30000, 1000, 120000, 'timeoutMs')
      const result = await bounded(run(method, params), ms)
      const encoded = jsonText(result)
      if (new TextEncoder().encode(encoded).byteLength > MAX_RESULT) throw Error('结果过大（超过 6 MB），请缩小查询、分页或降低截图尺寸')
      return JSON.parse(encoded)
    },
  }
}
