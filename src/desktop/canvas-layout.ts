import type { Desktop, Json } from '../native-model'
import { entrySpan, flowEntries, groupEntries, placeEntries, type DesktopEntry, type GridMetrics, type GridPlacement } from './layout'
import { findEntry } from './model'
import { writePosition } from './drag-model'

export interface CanvasPoint {
  x: number
  y: number
}
export interface CanvasSize {
  width: number
  height: number
}

/** 旧坐标以居中内容区为原点；首次进入整页画布时换算，避免首行跳到时钟上方。 */
export function canvasPlacements(
  desktop: Desktop,
  groupId: string,
  grid: GridMetrics,
  legacy: GridMetrics,
  top: number,
  filter?: (entry: DesktopEntry) => boolean,
  /** 固定布局按顺序流式顺排；自由布局才需要把旧坐标换算到整页画布。 */
  fixed = false,
): GridPlacement[] {
  const entries = groupEntries(desktop, groupId).filter(filter ?? (() => true))
  // 固定布局按条目顺序流式顺排，宽度变化只向下换行，不回到顶部空位。
  if (fixed) return flowEntries(entries, grid.columns)
  const old = placeEntries(
    entries.map((entry) => ({
      ...entry,
      pos: (desktop.baseConfig.icon as Record<string, Json>)?.autoSort === false ? entry.pos : '',
    })),
    legacy.columns,
    true,
  )
  const offsetX = Math.max(0, (grid.width - legacy.width) / 2)
  const converted = entries.map((entry) => {
    if (entry.gridPosition) return { ...entry, pos: entry.gridPosition }
    const cell = old.find((cell) => cell.entry.id === entry.id)!
    const x = Math.max(1, Math.round((offsetX + (cell.x - 1) * (legacy.cell + legacy.gap)) / (grid.cell + grid.gap)) + 1)
    const y = Math.max(1, Math.ceil((top + (cell.y - 1) * (legacy.cell + legacy.rowGap)) / (grid.cell + grid.rowGap)) + 1)
    return { ...entry, pos: `${grid.columns}:${x},${y}` }
  })
  return placeEntries(converted, grid.columns, true)
}

/** 网格坐标转换为画布像素，供首次进入自由布局时使用。 */
export function canvasPoint(cell: GridPlacement, grid: GridMetrics): CanvasPoint {
  return { x: Math.round((cell.x - 1) * (grid.cell + grid.gap)), y: Math.round((cell.y - 1) * (grid.cell + grid.rowGap)) }
}

/** 只初始化缺失的位置，切换布局不重排、不覆盖另一种模式已经保存的位置。 */
export function setCanvasMode(
  desktop: Desktop,
  fixed: boolean,
  grid: GridMetrics,
  placements: Map<string, GridPlacement[]>,
  sourceGrid: GridMetrics = grid,
): void {
  const icon = (desktop.baseConfig.icon ||= {}) as Record<string, Json>
  icon.autoSort = fixed
  // 固定布局编辑不预存自由坐标，首次切换才能继承当时最新的排列。
  if (fixed) return
  // 沿用固定布局列数居中；宽度按目标间距计算，与多列组件的实际宽度一致。
  const sourceWidth = sourceGrid.columns * grid.cell + (sourceGrid.columns - 1) * grid.gap
  const offsetX = Math.max(0, (grid.width - sourceWidth) / 2)
  for (const cells of placements.values())
    for (const cell of cells) {
      const node = findEntry(desktop, cell.entry.id)?.node
      if (!node) continue
      // 保持来源行列位置，按自由布局间距预留组件空间，避免相邻图标被覆盖。
      const point = {
        x: Math.round(offsetX + (cell.x - 1) * (grid.cell + grid.gap)),
        y: Math.round((cell.y - 1) * (grid.cell + grid.rowGap)),
      }
      const x = Math.max(1, Math.round(point.x / (grid.cell + grid.gap)) + 1)
      const y = Math.max(1, Math.round(point.y / (grid.cell + grid.rowGap)) + 1)
      node.gridPosition ||= `${grid.columns}:${x},${y}`
      node.freePosition ||= point as unknown as Json
    }
}

/** 逐像素移动并限制在画布内；文件夹内条目由自身交互处理。 */
export function moveCanvasEntry(desktop: Desktop, id: string, point: CanvasPoint, canvas: CanvasSize, size: CanvasSize): boolean {
  const found = findEntry(desktop, id)
  if (!found || found.folderId || ![point.x, point.y].every(Number.isFinite)) return false
  found.node.freePosition = {
    x: Math.round(Math.max(0, Math.min(point.x, Math.max(0, canvas.width - size.width)))),
    y: Math.round(Math.max(0, Math.min(point.y, Math.max(0, canvas.height - size.height)))),
  }
  return true
}

/** 绝对定位不撑高父容器，显式计算滚动高度以保留长页面内容。 */
export function canvasHeight(cells: GridPlacement[], grid: GridMetrics, free: boolean): number {
  return cells.reduce((height, cell) => {
    const point = free && cell.entry.freePosition ? cell.entry.freePosition : canvasPoint(cell, grid)
    const rows = entrySpan(cell.entry).rows
    return Math.max(height, point.y + rows * grid.cell + (rows - 1) * grid.rowGap + 28)
  }, 0)
}

/** 底部放不下时仅消耗顶部空白；平移画布而不改条目坐标，到顶后保留滚动空间。 */
export function canvasViewport(cells: GridPlacement[], grid: GridMetrics, free: boolean, viewportHeight: number) {
  const height = canvasHeight(cells, grid, free)
  const top = cells.reduce((min, cell) => {
    const point = free && cell.entry.freePosition ? cell.entry.freePosition : canvasPoint(cell, grid)
    return Math.min(min, point.y)
  }, Infinity)
  const offset = cells.length && viewportHeight > 0 ? Math.max(0, Math.min(top, height - viewportHeight)) : 0
  // 画布原点上移后补回逻辑高度，拖拽坐标与滚动区域继续共用原来的坐标系。
  return { offset, height: Math.max(viewportHeight + offset, height) }
}

/** 新条目追加落点：网格坐标、写回位置串所用列数，以及自由布局的像素坐标。 */
export interface AppendPlacement {
  x: number
  y: number
  columns: number
  freePosition?: CanvasPoint
}

/** 网格或像素矩形，用于判断追加落点是否撞上已有条目。 */
interface PlacementRect {
  x: number
  y: number
  width: number
  height: number
}

/** 判断两个像素矩形是否重叠。 */
function rectsOverlap(a: PlacementRect, b: PlacementRect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

/**
 * 计算新条目追加到分组末尾的落点：按阅读顺序找到最后一个图标/卡片，
 * 新条目接在其右侧；该行放不下时换到下一行开头。
 * 固定布局沿用 flowEntries 的流式排布；自由布局按已有条目的像素坐标顺延。
 */
export function appendEntryPlacement(
  entries: DesktopEntry[],
  span: { rows: number; cols: number },
  grid: Pick<GridMetrics, 'cell' | 'gap' | 'rowGap'> & { columns: number; width?: number },
  fixed: boolean,
): AppendPlacement {
  const columns = Math.max(1, grid.columns)
  const w = Math.min(span.cols, columns)
  const h = span.rows
  if (fixed) {
    const cells = flowEntries(entries, columns)
    if (!cells.length) return { x: 1, y: 1, columns }
    const occupied = new Set<string>()
    for (const cell of cells)
      for (let row = cell.y; row < cell.y + cell.h; row++)
        for (let col = cell.x; col < cell.x + cell.w; col++) occupied.add(`${col},${row}`)
    const fits = (x: number, y: number) => {
      if (x < 1 || y < 1 || x + w - 1 > columns) return false
      for (let row = y; row < y + h; row++) for (let col = x; col < x + w; col++) if (occupied.has(`${col},${row}`)) return false
      return true
    }
    // 最后一个条目取阅读顺序最靠后的位置：先比较行，再比较列。
    const last = cells.reduce((a, b) => (b.y > a.y || (b.y === a.y && b.x > a.x) ? b : a))
    let x = last.x + last.w
    let y = last.y
    // 同行放不下时直接换到最后一个条目占用的下一行行首，避免回填上方空位。
    if (x + w - 1 > columns) {
      x = 1
      y = last.y + last.h
    }
    while (!fits(x, y)) {
      x++
      if (x + w - 1 > columns) {
        x = 1
        y++
      }
    }
    return { x, y, columns }
  }
  // 自由布局按像素矩形判断最后一个条目与换行位置。
  const cell = Math.max(1, grid.cell)
  const gap = Math.max(0, grid.gap)
  const rowGap = Math.max(0, grid.rowGap)
  const width = grid.width ?? Math.max(columns * cell + (columns - 1) * gap, cell)
  const rects = entries.map((entry) => {
    const size = entrySpan(entry)
    const cols = Math.min(size.cols, columns)
    const point = entry.freePosition ?? { x: 0, y: 0 }
    return {
      x: point.x,
      y: point.y,
      width: cols * cell + (cols - 1) * gap,
      height: size.rows * cell + (size.rows - 1) * rowGap,
    }
  })
  if (!rects.length) return { x: 1, y: 1, columns }
  const last = rects.reduce((a, b) => (b.y > a.y || (b.y === a.y && b.x > a.x) ? b : a))
  const newWidth = w * cell + (w - 1) * gap
  const newHeight = h * cell + (h - 1) * rowGap
  let point = { x: last.x + last.width + gap, y: last.y }
  // 同行放不下或会盖住已有条目时，换到所有条目最底行的下一行开头。
  if (point.x + newWidth > width || rects.some((rect) => rectsOverlap(rect, { ...point, width: newWidth, height: newHeight }))) {
    const bottom = Math.max(...rects.map((rect) => rect.y + rect.height))
    point = { x: 0, y: bottom + rowGap }
  }
  // 自由布局像素坐标取整，并反推当前列数的网格位置，保证两套坐标保持一致。
  const position = { x: Math.round(point.x), y: Math.round(point.y) }
  const x = Math.min(Math.max(1, Math.round(position.x / (cell + gap)) + 1), Math.max(columns - w + 1, 1))
  const y = Math.max(1, Math.round(position.y / (cell + rowGap)) + 1)
  return { x, y, columns, freePosition: position }
}

/**
 * 按分组当前布局计算新条目追加落点：
 * 固定布局交给流式排布；自由布局先给缺少像素坐标的条目补算起点，再按像素顺延。
 */
export function appendGroupPlacement(
  desktop: Desktop,
  groupId: string,
  span: { rows: number; cols: number },
  grid: GridMetrics,
  legacy: GridMetrics,
  top: number,
  fixed: boolean,
): AppendPlacement {
  const entries = groupEntries(desktop, groupId)
  if (fixed) return appendEntryPlacement(entries, span, grid, true)
  const cells = canvasPlacements(desktop, groupId, grid, legacy, top)
  const byId = new Map(cells.map((cell) => [cell.entry.id, cell]))
  const resolved = entries.map((entry) => {
    if (entry.freePosition) return entry
    const cell = byId.get(entry.id)
    return { ...entry, freePosition: cell ? canvasPoint(cell, grid) : { x: 0, y: top } }
  })
  return appendEntryPlacement(resolved, span, grid, false)
}

/** 把追加落点写回条目节点：固定布局只写位置串，自由布局同步网格与像素坐标。 */
export function applyAppendPlacement(node: Record<string, Json>, placement: AppendPlacement, fixed: boolean): void {
  writePosition(node, placement.columns, placement.x, placement.y)
  if (!fixed && placement.freePosition) {
    node.gridPosition = node.pos
    node.freePosition = placement.freePosition as unknown as Json
  }
}
