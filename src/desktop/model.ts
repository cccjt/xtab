import type { Desktop, Json } from '../native-model'
import { addOfficialWidgetsForGroup } from './official-widgets'

/**
 * 桌面编辑操作：全部就地修改传入的桌面对象，调用方负责先克隆。
 * 条目只可能出现在分组 children 或一级文件夹 children 中（模型禁止文件夹嵌套），
 * 因此定位只需要两层，不做递归遍历。
 */
type Node = Record<string, Json>

/** 新条目标识，浏览器与 Node 都支持 randomUUID。 */
export function newId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `x${Date.now()}${Math.random()}`
}

/** 读取对象条目，非对象一律忽略，避免坏数据让编辑链路崩溃。 */
function asNode(value: Json): Node | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Node) : null
}

/** 分组数组，缺失时补空数组。 */
function groups(desktop: Desktop): Json[] {
  if (!Array.isArray(desktop.navConfig)) desktop.navConfig = []
  return desktop.navConfig as Json[]
}

/** 分组子项数组，缺失时补空数组。 */
function children(node: Node): Json[] {
  if (!Array.isArray(node.children)) node.children = []
  return node.children as Json[]
}

/** 条目所在位置：所在数组、下标、分组标识与所属文件夹。 */
export interface EntryLocation {
  list: Json[]
  index: number
  node: Node
  groupId: string
  folderId?: string
}

/** 按标识查找条目，支持一级文件夹内的子项。 */
export function findEntry(desktop: Desktop, id: string): EntryLocation | null {
  for (const groupValue of groups(desktop)) {
    const group = asNode(groupValue)
    if (!group) continue
    const groupId = typeof group.id === 'string' ? group.id : ''
    const list = children(group)
    for (let index = 0; index < list.length; index++) {
      const node = asNode(list[index])
      if (!node) continue
      if (node.id === id) return { list, index, node, groupId }
      if (node.type !== 'folder') continue
      const folderId = typeof node.id === 'string' ? node.id : ''
      const inner = children(node)
      for (let childIndex = 0; childIndex < inner.length; childIndex++) {
        const child = asNode(inner[childIndex])
        if (child?.id === id) return { list: inner, index: childIndex, node: child, groupId, folderId }
      }
    }
  }
  return null
}

/** 指定分组的子项数组；分组不存在返回 null。 */
export function groupList(desktop: Desktop, groupId: string): Json[] | null {
  for (const groupValue of groups(desktop)) {
    const group = asNode(groupValue)
    if (group && group.id === groupId) return children(group)
  }
  return null
}

/** 分组内条目下标，找不到返回 -1。 */
function indexOfEntry(list: Json[], id: string): number {
  return list.findIndex((value) => asNode(value)?.id === id)
}

/** 把条目移动到目标分组（可指定插到某个条目前），跨分组与文件夹移动共用。 */
export function moveEntry(desktop: Desktop, id: string, groupId: string, beforeId?: string): boolean {
  const source = findEntry(desktop, id)
  if (!source) return false
  const target = groupList(desktop, groupId)
  if (!target) return false
  if (source.folderId === undefined && beforeId === id) return false
  source.list.splice(source.index, 1)
  const before = beforeId ? indexOfEntry(target, beforeId) : -1
  target.splice(before >= 0 ? before : target.length, 0, source.node)
  return true
}

/** 把条目放进一级文件夹末尾。 */
export function moveIntoFolder(desktop: Desktop, id: string, folderId: string): boolean {
  const folder = findEntry(desktop, folderId)
  if (!folder || folder.node.type !== 'folder' || id === folderId) return false
  const source = findEntry(desktop, id)
  if (!source || source.folderId === folderId) return false
  source.list.splice(source.index, 1)
  children(folder.node).push(source.node)
  return true
}

/** 把两个条目合并成一个新文件夹，目标条目在前、被拖入的条目在后。 */
export function mergeIntoFolder(desktop: Desktop, sourceId: string, targetId: string): boolean {
  const source = findEntry(desktop, sourceId)
  const target = findEntry(desktop, targetId)
  if (!source || !target || sourceId === targetId) return false
  if (source.groupId !== target.groupId || source.folderId || target.folderId) return false
  source.list.splice(source.index, 1)
  const moved = findEntry(desktop, targetId)
  if (!moved) return false
  const folder: Node = {
    id: newId(),
    name: '新建文件夹',
    type: 'folder',
    size: '1x1',
    children: [moved.node, source.node],
  }
  moved.list.splice(moved.index, 1, folder)
  return true
}

/** 删除条目；文件夹连同内部条目一起删除。 */
export function removeEntry(desktop: Desktop, id: string): boolean {
  const found = findEntry(desktop, id)
  if (!found) return false
  found.list.splice(found.index, 1)
  return true
}

/** 释放文件夹时保留子项标识和配置，并按原版顺序追加到所属分组。 */
export function releaseFolder(desktop: Desktop, id: string): boolean {
  const found = findEntry(desktop, id)
  if (!found || found.node.type !== 'folder' || found.folderId) return false
  const items = children(found.node)
  found.list.splice(found.index, 1)
  found.list.push(...items)
  return true
}

/** 更新条目可编辑字段；尺寸使用原版行x列协议，非法值不覆盖已存配置。 */
export function updateEntry(
  desktop: Desktop,
  id: string,
  patch: { name?: string; url?: string; backgroundColor?: string; size?: string },
): boolean {
  const found = findEntry(desktop, id)
  if (!found) return false
  // 所有桌面条目名称都允许留空，图标文字另由 iconText 独立保存。
  if (typeof patch.name === 'string') found.node.name = patch.name.trim()
  if (typeof patch.url === 'string') found.node.url = patch.url.trim()
  if (typeof patch.backgroundColor === 'string') found.node.backgroundColor = patch.backgroundColor
  if (typeof patch.size === 'string' && /^[1-9]\d{0,2}x[1-9]\d{0,2}$/.test(patch.size)) found.node.size = patch.size
  return true
}

/** 新图标默认值：文字图标、蓝色背景，与原版新增行为一致。 */
export function createEntry(name = '新图标', url = ''): Node {
  return {
    id: newId(),
    name,
    type: 'icon',
    url,
    backgroundColor: '#3b82f6',
    iconText: name.slice(0, 3),
    view: 15,
    size: '1x1',
  }
}

/** 向分组末尾追加条目。 */
export function addEntry(desktop: Desktop, groupId: string, entry: Node): boolean {
  const list = groupList(desktop, groupId)
  if (!list) return false
  list.push(entry)
  return true
}

/** 新建分组，名称重复时不去重，与原版一致；新分组自带时钟与搜索框。 */
export function addGroup(desktop: Desktop, name: string): string {
  const id = newId()
  const group: Record<string, Json> = { id, name: name.trim() || '新建分组', icon: '', children: [] }
  const list = groups(desktop)
  list.push(group)
  addOfficialWidgetsForGroup(desktop, group, list.length - 1)
  return id
}

/** 重命名分组。 */
export function renameGroup(desktop: Desktop, groupId: string, name: string): boolean {
  for (const value of groups(desktop)) {
    const group = asNode(value)
    if (group && group.id === groupId && name.trim()) {
      group.name = name.trim()
      return true
    }
  }
  return false
}

/** 删除分组；至少保留一个分组，避免桌面变成空白。 */
export function removeGroup(desktop: Desktop, groupId: string): boolean {
  const list = groups(desktop)
  if (list.length <= 1) return false
  const index = list.findIndex((value) => asNode(value)?.id === groupId)
  if (index < 0) return false
  list.splice(index, 1)
  return true
}

/** 记录当前分组，刷新后保持；写入快照 storage 由宿主同步。 */
export function setActiveGroup(desktop: Desktop, groupId: string): void {
  if (!desktop.storage || typeof desktop.storage !== 'object' || Array.isArray(desktop.storage)) desktop.storage = {}
  ;(desktop.storage as Record<string, Json>).menuActiveId = groupId
}

/** 当前存储里记住的分组标识。 */
export function activeGroupId(desktop: Desktop): string {
  const storage = desktop.storage as Record<string, Json> | undefined
  const value = storage?.menuActiveId
  return typeof value === 'string' ? value : ''
}
