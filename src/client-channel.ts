import { version } from '../package.json'

/** 服务端据此区分网页版与各浏览器扩展；只用于展示与兼容性判断，不参与鉴权。 */
export const CLIENT_HEADER = 'X-XTab-Client'

/** 客户端版本请求头：只随 /xtab/** 接口发送，/app/** 等共用接口保持原样。 */
export const VERSION_HEADER = 'X-XTab-Version'

/** 扩展优先读取实际安装清单版本，网页版回退到构建版本，避免两端暂不同步时误报。 */
export function clientVersion(): string {
  return globalThis.chrome?.runtime?.getManifest?.().version || version
}

/** 浏览器标识按 UA 中的稳定标记识别，未知浏览器归入 other。 */
function browserName(userAgent: string, brave: boolean): string {
  if (/Firefox\//i.test(userAgent)) return 'firefox'
  if (/Edg\//i.test(userAgent)) return 'edge'
  if (/OPR\/|Opera\//i.test(userAgent)) return 'opera'
  if (/Vivaldi\//i.test(userAgent)) return 'vivaldi'
  if (/YaBrowser\//i.test(userAgent)) return 'yandex'
  if (/QihooBrowser|QHBrowser|360SE|360EE/i.test(userAgent)) return '360'
  if (/QQBrowser\//i.test(userAgent)) return 'qq'
  if (/MetaSr|SogouMobileBrowser/i.test(userAgent)) return 'sogou'
  // Brave 的 UA 与 Chrome 相同，只能依赖运行环境标记。
  if (brave) return 'brave'
  if (/Chrome\/|Chromium\//i.test(userAgent)) return 'chrome'
  return 'other'
}

/** 网页版固定为 web；扩展版附带浏览器名称，便于服务端区分来源。 */
export function detectClientChannel(input: { userAgent: string; extension: boolean; brave?: boolean }): string {
  return input.extension ? 'ext-' + browserName(input.userAgent, !!input.brave) : 'web'
}

let cached: string | undefined
/** 同一页面的 UA 与运行环境不会变化，缓存避免每次请求重复判断。 */
export function clientChannel(): string {
  if (cached) return cached
  const ua = typeof navigator === 'object' ? String(navigator.userAgent || '') : ''
  const runtime = (globalThis as { chrome?: { runtime?: { id?: string } } }).chrome?.runtime
  const brave = typeof navigator === 'object' && !!(navigator as unknown as { brave?: unknown }).brave
  cached = detectClientChannel({ userAgent: ua, extension: !!runtime?.id, brave })
  return cached
}
