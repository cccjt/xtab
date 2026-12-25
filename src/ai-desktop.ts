import type { Desktop } from './native-model'
import { scriptMetadata, websiteUrl } from '../native/script-model.js'
import { newScriptUid } from '../native/script-share.js'

/** 桌面快照来自宿主校验层；这里只做结构化读写，不绕过 coordinator 的最终校验。 */
export type AiDesktopItem = Record<string, any> & {
  id: string
  type: string
  name?: string
  children?: AiDesktopItem[]
  config?: Record<string, any>
}
export type AiDesktopGroup = Record<string, any> & { id: string; name: string; children: AiDesktopItem[] }
export type AiDesktopSnapshot = Desktop & { navConfig: AiDesktopGroup[] }

export interface AiSize {
  rows: number
  cols: number
  label: string
}

/** 尺寸沿用桌面协议“行x列”，例如 2x3 表示 2 行 3 列。 */
export function normalizeSize(value: unknown, fallback = '2x2', min = 1): AiSize {
  const text = String(value ?? '').trim() || fallback
  const match = /^(\d{1,2})x(\d{1,2})$/i.exec(text)
  if (!match) throw Error('尺寸格式必须是“行x列”，例如 2x2')
  const rows = Number(match[1])
  const cols = Number(match[2])
  if (!Number.isInteger(rows) || !Number.isInteger(cols) || rows < min || cols < min || rows > 9 || cols > 9)
    throw Error('尺寸必须是 ' + min + ' 到 9 之间的整数')
  return { rows, cols, label: rows + 'x' + cols }
}

export function itemSize(size: AiSize): string {
  return size.rows + 'x' + size.cols
}

export function cloneDesktop<T>(snapshot: T): T {
  return JSON.parse(JSON.stringify(snapshot)) as T
}

function groupsOf(snapshot: AiDesktopSnapshot): AiDesktopGroup[] {
  return Array.isArray(snapshot?.navConfig) ? (snapshot.navConfig as AiDesktopGroup[]) : []
}

export function findGroup(snapshot: AiDesktopSnapshot, idOrName: unknown): AiDesktopGroup | undefined {
  const wanted = String(idOrName ?? '').trim()
  const groups = groupsOf(snapshot)
  if (!wanted) return groups[0]
  return groups.find((group) => String(group.id) === wanted) || groups.find((group) => String(group.name) === wanted)
}

export interface LocatedItem {
  group: AiDesktopGroup
  parent: AiDesktopItem[]
  index: number
  item: AiDesktopItem
}

/** 文件夹内的图标也允许修改和移除；返回真实父数组，避免只改到副本。 */
export function findItem(snapshot: AiDesktopSnapshot, itemId: string): LocatedItem | undefined {
  const wanted = String(itemId || '')
  if (!wanted) return undefined
  const visit = (group: AiDesktopGroup, parent: AiDesktopItem[]): LocatedItem | undefined => {
    for (let index = 0; index < parent.length; index++) {
      const item = parent[index]
      if (!item || typeof item !== 'object') continue
      if (String(item.id) === wanted) return { group, parent, index, item }
      if (Array.isArray(item.children)) {
        const found = visit(group, item.children)
        if (found) return found
      }
    }
    return undefined
  }
  for (const group of groupsOf(snapshot)) {
    const found = visit(group, group.children || [])
    if (found) return found
  }
  return undefined
}

export interface InsertPlacement {
  groupId?: unknown
  groupName?: unknown
  index?: unknown
  beforeId?: unknown
}

/** 解析条目最后一次保存的网格坐标；旧断点坐标保留在位置串中，只取末尾最当前的一组。 */
function latestPosition(entry: AiDesktopItem): { columns: number; x: number; y: number } | null {
  const text = typeof entry?.pos === 'string' ? entry.pos : ''
  let result: { columns: number; x: number; y: number } | null = null
  for (const part of text.split(';')) {
    const match = /^(\d+)\s*:\s*(\d+)\s*,\s*(\d+)$/.exec(part.trim())
    if (!match) continue
    const columns = Number(match[1]),
      x = Number(match[2]),
      y = Number(match[3])
    if (columns > 0 && x > 0 && y > 0) result = { columns, x, y }
  }
  return result
}

/** 读取条目占位；异常尺寸按单个图标处理，避免历史脏数据阻断新增。 */
function spanOf(entry: AiDesktopItem): { w: number; h: number } {
  try {
    const size = normalizeSize(entry?.size || '1x1', '1x1', 1)
    return { w: size.cols, h: size.rows }
  } catch {
    return { w: 1, h: 1 }
  }
}

/**
 * AI 新增条目必须接在桌面末尾：固定布局只认保存坐标，
 * 没有坐标的新条目会被排回时钟上方的空位，因此这里写入当前列数的下一个落点。
 */
function appendGridPosition(snapshot: AiDesktopSnapshot, children: AiDesktopItem[], item: AiDesktopItem): void {
  if (typeof item.pos === 'string' && item.pos.trim()) return
  const placed = children
    .map((entry) => ({ entry, position: latestPosition(entry) }))
    .filter((row) => row.position !== null)
  const columns = Math.max(4, ...placed.map((row) => row.position!.columns))
  let x = 1,
    y = 1
  if (placed.length) {
    const last = placed.reduce(
      (best, row) => {
        const span = spanOf(row.entry)
        const current = {
          x: row.position!.x,
          y: row.position!.y,
          right: row.position!.x + span.w,
          bottom: row.position!.y + span.h,
        }
        return !best || current.y > best.y || (current.y === best.y && current.right > best.right) ? current : best
      },
      null as { x: number; y: number; right: number; bottom: number } | null,
    )!
    const span = spanOf(item)
    x = last.right
    y = last.y
    if (x + span.w - 1 > columns) {
      x = 1
      y = last.bottom
    }
  }
  const saved =
    typeof item.pos === 'string'
      ? item.pos.split(';').filter((part) => part && !part.trim().startsWith(columns + ':'))
      : []
  saved.push(`${columns}:${x},${y}`)
  item.pos = saved.join(';')
  const icon = (snapshot.baseConfig as Record<string, any> | undefined)?.icon as Record<string, any> | undefined
  if (icon?.autoSort === false) {
    const cell = Number(icon.iconSize) || 60
    const gapX = Number(icon.iconY) || 30
    const gapY = Number(icon.iconX) || 30
    item.gridPosition = item.pos
    item.freePosition = { x: Math.max(0, (x - 1) * (cell + gapX)), y: Math.max(0, (y - 1) * (cell + gapY)) }
  }
}

/** 按分组和分组内顺序落位；未指定顺序时把新条目写到桌面末尾网格坐标。 */
export function insertItem(
  snapshot: AiDesktopSnapshot,
  placement: InsertPlacement,
  item: AiDesktopItem,
): { snapshot: AiDesktopSnapshot; group: AiDesktopGroup; index: number } {
  const group = findGroup(snapshot, placement.groupId ?? placement.groupName)
  if (!group) throw Error('没有找到目标分组，请先调用 desktop.groups 查看可用分组')
  const children = group.children || (group.children = [])
  if (children.length >= 200) throw Error('此分组最多添加 200 个图标')
  if (children.some((entry) => String(entry?.id) === String(item.id))) throw Error('桌面已存在相同标识的图标')
  const explicitPlacement =
    !!placement.beforeId || (placement.index !== undefined && placement.index !== null && placement.index !== '')
  let index = children.length
  if (placement.beforeId) {
    const before = children.findIndex((entry) => String(entry?.id) === String(placement.beforeId))
    if (before >= 0) index = before
  } else if (placement.index !== undefined && placement.index !== null && placement.index !== '') {
    const value = Number(placement.index)
    if (!Number.isInteger(value) || value < 0 || value > children.length) throw Error('插入位置必须是 0 到分组图标数量之间的整数')
    index = value
  }
  if (!explicitPlacement) appendGridPosition(snapshot, children, item)
  children.splice(index, 0, item)
  return { snapshot, group, index }
}

export function removeItem(
  snapshot: AiDesktopSnapshot,
  itemId: string,
): { snapshot: AiDesktopSnapshot; removed: AiDesktopItem; group: AiDesktopGroup } {
  const found = findItem(snapshot, itemId)
  if (!found) throw Error('没有找到要移除的桌面图标')
  found.parent.splice(found.index, 1)
  return { snapshot, removed: found.item, group: found.group }
}

/** 只更新明确允许的字段，避免 AI 误改桌面结构和脚本存储。 */
export function updateItem(
  snapshot: AiDesktopSnapshot,
  itemId: string,
  patch: {
    name?: string
    description?: string
    size?: string
    pluginId?: string
    pluginVersion?: string
    iconText?: string
    backgroundColor?: string
    iconSrc?: string
    aiManaged?: boolean
    localDraft?: boolean
    pluginOpenSource?: boolean
  },
): { snapshot: AiDesktopSnapshot; item: AiDesktopItem; group: AiDesktopGroup } {
  const found = findItem(snapshot, itemId)
  if (!found) throw Error('没有找到要修改的桌面图标')
  const item = found.item
  if (item.config && typeof item.config === 'object') {
    for (const field of ['scriptStorage', 'scriptData', 'nativeStorage']) delete item.config[field]
  }
  if (patch.name !== undefined) item.name = patch.name
  if (patch.description !== undefined) item.description = patch.description
  if (patch.size !== undefined) item.size = patch.size
  if (patch.pluginId !== undefined) {
    if (!item.config || typeof item.config !== 'object') item.config = {}
    item.config.pluginId = patch.pluginId
  }
  if (patch.pluginVersion !== undefined) {
    if (!item.config || typeof item.config !== 'object') item.config = {}
    item.config.pluginVersion = patch.pluginVersion
  }
  if (patch.iconText !== undefined) item.iconText = patch.iconText
  if (patch.backgroundColor !== undefined) item.backgroundColor = patch.backgroundColor
  if (patch.iconSrc !== undefined) {
    item.src = patch.iconSrc
    item.type = 'icon'
    item.customIcon = true
  }
  if (patch.aiManaged !== undefined) {
    if (!item.config || typeof item.config !== 'object') item.config = {}
    item.config.aiManaged = patch.aiManaged
  }
  // 作者草稿与普通云卡片分离，布局同步必须保留本机编辑。
  if (patch.localDraft !== undefined) {
    if (!item.config || typeof item.config !== 'object') item.config = {}
    item.config.localDraft = patch.localDraft
  }
  if (patch.pluginOpenSource !== undefined) {
    if (!item.config || typeof item.config !== 'object') item.config = {}
    item.config.pluginOpenSource = patch.pluginOpenSource
  }
  return { snapshot, item, group: found.group }
}

/** 修改插件草稿后同步桌面全部同款卡片；旧草稿 ID 发布后迁移到新 ID。 */
export function updatePluginItems(
  snapshot: AiDesktopSnapshot,
  pluginId: string,
  patch: {
    name?: string
    description?: string
    size?: string
    pluginVersion?: string
    aiManaged?: boolean
    localDraft?: boolean
    pluginOpenSource?: boolean
  },
  oldPluginId = '',
): { snapshot: AiDesktopSnapshot; items: AiDesktopItem[] } {
  const items: AiDesktopItem[] = []
  const visit = (list: AiDesktopItem[]) => {
    for (const item of list) {
      if (!item || typeof item !== 'object') continue
      if (Array.isArray(item.children)) visit(item.children)
      if (item.type !== 'component' || item.component !== 'xtabScript') continue
      const config = item.config
      if (!config || typeof config !== 'object') continue
      const matches = String(config.pluginId) === String(pluginId) || (oldPluginId && String(config.pluginId) === String(oldPluginId))
      if (!matches) continue
      for (const field of ['scriptStorage', 'scriptData', 'nativeStorage']) delete config[field]
      if (patch.name !== undefined) item.name = patch.name
      if (patch.description !== undefined) item.description = patch.description
      if (patch.size !== undefined) item.size = patch.size
      config.pluginId = pluginId
      if (patch.pluginVersion !== undefined) config.pluginVersion = patch.pluginVersion
      if (patch.aiManaged !== undefined) config.aiManaged = patch.aiManaged
      if (patch.localDraft !== undefined) config.localDraft = patch.localDraft
      if (patch.pluginOpenSource !== undefined) config.pluginOpenSource = patch.pluginOpenSource
      items.push(item)
    }
  }
  for (const group of groupsOf(snapshot)) visit(group.children || [])
  return { snapshot, items }
}

export interface ScriptMeta {
  name: string
  description: string
  category: string
  size: string
  sizes: string[]
  version: string
}

/** 组件名称、简介和推荐尺寸以 UserScript 头部为准；调用方可以显式覆盖。 */
export function readScriptMeta(
  source: string,
  overrides: { name?: unknown; description?: unknown; category?: unknown; size?: unknown } = {},
): ScriptMeta {
  const metadata = scriptMetadata(source)
  const name = cleanText(overrides.name, 60) || cleanText(metadata.name, 60)
  const description = cleanText(overrides.description, 500) || cleanText(metadata.description, 500) || name
  const category = cleanText(overrides.category, 20) || cleanText(metadata.category, 20) || '工具'
  const size = normalizeSize(overrides.size || metadata.size || '2x2', '2x2').label
  return {
    name,
    description,
    category,
    size,
    sizes: Array.isArray(metadata.sizes) ? metadata.sizes : [],
    version: cleanText(metadata.version, 20) || '1.0.0',
  }
}

export function cleanText(value: unknown, max: number): string {
  if (value === undefined || value === null) return ''
  return String(value).replace(/\s+/g, ' ').trim().slice(0, max)
}

/** 图片 data URL 不能折叠空白或截断到字符数上限以下，单独保留原文。 */
export function cleanRaw(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

export const AI_CATEGORIES = new Set(['效率', '生活', '资讯', '工具', '开发', '娱乐'])

export function normalizeCategory(value: unknown): string {
  const category = cleanText(value, 20)
  return AI_CATEGORIES.has(category) ? category : '工具'
}

/** 推荐尺寸不限制桌面缩放；脚本与普通图标均允许从单格起调。 */
export function scriptItemSize(pluginSize: unknown): string {
  return itemSize(normalizeSize(pluginSize, '2x2'))
}

export function createScriptItem(input: {
  name: string
  description: string
  size: string
  pluginId?: string
  pluginVersion?: string
  scriptUid?: string
  /** AI 桥接创建的本机组件：源码存于本地草稿库，配置只保留引用。 */
  aiManaged?: boolean
  /** 作者本机草稿受布局拉取和公开版本更新保护。 */
  localDraft?: boolean
  /** 组件开源状态；新建默认闭源，显式写入避免存量兼容口径误判。 */
  pluginOpenSource?: boolean
}): AiDesktopItem {
  const config: Record<string, any> = {
    scriptEnabled: true,
    scriptUid: input.scriptUid || newScriptUid(),
  }
  if (input.pluginId) config.pluginId = input.pluginId
  if (input.pluginVersion) config.pluginVersion = input.pluginVersion
  if (input.aiManaged) config.aiManaged = true
  if (input.localDraft) config.localDraft = true
  if (input.pluginOpenSource !== undefined) config.pluginOpenSource = input.pluginOpenSource
  return {
    id: iconId(),
    type: 'component',
    component: 'xtabScript',
    customIcon: true,
    name: input.name,
    description: input.description,
    size: input.size,
    config,
  }
}

export function iconId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : 'c' + Math.random().toString(36).slice(2) + Date.now().toString(36)
}

/** 网址图标允许 AI 生成图片；只接受安全图片格式或普通网址，最终仍由桌面校验复核。 */
export function createUrlItem(input: {
  url: string
  name: string
  size?: string
  iconText?: string
  iconSrc?: string
  backgroundColor?: string
}): AiDesktopItem {
  const href = websiteUrl(input.url)
  const name = cleanText(input.name, 40)
  if (!name) throw Error('网址图标需要名称')
  const iconSrc = cleanRaw(input.iconSrc, 1_200_000)
  if (iconSrc && !/^https?:\/\//i.test(iconSrc)) throw Error('图标只支持 http(s) 图片地址，内联图片需先上传到图标服务')
  const backgroundColor = normalizeColor(input.backgroundColor)
  const size = itemSize(normalizeSize(input.size || '1x1', '1x1', 1))
  const text = cleanText(input.iconText, 40) || name.slice(0, 2)
  return {
    id: iconId(),
    type: iconSrc ? 'icon' : 'text',
    name,
    url: href,
    size,
    iconText: text,
    iconTextMode: input.iconText ? 'manual' : 'auto',
    backgroundColor,
    iconBackgroundMode: input.backgroundColor ? 'manual' : 'auto',
    src: iconSrc,
    customIcon: true,
  }
}

function normalizeColor(value: unknown): string {
  const color = cleanText(value, 20)
  if (!color) return '#1890ff'
  if (color === 'transparent' || /^#[0-9a-f]{3,8}$/i.test(color)) return color
  throw Error('背景色必须是 #RGB、#RRGGBB 或 transparent')
}

export interface DesktopItemSummary {
  index: number
  id: string
  name: string
  type: string
  component?: string
  size?: string
  pos?: string
  description?: string
  pluginId?: string
  pluginVersion?: string
  folderCount?: number
  children?: DesktopItemSummary[]
}

export function describeItem(item: AiDesktopItem, index: number): DesktopItemSummary {
  const config = item?.config && typeof item.config === 'object' ? item.config : {}
  const summary: DesktopItemSummary = {
    index,
    id: String(item.id || ''),
    name: String(item.name || ''),
    type: String(item.type || ''),
    size: typeof item.size === 'string' ? item.size : '',
    pos: typeof item.pos === 'string' ? item.pos : '',
  }
  if (item.type === 'component') {
    summary.component = String(item.component || '')
    if (config.pluginId) summary.pluginId = String(config.pluginId)
    if (config.pluginVersion) summary.pluginVersion = String(config.pluginVersion)
    if (item.description) summary.description = String(item.description)
  }
  if (Array.isArray(item.children)) {
    summary.folderCount = item.children.length
    summary.children = item.children.map((child, childIndex) => describeItem(child, childIndex))
  }
  return summary
}

/** AI 只看分组、顺序和摘要，不返回脚本源码，避免状态轮询传输大段代码。 */
export function listDesktop(snapshot: AiDesktopSnapshot): {
  groups: Array<{ id: string; name: string; index: number; children: DesktopItemSummary[] }>
} {
  return {
    groups: groupsOf(snapshot).map((group, index) => ({
      id: String(group.id || ''),
      name: String(group.name || ''),
      index,
      children: (group.children || []).map((item, itemIndex) => describeItem(item, itemIndex)),
    })),
  }
}
