import { scriptMetadata, type ScriptMetadata } from '../native/script-model.js'
import {
  packageKeyOf,
  parseCachedPluginPackage,
  readPluginPackageRecord,
} from '../native/plugin-package-store.js'
import { readScriptDraft } from './script-draft-store'

/** 每个扩展最多同时运行的后台组件数量（共享一个 offscreen 文档）。 */
export const MAX_BACKGROUND_RUNTIMES = 4
/** 后台消息单条上限与脚本 SDK 保持一致。 */
export const BACKGROUND_MESSAGE_LIMIT = 256 * 1024
/** 后台设置（当前仅用户开启的自动启动开关）存储键。 */
export const BACKGROUND_SETTINGS_KEY = 'backgroundRuntimeSettings'
/** 后台宿主（offscreen 文档）与 Service Worker 之间的长连接名。 */
export const BACKGROUND_HOST_PORT = 'xtab-background-host'
/** 组件界面连到 Service Worker 的端口名前缀。 */
export const BACKGROUND_CLIENT_PREFIX = 'xtab-background-client:'
/** Service Worker 唤醒已存在 offscreen 文档重连端口的消息类型。 */
export const BACKGROUND_WAKE_MESSAGE = 'backgroundRuntimeWake'
/** 隐藏后台宿主文档路径（必须与 manifest 扩展页面一致）。 */
export const BACKGROUND_OFFSCREEN_PATH = 'offscreen.html'

export type BackgroundStateName = 'starting' | 'running' | 'stopped'

export interface BackgroundItemConfig {
  scriptEnabled?: boolean
  pluginId?: string
  scriptUid?: string
  scriptShared?: boolean
  localDraft?: boolean
  pluginVersion?: string
  pluginPackage?: boolean
  pluginOpenSource?: boolean
  builtinTemplate?: string
  scriptStorageId?: string
}

/** 组件桌面实例的配置快照，供后台宿主解析源码与初始化。 */
export interface BackgroundDescriptor {
  itemId: string
  storageComponent: string
  name: string
  digest: string
  source: string
  packageKey: string
  config: BackgroundItemConfig
}

export interface BackgroundStateEntry {
  itemId: string
  state: BackgroundStateName
  startedAt: number
  error: string
  digest: string
}

export interface BackgroundRuntimeListItem {
  itemId: string
  name: string
  state: BackgroundStateName
  startedAt: number
  error: string
  declaredAutoStart: boolean
  autoStartEnabled: boolean
  scriptEnabled: boolean
}

export interface BackgroundRuntimeListResult {
  supported: boolean
  limit: number
  items: BackgroundRuntimeListItem[]
}

export interface BackgroundSettings {
  [itemId: string]: { autoStart?: boolean }
}

export interface ResolvedBackgroundSource {
  source: string
  metadata: ScriptMetadata
  packageKey: string
}

export const BACKGROUND_RUNTIME_MESSAGE = 'backgroundRuntime'

/** 三段版本号比较：缺少规范版本号时返回 null，避免异常值被当成更高版本。 */
function parseVersion(value: string): number[] | null {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(value || '')
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
}

/** 仅当候选版本严格低于当前版本时返回 true；缺少版本时沿用回源口径允许接管。 */
export function olderScriptVersion(candidate: string, current: string): boolean {
  const left = parseVersion(candidate)
  const right = parseVersion(current)
  if (!left || !right) return false
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] < right[index]
  }
  return false
}

/** 读取本机缓存的运行包源码与版本；缺失或解析失败时返回 null。 */
export async function readCachedPackageSource(key: string): Promise<{ source: string; version: string } | null> {
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(key)) return null
  try {
    const record = await readPluginPackageRecord(key)
    if (!record?.blob) return null
    const parsed = (await parseCachedPluginPackage(key, record)) as
      | { source?: unknown; manifest?: { version?: unknown } }
      | null
    if (!parsed || typeof parsed.source !== 'string' || !parsed.source) return null
    const manifestVersion =
      parsed.manifest && typeof parsed.manifest.version === 'string' ? parsed.manifest.version.trim() : ''
    const recordVersion =
      typeof (record as { publishedVersion?: unknown }).publishedVersion === 'string'
        ? ((record as { publishedVersion?: string }).publishedVersion as string)
        : ''
    return { source: parsed.source, version: recordVersion || manifestVersion || record.version || '' }
  } catch {
    return null
  }
}

/**
 * 与桌面卡片保持同一口径选择后台入口源码：
 * 云端组件只读本机缓存运行包，源码不进入桌面配置；本机组件从草稿库读取源码。
 */
export async function pickBackgroundSource(config: BackgroundItemConfig): Promise<ResolvedBackgroundSource | null> {
  const packageKey = packageKeyOf(config as Record<string, unknown>) || ''
  const pluginId = typeof config.pluginId === 'string' ? config.pluginId.trim() : ''
  const local = config.localDraft === true || config.scriptShared === true || !pluginId || pluginId.startsWith('local-')
  let chosen = ''
  let metadata: ScriptMetadata | null = null
  if (local) {
    const draftId = typeof config.scriptUid === 'string' && config.scriptUid ? config.scriptUid : packageKey
    if (draftId) {
      const draft = await readScriptDraft(draftId).catch(() => null)
      if (draft?.source) {
        try {
          metadata = scriptMetadata(draft.source)
          chosen = draft.source
        } catch {
          metadata = null
        }
      }
    }
  } else if (packageKey) {
    const runtime = await readCachedPackageSource(packageKey)
    if (runtime?.source) {
      try {
        metadata = scriptMetadata(runtime.source)
        chosen = runtime.source
      } catch {
        metadata = null
      }
    }
  }
  if (!metadata) return null
  return { source: chosen, metadata, packageKey }
}

/** 计算影响后台重启的源码摘要：源码、组件包版本或插件身份变化都需要重启后台。 */
export function computeBackgroundDigest(source: string, config: BackgroundItemConfig): string {
  const text = [
    source,
    config.pluginId || '',
    config.scriptUid || '',
    config.pluginVersion || '',
    config.pluginPackage === true ? '1' : '0',
    config.builtinTemplate || '',
  ].join('\0')
  let hash = 2166136261 >>> 0
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619) >>> 0
  }
  return hash.toString(16).padStart(8, '0') + ':' + text.length.toString(16)
}

/** 校验后台调用来源是当前扩展自己的页面（含 offscreen 文档），拒绝内容脚本与网页。 */
export function isExtensionPageSender(
  sender: { id?: string; url?: string },
  runtimeId: string,
  extensionOrigin: string,
): boolean {
  return sender?.id === runtimeId && typeof sender.url === 'string' && sender.url.startsWith(extensionOrigin)
}
