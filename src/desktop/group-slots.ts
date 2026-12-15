/** 桌面分组纵向轮播的槽位，单位为分组高度，可随循环切组向两端延伸。 */
export type GroupSlideDirection = 'next' | 'prev'

/** 按当前分组顺序初始化连续槽位。 */
export function normalizeGroupSlots(ids: string[]) {
  const slots: Record<string, number> = {}
  ids.forEach((id, index) => {
    slots[id] = index
  })
  return slots
}

/**
 * 滚轮切组前把目标分组放到当前分组的相邻槽位。
 * 目标已在相邻槽位时无需调整返回 null；否则返回新槽位表，由调用方无过渡地完成这次离屏换位。
 */
export function adjacentGroupSlots(slots: Record<string, number>, activeId: string, targetId: string, direction: GroupSlideDirection) {
  const active = slots[activeId]
  if (active === undefined || slots[targetId] === undefined) return null
  const target = active + (direction === 'next' ? 1 : -1)
  if (slots[targetId] === target) return null
  return { ...slots, [targetId]: target }
}
