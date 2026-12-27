/**
 * 组件独立页的协议层：唯一组件 ID、页面路由与页面地址。
 * 只在宿主与可信页面使用，不进入脚本沙箱。
 */
import { jsonValue } from './script-model.js'

export const SHARE_ORIGIN = 'https://xtab.ycwlsoft.com'
export const SCRIPT_UID = /^[A-Za-z0-9_-]{1,64}$/
const MAX_ROUTE = 200
const PLUGIN_ID = /^[A-Za-z0-9_-]{1,40}$/
const DETAIL_PREFIX = '#/d/'
const LEGACY_DETAIL_PREFIX = '#/detail/'
const MAX_DETAIL_DATA_BYTES = 4096
const INVITE_CODE = /^[A-Za-z0-9]{1,32}$/

/** 仅包含邀请码的分享数据改走短参数，避免整段 JSON 编码后拉长链接；其他数据仍用 data。 */
function compactInviteCode(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return ''
  const keys = Object.keys(value)
  if (keys.length !== 1 || keys[0] !== 'inviteCode') return ''
  const code = value.inviteCode
  return typeof code === 'string' && INVITE_CODE.test(code) ? code : ''
}

/** 分享参数仅接受有限普通 JSON 对象，作为临时入口数据交给组件，不写入存储。 */
function detailDataText(value) {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error()
    const text = JSON.stringify(jsonValue(value))
    if (new TextEncoder().encode(text).length > MAX_DETAIL_DATA_BYTES) throw Error()
    return text
  } catch {
    throw Error('分享参数必须是 4096 字节以内的普通 JSON 对象')
  }
}

/** 生成组件唯一 ID；格式与组件存储的命名空间校验保持一致。 */
export function newScriptUid() {
  const bytes = new Uint8Array(10)
  crypto.getRandomValues(bytes)
  return 'c' + Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('')
}

/** 分享详情只面向已关联组件商城的公开标识，本机草稿和 local-* 标识不能生成链接。 */
export function shareablePluginId(value) {
  const id = typeof value === 'string' ? value.trim() : ''
  return PLUGIN_ID.test(id) && !id.startsWith('local-') ? id : ''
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

/** 分享详情地址固定写在官方 plugin.html 的短哈希路由中，兼容旧的 #/detail/ 路由。 */
export function detailHash(pluginId) {
  const id = shareablePluginId(pluginId)
  if (!id) throw Error('组件标识无效')
  return DETAIL_PREFIX + encodeURIComponent(id)
}

/** 生成公开组件详情的网页端专用地址；默认指向固定官网域名，不随当前扩展地址变化。 */
export function detailUrl({ base = SHARE_ORIGIN + '/', pluginId, data } = {}) {
  const url = new URL('plugin.html', base)
  if (data !== undefined) {
    const code = compactInviteCode(data)
    if (code) url.searchParams.set('c', code)
    else url.searchParams.set('data', detailDataText(data))
  }
  url.hash = detailHash(pluginId).slice(1)
  return url.href
}

/** 解析分享详情路由（#/d/ 短路由与旧 #/detail/ 路由均可）；不是详情地址时返回空标识，格式错误直接抛出。 */
export function parseDetailUrl(href, base = SHARE_ORIGIN + '/') {
  let url
  try {
    url = new URL(href, base)
  } catch {
    throw Error('页面地址无效')
  }
  const hash = url.hash || ''
  const prefix = hash.startsWith(DETAIL_PREFIX)
    ? DETAIL_PREFIX
    : hash.startsWith(LEGACY_DETAIL_PREFIX)
      ? LEGACY_DETAIL_PREFIX
      : ''
  if (!prefix) return { pluginId: '' }
  let value
  try {
    value = decodeURIComponent(hash.slice(prefix.length))
  } catch {
    throw Error('组件标识无效')
  }
  const pluginId = shareablePluginId(value)
  if (!pluginId) throw Error('组件标识无效')
  const codes = url.searchParams.getAll('c')
  const values = url.searchParams.getAll('data')
  if (codes.length) {
    // 短参数仅承载邀请码，且不得与完整 data 参数混用
    if (codes.length !== 1 || values.length || !INVITE_CODE.test(codes[0])) throw Error('分享参数无效')
    return { pluginId, data: { inviteCode: codes[0] } }
  }
  if (values.length) {
    if (values.length !== 1 || new TextEncoder().encode(values[0]).length > MAX_DETAIL_DATA_BYTES) throw Error('分享参数无效或过长')
    let data
    try { data = JSON.parse(values[0]) } catch { throw Error('分享参数不是有效 JSON') }
    return { pluginId, data: JSON.parse(detailDataText(data)) }
  }
  return { pluginId }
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
