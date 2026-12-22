import type { Desktop, Json } from '../native-model'
import { findEntry, groupList, newId } from './model'
import type { DragResult } from './grid-draggable'
import { GridStore, type GridCell } from './grid-store.js'
import { aloneInRows, groupEntries, flowEntries, placeEntries, type GridPlacement } from './layout'

/** 切换布局时保存固定网格的实际顺序，避免自由布局突然恢复旧空洞。 */
export function setAutoSort(desktop: Desktop, enabled: boolean, columnsFor: (id: string) => number) {
  const icon = (desktop.baseConfig.icon ||= {}) as Record<string, Json>
  for (const group of desktop.navConfig) {
    const id = String(group.id),
      columns = columnsFor(id)
    const entries = groupEntries(desktop, id).map((entry) => ({ ...entry, pos: '' }))
    for (const cell of placeEntries(entries, columns)) {
      const node = findEntry(desktop, cell.entry.id)?.node
      if (node) writePosition(node, columns, cell.x, cell.y)
    }
  }
  icon.autoSort = enabled
}

/** 与原版相同：小网址图标可合并，已有文件夹可接收网址与组件，禁止嵌套。 */
export function canMergeDrag(desktop: Desktop, sourceId: string, targetId: string): boolean {
  const source = findEntry(desktop, sourceId),
    target = findEntry(desktop, targetId)
  if (!source || !target || sourceId === targetId || source.node.url === 'xtab://add' || target.node.url === 'xtab://add') return false
  if (target.node.type === 'folder') return ['icon', 'text', 'component'].includes(String(source.node.type)) && source.folderId !== targetId
  return (
    !source.folderId &&
    !target.folderId &&
    ['icon', 'text'].includes(String(source.node.type)) &&
    (!source.node.size || source.node.size === '1x1') &&
    ['icon', 'text'].includes(String(target.node.type))
  )
}

/** 只替换当前列数的位置串，保留其他屏幕宽度下保存的坐标。 */
export function writePosition(node: Record<string, Json>, columns: number, x: number, y: number) {
  const saved = typeof node.pos === 'string' ? node.pos.split(';').filter((value) => value && !value.trim().startsWith(columns + ':')) : []
  saved.push(`${columns}:${x},${y}`)
  node.pos = saved.join(';')
  // 已迁入整页画布的条目同时更新网格坐标，自由像素坐标保持独立。
  if (typeof node.gridPosition === 'string') node.gridPosition = node.pos
}

/** 固定布局条目保存格位：独占行居中的组件写入居中列位，其余保留实际格位。 */
export function pinnedGridPosition(cell: GridPlacement, cells: GridPlacement[], columns: number) {
  const x = aloneInRows(cell, cells, columns) ? Math.max(1, Math.round(1 + (columns - cell.w) / 2)) : cell.x
  return { columns, x, y: cell.y }
}

/**
 * 固定布局删除/移除条目前把当前显示位置固定到当前列数。
 * 否则屏幕宽度与保存坐标列数不一致时，删除任意图标都会按流式排布重新计算，
 * 导致其余图标整片跳到别的行列。
 */
export function pinGroupLayout(desktop: Desktop, groupId: string, columns: number): void {
  if (!(columns > 0)) return
  const cells = flowEntries(groupEntries(desktop, groupId), columns)
  for (const cell of cells) {
    const found = findEntry(desktop, cell.entry.id)
    if (!found || found.folderId) continue
    const position = pinnedGridPosition(cell, cells, columns)
    writePosition(found.node, columns, position.x, position.y)
  }
}

/** 接收原版引擎结果；快照层只处理数据移动，不重新计算指针意图。 */
export function applyDrag(desktop: Desktop, result: DragResult, activeGroup: string, columns: number, folderId?: string) {
  const source = findEntry(desktop, result.dragId)
  if (!source) return
  const targetId = result.willFolder
    ? result.willFolderTargetId
    : result.toDraggableId === 'folder'
      ? result.folderData?.replaceId
      : undefined
  if (targetId && canMergeDrag(desktop, result.dragId, targetId)) {
    const target = findEntry(desktop, targetId)!
    source.list.splice(source.index, 1)
    if (target.node.type === 'folder') (target.node.children as Json[]).push(source.node)
    else {
      const index = target.list.indexOf(target.node)
      const position = target.node.pos
      delete target.node.pos
      target.list.splice(index, 1, {
        id: String(result.folderData?.folder.id || newId()),
        name: '文件夹',
        type: 'folder',
        size: '1x1',
        children: [target.node, source.node],
        ...(position ? { pos: position } : {}),
        ...(target.node.gridPosition ? { gridPosition: target.node.gridPosition } : {}),
        ...(target.node.freePosition ? { freePosition: target.node.freePosition } : {}),
      })
    }
    return
  }
  const folder = folderId && result.toDraggableId === 'folder' ? findEntry(desktop, folderId) : null
  const target = folder ? (folder.node.children as Json[]) : groupList(desktop, activeGroup)
  if (!target) return
  source.list.splice(source.index, 1)
  const crossGroupWithoutPlacement = source.groupId !== activeGroup && !result.gridPlaced && !folder
  const index = crossGroupWithoutPlacement ? target.length : Math.max(0, Math.min(result.toIndex, target.length))
  target.splice(index, 0, source.node)
  if (result.layoutMode === 'sparse')
    for (const cell of result.movedItems || []) {
      const found = findEntry(desktop, cell.id)
      if (found && !found.folderId) writePosition(found.node, columns, cell.x, cell.y)
    }
}

/**
 * 多选整组移动：选中项按同一位移落到目标格，彼此相对位置不变；
 * 被覆盖的未选中项沿用单图标拖动的规则向右顺延，行末放不下则换行。
 */
export function applyGroupGridMove(
  cells: GridCell[],
  targets: Map<string, { x: number; y: number }>,
  columns: number,
): { cells: GridCell[]; changed: GridCell[] } {
  const store = new GridStore(columns)
  const overlaps = (a: GridCell, b: GridCell) =>
    a.id !== b.id && !(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y)
  const selected = new Set(targets.keys())
  // 未选中项留在原位；选中项作为固定障碍落在新格，顺延时不会被同组其他项挤走。
  for (const cell of cells) if (!selected.has(cell.id)) store.add({ ...cell })
  const anchors: GridCell[] = []
  for (const cell of cells) {
    const target = targets.get(cell.id)
    if (!target) continue
    const moved = {
      id: cell.id,
      x: Math.max(1, Math.min(Math.round(target.x), Math.max(columns - cell.w + 1, 1))),
      y: Math.max(1, Math.round(target.y)),
      w: cell.w,
      h: cell.h,
    }
    // 已落定的选中项作为障碍不被挤走，落点撞上它们时该选中项留在原位。
    if (store.getAll().some((other) => other.fixed && overlaps(moved, other))) {
      anchors.push(store.add({ ...cell, fixed: true }))
      continue
    }
    anchors.push(store.add({ ...moved, fixed: true }))
  }
  const changed = new Map<string, GridCell>()
  for (const anchor of anchors) changed.set(anchor.id, anchor)
  // 逐个把与选中项新位置相交的未选中项推到右侧空位；碰撞链复用 GridStore.move。
  for (let guard = 0; guard <= cells.length * columns; guard++) {
    const hit = store.getAll().find((cell) => !cell.fixed && anchors.some((anchor) => overlaps(cell, anchor)))
    if (!hit) break
    const next = { ...hit }
    do {
      next.x++
      if (next.x + next.w > columns + 1) {
        next.x = 1
        next.y++
      }
    } while (store.getAll().some((cell) => cell.fixed && overlaps(next, cell)))
    const moved = store.move(hit.id, next.x, next.y)
    if (!moved.length) break
    for (const cell of moved) changed.set(cell.id, cell)
  }
  return { cells: store.getAll(), changed: [...changed.values()] }
}
