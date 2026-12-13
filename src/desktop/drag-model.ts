import type { Desktop, Json } from '../native-model'
import { findEntry, groupList, newId } from './model'
import type { DragResult } from './grid-draggable'
import { groupEntries, placeEntries } from './layout'

/** 切换布局时保存固定网格的实际顺序，避免自由布局突然恢复旧空洞。 */
export function setAutoSort(desktop: Desktop, enabled: boolean, columnsFor: (id: string) => number) {
  const icon = (desktop.baseConfig.icon ||= {}) as Record<string, Json>
  for (const group of desktop.navConfig) {
    const id = String(group.id),
      columns = columnsFor(id)
    const entries = groupEntries(desktop, id).map((entry) => (entry.pinnedId ? entry : { ...entry, pos: '' }))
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
  // 固定项不能被合并或成为合并目标，需先取消固定。
  if (source.node.pinnedId || target.node.pinnedId) return false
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

/** 接收原版引擎结果；快照层只处理数据移动，不重新计算指针意图。 */
export function applyDrag(desktop: Desktop, result: DragResult, activeGroup: string, columns: number, folderId?: string) {
  const source = findEntry(desktop, result.dragId)
  if (!source || source.node.pinnedId) return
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
      if (found && !found.folderId && !found.node.pinnedId) writePosition(found.node, columns, cell.x, cell.y)
    }
}
