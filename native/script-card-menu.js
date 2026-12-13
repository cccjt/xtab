import { reactive } from 'vue'

// 脚本组件按桌面条目注册的自定义右键菜单项；宿主菜单读取此表并在点击时回调沙箱。
export const cardMenuItems = reactive(new Map())
const clickHandlers = new Map()

/** 宿主动作键，统一加前缀避免与内置菜单项重名。 */
export function cardMenuKey(id) {
  return 'card:' + String(id)
}

/** 校验并规范化脚本提交的菜单项，非法内容不进入宿主菜单。 */
export function normalizeCardMenuItem(item) {
  if (!item || typeof item !== 'object') return null
  const id = typeof item.id === 'string' && /^[a-zA-Z0-9:-]{8,96}$/.test(item.id) ? item.id : ''
  const label = typeof item.label === 'string' ? item.label.trim() : ''
  if (!id || !label || label.length > 40) return null
  // 文字通过 Vue 插值渲染，标题只作为原生 tooltip，不解析为 HTML。
  const title = typeof item.title === 'string' ? item.title.trim().slice(0, 80) : ''
  return { key: cardMenuKey(id), id, label, title, disabled: item.disabled === true, divider: item.divider === true }
}

/** 注册一项菜单，单条目最多 16 项，重复 ID 不覆盖。 */
export function registerCardMenu(entryId, item, onClick) {
  const normalized = normalizeCardMenuItem(item)
  if (typeof entryId !== 'string' || !entryId || !normalized || typeof onClick !== 'function') return false
  const list = cardMenuItems.get(entryId) || []
  if (list.length >= 16 || list.some((current) => current.key === normalized.key)) return false
  cardMenuItems.set(entryId, [...list, normalized])
  clickHandlers.set(normalized.key, onClick)
  return true
}

/** 修改已注册菜单项的显示字段，不允许改 ID。 */
export function updateCardMenu(entryId, id, patch) {
  const list = cardMenuItems.get(entryId)
  if (!list || !patch || typeof patch !== 'object') return false
  const key = cardMenuKey(id),
    index = list.findIndex((item) => item.key === key)
  if (index < 0) return false
  const next = normalizeCardMenuItem({ ...list[index], ...patch })
  if (!next || next.id !== list[index].id) return false
  const updated = list.slice()
  updated[index] = next
  cardMenuItems.set(entryId, updated)
  return true
}

/** 移除一项菜单并释放对应回调。 */
export function unregisterCardMenu(entryId, id) {
  const list = cardMenuItems.get(entryId)
  if (!list) return false
  const key = cardMenuKey(id)
  if (!list.some((item) => item.key === key)) return false
  const remaining = list.filter((item) => item.key !== key)
  if (remaining.length) cardMenuItems.set(entryId, remaining)
  else cardMenuItems.delete(entryId)
  clickHandlers.delete(key)
  return true
}

/** 清空条目的全部自定义菜单项，用于脚本停止、重启或组件删除。 */
export function clearCardMenu(entryId) {
  const list = cardMenuItems.get(entryId) || []
  for (const item of list) clickHandlers.delete(item.key)
  if (list.length) cardMenuItems.delete(entryId)
}

/** 宿主选中自定义项后回调对应脚本实例。 */
export function invokeCardMenu(key) {
  const handler = clickHandlers.get(String(key))
  if (typeof handler !== 'function') return false
  handler()
  return true
}
