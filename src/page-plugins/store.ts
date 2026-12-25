import { readPageRules, validatePageRules, type PageRunAt } from './match'
import { readStore, withStoreLock, writeStore } from '../storage'
import { comparePluginVersions } from '../cloud-plugin-updates'
import { COMPONENT_PACKAGE_MAX_BYTES, utf8ByteLength } from '../component-package-limit'

/** 网页插件记录：只保存源码与用户状态，匹配范围每次读取时重新解析。 */
export interface PagePlugin {
  id: string
  name: string
  version: string
  source: string
  matches: string[]
  excludes: string[]
  runAt: PageRunAt
  enabled: boolean
  siteDisabled: string[]
  installedAt: number
  updatedAt: number
  /** 桌面派生记录离开当前桌面后仅休眠，保留用户选择；主动移除另记墓碑。 */
  desktopActive?: boolean
  removed?: boolean
  /** 用户明确重新添加的实例；落盘前保留移除状态，成功落盘后再恢复。 */
  restoreInstance?: string
}

export interface PagePluginInput {
  id: string
  name: string
  version: string
  source: string
}

/** 浮动球的用户外观设置；所有字段有固定范围，非法值回落到默认。 */
export interface BallSettings {
  side: 'left' | 'right'
  offsetY: number
  size: number
  opacity: number
  expand: 'hover' | 'click'
  theme: 'auto' | 'light' | 'dark'
  accent: string
  badge: boolean
}

const PLUGINS_KEY = 'pagePlugins'
const SETTINGS_KEY = 'pagePluginSettings'
const KEY = /^[A-Za-z0-9_-]{1,64}$/
const HOST = /^[a-z\d.-]{1,253}$/
const COLOR = /^#[0-9a-f]{6}$/i
export const MAX_PAGE_PLUGINS = 24
const MAX_SITES = 200

export const DEFAULT_BALL_SETTINGS: BallSettings = {
  side: 'right',
  offsetY: 50,
  size: 48,
  opacity: 0.92,
  expand: 'hover',
  theme: 'auto',
  accent: '#1476e4',
  badge: true,
}

/** 只接受有界文本；超长直接拒绝，不做静默截断。 */
function text(value: unknown, max: number, required = false): string {
  if (typeof value !== 'string') throw Error('网页插件字段无效')
  const result = value.trim()
  if (required && !result) throw Error('网页插件字段不能为空')
  if (result.length > max) throw Error('网页插件字段超过长度限制')
  return result
}

/** 网页插件源码同样按 UTF-8 字节计算组件包大小，不按字符数判断。 */
function pageSource(value: unknown): string {
  if (typeof value !== 'string') throw Error('网页插件字段无效')
  const result = value.trim()
  if (!result) throw Error('网页插件字段不能为空')
  if (utf8ByteLength(result) > COMPONENT_PACKAGE_MAX_BYTES) throw Error('组件包总大小不能超过 20 MB（入口源码与内置资源合计）')
  return result
}

/** 站点名单只保留合法主机名，去重并限制数量。 */
function hosts(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const result: string[] = []
  for (const item of value) {
    const host = typeof item === 'string' ? item.trim().toLowerCase() : ''
    if (!host || !HOST.test(host) || result.includes(host)) continue
    result.push(host)
    if (result.length >= MAX_SITES) break
  }
  return result
}

/** 单条记录统一校验；源码已不再声明 @match 时按普通组件处理，不再注入网页。 */
function normalize(value: unknown): PagePlugin | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  try {
    const id = text(row.id, 64, true)
    if (!KEY.test(id)) return null
    const source = pageSource(row.source)
    const rules = readPageRules(source)
    if (!rules.extensionOnly) return null
    return {
      id,
      name: text(row.name, 60, true),
      version: text(row.version, 20) || '1.0.0',
      source,
      matches: rules.matches,
      excludes: rules.excludes,
      runAt: rules.runAt,
      enabled: row.enabled !== false,
      siteDisabled: hosts(row.siteDisabled),
      installedAt: Number.isFinite(Number(row.installedAt)) ? Number(row.installedAt) : Date.now(),
      updatedAt: Number.isFinite(Number(row.updatedAt)) ? Number(row.updatedAt) : 0,
      ...(typeof row.desktopActive === 'boolean' ? { desktopActive: row.desktopActive } : {}),
      ...(row.removed === true ? { removed: true } : {}),
      ...(typeof row.restoreInstance === 'string' ? { restoreInstance: row.restoreInstance } : {}),
    }
  } catch {
    return null
  }
}

/** 持久层只保存必要字段，匹配范围不落盘，避免源码变化后残留旧范围。 */
function persisted(item: PagePlugin) {
  return {
    id: item.id,
    name: item.name,
    version: item.version,
    source: item.source,
    enabled: item.enabled,
    siteDisabled: item.siteDisabled,
    installedAt: item.installedAt,
    updatedAt: item.updatedAt,
    ...(typeof item.desktopActive === 'boolean' ? { desktopActive: item.desktopActive } : {}),
    ...(item.removed ? { removed: true } : {}),
    ...(item.restoreInstance ? { restoreInstance: item.restoreInstance } : {}),
  }
}

async function write(list: PagePlugin[]): Promise<void> {
  await writeStore(PLUGINS_KEY, list.map(persisted))
}

/** 读取全部网页插件；单条损坏不会影响其它已安装插件。 */
export async function readPagePlugins(includeInactive = false): Promise<PagePlugin[]> {
  const raw = await readStore<unknown>(PLUGINS_KEY)
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const list: PagePlugin[] = []
  for (const row of raw) {
    const item = normalize(row)
    if (!item || seen.has(item.id)) continue
    seen.add(item.id)
    if (!includeInactive && (item.desktopActive === false || item.removed)) continue
    list.push(item)
    if (!includeInactive && list.length >= MAX_PAGE_PLUGINS) break
  }
  return list
}

/** 统一从已保存桌面补齐网页运行记录；等待期间配置变化则整轮丢弃，不覆盖用户状态。 */
export async function reconcileDesktopPagePlugins(
  inputs: Array<PagePluginInput & { active: boolean; instanceIds: string[] }>,
  installedIds: string[],
  current: () => Promise<boolean>,
  failed: (id: string, name: string, message: string) => void,
): Promise<boolean> {
  return withStoreLock(async () => {
    if (!(await current())) return false
    const previous = await readPagePlugins(true)
    const next = previous.map((item) => ({ ...item }))
    const installed = new Set(installedIds)
    for (const item of next) if (typeof item.desktopActive === 'boolean' && !installed.has(item.id)) item.desktopActive = false
    for (const input of inputs) {
      try {
        const existing = next.find((item) => item.id === input.id)
        if (existing?.removed && existing.restoreInstance && input.instanceIds.includes(existing.restoreInstance)) {
          delete existing.removed
          delete existing.restoreInstance
        }
        const derived = !existing || typeof existing.desktopActive === 'boolean'
        // 旧快照只影响当前桌面是否启用，不能回滚已经准备的新版本。
        if (existing && comparePluginVersions(existing.version, input.version) > 0) {
          if (derived) existing.desktopActive = input.active
          continue
        }
        const rules = validatePageRules(input.source)
        if (!rules.extensionOnly) {
          if (existing && derived) existing.desktopActive = false
          continue
        }
        if (!existing && next.filter((item) => item.desktopActive !== false && !item.removed).length >= MAX_PAGE_PLUGINS)
          throw Error(`网页组件最多 ${MAX_PAGE_PLUGINS} 个，尚未准备的组件请先停用后重试`)
        const now = Date.now()
        const value = normalize({
          ...existing,
          id: input.id,
          name: input.name,
          source: input.source,
          version: input.version,
          ...(derived ? { desktopActive: input.active } : {}),
          installedAt: existing?.installedAt ?? now,
          updatedAt: existing?.updatedAt ?? now,
        })
        if (!value) throw Error(`「${input.name}」网页脚本格式无效`)
        if (existing) Object.assign(existing, value)
        else next.push(value)
      } catch (error) {
        failed(input.id, input.name, error instanceof Error ? error.message : '网页组件准备失败')
      }
    }
    if (!(await current())) return false
    if (JSON.stringify(next.map(persisted)) !== JSON.stringify(previous.map(persisted))) await write(next)
    return true
  })
}

/** 安装或更新：源码变化时重新计算匹配范围，保留用户的启停与站点停用状态。 */
export async function installPagePlugin(input: PagePluginInput): Promise<PagePlugin> {
  const id = text(input.id, 64, true)
  if (!KEY.test(id)) throw Error('插件标识无效')
  const name = text(input.name, 60, true)
  const version = text(input.version, 20) || '1.0.0'
  const source = pageSource(input.source)
  const rules = readPageRules(source)
  if (!rules.extensionOnly) throw Error('插件没有有效的 @match，不能作为网页插件安装')
  return withStoreLock(async () => {
    const list = await readPagePlugins(true)
    const existing = list.find((item) => item.id === id)
    if (!existing && list.filter((item) => item.desktopActive !== false && !item.removed).length >= MAX_PAGE_PLUGINS)
      throw Error(`网页插件最多 ${MAX_PAGE_PLUGINS} 个，请先移除不用的插件`)
    const now = Date.now()
    const next: PagePlugin = {
      id,
      name,
      version,
      source,
      matches: rules.matches,
      excludes: rules.excludes,
      runAt: rules.runAt,
      enabled: existing?.enabled ?? true,
      siteDisabled: existing?.siteDisabled ?? [],
      installedAt: existing?.installedAt ?? now,
      updatedAt: now,
      ...(typeof existing?.desktopActive === 'boolean' ? { desktopActive: existing.desktopActive } : {}),
    }
    await write(existing ? list.map((item) => (item.id === id ? next : item)) : [...list, next])
    return next
  })
}

export async function uninstallPagePlugin(id: string): Promise<boolean> {
  if (!KEY.test(id)) return false
  return withStoreLock(async () => {
    const list = await readPagePlugins(true)
    const item = list.find((row) => row.id === id && (!row.removed || row.restoreInstance))
    if (!item) return false
    // 桌面仍保留时记住主动移除，自动准备不得重新启用；不删除配置及业务数据。
    const next =
      typeof item.desktopActive === 'boolean'
        ? list.map((row) =>
            row.id === id ? { ...row, removed: true, restoreInstance: undefined, updatedAt: Math.max(Date.now(), row.updatedAt + 1) } : row,
          )
        : list.filter((row) => row.id !== id)
    await write(next)
    return true
  })
}

/** 持久保存显式重加意图；后台重启或慢速保存不丢失，准备时确认新实例落盘才恢复。 */
export async function restoreDesktopPagePlugin(id: string, instanceId: string): Promise<void> {
  if (!KEY.test(id)) throw Error('插件标识无效')
  if (!KEY.test(instanceId)) throw Error('新增组件实例标识无效')
  await withStoreLock(async () => {
    const list = await readPagePlugins(true)
    const item = list.find((row) => row.id === id && row.removed)
    if (!item) return
    item.restoreInstance = instanceId
    await write(list)
  })
}

export async function setPagePluginEnabled(id: string, enabled: boolean): Promise<PagePlugin | null> {
  if (!KEY.test(id)) throw Error('插件标识无效')
  return withStoreLock(async () => {
    const list = await readPagePlugins(true)
    const item = list.find((row) => row.id === id)
    if (!item) return null
    const next: PagePlugin = { ...item, enabled: enabled === true, updatedAt: Date.now() }
    await write(list.map((row) => (row.id === id ? next : row)))
    return next
  })
}

/** 按域名停用只影响匹配到的主机，其它站点继续运行。 */
export async function setSiteDisabled(id: string, host: string, disabled: boolean): Promise<PagePlugin | null> {
  if (!KEY.test(id)) throw Error('插件标识无效')
  const target = host.trim().toLowerCase()
  if (!HOST.test(target)) throw Error('网站域名无效')
  return withStoreLock(async () => {
    const list = await readPagePlugins(true)
    const item = list.find((row) => row.id === id)
    if (!item) return null
    const sites = disabled
      ? item.siteDisabled.includes(target)
        ? item.siteDisabled
        : [...item.siteDisabled, target].slice(0, MAX_SITES)
      : item.siteDisabled.filter((name) => name !== target)
    const next: PagePlugin = { ...item, siteDisabled: sites, updatedAt: Date.now() }
    await write(list.map((row) => (row.id === id ? next : row)))
    return next
  })
}

/** 当前主机是否被用户单独停用。 */
export function siteDisabled(item: PagePlugin, host: string): boolean {
  return item.siteDisabled.includes(host.toLowerCase())
}

/** 恢复全部站点：管理页一键清空该插件的站点停用名单。 */
export async function clearSiteDisabled(id: string): Promise<PagePlugin | null> {
  if (!KEY.test(id)) throw Error('插件标识无效')
  return withStoreLock(async () => {
    const list = await readPagePlugins(true)
    const item = list.find((row) => row.id === id)
    if (!item) return null
    const next: PagePlugin = { ...item, siteDisabled: [], updatedAt: Date.now() }
    await write(list.map((row) => (row.id === id ? next : row)))
    return next
  })
}

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, number))
}

/** 设置项统一收敛到可用范围，避免异常值把球放到屏幕外或完全透明。 */
export function normalizeSettings(value: unknown): BallSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...DEFAULT_BALL_SETTINGS }
  const row = value as Record<string, unknown>
  return {
    side: row.side === 'left' ? 'left' : 'right',
    offsetY: Math.round(clamp(row.offsetY, 0, 100, DEFAULT_BALL_SETTINGS.offsetY)),
    size: Math.round(clamp(row.size, 32, 56, DEFAULT_BALL_SETTINGS.size)),
    opacity: Math.round(clamp(row.opacity, 0.4, 1, DEFAULT_BALL_SETTINGS.opacity) * 100) / 100,
    expand: row.expand === 'click' ? 'click' : 'hover',
    theme: row.theme === 'light' || row.theme === 'dark' ? row.theme : 'auto',
    accent: typeof row.accent === 'string' && COLOR.test(row.accent) ? row.accent.toLowerCase() : DEFAULT_BALL_SETTINGS.accent,
    badge: row.badge !== false,
  }
}

export async function readBallSettings(): Promise<BallSettings> {
  return normalizeSettings(await readStore<unknown>(SETTINGS_KEY))
}

export async function saveBallSettings(patch: Partial<BallSettings>): Promise<BallSettings> {
  return withStoreLock(async () => {
    const next = normalizeSettings({ ...(await readBallSettings()), ...patch })
    await writeStore(SETTINGS_KEY, next)
    return next
  })
}
