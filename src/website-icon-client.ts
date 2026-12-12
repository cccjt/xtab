const requests = new Set<string>()
/** 仅扩展宿主拥有动态抓取能力；普通网页保持静态抓取结果。 */
export async function renderWebsiteIcon(params: Record<string, unknown>): Promise<unknown> {
  if (!globalThis.chrome?.runtime?.id) throw Error('动态抓取仅在浏览器扩展中可用')
  const key = params.requestKey
  if (typeof key !== 'string' || !key) throw Error('抓取标识无效')
  if (params.action !== 'abort') requests.add(key)
  try {
    const result = await chrome.runtime.sendMessage({ type: 'websiteIconRender', params })
    if (!result?.ok) throw Error(result?.error || '动态抓取失败')
    return result.data
  } finally {
    if (params.action !== 'abort') requests.delete(key)
  }
}
/** 页面切换、卸载时通知后台，避免旧弹窗继续占用临时页。 */
export function disposeWebsiteIconRenders(): void {
  for (const requestKey of requests) void renderWebsiteIcon({ action: 'abort', requestKey }).catch(() => undefined)
  requests.clear()
}
