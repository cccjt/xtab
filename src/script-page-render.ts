export type ScriptRenderMode = 'hidden' | 'tab' | 'window'
export type ScriptRenderFieldMode = 'text' | 'attr' | 'html'

export interface ScriptRenderFieldRule {
  selector: string
  mode: ScriptRenderFieldMode
  attr?: string
  all: boolean
  limit: number
}

export interface ScriptRenderGroupRule {
  selector: string
  fields: Record<string, ScriptRenderFieldRule>
  all: boolean
  limit: number
}

export type ScriptRenderRule = ScriptRenderFieldRule | ScriptRenderGroupRule

export interface ScriptRenderOptions {
  mode: ScriptRenderMode
  waitFor: string[]
  timeout: number
  delay: number
  extract: Record<string, ScriptRenderRule>
}

export interface ScriptRenderResult {
  url: string
  title: string
  mode: ScriptRenderMode
  data: Record<string, unknown>
}

export type ScriptRenderRequest = { type: 'scriptRender'; params: Record<string, unknown> }

const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor'])
const FIELD_NAME = /^[A-Za-z_$][A-Za-z0-9_$]{0,40}$/
const ATTR_NAME = /^[A-Za-z_:][-A-Za-z0-9_:.]{0,63}$/
const MAX_SELECTOR = 300
const MAX_TOP_LEVEL = 16
const MAX_FIELDS = 16
const MAX_LIMIT = 50
const MAX_WAIT_FOR = 8
const MAX_URL = 8000
const MAX_RESULT_BYTES = 1_000_000
const MIN_TIMEOUT = 1000
const MAX_TIMEOUT = 30000
const MAX_DELAY = 5000
const MAX_ACTIVE = 4

/** 仅接受纯对象，避免数组、原型污染键和访问器混入提取规则。 */
function plainObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(label + '必须是对象')
  const proto = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) throw Error(label + '必须是纯对象')
  const keys = Object.keys(value)
  for (const key of keys) {
    if (FORBIDDEN.has(key)) throw Error(label + '包含不允许的字段')
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) throw Error(label + '不能包含访问器')
  }
  return value as Record<string, unknown>
}

function selectorOf(value: unknown, label: string): string {
  if (typeof value !== 'string') throw Error(label + '必须是字符串')
  const text = value.trim()
  if (!text || text.length > MAX_SELECTOR || /[\u0000-\u001f\u007f]/.test(text)) throw Error(label + '无效')
  return text
}

function booleanOf(value: unknown, fallback: boolean, label: string): boolean {
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') throw Error(label + '必须是布尔值')
  return value
}

/** 单项数量限制用于列表提取；非列表规则也统一保存，防止宿主端遗漏校验。 */
function limitOf(value: unknown, label: string): number {
  if (value === undefined) return 20
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_LIMIT)
    throw Error(label + '必须是 1 到 ' + MAX_LIMIT + ' 之间的整数')
  return value
}

function unknownKeys(raw: Record<string, unknown>, allowed: string[], label: string) {
  for (const key of Object.keys(raw)) if (!allowed.includes(key)) throw Error(label + '不支持字段：' + key)
}

/** 字段规则由组件脚本提供，仅允许 text / attr / html 三种读取方式。 */
function normalizeField(value: unknown, label: string): ScriptRenderFieldRule {
  const raw = plainObject(value, label)
  unknownKeys(raw, ['selector', 'mode', 'attr', 'all', 'limit'], label)
  const selector = selectorOf(raw.selector, label + '的 selector')
  const mode = raw.mode === undefined ? 'text' : raw.mode
  if (mode !== 'text' && mode !== 'attr' && mode !== 'html') throw Error(label + '的 mode 只支持 text、attr 或 html')
  let attr: string | undefined
  if (mode === 'attr') {
    if (typeof raw.attr !== 'string' || !ATTR_NAME.test(raw.attr) || /^on/i.test(raw.attr)) throw Error(label + '的 attr 无效')
    attr = raw.attr
  } else if (raw.attr !== undefined) throw Error(label + '仅在 mode 为 attr 时支持 attr')
  return {
    selector,
    mode,
    ...(attr ? { attr } : {}),
    all: booleanOf(raw.all, false, label + '的 all'),
    limit: limitOf(raw.limit, label + '的 limit'),
  }
}

/** 顶层包含 fields 时视为列表/单对象规则，嵌套只允许一层字段。 */
function normalizeGroup(raw: Record<string, unknown>, label: string): ScriptRenderGroupRule {
  unknownKeys(raw, ['selector', 'fields', 'all', 'limit'], label)
  const selector = selectorOf(raw.selector, label + '的 selector')
  const fieldsRaw = plainObject(raw.fields, label + '的 fields')
  const keys = Object.keys(fieldsRaw)
  if (!keys.length) throw Error(label + '的 fields 不能为空')
  if (keys.length > MAX_FIELDS) throw Error(label + '的 fields 最多 ' + MAX_FIELDS + ' 项')
  const fields: Record<string, ScriptRenderFieldRule> = {}
  for (const key of keys) {
    if (!FIELD_NAME.test(key) || FORBIDDEN.has(key)) throw Error(label + '的字段名无效：' + key)
    fields[key] = normalizeField(fieldsRaw[key], label + '.' + key)
  }
  return {
    selector,
    fields,
    all: booleanOf(raw.all, true, label + '的 all'),
    limit: limitOf(raw.limit, label + '的 limit'),
  }
}

/** 宿主与组件沙箱共用同一份规范化结果，避免未校验的 DOM 规则进入页面。 */
export function normalizeScriptRender(params: Record<string, unknown>): { url: string; options: ScriptRenderOptions } {
  const url = new URL(String(params.url))
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw Error('只支持不含账号密码的 HTTP/HTTPS 地址')
  if (url.href.length > MAX_URL) throw Error('目标地址过长')
  const raw = params.options === undefined ? {} : plainObject(params.options, '渲染选项')
  unknownKeys(raw, ['mode', 'waitFor', 'timeout', 'delay', 'extract'], '渲染选项')
  // 默认在宿主页隐藏 iframe 中渲染，不创建标签页、窗口或焦点变化。
  const mode = raw.mode === undefined ? 'hidden' : raw.mode
  if (mode !== 'hidden' && mode !== 'tab' && mode !== 'window') throw Error('渲染载体只支持 hidden、tab 或 window')
  const waitForRaw = raw.waitFor === undefined ? [] : Array.isArray(raw.waitFor) ? raw.waitFor : [raw.waitFor]
  if (waitForRaw.length > MAX_WAIT_FOR) throw Error('waitFor 最多填写 ' + MAX_WAIT_FOR + ' 个选择器')
  const waitFor: string[] = []
  for (const item of waitForRaw) {
    const selector = selectorOf(item, 'waitFor')
    if (!waitFor.includes(selector)) waitFor.push(selector)
  }
  let timeout = 15000
  if (raw.timeout !== undefined) {
    if (typeof raw.timeout !== 'number' || !Number.isFinite(raw.timeout)) throw Error('timeout 必须是有限数字')
    timeout = Math.min(MAX_TIMEOUT, Math.max(MIN_TIMEOUT, Math.round(raw.timeout)))
  }
  let delay = 0
  if (raw.delay !== undefined) {
    if (typeof raw.delay !== 'number' || !Number.isFinite(raw.delay)) throw Error('delay 必须是有限数字')
    delay = Math.min(MAX_DELAY, Math.max(0, Math.round(raw.delay)))
  }
  const extractRaw = plainObject(raw.extract, 'extract')
  const keys = Object.keys(extractRaw)
  if (!keys.length) throw Error('extract 不能为空')
  if (keys.length > MAX_TOP_LEVEL) throw Error('extract 最多 ' + MAX_TOP_LEVEL + ' 项')
  const extract: Record<string, ScriptRenderRule> = {}
  for (const key of keys) {
    if (!FIELD_NAME.test(key) || FORBIDDEN.has(key)) throw Error('extract 字段名无效：' + key)
    const item = plainObject(extractRaw[key], 'extract.' + key)
    extract[key] = Object.hasOwn(item, 'fields') ? normalizeGroup(item, 'extract.' + key) : normalizeField(item, 'extract.' + key)
  }
  return { url: url.href, options: { mode, waitFor, timeout, delay, extract } }
}

/** 在目标页隔离世界等待指定节点；函数会被序列化注入，不能引用外部变量。 */
export function probeRenderedPage(selectors: string[]): { found?: boolean; error?: string } {
  try {
    for (const selector of selectors) if (document.querySelector(selector)) return { found: true }
    return { found: false }
  } catch (error) {
    return { error: String((error as Error)?.message || error) }
  }
}

/** 隐藏框架就绪检查；无 waitFor 时等待文档加载完成，不读取页面脚本变量。 */
export function probeHiddenFrame(selectors: string[]): { found?: boolean; error?: string } {
  try {
    // 初始空白页和扩展引导页也可能 complete，必须等目标 HTTP(S) 文档真正提交。
    if (location.protocol !== 'http:' && location.protocol !== 'https:') return { found: false }
    if (!selectors.length) return { found: document.readyState === 'complete' }
    for (const selector of selectors) if (document.querySelector(selector)) return { found: true }
    return { found: false }
  } catch (error) {
    return { error: String((error as Error)?.message || error) }
  }
}

/** 按脚本声明提取结构化数据；全程只读 DOM，不读取表单值、Cookie 或页面脚本变量。 */
export function extractRenderedPage(extract: Record<string, any>): {
  data?: Record<string, unknown>
  title?: string
  error?: string
} {
  const TEXT_LIMIT = 1000
  const ATTR_LIMIT = 2000
  const HTML_LIMIT = 5000
  const normalizeText = (value: unknown) =>
    String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, TEXT_LIMIT)
  const readValue = (root: ParentNode, field: Record<string, any>) => {
    const nodes = Array.from(root.querySelectorAll(String(field.selector)))
    const pick = (node: Element) => {
      if (field.mode === 'attr') {
        const value = node.getAttribute(String(field.attr))
        return value === null ? null : String(value).slice(0, ATTR_LIMIT)
      }
      if (field.mode === 'html')
        return String(node.innerHTML ?? '')
          .trim()
          .slice(0, HTML_LIMIT)
      return normalizeText(node.textContent)
    }
    if (field.all === true) return nodes.slice(0, Number(field.limit) || 20).map(pick)
    return nodes.length ? pick(nodes[0]!) : null
  }
  try {
    const data: Record<string, unknown> = {}
    for (const key of Object.keys(extract)) {
      const rule = extract[key]
      if (rule && typeof rule === 'object' && rule.fields && typeof rule.fields === 'object') {
        const nodes = Array.from(document.querySelectorAll(String(rule.selector)))
        const mapNode = (node: Element) => {
          const item: Record<string, unknown> = {}
          for (const name of Object.keys(rule.fields)) item[name] = readValue(node, rule.fields[name])
          return item
        }
        const limit = Number(rule.limit) || 20
        data[key] = rule.all === false ? (nodes.length ? mapNode(nodes[0]!) : null) : nodes.slice(0, limit).map(mapNode)
      } else {
        data[key] = readValue(document, rule)
      }
    }
    return {
      data,
      title: String(document.title || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 300),
    }
  } catch (error) {
    return { error: String((error as Error)?.message || error) }
  }
}

/** 后台持有临时页面，所有退出路径均回收；请求按发起页及文档隔离。 */
export function createScriptPageRenderer(api: typeof chrome) {
  const active = new Map<string, { owner: string; controller: AbortController }>()
  return async function render(
    params: Record<string, unknown>,
    sender: chrome.runtime.MessageSender,
  ): Promise<ScriptRenderResult | undefined> {
    const caller = new URL(sender.url || 'about:blank')
    caller.search = ''
    caller.hash = ''
    const allowed = [api.runtime.getURL('newtab.html'), api.runtime.getURL('plugin.html')]
    if (
      sender.id !== api.runtime.id ||
      sender.frameId !== 0 ||
      sender.tab?.id == null ||
      sender.origin === 'null' ||
      !allowed.includes(caller.href)
    )
      throw Error('不允许的页面渲染来源')
    const owner = `${sender.tab.id}:${sender.documentId || sender.url}`
    if (typeof params.requestKey !== 'string' || !params.requestKey || params.requestKey.length > 100) throw Error('渲染标识无效')
    const key = owner + ':' + params.requestKey
    if (params.action === 'abort') {
      active.get(key)?.controller.abort(Error('已取消渲染'))
      return
    }
    if (params.action !== undefined) throw Error('不支持的渲染操作')
    if (!api.scripting?.executeScript) throw Error('请重新加载扩展以启用页面渲染')
    const { url, options } = normalizeScriptRender(params)
    // hidden 模式在宿主页面用隐藏 iframe 渲染，不经过后台临时标签页。
    if (options.mode === 'hidden') throw Error('隐藏框架模式需由宿主页面执行')
    if (options.mode === 'window' && (!api.windows?.create || !api.windows?.remove)) throw Error('当前浏览器不支持窗口渲染')
    if (active.has(key)) throw Error('相同请求正在渲染')
    if (active.size >= MAX_ACTIVE) throw Error('页面渲染任务过多，请稍后重试')
    const controller = new AbortController(),
      signal = controller.signal
    active.set(key, { owner, controller })
    let tabId: number | undefined, windowId: number | undefined
    const timeout = setTimeout(() => controller.abort(Error('页面渲染超时')), options.timeout + 5000)
    const ownerTabId = sender.tab.id
    // 只回收本任务创建的标签页或窗口；窗口关闭会连同其标签页一起释放。
    const close = async () => {
      if (windowId != null) {
        const id = windowId
        windowId = undefined
        tabId = undefined
        await api.windows?.remove?.(id).catch(() => undefined)
        return
      }
      if (tabId != null) {
        const id = tabId
        tabId = undefined
        await api.tabs.remove(id).catch(() => undefined)
      }
    }
    const removed = (id: number) => {
      if (id === ownerTabId) controller.abort(Error('发起页面已关闭'))
      else if (id === tabId) controller.abort(Error('渲染页面已关闭'))
    }
    const updated = (id: number, change: chrome.tabs.OnUpdatedInfo) => {
      if (id === ownerTabId && (change.status === 'loading' || change.url)) controller.abort(Error('发起页面已切换'))
    }
    api.tabs.onRemoved.addListener(removed)
    api.tabs.onUpdated.addListener(updated)
    const aborted = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
    // 等待过程响应取消，避免关闭前还要等完整睡眠时间。
    const wait = (ms: number) =>
      new Promise<void>((resolve) => {
        if (signal.aborted) return resolve()
        const timer = setTimeout(done, ms)
        function done() {
          clearTimeout(timer)
          signal.removeEventListener('abort', done)
          resolve()
        }
        signal.addEventListener('abort', done, { once: true })
      })
    const operation = async () => {
      if (options.mode === 'window') {
        const created = await api.windows.create({
          url: url,
          type: 'popup',
          focused: false,
          state: 'minimized',
        })
        if (created?.id == null) throw Error('无法创建渲染窗口')
        windowId = created.id
        if (signal.aborted) {
          await close()
          throw signal.reason
        }
        const tabs = created.tabs?.length ? created.tabs : await api.tabs.query({ windowId })
        tabId = tabs?.[0]?.id
        if (tabId == null) throw Error('无法定位渲染窗口中的页面')
      } else {
        const tab = await api.tabs.create({ url, active: false })
        tabId = tab.id
        if (signal.aborted) {
          await close()
          throw signal.reason
        }
        if (tabId == null) throw Error('无法创建临时标签页')
      }
      const started = Date.now()
      let ready = false
      while (Date.now() - started < options.timeout) {
        if (signal.aborted) throw signal.reason
        let current: chrome.tabs.Tab
        try {
          current = await api.tabs.get(tabId)
        } catch {
          throw Error('渲染页面已关闭')
        }
        if (!current) throw Error('渲染页面已关闭')
        if (options.waitFor.length) {
          let found = false
          try {
            const results = await api.scripting.executeScript({
              target: { tabId },
              func: probeRenderedPage,
              args: [options.waitFor],
              world: 'ISOLATED',
            })
            const result = results?.[0]?.result as { found?: boolean; error?: string } | undefined
            if (result?.error) throw Error('waitFor 选择器无效：' + result.error)
            found = !!result?.found
          } catch (error) {
            if (String((error as Error)?.message || error).startsWith('waitFor')) throw error
            // 页面仍在导航或框架切换时注入可能暂时失败，继续等到超时。
          }
          if (found) {
            ready = true
            break
          }
        } else if (current.status === 'complete') {
          ready = true
          break
        }
        await wait(250)
      }
      if (signal.aborted) throw signal.reason
      if (!ready) throw Error(options.waitFor.length ? '等待页面内容超时' : '页面加载超时')
      // 等待页面完成首轮异步渲染，再按脚本声明的规则读取。
      await wait(options.delay + (options.waitFor.length ? 100 : 300))
      if (signal.aborted) throw signal.reason
      const results = await api.scripting.executeScript({
        target: { tabId },
        func: extractRenderedPage,
        args: [options.extract],
        world: 'ISOLATED',
      })
      const extracted = results?.[0]?.result as { data?: Record<string, unknown>; title?: string; error?: string } | undefined
      if (!extracted) throw Error('无法读取页面数据')
      if (extracted.error) throw Error('页面数据提取失败：' + extracted.error)
      const data = extracted.data && typeof extracted.data === 'object' ? extracted.data : {}
      if (JSON.stringify(data).length > MAX_RESULT_BYTES) throw Error('提取结果过大，请缩小提取范围')
      let finalUrl = url
      try {
        finalUrl = (await api.tabs.get(tabId)).url || url
      } catch {
        /* 标签页被关闭时保留初始地址。 */
      }
      return { url: finalUrl, title: String(extracted.title || '').slice(0, 300), mode: options.mode, data }
    }
    try {
      return await Promise.race([operation(), aborted])
    } finally {
      clearTimeout(timeout)
      api.tabs.onRemoved.removeListener(removed)
      api.tabs.onUpdated.removeListener(updated)
      await close()
      active.delete(key)
    }
  }
}
