import { api } from './auth'
import { readStore, writeStore } from './storage'
import { setDefaultDesktop, validateDesktop, type Desktop } from './native-model'

/** 服务端下发的组件目录项，客户端不再内置名称、描述、分类和尺寸。 */
export interface CatalogItem {
  id: string
  component: string
  name: string
  description: string
  category: string
  size: string
  kind: string
}
/** 首次启动配置：默认桌面、组件目录与壁纸快照。 */
export interface RuntimeConfig {
  version: string
  desktop?: Desktop
  catalog: CatalogItem[]
  wallhaven?: Record<string, unknown>
  mediaVersion?: string
  wallpaperVersion?: string
}
export interface InitConfig extends RuntimeConfig {
  desktop: Desktop
}

export const INIT_CONFIG_KEY = 'initConfig'
const RUNTIME_CONFIG_KEY = 'runtimeConfig'
const CATALOG_ID = /^[A-Za-z0-9_-]{1,100}$/
const SIZE = /^\d{1,2}x\d{1,2}$/

/** 只接受有界文本，防止异常响应进入本地缓存或页面。 */
function text(value: unknown, max: number, empty = false): string {
  if (typeof value !== 'string' || (!empty && !value.trim()) || value.length > max) throw Error('初始化配置文字字段无效')
  return value
}

/** 目录仅保留白名单字段，不接受脚本源码或其他可执行内容。 */
function catalogItem(value: unknown): CatalogItem {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('组件目录项无效')
  const row = value as Record<string, unknown>,
    id = text(row.id, 100)
  if (!CATALOG_ID.test(id)) throw Error('组件目录标识无效')
  const size = text(row.size, 20)
  if (!SIZE.test(size)) throw Error('组件目录尺寸无效')
  return {
    id,
    component: typeof row.component === 'string' && row.component ? text(row.component, 100) : id,
    name: text(row.name, 100),
    description: text(row.description, 500, true),
    category: text(row.category, 40, true),
    size,
    kind: typeof row.kind === 'string' && row.kind ? text(row.kind, 100, true) : id,
  }
}

/** 校验服务端响应或本地缓存，任何异常都视为未初始化，不使用半份配置。 */
export function normalizeRuntimeConfig(value: unknown): RuntimeConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('初始化配置格式无效')
  const row = value as Record<string, unknown>
  if (!Array.isArray(row.catalog) || !row.catalog.length || row.catalog.length > 200) throw Error('初始化组件目录无效')
  const catalog = row.catalog.map(catalogItem)
  if (!row.wallhaven || typeof row.wallhaven !== 'object' || Array.isArray(row.wallhaven)) throw Error('初始化壁纸快照无效')
  const config: RuntimeConfig = {
    version: text(row.version, 100),
    catalog,
    wallhaven: structuredClone(row.wallhaven as Record<string, unknown>),
  }
  // 媒体版本随统一配置下发，不另行请求初始化或壁纸解析接口。
  for (const key of ['mediaVersion', 'wallpaperVersion'] as const) {
    if (typeof row[key] === 'string' && /^[a-zA-Z0-9._-]{1,128}$/.test(row[key])) config[key] = row[key]
  }
  if (new TextEncoder().encode(JSON.stringify(config)).length > 5 * 1024 * 1024) throw Error('初始化配置过大')
  return config
}

/** 默认桌面独立校验；目录资料不能意外成为用户桌面的来源。 */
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

/** 只在本地缓存为空时请求固定公开接口，不携带账号令牌。 */
export async function fetchInitConfig(): Promise<InitConfig> {
  return normalizeInitConfig(await api<unknown>('/xtab/config'))
}

/** 写入缓存成功后才切换内存默认值，避免缓存失败却表现为已初始化。 */
export async function persistInitConfig(config: InitConfig): Promise<void> {
  await writeStore(INIT_CONFIG_KEY, config)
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

/** 缓存只包含白名单运行资料，不接收随响应夹带的桌面数据。 */
export async function persistRuntimeConfig(config: RuntimeConfig): Promise<void> {
  await writeStore(RUNTIME_CONFIG_KEY, normalizeRuntimeConfig(config))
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
