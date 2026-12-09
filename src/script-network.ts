// 直连请求留在可信页面中执行；正文编码为字节数组穿过现有 JSON 桥，不携带 xTab 令牌。
const active = new Map<string, AbortController>()
const namedError = (name: string, message: string) => Object.assign(new Error(message), { name })
/** 宿主直接请求目标站点，取消和超时持续覆盖响应正文接收。 */
export async function scriptNetwork(params: Record<string, unknown>): Promise<unknown> {
  const key = params.requestKey
  if (typeof key !== 'string' || !key) throw Error('请求标识无效')
  if (params.action === 'abort') {
    active.get(key)?.abort(namedError('AbortError', '请求已取消'))
    return
  }
  const url = new URL(String(params.url))
  if (!['http:', 'https:'].includes(url.protocol)) throw Error('只支持 HTTP/HTTPS 地址')
  const options = (params.options ?? {}) as RequestInit & { timeout?: number; body?: unknown }
  const timeout = options.timeout ?? 0
  if (!Number.isFinite(timeout) || timeout < 0) throw Error('超时必须是非负毫秒数')
  if (active.has(key)) throw Error('请求标识重复')
  const controller = new AbortController()
  active.set(key, controller)
  let timer: ReturnType<typeof setTimeout> | undefined
  // 长超时分段唤醒，按单调时间计算剩余时长，不能截断为浏览器单次计时器上限。
  const startedAt = performance.now()
  const scheduleTimeout = () => {
    const remaining = timeout - (performance.now() - startedAt)
    if (remaining <= 0) controller.abort(namedError('TimeoutError', '网络请求超时'))
    else timer = setTimeout(scheduleTimeout, Math.min(remaining, 2147483647))
  }
  if (timeout > 0) scheduleTimeout()
  let onAbort!: () => void
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(controller.signal.reason)
    controller.signal.addEventListener('abort', onAbort, { once: true })
    if (controller.signal.aborted) onAbort()
  })
  try {
    let body: BodyInit | null | undefined
    if (Array.isArray(options.body)) {
      if (!options.body.every((value) => Number.isInteger(value) && value >= 0 && value <= 255)) throw Error('请求正文无效')
      body = new Uint8Array(options.body)
    } else if (options.body == null || typeof options.body === 'string') body = options.body
    else throw Error('请求正文编码无效')
    const operation = (async () => {
      const response = await fetch(url.href, {
        method: options.method ?? 'GET',
        headers: options.headers,
        body,
        credentials: options.credentials ?? 'omit',
        mode: options.mode ?? 'cors',
        redirect: options.redirect ?? 'follow',
        cache: options.cache ?? 'default',
        signal: controller.signal,
      })
      const bytes = new Uint8Array(await response.arrayBuffer())
      return {
        status: response.status,
        statusText: response.statusText,
        ok: response.ok,
        url: response.url || url.href,
        redirected: response.redirected,
        type: response.type,
        headers: Object.fromEntries(response.headers),
        body: Array.from(bytes),
      }
    })()
    return await Promise.race([operation, aborted])
  } finally {
    clearTimeout(timer)
    controller.signal.removeEventListener('abort', onAbort)
    // 旧代际 finally 不得删除销毁后启动的同名请求。
    if (active.get(key) === controller) active.delete(key)
  }
}
/** 页面代际切换或销毁时取消全部请求，避免旧页面继续占用网络。 */
export function disposeScriptNetwork(): void {
  for (const controller of active.values()) controller.abort(namedError('AbortError', '组件已停止'))
  active.clear()
}
