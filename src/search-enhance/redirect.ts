/** 搜索结果跳转链接的本地解析：必应 / 谷歌 / DuckDuckGo 可从参数直接还原原始网址。 */

function parseAbsolute(value: string, base?: string): URL | null {
  try {
    return new URL(value, base)
  } catch {
    return null
  }
}

/** 仅接受 http/https 且不含账号密码的绝对地址。 */
export function safeHttpUrl(value: unknown, base?: string): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text || text.length > 4096 || /[\u0000-\u001f\u007f]/.test(text)) return null
  const url = parseAbsolute(text, base)
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null
  return url.href
}

function decodeBase64Url(value: string): string {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
  const binary = atob(padded)
  if (!binary) throw Error('empty')
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return new TextDecoder().decode(bytes)
}

function hostnameOf(url: URL): string {
  return url.hostname.toLowerCase()
}

/** 必应 `bing.com/ck/a?...&u=a1<base64url>` 本地解码；其它链接返回 null。 */
export function decodeBingResultUrl(href: string): string | null {
  const url = parseAbsolute(href, 'https://www.bing.com/')
  if (!url) return null
  const host = hostnameOf(url)
  if (!(host === 'bing.com' || host.endsWith('.bing.com'))) return null
  if (!/^\/ck\/a\/?$/i.test(url.pathname)) return null
  const encoded = url.searchParams.get('u') || ''
  if (!encoded.startsWith('a1')) return null
  try {
    return safeHttpUrl(decodeBase64Url(encoded.slice(2)))
  } catch {
    return null
  }
}

/** 谷歌 `/url?q=` 或 `/url?url=` 本地解码；其它链接返回 null。 */
export function decodeGoogleResultUrl(href: string): string | null {
  const url = parseAbsolute(href, 'https://www.google.com/')
  if (!url) return null
  const host = hostnameOf(url)
  if (!/(^|\.)google\.[a-z.]{2,}$/i.test(host)) return null
  if (!/\/url\/?$/i.test(url.pathname)) return null
  const target = url.searchParams.get('q') || url.searchParams.get('url') || ''
  if (!target || target.startsWith('/') || target.startsWith('?')) return null
  return safeHttpUrl(target)
}

/** DuckDuckGo `/l/?uddg=<url>` 本地解码；广告跳转或其它链接返回 null。 */
export function decodeDuckDuckGoResultUrl(href: string): string | null {
  const url = parseAbsolute(href, 'https://duckduckgo.com/')
  if (!url) return null
  const host = hostnameOf(url)
  if (!(host === 'duckduckgo.com' || host.endsWith('.duckduckgo.com'))) return null
  if (!/^\/l\/?$/i.test(url.pathname)) return null
  const target = url.searchParams.get('uddg') || ''
  return safeHttpUrl(target)
}

/** 依次尝试已有的本地解码器；无法本地还原时返回 null，由宿主网络请求解析。 */
export function decodeRedirectUrl(href: string): string | null {
  const current = safeHttpUrl(href, 'https://www.bing.com/')
  for (const decoder of [decodeBingResultUrl, decodeGoogleResultUrl, decodeDuckDuckGoResultUrl]) {
    const decoded = decoder(href)
    if (decoded && decoded !== current) return decoded
  }
  return null
}

/** 提取链接主机名；非法地址返回空字符串。 */
export function hostnameOfUrl(href: string): string {
  const url = parseAbsolute(href)
  return url ? hostnameOf(url) : ''
}
