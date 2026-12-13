import type { Desktop, Json } from '../native-model'
import { findEntry } from './model'
import { writePosition } from './drag-model'
import { placeEntries, readEntries } from './layout'
import { GridStore, type GridCell } from './grid-store.js'

export interface ResizeCapacity {
  cols: number
  rows: number
}

/** 右下角拖拽使用的格子度量；列数用于限制宽度不超过当前网格。 */
export interface ResizeMetrics {
  cell: number
  gap: number
  rowGap: number
  columns: number
}

/**
 * 右下角拖拽按格子吸附：位移换算为列/行增量，再收紧到条目上下限。
 * 返回跨度与预览像素尺寸，提交仍走 resizeDesktopEntry，保证碰撞规则一致。
 */
export function dragResizeSpan(
  start: { cols: number; rows: number },
  delta: { dx: number; dy: number },
  metrics: ResizeMetrics,
  range: { minCols: number; minRows: number; maxCols: number; maxRows: number },
) {
  const stepX = Math.max(1, metrics.cell + metrics.gap)
  const stepY = Math.max(1, metrics.cell + metrics.rowGap)
  const cols = Math.max(range.minCols, Math.min(range.maxCols, metrics.columns, start.cols + Math.round(delta.dx / stepX)))
  const rows = Math.max(range.minRows, Math.min(range.maxRows, start.rows + Math.round(delta.dy / stepY)))
  return {
    cols,
    rows,
    width: cols * metrics.cell + (cols - 1) * metrics.gap,
    height: rows * metrics.cell + (rows - 1) * metrics.rowGap,
  }
}

/** 补充原版网格已有方法的类型，保持预编译算法本身不变。 */
interface ResizeGrid extends GridStore {
  remove(id: string): void
  getItemsInRect(x: number, y: number, w: number, h: number, excludeId?: string): GridCell[]
  findFitPositionFrom(x: number, y: number, w: number, h: number): { x: number; y: number }
  findAppendPosition(w: number, h: number): { x: number; y: number }
}

/** 松散配置先收敛为对象，避免导入的坏范围破坏菜单。 */
function objectOf(value: Json | undefined): Record<string, Json> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

/** 原版范围取整规则；容量来自当前可见网格。 */
function clamp(value: Json | undefined, max: number): number {
  return Math.max(1, Math.min(max, Math.floor(Number(value)) || 1))
}

/** 读取原始条目范围；脚本两格下限与原版右键滑块保持一致。 */
export function entrySizeRange(node: Record<string, Json>, capacity: ResizeCapacity) {
  const floor = node.component === 'xtabScript' ? 2 : 1
  const limits = { w: Math.max(floor, capacity.cols), h: Math.max(floor, capacity.rows) }
  const bounds = objectOf(node.layoutBounds)
  const max = bounds.max ? objectOf(bounds.max) : limits
  const min = objectOf(bounds.min)
  const maxCols = Math.max(floor, clamp(max.w, limits.w))
  const maxRows = Math.max(floor, clamp(max.h, limits.h))
  return {
    minCols: Math.max(floor, clamp(min.w, maxCols)),
    minRows: Math.max(floor, clamp(min.h, maxRows)),
    maxCols,
    maxRows,
  }
}

/**
 * 就地编辑已克隆的桌面；尺寸按行x列保存，调用方负责提交快照。
 * 自由布局先占住目标，再按列表顺序挪动碰撞项，不能仅依赖渲染时装箱。
 */
export function resizeDesktopEntry(
  desktop: Desktop,
  id: string,
  size: string,
  capacity: ResizeCapacity,
  columns: number,
  mode: 'dense' | 'sparse',
): boolean {
  if (!/^[1-9]\d{0,2}x[1-9]\d{0,2}$/.test(size)) return false
  const found = findEntry(desktop, id)
  if (!found) return false
  const range = entrySizeRange(found.node, capacity)
  const [rows, cols] = size.split('x').map(Number)
  const w = Math.max(range.minCols, Math.min(range.maxCols, cols))
  const h = Math.max(range.minRows, Math.min(range.maxRows, rows))
  // 固定项只在原位置调整尺寸；越界或挤走其他固定项时拒绝，避免跨页锚点漂移。
  if (found.node.pinnedId) {
    const entries = readEntries(found.list).map((entry) => ({ ...entry, pos: entry.gridPosition || entry.pos }))
    const before = placeEntries(entries, columns, true).filter((cell) => cell.entry.pinnedId)
    const after = placeEntries(
      entries.map((entry) => (entry.id === id ? { ...entry, size: `${h}x${w}` } : entry)),
      columns,
      true,
    )
    if (
      before.some((cell) => {
        const next = after.find((item) => item.entry.id === cell.entry.id)!
        return cell.x !== next.x || cell.y !== next.y
      })
    )
      return false
  }
  // 文件夹弹层始终为固定布局，子项改尺寸不参与桌面碰撞。
  if (mode === 'sparse' && !found.folderId) {
    const grid = new GridStore(columns) as ResizeGrid
    for (const cell of placeEntries(
      readEntries(found.list).map((entry) => ({ ...entry, pos: entry.gridPosition || entry.pos })),
      columns,
      true,
    )) {
      grid.add({ id: cell.entry.id, x: cell.x, y: cell.y, w: cell.w, h: cell.h })
    }
    const target = grid.get(id)
    if (target) {
      let { x, y } = target
      if (x + w - 1 > columns) {
        // 原版越过右边界时追加到底部，保留所有邻居的现有位置。
        ;({ x, y } = grid.findAppendPosition(w, h))
      } else {
        const collided = new Map(grid.getItemsInRect(x, y, w, h, id).map((cell) => [cell.id, cell]))
        for (const cell of collided.values()) grid.remove(cell.id)
        grid.remove(id)
        grid.add({ id, x, y, w, h })
        for (const value of found.list) {
          const node = objectOf(value)
          const cell = collided.get(String(node.id))
          if (!cell) continue
          const spot = grid.findFitPositionFrom(x, y, cell.w, cell.h)
          writePosition(node, columns, spot.x, spot.y)
          grid.add({ ...cell, ...spot })
        }
      }
      writePosition(found.node, columns, x, y)
    }
  }
  found.node.size = `${h}x${w}`
  return true
}
