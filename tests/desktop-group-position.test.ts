import { expect, it } from 'vitest'
import { groupPopoverPosition } from '../src/desktop/group-popover-position'

it('添加分组弹层在加号右侧居中，跟随侧栏滚动后的位置', () => {
  const size = { width: 260, height: 266 }
  expect(groupPopoverPosition({ left: 0, right: 50, top: 458, height: 50 }, size, 'left', { width: 1280, height: 720 })).toEqual({
    left: 62,
    top: 350,
  })
  expect(groupPopoverPosition({ left: 0, right: 50, top: 242, height: 50 }, size, 'left', { width: 1280, height: 720 })).toEqual({
    left: 62,
    top: 134,
  })
})

it('右侧侧栏反向定位，视口边缘不裁掉弹层', () => {
  const size = { width: 260, height: 266 }
  expect(groupPopoverPosition({ left: 1230, right: 1280, top: 650, height: 50 }, size, 'right', { width: 1280, height: 720 })).toEqual({
    left: 958,
    top: 446,
  })
  expect(groupPopoverPosition({ left: 0, right: 50, top: 0, height: 50 }, size, 'left', { width: 300, height: 400 })).toEqual({
    left: 32,
    top: 8,
  })
})
