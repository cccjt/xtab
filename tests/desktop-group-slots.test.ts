import { expect, it } from 'vitest'
import { adjacentGroupSlots, normalizeGroupSlots } from '../src/desktop/group-slots'

it('向下循环切组时目标分组提前位于当前分组下一槽位', () => {
  const slots = normalizeGroupSlots(['a', 'b', 'c'])
  expect(adjacentGroupSlots(slots, 'a', 'b', 'next')).toBeNull()
  expect(adjacentGroupSlots(slots, 'c', 'a', 'next')).toEqual({ a: 3, b: 1, c: 2 })
  // 不修改传入槽位表
  expect(slots).toEqual({ a: 0, b: 1, c: 2 })
})

it('连续向下循环切组时目标始终从下方相邻槽位进入，不反向回滚', () => {
  let slots = normalizeGroupSlots(['a', 'b', 'c'])
  let active = 'a'
  const snapped: (number | null)[] = []
  for (const target of ['b', 'c', 'a', 'b', 'c', 'a']) {
    const next = adjacentGroupSlots(slots, active, target, 'next')
    snapped.push(next ? next[target] : null)
    if (next) slots = next
    expect(slots[target]).toBe(slots[active] + 1)
    active = target
  }
  expect(snapped).toEqual([null, null, 3, 4, 5, 6])
  expect(new Set(Object.values(slots)).size).toBe(3)
})

it('向上循环切组时目标分组提前位于当前分组上一槽位', () => {
  const slots = normalizeGroupSlots(['a', 'b', 'c'])
  expect(adjacentGroupSlots(slots, 'a', 'c', 'prev')).toEqual({ a: 0, b: 1, c: -1 })
  let current = adjacentGroupSlots(slots, 'a', 'c', 'prev')!
  current = adjacentGroupSlots(current, 'c', 'b', 'prev')!
  expect(current).toEqual({ a: 0, b: -2, c: -1 })
  expect(current.b).toBe(current.c - 1)
})
