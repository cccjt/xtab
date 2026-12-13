import { beforeEach, expect, it } from 'vitest'
import {
  cardMenuItems,
  clearCardMenu,
  invokeCardMenu,
  normalizeCardMenuItem,
  registerCardMenu,
  unregisterCardMenu,
  updateCardMenu,
} from '../native/script-card-menu.js'

const first = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee:1',
  second = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee:2'

beforeEach(() => {
  for (const entry of [...cardMenuItems.keys()]) clearCardMenu(entry)
})

it('菜单项只接受合法 ID 与短文本', () => {
  expect(normalizeCardMenuItem({ id: 'short', label: '属性' })).toBeNull()
  expect(normalizeCardMenuItem({ id: first, label: '  ' })).toBeNull()
  expect(normalizeCardMenuItem({ id: first, label: 'x'.repeat(41) })).toBeNull()
  expect(normalizeCardMenuItem({ id: first, label: ' 属性 ', title: '打开设置' })).toMatchObject({
    key: 'card:' + first,
    label: '属性',
    title: '打开设置',
    disabled: false,
    divider: false,
  })
})

it('注册、更新与点击回调按条目隔离，移除后不再触发', () => {
  let clicks = 0
  expect(registerCardMenu('entry-a', { id: first, label: '属性' }, () => clicks++)).toBe(true)
  expect(registerCardMenu('entry-b', { id: second, label: '设置' }, () => clicks++)).toBe(true)
  expect(cardMenuItems.get('entry-a')?.map((item) => item.label)).toEqual(['属性'])
  expect(cardMenuItems.get('entry-b')?.map((item) => item.label)).toEqual(['设置'])
  expect(updateCardMenu('entry-a', first, { label: '设置', disabled: true })).toBe(true)
  expect(updateCardMenu('entry-a', first, { id: second })).toBe(false)
  expect(cardMenuItems.get('entry-a')?.[0]).toMatchObject({ label: '设置', disabled: true })
  expect(invokeCardMenu('card:' + first)).toBe(true)
  expect(clicks).toBe(1)
  expect(unregisterCardMenu('entry-a', first)).toBe(true)
  expect(invokeCardMenu('card:' + first)).toBe(false)
  expect(clicks).toBe(1)
  expect(cardMenuItems.has('entry-a')).toBe(false)
})

it('单条目最多 16 项，清空后回调全部释放', () => {
  let clicks = 0
  for (let index = 0; index < 16; index++)
    expect(registerCardMenu('entry', { id: `aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee:${index}`, label: '项' + index }, () => clicks++)).toBe(
      true,
    )
  expect(registerCardMenu('entry', { id: second, label: '第十七项' }, () => clicks++)).toBe(false)
  expect(cardMenuItems.get('entry')).toHaveLength(16)
  clearCardMenu('entry')
  expect(cardMenuItems.has('entry')).toBe(false)
  expect(invokeCardMenu('card:' + first)).toBe(false)
  expect(clicks).toBe(0)
})
