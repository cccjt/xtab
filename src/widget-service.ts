import { api, type Session } from './auth'
import { readStore } from './storage'
import { isNativeMonitorPath, nativeMonitorService } from './native-monitor-service'
import { nativeWidgetService } from './native-widget-service'
import { wallpaperService } from './wallpaper-service'

// 脚本只开放网络代理与云端存储；固定业务服务名单已移除，原生组件仍走内部路由。
const services = new Set(['native', 'wallpaper', 'fetch', 'cloud'])
export interface WidgetRequest {
  type: 'widgetService'
  key: string
  service: string
  params?: Record<string, unknown>
}
const FETCH_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'])
const FETCH_HEADERS = new Set(['accept', 'content-type', 'accept-language'])
const CLOUD_ACTIONS = new Set(['get', 'set', 'remove', 'keys'])
const COMPONENT = /^[A-Za-z0-9_-]{1,64}$/
const text = (value: unknown) => (typeof value === 'string' ? value : '')

/** 云端能力必须使用当前登录会话，切换账号后旧页面立即失效。 */
async function userSession(key: string, feature: string): Promise<Session> {
  const session = await readStore<Session | null>('session')
  if (!session) throw Error('请先登录账号后再使用' + feature)
  if (key !== 'user:' + session.profile.userId) throw Error('账号已切换，请重新打开组件')
  return session
}

/** 脚本网络请求只接受 HTTPS 地址、有限方法和文本请求头，服务端仍会再次校验。 */
function fetchParams(params: Record<string, unknown>) {
  const raw = text(params.url).trim()
  if (!raw || raw.length > 2000 || /[\u0000-\u0020\u007f]/.test(raw)) throw Error('请求地址无效')
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw Error('请求地址无效')
  }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) throw Error('GM_fetch 只支持 HTTPS 地址')
  const method = (text(params.method) || 'GET').toUpperCase()
  if (!FETCH_METHODS.has(method)) throw Error('不支持此请求方法')
  const rawHeaders = params.headers ?? {}
  if (!rawHeaders || typeof rawHeaders !== 'object' || Array.isArray(rawHeaders)) throw Error('请求头无效')
  const headers: Record<string, string> = {}
  for (const [name, value] of Object.entries(rawHeaders)) {
    const header = name.toLowerCase()
    if (!FETCH_HEADERS.has(header) || typeof value !== 'string' || value.length > 500 || /[\r\n]/.test(value))
      throw Error('不支持此请求头')
    headers[header] = value
  }
  const body = params.body
  if (body !== undefined && (typeof body !== 'string' || body.length > 262144)) throw Error('请求正文无效')
  if (body !== undefined && (method === 'GET' || method === 'HEAD')) throw Error(method + ' 请求不能包含正文')
  return { url: url.href, method, headers, body }
}

/** 云存储只接受当前组件标识和四种动作，组件标识由宿主补充而非脚本指定。 */
function cloudParams(params: Record<string, unknown>) {
  const component = text(params.component)
  if (!COMPONENT.test(component)) throw Error('组件标识无效')
  const action = text(params.action)
  if (!CLOUD_ACTIONS.has(action)) throw Error('不支持此云存储操作')
  const key = text(params.key)
  if (
    action !== 'keys' &&
    (!key || key.length > 128 || /[\u0000-\u001f\u007f]/.test(key) || /^(?:__proto__|prototype|constructor)$/i.test(key))
  )
    throw Error('云存储键无效')
  return { component, action, key, hasValue: Object.hasOwn(params, 'value'), value: params.value }
}

/** 只开放已核实的只读业务与脚本云端能力，不接受任意接口路径。 */
export async function widgetService(message: WidgetRequest): Promise<unknown> {
  if (!message || !services.has(message.service)) throw Error('不支持此组件服务')
  if (message.service === 'wallpaper') return wallpaperService(message.params)
  if (message.service === 'native') {
    if (isNativeMonitorPath(message.params?.path)) return nativeMonitorService(message.params?.path, message.key)
    return nativeWidgetService(message.params?.path)
  }
  if (message.service === 'fetch') {
    const session = await userSession(message.key, 'GM_fetch')
    return api('/xtab/script-fetch', session.token, fetchParams(message.params ?? {}), undefined, { timeout: 30000 })
  }
  const session = await userSession(message.key, '云端存储')
  const query = cloudParams(message.params ?? {})
  if (query.action === 'get')
    return api(
      '/xtab/script-storage/item',
      session.token,
      undefined,
      { component: query.component, key: query.key },
      { timeout: 60000 },
    )
  if (query.action === 'keys')
    return api('/xtab/script-storage/keys', session.token, undefined, { component: query.component }, { timeout: 30000 })
  if (query.action === 'remove')
    return api(
      '/xtab/script-storage/delete',
      session.token,
      { component: query.component, key: query.key },
      undefined,
      { timeout: 30000 },
    )
  if (!query.hasValue) throw Error('云存储值无效')
  return api(
    '/xtab/script-storage/item',
    session.token,
    { component: query.component, key: query.key, value: query.value },
    undefined,
    { timeout: 120000 },
  )
}
