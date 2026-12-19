import { extractSearchEnhance } from './settings'
import { safeHttpUrl } from './redirect'

export interface SearchEnhanceRequest {
  type: 'searchEnhance'
  action?: string
  url?: unknown
}

export interface SearchEnhanceContext {
  snapshot: unknown
  /** 内置原生搜索框的设置保存在组件本地存储，按实例 ID 传入。 */
  localStores?: Record<string, unknown>
}

/** 仅解析已知搜索引擎的跳转链接，避免把宿主凭据带到任意地址。 */
function isResolvableRedirect(url: URL): boolean {
  if (!['http:', 'https:'].includes(url.protocol)) return false
  const host = url.hostname.toLowerCase()
  if (!/(^|\.)(baidu|sogou|so|haosou|dogedoge)\.com$/i.test(host)) return false
  return url.pathname.toLowerCase().startsWith('/link')
}

/** 宿主网络解析跳转链接：跟随重定向后只取最终地址，立即取消正文下载。 */
export async function resolveRedirectTarget(value: unknown, fetchImpl: typeof fetch = fetch): Promise<string> {
  const href = safeHttpUrl(value)
  if (!href) throw Error('跳转地址无效')
  const source = new URL(href)
  if (!isResolvableRedirect(source)) throw Error('跳转地址无效')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)
  try {
    const response = await fetchImpl(href, {
      method: 'GET',
      redirect: 'follow',
      credentials: 'include',
      signal: controller.signal,
    })
    try {
      await response.body?.cancel()
    } catch {}
    return safeHttpUrl(response.url) || href
  } finally {
    clearTimeout(timer)
  }
}

/** 内容脚本消息：读取最新搜索结果增强设置，或解析需要宿主请求的跳转链接。 */
export async function searchEnhanceService(
  message: Partial<SearchEnhanceRequest>,
  loadContext: () => Promise<SearchEnhanceContext>,
): Promise<unknown> {
  if (!message || typeof message !== 'object') throw Error('搜索增强请求无效')
  if (message.action === 'settings') {
    const context = await loadContext()
    return extractSearchEnhance(context?.snapshot, context?.localStores)
  }
  if (message.action === 'resolve') return resolveRedirectTarget(message.url)
  throw Error('不支持的搜索增强操作')
}
