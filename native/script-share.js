/**
 * 组件独立页与分享链接的协议层：唯一组件 ID、页面路由、压缩分享载荷。
 * 只在宿主与可信页面使用，不进入脚本沙箱。
 */
export const SHARE_ORIGIN = 'https://xtab.ycwlsoft.com'
export const SCRIPT_UID = /^[A-Za-z0-9_-]{1,64}$/
const SHARE_CATEGORIES = new Set(['效率', '生活', '资讯', '工具', '开发', '娱乐'])
const SIZE = /^[1-9]x[1-9]$/
const MAX_SOURCE = 512 * 1024
const MAX_PAYLOAD = 1024 * 1024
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

/** 解析组件页面地址：本地实例、唯一 ID、内部路由与分享载荷互不混淆。 */
export function parsePageUrl(href, base = SHARE_ORIGIN + '/') {
  let url
  try {
    url = new URL(href, base)
  } catch {
    throw Error('页面地址无效')
  }
  const instance = url.searchParams.get('i') || ''
  const hash = url.hash || ''
  let share = ''
  let uid = ''
  let route = ''
  if (hash.startsWith('#s=')) {
    const params = new URLSearchParams(hash.slice(1))
    share = params.get('s') || ''
    route = params.get('r') || ''
  } else if (hash.startsWith('#/p/')) {
    const rest = hash.slice(4)
    const slash = rest.indexOf('/')
    uid = decodeURIComponent(slash < 0 ? rest : rest.slice(0, slash))
    route = slash < 0 ? '' : decodeURIComponent(rest.slice(slash + 1))
    if (!SCRIPT_UID.test(uid)) throw Error('组件标识无效')
  }
  if (!share && !uid) return { instance, uid: '', route: '', share: '' }
  return { instance, uid, route: validScriptRoute(route), share }
}

/** 分享链接统一指向网页版静态页，安装扩展与未安装扩展都能打开。 */
export function shareLink(payload, route = '') {
  const url = new URL('plugin.html', SHARE_ORIGIN + '/')
  const value = validScriptRoute(route)
  url.hash = 's=' + payload + (value ? '&r=' + encodeURIComponent(value) : '')
  return url.href
}

/** 校验并整理分享载荷；源码语法仍由调用方用 scriptMetadata 复核。 */
export function normalizeShare(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('分享数据无效')
  const uid = String(value.uid || '')
  if (!SCRIPT_UID.test(uid)) throw Error('组件标识无效')
  const source = typeof value.source === 'string' ? value.source : ''
  if (!source.trim()) throw Error('分享数据缺少组件源码')
  if (source.length > MAX_SOURCE) throw Error('组件源码过大，无法通过链接分享')
  const name = String(value.name || '').trim()
  if (!name) throw Error('分享数据缺少组件名称')
  if (name.length > 80) throw Error('组件名称过长')
  return {
    v: 1,
    uid,
    name,
    description: String(value.description || '').trim().slice(0, 500),
    source,
    // 旧分享默认开源；新分享保留作者选择，接收端据此隐藏源码入口。
    openSource: value.openSource !== false,
    category: SHARE_CATEGORIES.has(value.category) ? value.category : '',
    size: SIZE.test(String(value.size || '')) ? String(value.size) : '',
    author: String(value.author || '').trim().slice(0, 40),
    version: String(value.version || '').trim().slice(0, 20),
  }
}

/** 压缩分享载荷；浏览器支持时使用 deflate-raw，否则退回普通 UTF-8。 */
export async function encodeShare(component) {
  const data = normalizeShare(component)
  const bytes = new TextEncoder().encode(JSON.stringify(data))
  const prefix = typeof CompressionStream === 'function' ? 'z' : 'u'
  const packed = prefix === 'z' ? await deflate(bytes) : bytes
  if (packed.byteLength > MAX_PAYLOAD) throw Error('组件过大，请改用导出 JSON 或发布到市场')
  return prefix + base64url(packed)
}

/** 解压分享载荷；限制输入与解压后体积，避免恶意链接占用内存。 */
export async function decodeShare(text) {
  if (typeof text !== 'string') throw Error('分享链接缺少组件数据')
  const value = text.trim()
  if (!value) throw Error('分享链接缺少组件数据')
  if (value.length > MAX_PAYLOAD) throw Error('分享链接过长')
  const prefix = value[0]
  if (prefix !== 'z' && prefix !== 'u') throw Error('分享链接格式无效')
  let bytes = fromBase64url(value.slice(1))
  if (prefix === 'z') {
    if (typeof DecompressionStream !== 'function') throw Error('当前浏览器不支持解压分享链接')
    bytes = await inflate(bytes)
  }
  let data
  try {
    data = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    throw Error('分享数据已损坏')
  }
  return normalizeShare(data)
}

async function collect(stream, limit) {
  const reader = stream.getReader()
  const chunks = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > limit) {
      await reader.cancel()
      throw Error('组件源码过大，无法通过链接分享')
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

async function deflate(bytes) {
  return collect(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw')), MAX_SOURCE * 2)
}

async function inflate(bytes) {
  return collect(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')), MAX_SOURCE)
}

function base64url(bytes) {
  let text = ''
  for (let index = 0; index < bytes.length; index += 8192)
    text += String.fromCharCode(...bytes.subarray(index, index + 8192))
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64url(text) {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw Error('分享链接格式无效')
  const padded = text.replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(padded + (padded.length % 4 ? '='.repeat(4 - (padded.length % 4)) : ''))
  const bytes = new Uint8Array(raw.length)
  for (let index = 0; index < raw.length; index++) bytes[index] = raw.charCodeAt(index)
  return bytes
}
