import { CLIENT_HEADER, VERSION_HEADER, clientChannel, clientVersion } from './client-channel'
export interface Profile {
  userId: string
  nickname?: string
  phone?: string
  email?: string
  role?: string
  avatar?: string | null
}
export interface Session {
  token: string
  profile: Profile
}
const ORIGIN = 'https://api.ycwlsoft.com'
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message)
  }
}
/** 只接受规范业务路径，拒绝绝对 URL、路径穿越、转义字符及控制字符。 */
function businessPath(path: string): void {
  if (!/^\/(?:app|xtab)\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(path)) throw new ApiError('接口路径无效', 400)
}
/** 只有 xTab 自有接口携带客户端版本；/app/** 等其他业务接口不增加请求头。 */
function clientHeaders(path: string): Record<string, string> {
  const headers: Record<string, string> = { [CLIENT_HEADER]: clientChannel() }
  if (path.startsWith('/xtab/')) headers[VERSION_HEADER] = clientVersion()
  return headers
}
/** 只向固定自有后端请求；超时或业务失败均不可当作同步成功。 */
export async function api<T>(
  path: string,
  token?: string,
  body?: unknown,
  query?: Record<string, string>,
  options?: { keepalive?: boolean; headers?: Record<string, string>; timeout?: number },
): Promise<T> {
  businessPath(path)
  const payload = body === undefined ? undefined : JSON.stringify(body)
  const response = await fetch(ORIGIN + path + (query ? '?' + new URLSearchParams(query).toString() : ''), {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...clientHeaders(path),
      ...(options?.headers || {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: payload,
    keepalive: !!options?.keepalive && (!payload || new TextEncoder().encode(payload).length < 60000),
    signal: AbortSignal.timeout(options?.timeout ?? 15000),
    credentials: 'omit',
    redirect: 'error',
  })
  const result = await response.json().catch(() => ({ message: '服务暂不可用' }))
  if (!response.ok || result.code !== 200) throw new ApiError(result.message || '请求失败', response.ok ? result.code : response.status)
  return result.data as T
}
/** 公开资源只检查状态码，不携带身份、不下载响应正文，也不复用浏览器 HTTP 缓存。 */
export async function apiHead(path: string, query: Record<string, string>): Promise<number> {
  businessPath(path)
  const response = await fetch(ORIGIN + path + '?' + new URLSearchParams(query).toString(), {
    method: 'HEAD',
    headers: clientHeaders(path),
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  })
  return response.status
}
/** 下载插件运行包等二进制内容；业务错误仍按 JSON 解析并抛出。 */
export async function apiBinary(
  path: string,
  token?: string,
  query?: Record<string, string>,
  options?: { timeout?: number },
): Promise<{ buffer: ArrayBuffer; type: string }> {
  businessPath(path)
  const response = await fetch(ORIGIN + path + (query ? '?' + new URLSearchParams(query).toString() : ''), {
    method: 'GET',
    headers: {
      ...clientHeaders(path),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    signal: AbortSignal.timeout(options?.timeout ?? 60000),
    credentials: 'omit',
    redirect: 'error',
  })
  const type = response.headers.get('content-type') || ''
  if (!response.ok) {
    const result = await response.json().catch(() => ({ message: '服务暂不可用' }))
    throw new ApiError(result.message || '请求失败', response.status)
  }
  return { buffer: await response.arrayBuffer(), type }
}
/** 上传插件包等多部件表单；Content-Type 由浏览器生成 boundary。 */
export async function apiForm<T>(path: string, token: string, form: FormData, options?: { timeout?: number }): Promise<T> {
  businessPath(path)
  const response = await fetch(ORIGIN + path, {
    method: 'POST',
    headers: {
      ...clientHeaders(path),
      Authorization: `Bearer ${token}`,
    },
    body: form,
    signal: AbortSignal.timeout(options?.timeout ?? 60000),
    credentials: 'omit',
    redirect: 'error',
  })
  const result = await response.json().catch(() => ({ message: '服务暂不可用' }))
  if (!response.ok || result.code !== 200) throw new ApiError(result.message || '请求失败', response.ok ? result.code : response.status)
  return result.data as T
}
/** 使用与服务端一致的 SPKI 公钥及 OAEP SHA-256 加密字段。 */
export async function encryptFields(fields: Record<string, string>): Promise<Record<string, string>> {
  const { publicKey } = await api<{ publicKey: string }>('/app/auth/initialize', undefined, {})
  const binary = atob(publicKey.replace(/-----[^-]+-----|\s/g, ''))
  const key = await crypto.subtle.importKey(
    'spki',
    Uint8Array.from(binary, (c) => c.charCodeAt(0)),
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    ['encrypt'],
  )
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(fields)) {
    const bytes = await crypto.subtle.encrypt('RSA-OAEP', key, new TextEncoder().encode(value))
    out[name] = btoa(String.fromCharCode(...new Uint8Array(bytes)))
  }
  return out
}
/** 与后端邮箱规则保持一致：去空格转小写，限制长度与基本格式。 */
export function validateEmail(account: string): string {
  const email = account.trim().toLowerCase()
  if (email.length > 100 || !/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(email)) throw Error('请输入正确的邮箱地址')
  return email
}
/** 与后端普通用户手机号规则保持一致，拒绝无效输入后再发请求。 */
export function validatePhone(account: string): string {
  const phone = account.trim()
  if (!/^1[3-9]\d{9}$/.test(phone)) throw Error('请输入正确的 11 位手机号')
  return phone
}
/** 密码登录接受邮箱、手机号或管理员用户名（字母数字下划线等）；邮箱登录只接受邮箱。 */
export function validateAccount(mode: 'password' | 'email', account: string): string {
  const value = account.trim()
  if (mode === 'email' || value.includes('@')) return validateEmail(value)
  if (/^1[3-9]\d{9}$/.test(value)) return validatePhone(value)
  if (/^[A-Za-z0-9_.-]{3,32}$/.test(value)) return value
  throw Error('请输入正确的邮箱或手机号')
}
/** 密码不裁剪空格，邮箱验证码只接受六位数字；服务端仍执行最终认证及限流。 */
export function validateLogin(mode: 'password' | 'email', account: string, secret: string): void {
  validateAccount(mode, account)
  if (mode === 'email' && !/^\d{6}$/.test(secret.trim())) throw Error('请输入 6 位邮箱验证码')
  if (mode === 'password' && (!secret || secret.length > 100)) throw Error('请输入密码，最多 100 个字符')
}
/** 邮箱注册校验：验证码 6 位数字、昵称 2-20 字、密码 6-64 位。 */
export function validateRegister(account: string, secret: string, nickname: string, password: string): void {
  validateEmail(account)
  if (!/^\d{6}$/.test(secret.trim())) throw Error('请输入 6 位邮箱验证码')
  const name = nickname.trim()
  if (name.length < 2 || name.length > 20) throw Error('请输入 2-20 个字符的昵称')
  if (password.length < 6 || password.length > 64) throw Error('请输入 6-64 位密码')
}
/** 发码走 xTab 专用邮箱入口，邮箱仅以 RSA 密文发送。 */
export async function sendEmailCode(account: string): Promise<void> {
  await api('/xtab/auth/email/send', undefined, await encryptFields({ email: validateEmail(account) }))
}
/** 校验登录/注册响应并只保留白名单资料字段，异常响应不进入本地会话。 */
function sessionOf(raw: (Profile & { token: string }) | null | undefined): Session {
  if (
    !raw ||
    typeof raw.token !== 'string' ||
    !raw.token.trim() ||
    !['string', 'number'].includes(typeof raw.userId) ||
    !String(raw.userId).trim()
  )
    throw Error('登录响应缺少会话信息')
  return {
    token: raw.token,
    profile: {
      userId: String(raw.userId),
      nickname: raw.nickname,
      phone: raw.phone,
      email: raw.email,
      role: raw.role,
      avatar: avatarOf(raw.avatar),
    },
  }
}
/** 密码与邮箱验证码登录都走 xTab 专用入口，响应中的用户标识为 UUID。 */
export async function login(mode: 'password' | 'email', account: string, secret: string): Promise<Session> {
  validateLogin(mode, account, secret)
  const name = validateAccount(mode, account),
    fields: Record<string, string> = mode === 'password' ? { username: name, password: secret } : { email: name, emailCode: secret.trim() }
  const payload = await encryptFields(fields)
  const raw = await api<Profile & { token: string }>(
    mode === 'password' ? '/xtab/auth/password-login' : '/xtab/auth/email/login',
    undefined,
    payload,
  )
  return sessionOf(raw)
}
/** 邮箱注册成功后服务端直接签发会话，前端与登录使用同一会话校验。 */
export async function registerEmail(account: string, secret: string, nickname: string, password: string): Promise<Session> {
  validateRegister(account, secret, nickname, password)
  const payload = await encryptFields({
    email: validateEmail(account),
    emailCode: secret.trim(),
    nickname: nickname.trim(),
    password,
  })
  const raw = await api<Profile & { token: string }>('/xtab/auth/email/register', undefined, payload)
  return sessionOf(raw)
}
/** 头像只接受预设标识或图片数据 URL，并限制长度，异常响应不进入本地会话。 */
export function avatarOf(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text || text.length > 200000) return null
  return /^preset:[1-8]$/.test(text) || /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(text) ? text : null
}
