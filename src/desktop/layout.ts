import { legacyResourceRoot, type Desktop, type Json } from '../native-model'
import { clockComponentConfig, searchComponentConfig } from './component-config'
import { OFFICIAL_WIDGET_UIDS } from './official-widget-limits'
import retiredMedia from './retired-media.json'

/** 渲染用的标准条目：只保留画桌面需要的字段，坏数据在转换阶段丢弃。 */
export interface DesktopEntry {
  id: string
  name: string
  type: 'icon' | 'text' | 'component' | 'folder'
  url: string
  src: string
  iconText: string
  background: string
  component: string
  /** 脚本运行配置必须随渲染条目保留，包含源码、资源包标识和实例数据。 */
  config?: Record<string, Json>
  template: string
  /** 原版尺寸串，格式为「行 x 列」，如 1x1、1x2、2x4。 */
  size: string
  /** 原版位置串，按列数分组：`列数:x,y;...`，坐标从 1 开始。 */
  pos: string
  /** 整页网格与自由像素坐标分别保存，切换模式不互相覆盖。 */
  gridPosition?: string
  freePosition?: { x: number; y: number }
  /** 脚本业务存储身份，备份恢复与独立页共用同一记录。 */
  scriptStorageId?: string
  /** 保留历史配置；图片与文字渲染由 type 决定。 */
  view: number
  children: DesktopEntry[]
}

/** 分组条目：侧栏只需要标识、名称和图标名。 */
export interface DesktopGroup {
  id: string
  name: string
  icon: string
}

/** 搜索引擎条目。 */
export interface SearchEngine {
  key: string
  title: string
  href: string
}

/** 桌面网格度量，全部按参考实现的公式还原。 */
export interface GridMetrics {
  columns: number
  /** 单个格子（图标）边长。 */
  cell: number
  /** 列间距，对应原版 iconY / grid.x。 */
  gap: number
  /** 行间距，对应原版 iconX / grid.y。 */
  rowGap: number
  radius: number
  /** 网格内容宽度：列数 * 边长 + 间距。 */
  width: number
  sidebar: number
  /** 网格容器最大宽度，即 baseConfig.icon.width。 */
  maxWidth: number
  frameWidth: string
}

/** 条目在网格里的位置，坐标从 1 开始。 */
export interface GridPlacement {
  entry: DesktopEntry
  x: number
  y: number
  w: number
  h: number
}

/** 原版结构里字段都是松散 JSON，读取前统一收敛为普通对象。 */
function objectOf(value: Json | undefined): Record<string, Json> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, Json>) : {}
}

/** 只接受字符串，数字与布尔一律忽略，避免把异常值拼进样式或地址。 */
function textOf(value: Json | undefined): string {
  return typeof value === 'string' ? value : ''
}

/** 读取有限数字，异常值回退默认，防止负数或 NaN 破坏网格。 */
function numberOf(value: Json | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/** 历史数据仍可能带旧资源根路径，渲染前统一换到新目录，并指向自有资源副本。 */
export function assetPath(value: string): string {
  const legacy = legacyResourceRoot()
  const migrated = value.startsWith(legacy) ? '/xtab/' + value.slice(legacy.length) : value
  const current = migrated.startsWith('/xtab/') ? '/media/' + migrated.slice('/xtab/'.length) : migrated
  // 历史快照可能仍引用已移除的品牌资源；只替换本地精确路径，不改用户外部 URL。
  if (current.startsWith('/media/')) {
    const resource = current.slice('/media/'.length).split(/[?#]/)[0]!
    if (retiredMedia.icons.includes(resource)) return '/icons/icon128.png'
    if (retiredMedia.images.includes(resource)) return '/media/offline/unavailable.svg'
  }
  return current
}

/** 把原版条目转成渲染模型；缺少标识的条目视为坏数据并跳过，名称允许为空。 */
export function readEntry(value: Json, nested = false): DesktopEntry | null {
  const item = objectOf(value),
    id = textOf(item.id),
    name = textOf(item.name)
  if (!id) return null
  const type = (['icon', 'text', 'component', 'folder'] as const).find((kind) => kind === item.type) ?? 'icon'
  const config = objectOf(item.config)
  return {
    id,
    name,
    type,
    url: textOf(item.url),
    src: assetPath(textOf(item.src)),
    iconText: textOf(item.iconText),
    background: textOf(item.backgroundColor),
    component: textOf(item.component),
    config,
    template: textOf(config.builtinTemplate),
    size: textOf(item.size),
    pos: textOf(item.pos),
    ...(textOf(item.gridPosition) ? { gridPosition: textOf(item.gridPosition) } : {}),
    ...(() => {
      const point = objectOf(item.freePosition)
      return typeof point.x === 'number' && Number.isFinite(point.x) && typeof point.y === 'number' && Number.isFinite(point.y)
        ? { freePosition: { x: Math.max(0, point.x), y: Math.max(0, point.y) } }
        : {}
    })(),
    ...(textOf(item.scriptStorageId) ? { scriptStorageId: textOf(item.scriptStorageId) } : {}),
    view: numberOf(item.view, 0),
    // 文件夹只展开一层，与原版结构保持一致，避免无限嵌套。
    children: type === 'folder' && !nested ? readEntries(item.children) : [],
  }
}

/** 批量转换条目，过滤坏数据后保持原顺序。 */
export function readEntries(value: Json | undefined): DesktopEntry[] {
  if (!Array.isArray(value)) return []
  const result: DesktopEntry[] = []
  for (const item of value) {
    const entry = readEntry(item)
    if (entry) result.push(entry)
  }
  return result
}

/** 列出分组，供侧栏切换；名称缺失时用序号兜底。 */
export function desktopGroups(desktop: Desktop): DesktopGroup[] {
  if (!Array.isArray(desktop.navConfig)) return []
  return desktop.navConfig
    .map((group, index) => {
      const item = objectOf(group)
      const id = textOf(item.id)
      return id ? { id, name: textOf(item.name) || `分组 ${index + 1}`, icon: textOf(item.icon) } : null
    })
    .filter((group): group is DesktopGroup => !!group)
}

/** 读取指定分组的条目；分组不存在时返回空列表，不抛错打断整页渲染。 */
export function groupEntries(desktop: Desktop, groupId: string): DesktopEntry[] {
  const group = (Array.isArray(desktop.navConfig) ? desktop.navConfig : []).map(objectOf).find((item) => textOf(item.id) === groupId)
  return group ? readEntries(group.children) : []
}

/** 解析原版行 x 列尺寸；最多三位正整数，渲染时再按可见列数收紧宽度。 */
export function entrySpan(entry: DesktopEntry): { rows: number; cols: number } {
  const size = ({ mini: '1x1', small: '2x2', medium: '2x4' } as Record<string, string>)[entry.size] || entry.size
  const match = size.match(/^([1-9]\d{0,2})x([1-9]\d{0,2})$/i)
  if (!match) return { rows: 1, cols: 1 }
  return {
    rows: Number(match[1]),
    cols: Number(match[2]),
  }
}

/** 内置时钟卡片的视觉高度；网格仍占两行，差额由桌面「Y 间距」控制。 */
export const CLOCK_CARD_HEIGHT = 140

/** 计算卡片实际高度：内置时钟固定 140px（多行按行距延伸），其他条目保持网格槽位高度。 */
export function entryCardHeight(entry: DesktopEntry, rows: number, cell: number, rowGap: number): number {
  const slot = rows * cell + Math.max(0, rows - 1) * rowGap
  if (entry.config?.scriptUid !== OFFICIAL_WIDGET_UIDS.clock || rows < 2) return slot
  return Math.min(slot, CLOCK_CARD_HEIGHT + (rows - 2) * (cell + rowGap))
}

/** 窄屏（手机/小窗）断点：侧栏改为底部悬浮入口，网格不再为其预留宽度。 */
export const MOBILE_BREAKPOINT = 720

/**
 * 网格度量：完全按参考实现的公式还原。
 * 内容宽 = min(视口宽, icon.width) - 2 * 侧栏宽；小屏时按比例缩放图标与间距（最小 0.72），
 * 列数 = max(floor((内容宽 + 间距) / (图标 + 间距)), 4)。
 * 窄屏不再为侧栏留白，也不按桌面最大宽度把图标缩到 0.72，保持接近配置的可读尺寸。
 */
export function gridMetrics(desktop: Desktop, viewportWidth: number): GridMetrics {
  const icon = objectOf(desktop.baseConfig.icon),
    sidebarConfig = objectOf(desktop.baseConfig.sidebar)
  const mobile = viewportWidth <= MOBILE_BREAKPOINT
  const sidebar = mobile ? 0 : numberOf(sidebarConfig.width, 50)
  const unit = textOf(icon.unit) || 'px',
    maxWidth = numberOf(icon.width, 1540)
  let radius = numberOf(icon.iconRadius, 18),
    cell = numberOf(icon.iconSize, 60),
    gap = numberOf(icon.iconY, 30)
  let rowGap = numberOf(icon.iconX, 30)
  const frame = unit === 'px' ? Math.min(viewportWidth, maxWidth) : (viewportWidth * Number(maxWidth || 100)) / 100
  const content = Math.floor(frame - 2 * sidebar)
  if (mobile) {
    // 手机端用配置图标尺寸附近的值，只收紧间距，避免 2x4 组件卡片过小。
    cell = Math.min(Math.max(cell, 52), 76)
    gap = Math.min(gap, 20)
    rowGap = Math.min(rowGap, 20)
    radius = Math.min(radius, 18)
  } else {
    // 视口比设定宽度小时整体等比缩放，最小 0.72；小屏再强制回落到 60/30。
    if (unit === 'px' && viewportWidth < maxWidth) {
      const ratio = Math.min(1, Math.max(0.72, viewportWidth / maxWidth))
      radius *= ratio
      cell *= ratio
      gap *= ratio
      rowGap *= ratio
    }
    if (viewportWidth < 568 && cell > 60) {
      cell = 60
      gap = 30
      rowGap = 30
    }
  }
  // 原版 iconY 决定列数与横向尺寸，iconX 独立决定行距，不能合并。
  const spacing = gap
  const columns = mobile
    ? Math.max(Math.floor((content + spacing) / (cell + spacing)), 2)
    : Math.max(Math.floor((content + spacing) / (cell + spacing)), 4)
  return {
    columns,
    cell,
    gap: spacing,
    rowGap,
    radius,
    width: cell * columns + spacing * (columns - 1),
    sidebar,
    maxWidth,
    frameWidth: unit === 'px' ? maxWidth + 'px' : maxWidth + '%',
  }
}

/**
 * 自由布局整页网格：不再受 icon.width 上限约束，按主区可用宽度铺满。
 * 左右两侧都要给侧边栏留出宽度（侧栏可能切到任一侧），列数沿用图标尺寸与间距推算，
 * 剩余宽度均摊到列间距，保证两侧边缘留白一致。
 */
export function freeGridMetrics(desktop: Desktop, viewportWidth: number): GridMetrics {
  const base = gridMetrics(desktop, viewportWidth)
  const available = Math.max(base.cell, viewportWidth - base.sidebar * 2)
  const columns = Math.max(Math.floor((available + base.gap) / (base.cell + base.gap)), viewportWidth <= MOBILE_BREAKPOINT ? 2 : 4)
  // 列数确定后把剩余宽度均摊进列间距，网格宽度正好等于可用宽度。
  const gap = columns > 1 ? Math.max(base.gap, (available - columns * base.cell) / (columns - 1)) : base.gap
  return {
    ...base,
    columns,
    gap,
    width: base.cell * columns + gap * (columns - 1),
  }
}

/** 解析单条位置串，非法坐标返回 null。 */
function parsePosition(part: string): { columns: number; x: number; y: number } | null {
  const match = part.match(/^(\d+)\s*:\s*(\d+)\s*,\s*(\d+)$/)
  if (!match) return null
  const columns = Number(match[1]),
    x = Number(match[2]),
    y = Number(match[3])
  return columns > 0 && x > 0 && y > 0 ? { columns, x, y } : null
}

/**
 * 读取条目在指定列数下的原始坐标；非法坐标返回 null。
 * fallback 为真时（自由布局整页后列数可能变化），优先沿用不大于当前列数的最大保存列数，
 * 否则取最接近的保存列数，避免升级后原有自由布局整体回到左上角。
 */
function savedPosition(entry: DesktopEntry, columns: number, fallback = false): { x: number; y: number } | null {
  const saved = entry.pos
    .split(';')
    .map((item) => parsePosition(item.trim()))
    .filter((item): item is { columns: number; x: number; y: number } => !!item)
  const exact = saved.find((item) => item.columns === columns)
  if (exact) return { x: exact.x, y: exact.y }
  if (!fallback || !saved.length) return null
  // 同侧取最接近当前列数的保存项；小于等于当前列数优先，平局取较小列数。
  const lower = saved.filter((item) => item.columns <= columns).sort((a, b) => b.columns - a.columns)[0]
  const upper = saved.filter((item) => item.columns > columns).sort((a, b) => a.columns - b.columns)[0]
  const picked = lower ?? upper
  return picked ? { x: picked.x, y: picked.y } : null
}

/**
 * 仅组件独占全部占用行时居中；网址图标、文件夹和静态 Web 应用保持实际格位。
 * 当前列数下明确保存过非居中列位的组件视为用户主动摆放，不能再拉回中间，
 * 否则拖到最左侧会失效。
 */
export function aloneInRows(cell: GridPlacement, cells: GridPlacement[], columns: number): boolean {
  if (cell.entry.type !== 'component' || cell.w >= columns) return false
  const saved = cell.entry.pos
    .split(';')
    .reverse()
    .map((part) => parsePosition(part.trim()))
    .find((position) => position !== null)
  if (saved && saved.columns === columns && Math.abs(saved.x - (1 + (columns - cell.w) / 2)) > 0.5) return false
  return !cells.some(
    (other) => other.entry.id !== cell.entry.id && other.y <= cell.y + cell.h - 1 && other.y + other.h - 1 >= cell.y,
  )
}

/**
 * 网格装箱：完全照搬参考实现的落位顺序。
 * 1) 当前列数下保存的坐标可用且未被占用时直接使用；
 * 2) 坐标被占用时只在保存行及以下找最近的空位（同距离时优先更靠上、更靠左），
 *    宽度变化后不向上回填上方空位；
 * 3) 没有可用坐标时从左上角按阅读顺序找第一个能放下的位置。
 */
export function placeEntries(entries: DesktopEntry[], columns: number, fallbackPosition = false): GridPlacement[] {
  const occupied = new Map<string, string>()
  const key = (x: number, y: number) => `${x},${y}`
  const fits = (x: number, y: number, w: number, h: number) => {
    if (x < 1 || y < 1 || x + w - 1 > columns) return false
    for (let row = y; row < y + h; row++) for (let col = x; col < x + w; col++) if (occupied.has(key(col, row))) return false
    return true
  }
  const take = (entry: DesktopEntry, x: number, y: number, w: number, h: number): GridPlacement => {
    for (let row = y; row < y + h; row++) for (let col = x; col < x + w; col++) occupied.set(key(col, row), entry.id)
    return { entry, x, y, w, h }
  }
  /** 当前已占用区域的最底行，用于限定就近搜索的范围。 */
  const areaBottom = () => {
    let bottom = 0
    for (const cell of occupied.keys()) bottom = Math.max(bottom, Number(cell.split(',')[1]))
    return bottom
  }
  /** 从左上角按阅读顺序找第一个空位。 */
  const fitPosition = (w: number, h: number, startX = 1, startY = 1) => {
    const width = Math.min(w, columns),
      maxX = Math.max(columns - width + 1, 1)
    for (let row = startY; ; row++)
      for (let col = row === startY ? startX : 1; col <= maxX; col++) if (fits(col, row, width, h)) return { x: col, y: row }
  }
  /** 找与保存坐标曼哈顿距离最近的空位；只搜索保存行及以下，平局时更靠上、更靠左优先。 */
  const nearestEmptyPosition = (x: number, y: number, w: number, h: number) => {
    const width = Math.min(w, columns),
      maxX = Math.max(columns - width + 1, 1)
    const startX = Math.min(Math.max(x || 1, 1), maxX),
      startY = Math.max(y || 1, 1),
      limit = Math.max(areaBottom(), startY) + h
    let best: { x: number; y: number } | null = null,
      bestDistance = Number.POSITIVE_INFINITY
    for (let row = startY; row <= limit; row++)
      for (let col = 1; col <= maxX; col++) {
        if (!fits(col, row, width, h)) continue
        const distance = Math.abs(col - startX) + Math.abs(row - startY)
        if (distance < bestDistance || (distance === bestDistance && best && (row < best.y || (row === best.y && col < best.x)))) {
          best = { x: col, y: row }
          bestDistance = distance
        }
      }
    // 已占用区域下方没有搜索到空位时继续向下找，仍不允许回到保存行上方。
    return best ?? fitPosition(width, h, 1, startY)
  }
  const placements: GridPlacement[] = []
  for (const entry of entries) {
    const { rows, cols } = entrySpan(entry)
    const saved = savedPosition(entry, columns, fallbackPosition)
    // 兼容旧列数时把越界横坐标收回到最右侧，保留条目相对右侧的位置。
    const position = saved ? { x: Math.min(saved.x, Math.max(columns - cols + 1, 1)), y: saved.y } : null
    if (position && fits(position.x, position.y, cols, rows)) {
      placements.push(take(entry, position.x, position.y, cols, rows))
      continue
    }
    const spot = position ? nearestEmptyPosition(position.x, position.y, cols, rows) : fitPosition(cols, rows)
    placements.push(take(entry, spot.x, spot.y, cols, rows))
  }
  // 返回顺序继续匹配原条目列表，不改变 DOM 顺序和拖拽下标。
  const byId = new Map(placements.map((cell) => [cell.entry.id, cell]))
  return entries.map((entry) => byId.get(entry.id)!)
}

/**
 * 固定布局的顺序流式排布：按最近保存位置的阅读顺序向右填充，行末或空间不足时换到下一行。
 * 光标只向前推进，条目不会被放到保存行上方，因此宽度变窄时图标只会向下换行，不会跳回顶部空位。
 * 同一行的条目尽量沿用原列位置；换行后的溢出条目从下一行行首继续顺排。
 */
export function flowEntries(entries: DesktopEntry[], columns: number): GridPlacement[] {
  const occupied = new Map<string, string>()
  const key = (x: number, y: number) => `${x},${y}`
  const fits = (x: number, y: number, w: number, h: number) => {
    if (x < 1 || y < 1 || x + w - 1 > columns) return false
    for (let row = y; row < y + h; row++) for (let col = x; col < x + w; col++) if (occupied.has(key(col, row))) return false
    return true
  }
  const take = (entry: DesktopEntry, x: number, y: number, w: number, h: number): GridPlacement => {
    for (let row = y; row < y + h; row++) for (let col = x; col < x + w; col++) occupied.set(key(col, row), entry.id)
    return { entry, x, y, w, h }
  }
  const placements: GridPlacement[] = []
  // writePosition 把最近修改的列数追加到末尾；顺序必须基于这次保存，不能随视口读回旧断点的排序。
  // 没有保存坐标的条目保持原顺序排在最后。
  const savedOf = new Map<string, { columns: number; x: number; y: number } | null>()
  for (const entry of entries) {
    const latest = entry.pos
      .split(';')
      .reverse()
      .map((part) => parsePosition(part.trim()))
      .find((position) => position !== null)
    savedOf.set(entry.id, latest ?? null)
  }
  const ordered = [...entries].sort((a, b) => {
    const left = savedOf.get(a.id),
      right = savedOf.get(b.id)
    if (!left || !right) return left ? -1 : right ? 1 : 0
    return left.y - right.y || left.x - right.x
  })
  let cursorX = 1,
    cursorY = 1
  for (const entry of ordered) {
    const { rows, cols } = entrySpan(entry),
      w = Math.min(cols, columns),
      saved = savedOf.get(entry.id),
      savedY = saved ? Math.max(saved.y, 1) : cursorY,
      maxX = Math.max(columns - w + 1, 1),
      // 仅当前列数保存的坐标视为精确定位：删除或撤销后在原行留下空位，后面的图标不能整体左移。
      // 其他宽度保存的旧坐标继续按流式顺排，保留宽度变化时只向下换行的既有行为。
      exact = !!saved && saved.columns === columns,
      anchored = exact && saved!.x >= 1 && saved!.x <= maxX
    let row = Math.max(cursorY, savedY),
      col = row > cursorY ? (saved ? Math.min(Math.max(saved.x, 1), maxX) : cursorX) : anchored ? Math.max(saved!.x, cursorX) : cursorX
    if (col > maxX) {
      col = 1
      row++
    }
    while (!fits(col, row, w, rows)) {
      col++
      if (col + w - 1 > columns) {
        col = 1
        row++
      }
    }
    placements.push(take(entry, col, row, w, rows))
    cursorX = col + w
    cursorY = row
  }
  /**
   * 行带里存在跨行条目（如 2 行高卡片）时，同一行带的条目必须从最上面一格开始排。
   * 保存行坐标落在行带中间行时会尝试上移到行带顶行，避免出现只占下半格的错位；
   * 顶行原列不可用时按从左到右补到顶行第一个可放下的位置，仍放不下才保留原落点。
   * 单行图标只填补行带顶行最左侧之前的前导空位，避免删除图标后把第二行图标拉回上方空位。
   */
  const lifted = new Set<string>()
  const liftToBandTop = (cell: GridPlacement) => {
    if (cell.y <= 1) return
    let top = cell.y
    let covering = true
    // 向上查找覆盖当前起点的跨行条目，得到当前行带真正的顶行。
    while (covering) {
      covering = false
      for (const other of placements) {
        if (other.entry.id === cell.entry.id) continue
        if (other.y < top && other.y + other.h > top) {
          top = other.y
          covering = true
        }
      }
    }
    if (top >= cell.y) return
    if (cell.h < 2) {
      // 行带顶行原始条目最靠左的列号：只有落在其左侧的图标才属于未从顶格开始排的前导空位。
      const leftmost = placements.reduce(
        (min, other) =>
          other.entry.id !== cell.entry.id && !lifted.has(other.entry.id) && other.y === top ? Math.min(min, other.x) : min,
        Number.POSITIVE_INFINITY,
      )
      if (cell.x >= leftmost) return
    }
    // 先释放原占位，才能在包含自身旧行的情况下检测行带顶行是否放得下。
    for (let row = cell.y; row < cell.y + cell.h; row++) for (let col = cell.x; col < cell.x + cell.w; col++) occupied.delete(key(col, row))
    const maxX = Math.max(columns - cell.w + 1, 1)
    const candidates = [cell.x, ...Array.from({ length: maxX }, (_, index) => index + 1).filter((col) => col !== cell.x)]
    const spot = candidates.find((col) => col >= 1 && col <= maxX && fits(col, top, cell.w, cell.h))
    if (spot !== undefined) {
      cell.x = spot
      cell.y = top
      lifted.add(cell.entry.id)
    }
    for (let row = cell.y; row < cell.y + cell.h; row++)
      for (let col = cell.x; col < cell.x + cell.w; col++) occupied.set(key(col, row), cell.entry.id)
  }
  for (const cell of placements) liftToBandTop(cell)
  const byId = new Map(placements.map((cell) => [cell.entry.id, cell]))
  return entries.map((entry) => byId.get(entry.id)!)
}

/** 壁纸地址：空值表示使用纯色兜底，其余地址原样交给浏览器解析（旧根路径先归一到新目录）。 */
export function wallpaperSource(desktop: Desktop): string {
  const wallpaper = objectOf(desktop.baseConfig.wallpaper)
  return assetPath(textOf(wallpaper.src))
}

/** 壁纸遮罩强度，限制在 0~1，防止异常值把桌面压成全黑。 */
export function wallpaperMask(desktop: Desktop): number {
  const wallpaper = objectOf(desktop.baseConfig.wallpaper)
  const mask = typeof wallpaper.mask === 'number' ? wallpaper.mask : 0
  return Math.min(1, Math.max(0, mask))
}

/** 时间设置：是否显示、24 小时制、是否带秒、字号与颜色。 */
export function clockConfig(desktop: Desktop) {
  const time = clockComponentConfig(desktop),
    size = typeof time.size === 'number' ? time.size : 89
  return {
    show: time.show !== false,
    hour24: time.hour24 !== false,
    second: time.sec === true,
    size: Math.min(240, Math.max(24, size)),
    color: textOf(time.color) || '#fff',
    font: textOf(time.font) || 'HarmonyOS_Sans',
    fontWeight: numberOf(time.fontWeight, 400),
    month: time.month === 'none' ? 'none' : 'inline',
    week: time.week === 'none' ? 'none' : 'inline',
    lunar: time.lunar === 'none' ? 'none' : 'inline',
  }
}

/** 拆分时分秒；12 小时制时返回上午/下午标识。 */
export function clockParts(date: Date, hour24: boolean, second: boolean) {
  const hour = date.getHours()
  return {
    hour: String(hour24 ? hour : hour % 12 || 12).padStart(2, '0'),
    minute: String(date.getMinutes()).padStart(2, '0'),
    second: second ? String(date.getSeconds()).padStart(2, '0') : '',
    meridiem: hour24 ? '' : hour < 12 ? '上午' : '下午',
  }
}

/** 日期行：x月x日 星期几（与原版一致，不带空格）。 */
export function dateText(date: Date): string {
  const week = ['日', '一', '二', '三', '四', '五', '六'][date.getDay()]
  return `${date.getMonth() + 1}月${date.getDate()}日 星期${week}`
}

/** 农历日名：初一…三十，与原版月份后的写法一致。 */
export function lunarDayName(day: number): string {
  const digits = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十']
  if (day <= 0 || day > 30) return ''
  if (day <= 10) return '初' + digits[day]
  if (day < 20) return '十' + digits[day - 10]
  if (day === 20) return '二十'
  if (day < 30) return '廿' + digits[day - 20]
  return '三十'
}

/** 农历文本（如「十一月初四」）；运行环境不支持中国农历时返回空串，不阻塞日期显示。 */
export function lunarText(date: Date): string {
  try {
    const parts = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { month: 'long', day: 'numeric' }).formatToParts(date)
    const month = parts.find((part) => part.type === 'month')?.value ?? ''
    const day = Number(parts.find((part) => part.type === 'day')?.value ?? 0)
    return month && day ? month + lunarDayName(day) : ''
  } catch {
    return ''
  }
}

/** 搜索引擎列表与当前选中项；缺省时回退到第一个可用引擎。 */
export function searchConfig(desktop: Desktop): {
  engines: SearchEngine[]
  active: string
  alpha: number
} {
  const search = searchComponentConfig(desktop)
  const engines = (Array.isArray(search.searchEngine) ? search.searchEngine : [])
    .map((item) => {
      const engine = objectOf(item)
      return { key: textOf(engine.key), title: textOf(engine.title), href: textOf(engine.href) }
    })
    .filter((engine) => engine.key)
  const selected = textOf(search.useSearch)
  return {
    engines,
    active: engines.some((engine) => engine.key === selected) ? selected : (engines[0]?.key ?? ''),
    alpha: Math.min(1, Math.max(0, numberOf(search.bgColor, 0.5))),
  }
}

/** 把输入文本拼成搜索地址；空查询返回空串，交由调用方忽略。 */
export function searchUrl(engines: SearchEngine[], active: string, query: string): string {
  const text = query.trim()
  if (!text) return ''
  const engine = engines.find((item) => item.key === active) ?? engines[0]
  if (!engine?.href) return ''
  const encoded = encodeURIComponent(text)
  // 原版自定义引擎使用 %s，未声明占位时兼容已有的地址前缀。
  return engine.href.includes('%s') ? engine.href.replace(/%s/g, encoded) : engine.href + encoded
}
