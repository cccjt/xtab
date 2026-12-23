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
  'page.antiDebug',
  'mouse.move',
  'mouse.click',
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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const rand = (min: number, max: number) => min + Math.random() * (max - min)
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
function finite(value: unknown, min: number, max: number, name: string) {
  const num = Number(value)
  if (!Number.isFinite(num) || num < min || num > max) throw Error(name + ' 超出范围')
  return num
}
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)

/** 文档启动前注入的通用反调试防护：跳过 debugger 断点、屏蔽 console 计时探针与窗口关闭。 */
const ANTIDEBUG_CORE = `(() => {
  if (window.__xtabAntiDebugInstalled) return;
  window.__xtabAntiDebugInstalled = true;
  const hidden = new WeakSet();
  const origToString = Function.prototype.toString;
  const patchedToString = function toString() {
    if (hidden.has(this) || this === patchedToString) return 'function toString() { [native code] }';
    return origToString.call(this);
  };
  hidden.add(patchedToString);
  try { Function.prototype.toString = patchedToString; } catch {}
  const noopClose = function close() {};
  hidden.add(noopClose);
  try { window.close = noopClose; } catch {}
  const savedConsole = {};
  const blank = function () {};
  hidden.add(blank);
  for (const key of ['log', 'info', 'debug', 'warn', 'error', 'clear', 'dir', 'dirxml', 'table', 'trace', 'assert', 'group', 'groupCollapsed', 'groupEnd', 'time', 'timeEnd']) {
    const orig = console[key];
    if (typeof orig === 'function') {
      savedConsole[key] = orig;
      try { console[key] = blank; } catch {}
    }
  }
  window.__xtabRestoreConsole = function () { Object.assign(console, savedConsole); };
  for (const [key, get] of [['outerWidth', () => window.innerWidth], ['outerHeight', () => window.innerHeight]]) {
    try { Object.defineProperty(window, key, { configurable: true, get }); } catch {}
  }
  try { Object.defineProperty(navigator, 'webdriver', { configurable: true, get: () => undefined }); } catch {}
})();`

/** 通用登录/注册弹窗自动关闭：MutationObserver + 定时巡检，优先点击关闭按钮。 */
const LOGIN_POPUP_CLOSER = `(() => {
  const LOGIN_RE = /(登录|注册|登陆|sign\\s*in|log\\s*in|验证码|扫码)/i;
  const CLOSE_RE = /(关闭|取消|×|✕|✖|close|dismiss)/i;
  const OVERLAY_RE = /(dialog|modal|popup|login|overlay|mask|layer)/i;
  let closedCount = 0, lastClosed = null;
  const describe = (el) => el.tagName + '.' + String(el.className || '').trim().replace(/\\s+/g, '.');
  const visible = (el) => {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0.05 &&
      r.width >= 80 && r.height >= 80 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
  };
  const smallVisible = (el) => {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0 && r.width <= 80 && r.height <= 80;
  };
  const findClose = (root) => {
    const nodes = root.querySelectorAll('[class*=close],[class*=dismiss],[aria-label],[title],[role=button],button,a,span,i');
    let best = null, bestScore = Infinity;
    for (const el of nodes) {
      const label = (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim();
      const cls = String(el.className || '');
      if (!(CLOSE_RE.test(label) || /(close|dismiss)/i.test(cls)) || !smallVisible(el)) continue;
      const r = el.getBoundingClientRect();
      const score = r.width * r.height;
      if (score < bestScore) { bestScore = score; best = el; }
    }
    return best;
  };
  const sweep = () => {
    const nodes = document.querySelectorAll('[role=dialog],[role=alertdialog],[class*=dialog],[class*=modal],[class*=popup],[class*=login],[id*=login],[class*=mask],[class*=overlay]');
    for (const el of nodes) {
      if (!visible(el)) continue;
      const content = (el.innerText || '').trim();
      if (!LOGIN_RE.test(content) || content.length > 800) continue;
      const s = getComputedStyle(el);
      if (s.position !== 'fixed' && s.position !== 'absolute' && (Number(s.zIndex) || 0) < 100) continue;
      const btn = findClose(el);
      if (btn) {
        btn.click(); closedCount += 1;
        lastClosed = { type: 'button', button: describe(btn), dialog: describe(el) };
        return true;
      }
      if (/^(fixed|absolute)$/.test(s.position) && OVERLAY_RE.test(String(el.className) + ' ' + String(el.id))) {
        lastClosed = { type: 'remove', dialog: describe(el) };
        el.remove(); closedCount += 1; return true;
      }
    }
    return false;
  };
  window.__xtabClosedLoginPopups = () => closedCount;
  window.__xtabLastClosedLogin = () => lastClosed;
  window.__xtabCloseLoginPopup = sweep;
  let last = 0;
  const schedule = () => {
    const now = Date.now();
    if (now - last < 120) return;
    last = now;
    try { sweep(); } catch {}
  };
  if (window.MutationObserver && document.documentElement) {
    new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
  }
  setInterval(schedule, 500);
  document.addEventListener('DOMContentLoaded', schedule, true);
  schedule();
})();`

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
  const mousePositions = new Map<number, { x: number; y: number }>()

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

  async function evaluateJs(target: Target, expression: string) {
    const result = await command(target, 'Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      timeout: 30000,
    })
    if (result?.exceptionDetails)
      throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || '页面执行失败')
    return result
  }

  /** 文档启动前注入通用反调试与登录弹窗自动关闭，适用于任意站点。 */
  async function antiDebug(params: Record<string, any>) {
    const target = targetOf(params)
    if (target.sessionId) throw Error('page.antiDebug 不支持子会话')
    const started = epoch
    await attach(rootTarget(target))
    if (started !== epoch) throw Error('AI 连接已断开')
    const closeLoginPopups = params.closeLoginPopups !== false
    const source = closeLoginPopups ? ANTIDEBUG_CORE + '\n' + LOGIN_POPUP_CLOSER : ANTIDEBUG_CORE
    await command(target, 'Page.enable')
    await command(target, 'Debugger.enable')
    await command(target, 'Debugger.setSkipAllPauses', { skip: true })
    await command(target, 'Page.addScriptToEvaluateOnNewDocument', { source })
    const reloaded = params.reload !== false
    if (reloaded) await command(target, 'Page.reload', { ignoreCache: true })
    return { tabId: target.tabId ?? null, installed: true, closeLoginPopups, reloaded }
  }

  /** 拟人化鼠标：贝塞尔轨迹 + 缓动 + 微抖动 + 随机悬停/按住时长，基于 CDP Input 域。 */
  async function mouse(params: Record<string, any>, clickDefault: boolean) {
    const target = targetOf(params)
    const tabId = target.tabId
    if (tabId === undefined) throw Error('mouse 命令需要 tabId')
    if (target.sessionId) throw Error('mouse 命令不支持子会话')
    const started = epoch
    await attach(rootTarget(target))
    if (started !== epoch) throw Error('AI 连接已断开')
    // 激活目标标签页，避免后台标签页的 CDP 命令被节流到数秒一条。
    await raw('tabs.update', [tabId, { active: true }])
    let x = Number(params.x)
    let y = Number(params.y)
    if (params.selector && (!Number.isFinite(x) || !Number.isFinite(y))) {
      const selector = JSON.stringify(text(params.selector, 'selector', 500))
      const resolved = await evaluateJs(
        target,
        `(() => { const el = document.querySelector(${selector}); if (!el) return null; const r = el.getBoundingClientRect(); if (!r.width && !r.height) return null; return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`,
      )
      const value = resolved?.result?.value
      if (!value || !Number.isFinite(Number(value.x))) throw Error('未找到可见目标元素：' + params.selector)
      x = Number(value.x)
      y = Number(value.y)
    }
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw Error('mouse 命令需要 x/y 坐标或 selector')
    const click = clickDefault ? params.click !== false : params.click === true
    const last = mousePositions.get(tabId)
    const startX =
      params.fromX !== undefined ? finite(params.fromX, 0, 100000, 'fromX') : last ? last.x : clamp(x + rand(-260, 260), 20, 1500)
    const startY =
      params.fromY !== undefined ? finite(params.fromY, 0, 100000, 'fromY') : last ? last.y : clamp(y + rand(-160, 160), 20, 900)
    const steps = integer(params.steps, 12, 3, 30, 'steps')
    const jitter = finite(params.jitter === undefined ? 7 : params.jitter, 0, 40, 'jitter')
    const hoverMs = finite(params.hoverMs === undefined ? rand(80, 220) : params.hoverMs, 0, 3000, 'hoverMs')
    const holdMs = finite(params.holdMs === undefined ? rand(40, 110) : params.holdMs, 10, 1500, 'holdMs')
    const showCursor = params.showCursor === true
    const hideCursorAfter = params.hideCursorAfter !== false

    const setCursor = (cx: number, cy: number) =>
      evaluateJs(
        target,
        `(() => { let d = document.getElementById('__xtab_ai_cursor'); if (!d) { d = document.createElement('div'); d.id = '__xtab_ai_cursor'; d.style.cssText = 'position:fixed;left:0;top:0;width:20px;height:20px;z-index:2147483647;pointer-events:none;filter:drop-shadow(0 1px 2px rgba(0,0,0,.4))'; d.innerHTML = '<svg width="20" height="20" viewBox="0 0 20 20"><path d="M2 1 L2 17 L6.5 12.8 L9.8 19 L12.4 17.8 L9.1 11.6 L15 11.6 Z" fill="#111" stroke="#fff" stroke-width="1.2"/></svg>'; document.body.appendChild(d); } d.style.display = 'block'; d.style.transform = 'translate(${cx}px,${cy}px)'; })()`,
      )
    if (showCursor) await setCursor(startX, startY)

    const dx = x - startX
    const dy = y - startY
    const len = Math.hypot(dx, dy) || 1
    const bend = rand(-1, 1) * jitter * 4
    const ctrlX = (startX + x) / 2 - (dy / len) * bend
    const ctrlY = (startY + y) / 2 + (dx / len) * bend
    const points: Array<{ x: number; y: number }> = []
    for (let i = 1; i <= steps; i += 1) {
      const t = easeInOut(i / steps)
      const u = 1 - t
      const bx = u * u * startX + 2 * u * t * ctrlX + t * t * x
      const by = u * u * startY + 2 * u * t * ctrlY + t * t * y
      const j = i === steps ? 0 : rand(-jitter, jitter)
      points.push({ x: bx - (dy / len) * j, y: by + (dx / len) * j })
    }
    const move = (type: string, px: number, py: number, extra: Record<string, any> = {}) =>
      command(target, 'Input.dispatchMouseEvent', {
        type,
        x: Math.round(px * 10) / 10,
        y: Math.round(py * 10) / 10,
        button: type === 'mouseMoved' ? 'none' : 'left',
        buttons: type === 'mousePressed' ? 1 : 0,
        clickCount: 1,
        pointerType: 'mouse',
        ...extra,
      })
    for (const point of points) {
      await move('mouseMoved', point.x, point.y)
      if (showCursor) await setCursor(point.x, point.y)
      await sleep(rand(12, 36))
    }
    mousePositions.set(tabId, { x, y })
    if (hoverMs) await sleep(hoverMs)
    if (click) {
      await move('mousePressed', x, y, { buttons: 1 })
      await sleep(holdMs)
      await move('mouseReleased', x, y, { buttons: 0 })
    }
    if (showCursor && hideCursorAfter) {
      await evaluateJs(target, `(() => { const d = document.getElementById('__xtab_ai_cursor'); if (d) d.remove(); })()`)
    }
    return {
      tabId,
      from: { x: startX, y: startY },
      to: { x, y },
      steps,
      hoverMs: Math.round(hoverMs),
      holdMs: Math.round(holdMs),
      clicked: click,
      showCursor,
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
    if (method === 'page.antiDebug') return antiDebug(params)
    if (method === 'mouse.move' || method === 'mouse.click') return mouse(params, method === 'mouse.click')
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
    mousePositions.clear()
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
