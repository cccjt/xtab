import type { Desktop, Json } from '../native-model'
import { entrySpan, groupEntries, placeEntries, type DesktopEntry, type GridMetrics, type GridPlacement } from './layout'
import { findEntry } from './model'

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
): GridPlacement[] {
  const entries = groupEntries(desktop, groupId).filter(filter ?? (() => true))
  const old = placeEntries(
    entries.map((entry) => ({
      ...entry,
      pos: entry.pinnedId || (desktop.baseConfig.icon as Record<string, Json>)?.autoSort === false ? entry.pos : '',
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

/** 网格坐标转换为画布像素，供首次进入自由布局及固定显示层使用。 */
export function canvasPoint(cell: GridPlacement, grid: GridMetrics): CanvasPoint {
  return { x: Math.round((cell.x - 1) * (grid.cell + grid.gap)), y: Math.round((cell.y - 1) * (grid.cell + grid.rowGap)) }
}

/** 只初始化缺失的位置，切换布局不重排、不覆盖另一种模式已经保存的位置。 */
export function setCanvasMode(desktop: Desktop, fixed: boolean, grid: GridMetrics, placements: Map<string, GridPlacement[]>): void {
  for (const cells of placements.values())
    for (const cell of cells) {
      const node = findEntry(desktop, cell.entry.id)?.node
      if (!node) continue
      node.gridPosition ||= `${grid.columns}:${cell.x},${cell.y}`
      node.freePosition ||= canvasPoint(cell, grid) as unknown as Json
    }
  const icon = (desktop.baseConfig.icon ||= {}) as Record<string, Json>
  icon.autoSort = fixed
}

/** 逐像素移动并限制在画布内；固定项和文件夹内条目由各自交互处理。 */
export function moveCanvasEntry(desktop: Desktop, id: string, point: CanvasPoint, canvas: CanvasSize, size: CanvasSize): boolean {
  const found = findEntry(desktop, id)
  if (!found || found.folderId || found.node.pinnedId || ![point.x, point.y].every(Number.isFinite)) return false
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
