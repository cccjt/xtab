import { api, avatarOf, type Profile } from './auth'
import type { Remote } from './sync'
import { readStore, writeStore, removeStore } from './storage'
import { setDefaultDesktop, validateDesktop, type Desktop } from './native-model'
import { normalizeInitComponents, type ComponentManifestEntry } from './media-manifest'
import { normalizeConfigLocation, type ConfigLocation } from './config-location'
import { normalizeMessageInbox, type MessageInbox } from './message-center'

export type ConfigAuth = { status: 'guest' | 'expired' } | { status: 'authenticated'; profile: Profile }

/** 首次启动配置：默认桌面与公开运行资料。 */
export interface RuntimeConfig {
  version: string
  desktop?: Desktop
  mediaVersion?: string
  location?: ConfigLocation
  components?: ComponentManifestEntry[]
  /** 仅本次响应使用，不进入公共配置缓存。 */
  auth?: ConfigAuth
  /** 当前账号配置仅供本次响应消费，不进入公共默认缓存。 */
  userDesktop?: Remote
  /** 本次响应需要弹出的未读消息，只随请求返回，不写入本地配置缓存。 */
  message?: MessageInbox
  /** 账号云桌面快照无法解析时的说明；本次响应不携带 userDesktop，登录继续但暂停自动上传。 */
  userDesktopError?: string
}
export interface InitConfig extends RuntimeConfig {
  desktop: Desktop
}

export const INIT_CONFIG_KEY = 'initConfig'
const RUNTIME_CONFIG_KEY = 'runtimeConfig'

/** 登录状态只接受服务端明确结果；缺失/异常不能被当作退出。 */
function normalizeConfigAuth(value: unknown): ConfigAuth | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const row = value as Record<string, any>
  if (row.status === 'guest' || row.status === 'expired') return { status: row.status }
  if (row.status !== 'authenticated' || !row.profile || typeof row.profile !== 'object') return undefined
  const source = row.profile
  if (!['string', 'number'].includes(typeof source.userId) || !String(source.userId).trim()) return undefined
  const profile: Profile = { userId: String(source.userId), avatar: avatarOf(source.avatar) }
  for (const name of ['nickname', 'phone', 'role'] as const)
    if (typeof source[name] === 'string') profile[name] = source[name].slice(0, 200)
  return { status: 'authenticated', profile }
}

/** 只接受有界文本，防止异常响应进入本地缓存或页面。 */
function text(value: unknown, max: number, empty = false): string {
  if (typeof value !== 'string' || (!empty && !value.trim()) || value.length > max) throw Error('初始化配置文字字段无效')
  return value
}

/** 校验服务端响应或本地缓存，任何异常都视为未初始化，不使用半份配置。 */
export function normalizeRuntimeConfig(value: unknown): RuntimeConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('初始化配置格式无效')
  const row = value as Record<string, unknown>
  const config: RuntimeConfig = {
    version: text(row.version, 100),
  }
  const components = normalizeInitComponents(row.components)
  if ('location' in row) config.location = normalizeConfigLocation(row.location)
  if (components) config.components = components
  const auth = normalizeConfigAuth(row.auth)
  if (auth) config.auth = auth
  // 消息只用于本次弹窗；损坏时忽略该字段，不能阻断桌面初始化。
  const message = normalizeMessageInbox(row.message)
  if (message) config.message = message
  if (row.userDesktop !== undefined) {
    const remote = row.userDesktop as Remote
    if (
      !remote ||
      !Number.isSafeInteger(remote.revision) ||
      remote.revision < 0 ||
      ![1, 2].includes(remote.schemaVersion) ||
      (remote.revision > 0 && !remote.snapshot) ||
      (remote.revision === 0 && remote.snapshot)
    )
      throw Error('账号配置响应无效')
    config.userDesktop = { ...remote, snapshot: remote.snapshot ? validateDesktop(remote.snapshot) : null }
  }
  // 媒体版本随统一配置下发，不另行请求初始化或壁纸解析接口。
  if (typeof row.mediaVersion === 'string' && /^[a-zA-Z0-9._-]{1,128}$/.test(row.mediaVersion)) config.mediaVersion = row.mediaVersion
  // 云桌面无法解析的说明只用于本次提示与同步暂停，不进入公共默认缓存。
  if (typeof row.userDesktopError === 'string' && row.userDesktopError.trim() && row.userDesktopError.length <= 200)
    config.userDesktopError = row.userDesktopError
  if (new TextEncoder().encode(JSON.stringify(config)).length > 5 * 1024 * 1024) throw Error('初始化配置过大')
  return config
}

/** 默认桌面独立校验；运行资料不能意外成为用户桌面的来源。 */
export function normalizeInitConfig(value: unknown): InitConfig {
  const runtime = normalizeRuntimeConfig(value),
    desktop = validateDesktop((value as Record<string, unknown>).desktop)
  const config: InitConfig = { ...runtime, desktop }
  if (new TextEncoder().encode(JSON.stringify(config)).length > 5 * 1024 * 1024) throw Error('初始化配置过大')
  setDefaultDesktop(desktop)
  return config
}

/** 读取本地缓存；损坏时返回空，让启动流程重新请求服务端。 */
export async function readInitConfig(): Promise<InitConfig | undefined> {
  const value = await readStore<unknown>(INIT_CONFIG_KEY)
  if (value === undefined) return undefined
  try {
    return normalizeInitConfig(value)
  } catch {
    return undefined
  }
}

/** 响应内容不符合当前协议，重复下载同一份数据无法修复，不能当作网络故障重试。 */
export class ConfigValidationError extends Error {
  constructor(cause: unknown) {
    super('初始化配置数据无效：' + (cause instanceof Error ? cause.message : '格式错误'), { cause })
    this.name = 'ConfigValidationError'
  }
}

/** 仅当响应确实带有账号桌面字段时复制一份去掉它，其他失败不能被误当作云桌面问题。 */
function withoutUserDesktop(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const row = value as Record<string, unknown>
  if (!Object.prototype.hasOwnProperty.call(row, 'userDesktop')) return undefined
  const { userDesktop: _userDesktop, ...rest } = row
  return rest
}

/** 云桌面快照无法解析时的统一提示，登录后写入本地状态，云端恢复可读时再清除。 */
export const USER_DESKTOP_BROKEN = '云端桌面数据无法读取，已暂停自动同步，避免覆盖云端内容'

/** 每次打开由宿主异步请求统一配置；将网络失败与响应校验失败明确分开。 */
export async function fetchInitConfig(token?: string): Promise<InitConfig> {
  const response = await (token ? api<unknown>('/xtab/config', token) : api<unknown>('/xtab/config'))
  try {
    return normalizeInitConfig(response)
  } catch (error) {
    // 账号云桌面只是同步内容，快照损坏时不能连登录一起失败：
    // 去掉该字段按公共配置重试一次，并记录原因供页面提示与暂停自动上传。
    const rest = withoutUserDesktop(response)
    if (rest) {
      try {
        return {
          ...normalizeInitConfig(rest),
          userDesktopError: USER_DESKTOP_BROKEN,
        }
      } catch {
        // 公共配置同样无效时仍按原始错误上报。
      }
    }
    throw new ConfigValidationError(error)
  }
}

/** 写入缓存成功后才切换内存默认值，避免缓存失败却表现为已初始化。 */
export async function persistInitConfig(config: InitConfig): Promise<void> {
  // message 属于本次响应的未读快照，落盘会变成过期弹窗，和 auth/userDesktop/userDesktopError 一样只消费不缓存。
  const { auth: _auth, userDesktop: _userDesktop, userDesktopError: _userDesktopError, message: _message, ...shared } = config
  await writeStore(INIT_CONFIG_KEY, shared)
  // 旧独立版本清单不再读取；统一配置落盘后回收，失败不影响已保存配置。
  await removeStore('componentVersionsV1').catch(() => undefined)
  setDefaultDesktop(config.desktop)
}

/** 兼容已有完整初始化缓存；没有默认桌面时只读取独立目录缓存。 */
export async function readRuntimeConfig(): Promise<RuntimeConfig | undefined> {
  const defaults = await readInitConfig()
  if (defaults) return defaults
  const value = await readStore<unknown>(RUNTIME_CONFIG_KEY)
  if (value === undefined) return undefined
  try {
    return normalizeRuntimeConfig(value)
  } catch {
    return undefined
  }
}

/** 所有启动配置统一取 config；调用方按需只采用运行资料。 */
export async function fetchRuntimeConfig(): Promise<RuntimeConfig> {
  return normalizeRuntimeConfig(await api<unknown>('/xtab/config'))
}

/** 缓存只包含白名单运行资料，不接收随响应夹带的桌面数据与未读消息。 */
export async function persistRuntimeConfig(config: RuntimeConfig): Promise<void> {
  const { auth: _auth, userDesktop: _userDesktop, userDesktopError: _userDesktopError, message: _message, ...shared } =
    normalizeRuntimeConfig(config)
  await writeStore(RUNTIME_CONFIG_KEY, shared)
}

let defaultRequest: Promise<InitConfig> | undefined
/** 显式重置才补取默认桌面；合并并发请求，失败后允许重试且不缓存骨架。 */
export function ensureDefaultConfig(): Promise<InitConfig> {
  return (defaultRequest ??= (async () => {
    const cached = await readInitConfig()
    if (cached) return cached
    const config = await fetchInitConfig()
    await persistInitConfig(config)
    return config
  })().finally(() => {
    defaultRequest = undefined
  }))
}
