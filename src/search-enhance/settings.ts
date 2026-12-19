/** 搜索结果增强设置：随搜索组件的 engines 配置文档保存，内容脚本按 updatedAt 取最新一份。 */
export interface SearchEnhanceSettings {
  /** 最近一次保存时间，用于多个搜索框实例之间选择最新增强配置。 */
  updatedAt: number
  redirect: boolean
  removeAds: boolean
  favicon: boolean
  /** 结果每行显示列数：1 单列（保留原布局），2/3/4 为卡片式多列布局。 */
  columns: SearchEnhanceColumns
  /** 多列布局下结果内容区最小宽度（px）。 */
  contentMinWidth: number
  /** 多列布局下结果内容区最大宽度（px）。 */
  contentMaxWidth: number
  autoPage: boolean
  counter: boolean
  darkMode: boolean
  noUnderline: boolean
  blockEnabled: boolean
  blockHide: boolean
  blockRules: string[]
  customCss: string
}

export const SEARCH_ENHANCE_LIMITS = {
  rules: 200,
  ruleLength: 200,
  cssLength: 20000,
} as const

export const SEARCH_ENHANCE_WIDTH_LIMITS = {
  contentMinWidth: { min: 320, max: 2400, fallback: 960 },
  contentMaxWidth: { min: 480, max: 2400, fallback: 1600 },
} as const

export const SEARCH_ENHANCE_COLUMNS = [1, 2, 3, 4] as const
export type SearchEnhanceColumns = (typeof SEARCH_ENHANCE_COLUMNS)[number]
export const SEARCH_ENHANCE_COLUMN_OPTIONS = [
  { value: 1, label: '单列' },
  { value: 2, label: '双列' },
  { value: 3, label: '三列' },
  { value: 4, label: '四列' },
] as const

export const SEARCH_ENHANCE_FLAGS = [
  'redirect',
  'removeAds',
  'favicon',
  'autoPage',
  'counter',
  'darkMode',
  'noUnderline',
  'blockEnabled',
  'blockHide',
] as const

export type SearchEnhanceFlag = (typeof SEARCH_ENHANCE_FLAGS)[number]

export const DEFAULT_SEARCH_ENHANCE: Readonly<SearchEnhanceSettings> = Object.freeze({
  updatedAt: 0,
  redirect: false,
  removeAds: false,
  favicon: false,
  columns: 1,
  contentMinWidth: 960,
  contentMaxWidth: 1600,
  autoPage: false,
  counter: false,
  darkMode: false,
  noUnderline: false,
  blockEnabled: false,
  blockHide: true,
  blockRules: [],
  customCss: '',
})

function plainRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const proto = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) return {}
  return value as Record<string, unknown>
}

/** 规则行统一去空白并限制单行长度；注释行保留在配置中，由规则匹配忽略。 */
export function normalizeRuleLine(value: unknown): string {
  if (typeof value !== 'string') return ''
  const text = value.replace(/[\r\n]+/g, ' ').trim()
  if (!text) return ''
  return text.slice(0, SEARCH_ENHANCE_LIMITS.ruleLength)
}

export function normalizeBlockRules(value: unknown): string[] {
  const lines = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/\r?\n/) : []
  const rules: string[] = []
  const seen = new Set<string>()
  for (const line of lines) {
    const text = normalizeRuleLine(line)
    if (!text) continue
    const key = text.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    rules.push(text)
    if (rules.length >= SEARCH_ENHANCE_LIMITS.rules) break
  }
  return rules
}

/** 宽松读取：缺失或类型错误的字段回落到默认值，不把非法输入带进页面脚本。 */
export function normalizeSearchEnhance(value: unknown): SearchEnhanceSettings {
  const source = plainRecord(value)
  const updatedAt =
    typeof source.updatedAt === 'number' && Number.isFinite(source.updatedAt) && source.updatedAt >= 0 ? source.updatedAt : 0
  const result: SearchEnhanceSettings = {
    ...DEFAULT_SEARCH_ENHANCE,
    blockRules: [],
    updatedAt,
  }
  for (const key of SEARCH_ENHANCE_FLAGS) {
    if (typeof source[key] === 'boolean') result[key] = source[key]
  }
  // 兼容旧版布尔开关 twoColumn：未提供 columns 时 true 映射为双列。
  if (typeof source.columns === 'number' && SEARCH_ENHANCE_COLUMNS.includes(source.columns as SearchEnhanceColumns))
    result.columns = source.columns as SearchEnhanceColumns
  else if (source.twoColumn === true) result.columns = 2
  const widthValue = (key: keyof typeof SEARCH_ENHANCE_WIDTH_LIMITS): number => {
    const spec = SEARCH_ENHANCE_WIDTH_LIMITS[key]
    const raw = source[key]
    if (typeof raw !== 'number' || !Number.isFinite(raw)) return spec.fallback
    return Math.round(Math.min(spec.max, Math.max(spec.min, raw)))
  }
  result.contentMinWidth = widthValue('contentMinWidth')
  result.contentMaxWidth = Math.max(result.contentMinWidth, widthValue('contentMaxWidth'))
  result.blockRules = normalizeBlockRules(source.blockRules)
  result.customCss = typeof source.customCss === 'string' ? source.customCss.slice(0, SEARCH_ENHANCE_LIMITS.cssLength) : ''
  return result
}

/** 严格校验配置写入：仅允许声明字段，类型与长度超限时拒绝而不是静默截断。 */
export function isValidSearchEnhanceConfig(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) return false
  const source = value as Record<string, unknown>
  const allowed = new Set<string>([
    'updatedAt',
    'blockRules',
    'customCss',
    'columns',
    'contentMinWidth',
    'contentMaxWidth',
    ...SEARCH_ENHANCE_FLAGS,
  ])
  for (const key of Object.keys(source)) if (!allowed.has(key)) return false
  if (
    source.updatedAt !== undefined &&
    !(typeof source.updatedAt === 'number' && Number.isFinite(source.updatedAt) && source.updatedAt >= 0)
  )
    return false
  if (source.columns !== undefined) {
    if (typeof source.columns !== 'number' || !SEARCH_ENHANCE_COLUMNS.includes(source.columns as SearchEnhanceColumns)) return false
  }
  for (const key of SEARCH_ENHANCE_FLAGS) if (source[key] !== undefined && typeof source[key] !== 'boolean') return false
  const widths: Record<string, number> = {}
  for (const key of ['contentMinWidth', 'contentMaxWidth'] as const) {
    if (source[key] === undefined) continue
    const spec = SEARCH_ENHANCE_WIDTH_LIMITS[key]
    if (typeof source[key] !== 'number' || !Number.isFinite(source[key]) || source[key] < spec.min || source[key] > spec.max) return false
    widths[key] = source[key] as number
  }
  if (widths.contentMinWidth !== undefined && widths.contentMaxWidth !== undefined && widths.contentMaxWidth < widths.contentMinWidth)
    return false
  if (source.blockRules !== undefined) {
    if (!Array.isArray(source.blockRules) || source.blockRules.length > SEARCH_ENHANCE_LIMITS.rules) return false
    const seen = new Set<string>()
    for (const rule of source.blockRules) {
      if (typeof rule !== 'string') return false
      const text = rule.trim()
      if (!text || text.length > SEARCH_ENHANCE_LIMITS.ruleLength || /[\r\n]/.test(text)) return false
      const key = text.toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
    }
  }
  if (source.customCss !== undefined && (typeof source.customCss !== 'string' || source.customCss.length > SEARCH_ENHANCE_LIMITS.cssLength))
    return false
  return true
}

/** 任一增强项开启时内容脚本才需要介入页面。 */
export function hasActiveSearchEnhance(settings: SearchEnhanceSettings): boolean {
  return (
    settings.redirect ||
    settings.removeAds ||
    settings.favicon ||
    settings.columns > 1 ||
    settings.autoPage ||
    settings.counter ||
    settings.darkMode ||
    settings.noUnderline ||
    settings.blockEnabled ||
    settings.customCss.trim().length > 0
  )
}

/** 收集桌面中所有官方搜索框实例的脚本存储标识；原生内置组件持久化在组件本地存储。 */
export function searchInstanceIds(snapshot: unknown): string[] {
  const root = plainRecord(snapshot)
  const ids = new Set<string>()
  const visit = (items: unknown): void => {
    if (!Array.isArray(items)) return
    for (const raw of items) {
      const item = plainRecord(raw)
      if (Array.isArray(item.children)) visit(item.children)
      if (item.component !== 'xtabScript') continue
      const config = plainRecord(item.config)
      if (config.scriptUid !== 'xtab-open-search') continue
      const storageId = typeof item.scriptStorageId === 'string' && item.scriptStorageId ? item.scriptStorageId : item.id
      if (typeof storageId === 'string' && storageId) ids.add(storageId)
    }
  }
  for (const group of Array.isArray(root.navConfig) ? root.navConfig : []) visit(plainRecord(group).children)
  return [...ids]
}

/**
 * 读取搜索框实例携带的增强配置，多个实例时以 updatedAt 最新的一份为准。
 * native 内置搜索框把设置写入组件本地存储（script-storage:<实例 id> 的 engines 键），
 * 脚本版搜索框写入统一配置区的 engines 键，两种来源都纳入比较。
 */
export function extractSearchEnhance(snapshot: unknown, localStores: Record<string, unknown> = {}): SearchEnhanceSettings {
  const root = plainRecord(snapshot)
  const instances = plainRecord(plainRecord(root.componentConfig).instances)
  const stores = plainRecord(localStores)
  const candidates: SearchEnhanceSettings[] = []
  const addCandidate = (value: unknown): void => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return
    candidates.push(normalizeSearchEnhance(value))
  }
  const visit = (items: unknown): void => {
    if (!Array.isArray(items)) return
    for (const raw of items) {
      const item = plainRecord(raw)
      if (Array.isArray(item.children)) visit(item.children)
      if (item.component !== 'xtabScript') continue
      const config = plainRecord(item.config)
      if (config.scriptUid !== 'xtab-open-search') continue
      const id = typeof item.id === 'string' ? item.id : ''
      if (id) {
        addCandidate(plainRecord(plainRecord(instances[id]).engines).enhance)
        const storageId = typeof item.scriptStorageId === 'string' && item.scriptStorageId ? item.scriptStorageId : id
        addCandidate(plainRecord(plainRecord(stores[storageId]).engines).enhance)
      }
      // 尚未迁移到统一配置区或本地存储的旧数据保存在实例 scriptStorage 中。
      addCandidate(plainRecord(plainRecord(config.scriptStorage).engines).enhance)
    }
  }
  for (const group of Array.isArray(root.navConfig) ? root.navConfig : []) visit(plainRecord(group).children)
  let best: SearchEnhanceSettings | null = null
  for (const candidate of candidates) if (!best || candidate.updatedAt > best.updatedAt) best = candidate
  return best ?? normalizeSearchEnhance(null)
}
