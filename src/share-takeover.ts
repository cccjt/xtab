import { detailHash, SHARE_ORIGIN, parseDetailUrl } from '../native/script-share.js'

/** 官网插件页路径：分享详情地址固定为 https://xtab.ycwlsoft.com/plugin.html#/d/<pluginId>（旧 #/detail/ 同样兼容）。 */
export const SHARE_DETAIL_PATH = '/plugin.html'

/**
 * 把官网固定域名的分享详情链接转换为扩展内同一页面地址。
 * 仅接受正式官网 origin 与 plugin.html 路径，其他来源或非详情路由返回空串。
 */
export function extensionDetailTarget(href: string, extensionPluginUrl: string): string {
  if (typeof href !== 'string' || !href) return ''
  if (typeof extensionPluginUrl !== 'string' || !/^[a-z][a-z0-9+.-]*:\/\//i.test(extensionPluginUrl)) return ''
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return ''
  }
  if (url.origin !== SHARE_ORIGIN || url.pathname !== SHARE_DETAIL_PATH) return ''
  try {
    const detail = parseDetailUrl(url.href, SHARE_ORIGIN + '/')
    if (!detail.pluginId) return ''
    const base = extensionPluginUrl.split(/[?#]/)[0]
    return base + url.search + detailHash(detail.pluginId)
  } catch {
    return ''
  }
}
