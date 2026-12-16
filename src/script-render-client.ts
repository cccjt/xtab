import {
  extractRenderedPage,
  normalizeScriptRender,
  probeHiddenFrame,
  type ScriptRenderMode,
  type ScriptRenderResult,
} from './script-page-render'

const remoteRequests = new Set<string>()
const localTasks = new Map<string, AbortController>()
// 隐藏框架创建按顺序串行，通过唯一引导页地址定位，避免误选组件的并发子框架。
let createQueue: Promise<unknown> = Promise.resolve()
const MAX_LOCAL_ACTIVE = 4

/** 可取消的等待，避免取消后仍要等完整轮询间隔。 */
function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const timer = setTimeout(done, ms)
    function done() {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    signal.addEventListener('abort', done, { once: true })
  })
}

/** 读取当前渲染载体的模式；默认 hidden，非法值交给校验器报错。 */
function requestedMode(params: Record<string, unknown>): ScriptRenderMode {
  const options = params.options
  if (options && typeof options === 'object' && !Array.isArray(options)) {
    const mode = (options as { mode?: unknown }).mode
    if (mode !== undefined) return mode as ScriptRenderMode
  }
  return 'hidden'
}

/** 在宿主页面隐藏跨域 iframe 中加载目标页，用后台注入只读 DOM，不创建标签页或窗口。 */
async function renderHidden(params: Record<string, unknown>, key: string): Promise<ScriptRenderResult> {
  if (params.action !== undefined) throw Error('不支持的渲染操作')
  const api = globalThis.chrome
  if (!api?.runtime?.id) throw Error('页面渲染仅在浏览器扩展中可用')
  if (!api.scripting?.executeScript || !api.webNavigation?.getAllFrames || !api.tabs?.getCurrent)
    throw Error('请重新加载扩展以启用页面渲染')
  if (!globalThis.document?.documentElement) throw Error('当前页面不支持隐藏框架渲染')
  const { url, options } = normalizeScriptRender(params)
  if (localTasks.has(key)) throw Error('相同请求正在渲染')
  if (localTasks.size >= MAX_LOCAL_ACTIVE) throw Error('页面渲染任务过多，请稍后重试')
  const controller = new AbortController()
  const signal = controller.signal
  localTasks.set(key, controller)
  let frame: HTMLIFrameElement | undefined
  let frameId: number | undefined
  let tabId: number | undefined
  const timeout = setTimeout(() => controller.abort(Error('页面渲染超时')), options.timeout + 5000)
  const cleanupFrame = () => {
    try {
      frame?.remove()
    } catch {
      /* 页面卸载时移除失败可忽略。 */
    }
    frame = undefined
  }
  // 取消时立即移除隐藏框架，避免继续占用网络或渲染资源。
  signal.addEventListener('abort', cleanupFrame, { once: true })
  try {
    const tab = await api.tabs.getCurrent()
    if (!tab?.id) throw Error('无法获取当前标签页')
    tabId = tab.id
    const currentTabId = tabId
    // 先挂载唯一引导页并取得 frameId，再导航到目标地址；跨域导航后 frameId 保持不变。
    const created = createQueue.then(async () => {
      if (signal.aborted) throw signal.reason
      // Chrome 不枚举 chrome-extension 引导页，使用可被 webNavigation 观察的唯一空白页。
      const bootstrapUrl = 'about:blank#xtab-render-' + crypto.randomUUID()
      const next = document.createElement('iframe')
      next.setAttribute('aria-hidden', 'true')
      next.tabIndex = -1
      // 禁止弹窗、顶层跳转与模态框，保留脚本、同源能力和表单；不影响页面正常渲染。
      next.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms')
      next.style.cssText = 'position:fixed;left:-10000px;top:-10000px;width:1280px;height:900px;border:0;opacity:0;pointer-events:none'
      next.src = bootstrapUrl
      document.documentElement.appendChild(next)
      frame = next
      const deadline = Date.now() + 2000
      while (Date.now() < deadline) {
        if (signal.aborted) throw signal.reason
        const frames = (await api.webNavigation.getAllFrames({ tabId: currentTabId })) || []
        const found = frames.find((item) => item.parentFrameId === 0 && item.url === bootstrapUrl)
        if (found) return found.frameId
        await wait(50, signal)
      }
      throw Error('无法创建隐藏页面框架')
    })
    createQueue = created.catch(() => undefined)
    frameId = await created
    if (!frame) throw Error('隐藏页面框架已移除')
    if (signal.aborted) throw signal.reason
    frame.src = url
    const currentFrameId = frameId
    // 等待脚本声明的节点出现（无 waitFor 时等待文档加载完成）。
    const deadline = Date.now() + options.timeout
    let ready = false
    while (Date.now() < deadline) {
      if (signal.aborted) throw signal.reason
      try {
        const results = await api.scripting.executeScript({
          target: { tabId: currentTabId, frameIds: [currentFrameId] },
          func: probeHiddenFrame,
          args: [options.waitFor],
          world: 'ISOLATED',
        })
        const result = results?.[0]?.result as { found?: boolean; error?: string } | undefined
        if (result?.error) throw Error('waitFor 选择器无效：' + result.error)
        if (result?.found) {
          ready = true
          break
        }
      } catch (error) {
        if (String((error as Error)?.message || error).startsWith('waitFor')) throw error
        // 页面仍在导航或跨进程切换时注入可能暂时失败，继续等到超时。
      }
      await wait(200, signal)
    }
    if (signal.aborted) throw signal.reason
    if (!ready)
      throw Error(
        options.waitFor.length
          ? '等待页面内容超时；目标站点可能禁止被嵌入（X-Frame-Options/CSP）'
          : '页面加载超时；目标站点可能禁止被嵌入（X-Frame-Options/CSP）',
      )
    await wait(options.delay + (options.waitFor.length ? 100 : 300), signal)
    if (signal.aborted) throw signal.reason
    const results = await api.scripting.executeScript({
      target: { tabId: currentTabId, frameIds: [currentFrameId] },
      func: extractRenderedPage,
      args: [options.extract],
      world: 'ISOLATED',
    })
    const extracted = results?.[0]?.result as { data?: Record<string, unknown>; title?: string; error?: string } | undefined
    if (signal.aborted) throw signal.reason
    if (!extracted) throw Error('无法读取页面数据')
    if (extracted.error) throw Error('页面数据提取失败：' + extracted.error)
    const data = extracted.data && typeof extracted.data === 'object' ? extracted.data : {}
    if (JSON.stringify(data).length > 1_000_000) throw Error('提取结果过大，请缩小提取范围')
    let finalUrl = url
    try {
      const info = await api.webNavigation.getFrame?.({ tabId: currentTabId, frameId: currentFrameId })
      if (info?.url) finalUrl = info.url
    } catch {
      /* 读取最终地址失败时保留请求地址。 */
    }
    return {
      url: finalUrl,
      title: String(extracted.title || '').slice(0, 300),
      mode: 'hidden',
      data,
    }
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', cleanupFrame)
    cleanupFrame()
    localTasks.delete(key)
  }
}

/** 仅扩展宿主拥有页面渲染能力；默认使用无感隐藏框架，显式 tab/window 才交给后台临时页。 */
export async function renderScriptPage(params: Record<string, unknown>): Promise<unknown> {
  if (!globalThis.chrome?.runtime?.id) throw Error('页面渲染仅在浏览器扩展中可用')
  const key = params.requestKey
  if (typeof key !== 'string' || !key) throw Error('渲染标识无效')
  if (params.action === 'abort') {
    const local = localTasks.get(key)
    if (local) {
      local.abort(Error('已取消渲染'))
      return undefined
    }
    await chrome.runtime.sendMessage({ type: 'scriptRender', params }).catch(() => undefined)
    return undefined
  }
  const mode = requestedMode(params)
  // 隐藏框架运行在当前宿主页面，不经过后台消息，不会产生标签页、窗口或焦点变化。
  if (mode === 'hidden' || (mode !== 'tab' && mode !== 'window')) return renderHidden(params, key)
  remoteRequests.add(key)
  try {
    const result = await chrome.runtime.sendMessage({ type: 'scriptRender', params })
    if (!result?.ok) throw Error(result?.error || '页面渲染失败')
    return result.data
  } finally {
    remoteRequests.delete(key)
  }
}

/** 页面切换、卸载时中止本地隐藏框架和后台临时页面。 */
export function disposeScriptPageRenders(): void {
  for (const [requestKey, controller] of localTasks) {
    localTasks.delete(requestKey)
    controller.abort(Error('页面已卸载'))
  }
  for (const requestKey of remoteRequests) {
    void chrome.runtime.sendMessage({ type: 'scriptRender', params: { action: 'abort', requestKey } }).catch(() => undefined)
  }
  remoteRequests.clear()
}
