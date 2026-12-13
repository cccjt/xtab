import type { Desktop, Json } from '../native-model'
import { findEntry } from './model'
import { writePosition } from './drag-model'
import { placeEntries, readEntries } from './layout'
import { GridStore, type GridCell } from './grid-store.js'

export interface ResizeCapacity {
  cols: number
  rows: number
}

/** 四边拖拽使用的格子度量；列数用于限制宽度不超过当前网格。 */
export interface ResizeMetrics {
  cell: number
  gap: number
  rowGap: number
  columns: number
}

/** 可拖动的四条边：左右改列、上下改行。 */
export type ResizeEdge = 'top' | 'right' | 'bottom' | 'left'

/** 左/上边拖动时反向平移的格数，用于保持对边不动。 */
export interface ResizeShift {
  cols: number
  rows: number
}

/**
 * 按拖动边把位移换算为整格跨度：左右只改列、上下只改行。
 * 左/上边同时返回向外扩展的格数，提交时按该格数反向移动坐标，保持对边固定。
 */
export function edgeResizeSpan(
  start: { cols: number; rows: number },
  edge: ResizeEdge,
  delta: number,
  metrics: ResizeMetrics,
  range: { minCols: number; minRows: number; maxCols: number; maxRows: number },
  origin?: { x: number; y: number },
) {
  const horizontal = edge === 'left' || edge === 'right'
  const reverse = edge === 'left' || edge === 'top'
  const step = Math.max(1, horizontal ? metrics.cell + metrics.gap : metrics.cell + metrics.rowGap)
  const increment = Math.round(delta / step) * (reverse ? -1 : 1)
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max))
  const cols = horizontal ? clamp(start.cols + increment, range.minCols, Math.min(range.maxCols, metrics.columns)) : start.cols
  const rows = horizontal ? start.rows : clamp(start.rows + increment, range.minRows, range.maxRows)
  return {
    cols,
    rows,
    width: cols * metrics.cell + (cols - 1) * metrics.gap,
    height: rows * metrics.cell + (rows - 1) * metrics.rowGap,
    // 左/上边扩展时起点需要向左/上移动，右/下边保持原位不动；不能越过网格左上角。
    shift: {
      cols: Math.min(horizontal && reverse ? cols - start.cols : 0, Math.max(0, (origin?.x ?? 1) - 1)),
      rows: Math.min(!horizontal && reverse ? rows - start.rows : 0, Math.max(0, (origin?.y ?? 1) - 1)),
    } as ResizeShift,
  }
}

/** 读取指定列数下的网格坐标，缺失时退回最后一组已保存坐标。 */
function savedGridPoint(node: Record<string, Json>, columns: number) {
  const saved = typeof node.pos === 'string' ? node.pos.split(';') : []
  let fallback: { x: number; y: number } | undefined
  for (const part of saved) {
    const match = part.trim().match(/^(\d+):(\d+),(\d+)$/)
    if (!match) continue
    const point = { x: Number(match[2]), y: Number(match[3]) }
    if (Number(match[1]) === columns) return point
    fallback = point
  }
  return fallback
}

/** 左/上边改尺寸后反向平移起点，网格、自由像素与固定像素坐标同步收紧到边界。 */
export function shiftResizeAnchor(desktop: Desktop, id: string, columns: number, metrics: ResizeMetrics, shift: ResizeShift): boolean {
  const found = findEntry(desktop, id)
  if (!found || (!shift.cols && !shift.rows)) return false
  const point = savedGridPoint(found.node, columns)
  if (point) writePosition(found.node, columns, Math.max(1, point.x - shift.cols), Math.max(1, point.y - shift.rows))
  const dx = shift.cols * (metrics.cell + metrics.gap)
  const dy = shift.rows * (metrics.cell + metrics.rowGap)
  for (const key of ['freePosition', 'pinnedPixel'] as const) {
    const value = found.node[key]
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue
    const current = value as Record<string, Json>
    found.node[key] = {
      ...current,
      x: Math.max(0, Number(current.x) - dx),
      y: Math.max(0, Number(current.y) - dy),
    }
  }
  return true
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
