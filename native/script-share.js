/**
 * 组件独立页的协议层：唯一组件 ID、页面路由与页面地址。
 * 只在宿主与可信页面使用，不进入脚本沙箱。
 */
export const SHARE_ORIGIN = 'https://xtab.ycwlsoft.com'
export const SCRIPT_UID = /^[A-Za-z0-9_-]{1,64}$/
const MAX_ROUTE = 200

/** 生成组件唯一 ID；格式与组件存储的命名空间校验保持一致。 */
export function newScriptUid() {
  const bytes = new Uint8Array(10)
  crypto.getRandomValues(bytes)
  return 'c' + Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('')
}

/** 路由必须是短小的可见字符串；空字符串表示组件首页。 */
export function validScriptRoute(value) {
  const route = typeof value === 'string' ? value.trim() : ''
  if (!route) return ''
  if (route.length > MAX_ROUTE) throw Error('页面路由过长')
  if (/[\u0000-\u001f\u007f]/.test(route)) throw Error('页面路由包含无效字符')
  return route
}

/** 拼出组件页面地址的 hash 部分，路由使用编码后的单个路径段。 */
export function pageHash(uid, route = '') {
  if (typeof uid !== 'string' || !SCRIPT_UID.test(uid)) throw Error('组件标识无效')
  const value = validScriptRoute(route)
  return '#/p/' + encodeURIComponent(uid) + (value ? '/' + encodeURIComponent(value) : '')
}

/** 由基础地址生成组件页面 URL；instance 用于同一组件的多个桌面实例。 */
export function pageUrl({ base = SHARE_ORIGIN + '/', instance = '', uid, route = '' } = {}) {
  const url = new URL('plugin.html', base)
  if (instance) url.searchParams.set('i', instance)
  url.hash = pageHash(uid, route).slice(1)
  return url.href
}

/** 解析组件页面地址：本地实例、唯一 ID 与内部路由互不混淆。 */
export function parsePageUrl(href, base = SHARE_ORIGIN + '/') {
  let url
  try {
    url = new URL(href, base)
  } catch {
    throw Error('页面地址无效')
  }
  const instance = url.searchParams.get('i') || ''
  const hash = url.hash || ''
  let uid = ''
  let route = ''
  if (hash.startsWith('#/p/')) {
    const rest = hash.slice(4)
    const slash = rest.indexOf('/')
    uid = decodeURIComponent(slash < 0 ? rest : rest.slice(0, slash))
    route = slash < 0 ? '' : decodeURIComponent(rest.slice(slash + 1))
    if (!SCRIPT_UID.test(uid)) throw Error('组件标识无效')
  }
  if (!uid) return { instance, uid: '', route: '' }
  return { instance, uid, route: validScriptRoute(route) }
}
