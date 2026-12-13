import type { Desktop, Json } from '../native-model'
import { findEntry, newId } from './model'
import { groupEntries, placeEntries, readEntry, type DesktopEntry } from './layout'
import { writePosition } from './drag-model'

type Node = Record<string, Json>

/** 固定关联只存在于桌面顶层；每个页面保留独立 ID，兼容快照校验和组件实例。 */
function nodes(desktop: Desktop): Node[] {
  return desktop.navConfig.flatMap((group) =>
    Array.isArray(group.children)
      ? group.children.filter((item): item is Node => !!item && typeof item === 'object' && !Array.isArray(item))
      : [],
  )
}

/** JSON 深拷贝保证取消固定后的组件配置互不引用。 */
function copy(node: Node): Node {
  return JSON.parse(JSON.stringify(node)) as Node
}

/** 固定层始终渲染原条目，分页或分组重排不改变组件实例身份。 */
export function pinnedEntries(desktop: Desktop): DesktopEntry[] {
  const linked = new Map<string, Node[]>()
  for (const node of nodes(desktop)) {
    if (typeof node.pinnedId !== 'string' || !node.pinnedId) continue
    const siblings = linked.get(node.pinnedId) || []
    siblings.push(node)
    linked.set(node.pinnedId, siblings)
  }
  return [...linked.values()].flatMap((siblings) => {
    const source =
      siblings.find((node) => node.id === node.pinnedSourceId) || siblings.sort((a, b) => String(a.id).localeCompare(String(b.id)))[0]
    const entry = readEntry(source)
    return entry ? [entry] : []
  })
}

/** 固定当前实际网格位置；满员页面提前拒绝，不能留下部分复制结果。 */
export function pinEntry(
  desktop: Desktop,
  id: string,
  columns: number,
  x: number,
  y: number,
  offset = { x: 0, y: 0 },
  pixel?: { x: number; y: number },
): boolean {
  const found = findEntry(desktop, id)
  if (!found || found.folderId || found.node.type === 'folder' || found.node.pinnedId || found.node.url === 'xtab://add') return false
  if (![columns, x, y].every((value) => Number.isInteger(value) && value > 0)) return false
  if (desktop.navConfig.some((group) => group.id !== found.groupId && Array.isArray(group.children) && group.children.length >= 200))
    return false
  writePosition(found.node, columns, x, y)
  // 跨页只是同一组件的多个入口；解除位置固定后仍沿用业务存储，避免便签等内容丢失。
  if (found.node.component === 'xtabScript') found.node.scriptStorageId ||= found.node.id
  found.node.pinnedId = newId()
  found.node.pinnedSourceId = found.node.id
  found.node.pinnedPosition = found.node.pos
  // 网格坐标仍用于占位，固定时的滚动偏移用于独立显示层保持当前屏幕位置。
  found.node.pinnedOffset = { x: Math.max(0, offset.x), y: Math.max(0, offset.y) }
  // 全屏画布固定屏幕像素点，切换网格/像素布局仍保持同一位置。
  if (pixel) found.node.pinnedPixel = { x: Math.max(0, pixel.x), y: Math.max(0, pixel.y) }
  for (const group of desktop.navConfig) {
    if (group.id === found.groupId) continue
    if (!Array.isArray(group.children)) group.children = []
    group.children.push({ ...copy(found.node), id: newId() })
  }
  return true
}

/** 只解除关联，不删除任何页面的条目，保留最后固定坐标。 */
export function unpinEntry(desktop: Desktop, id: string): boolean {
  const key = findEntry(desktop, id)?.node.pinnedId
  if (!key) return false
  for (const node of nodes(desktop)) {
    if (node.pinnedId !== key) continue
    node.pos = node.pinnedPosition || node.pos || ''
    if (node.pinnedPixel) node.freePosition = copy(node.pinnedPixel as Node)
    delete node.pinnedId
    delete node.pinnedSourceId
    delete node.pinnedPosition
    delete node.pinnedOffset
    delete node.pinnedPixel
  }
  return true
}

/**
 * 编辑提交后同步关联项：删除页面不传播删除，删除固定项才会移除各页副本。
 * 固定坐标独立于引擎的碰撞结果，普通拖动或重排不能修改它。
 */
export function reconcilePinnedEntries(desktop: Desktop, previous: Desktop): void {
  const current = nodes(desktop)
  const before = nodes(previous)
  const keys = new Set(current.map((node) => node.pinnedId).filter((key): key is string => typeof key === 'string' && !!key))
  for (const key of keys) {
    const siblings = current.filter((node) => node.pinnedId === key)
    const old = before.filter((node) => node.pinnedId === key)
    // 整组解除关联时 keys 中已不存在此项，不会把保留副本误判为删除。
    const removed = old.some((node) => {
      const location = findEntry(previous, String(node.id))!
      return desktop.navConfig.some((group) => group.id === location.groupId) && !findEntry(desktop, String(node.id))
    })
    if (removed) {
      for (const group of desktop.navConfig)
        if (Array.isArray(group.children))
          group.children = group.children.filter(
            (node) => !(node && typeof node === 'object' && !Array.isArray(node) && node.pinnedId === key),
          )
      continue
    }
    // 位置变动不算内容编辑，避免被碰撞项覆盖用户在另一页的编辑。
    const content = (node: Node) => JSON.stringify({ ...node, id: '', pos: '' })
    const source =
      siblings.find((node) => {
        const prior = old.find((item) => item.id === node.id)
        return prior && content(prior) !== content(node)
      }) || siblings[0]
    for (const group of desktop.navConfig) {
      if (!Array.isArray(group.children)) group.children = []
      const sibling = siblings.find((node) => group.children && (group.children as Json[]).includes(node))
      if (sibling) {
        const id = sibling.id
        Object.assign(sibling, copy(source), { id, pos: source.pinnedPosition || source.pos || '' })
      } else if (group.children.length < 200) {
        group.children.push({ ...copy(source), id: newId(), pos: source.pinnedPosition || source.pos || '' })
      }
    }
  }
}

/** 自动布局忽略普通项历史坐标，固定项始终优先占位；自由布局兼容旧列数。 */
export function desktopPlacements(desktop: Desktop, groupId: string, columns: number, mode: 'dense' | 'sparse') {
  const entries = groupEntries(desktop, groupId)
  return placeEntries(mode === 'dense' ? entries.map((entry) => (entry.pinnedId ? entry : { ...entry, pos: '' })) : entries, columns, true)
}
