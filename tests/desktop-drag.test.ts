import { describe, expect, it } from 'vitest'
import { createDesktop, type Desktop, type Json } from '../src/native-model'
import { applyDrag, applyGroupGridMove, canMergeDrag, writePosition, setAutoSort } from '../src/desktop/drag-model'
import type { DragResult } from '../src/desktop/grid-draggable'
import { GridStore } from '../src/desktop/grid-store.js'
import { groupEntries, placeEntries } from '../src/desktop/layout'

/** 同时覆盖真实拖放落库、文件夹边界与自由布局碰撞，避免只测 DOM 类名。 */
const icon = (id: string, size = '1x1') => ({ id, name: id, size, type: 'icon', url: 'https://example.com' })
it('切换布局保留当前固定排列及其他屏幕的坐标', () => {
  const desktop = fixture()
  desktop.navConfig[0].children[0].pos = '8:4,6;4:2,2'
  setAutoSort(desktop, false, () => 8)
  expect((desktop.baseConfig.icon as Record<string, Json>).autoSort).toBe(false)
  expect(desktop.navConfig[0].children[0].pos).toBe('4:2,2;8:1,1')
  desktop.navConfig[0].children[0].pos = '4:2,2;8:4,6'
  setAutoSort(desktop, true, () => 8)
  expect(desktop.navConfig[0].children[0].pos).toBe('4:2,2;8:1,1')
  expect(desktop.navConfig[0].children[2].pos).toBe('8:3,1')
})
function fixture() {
  const desktop = createDesktop()
  desktop.navConfig = [
    {
      id: 'a',
      name: 'A',
      children: [
        icon('one'),
        icon('two'),
        icon('wide', '1x2'),
        { id: 'folder', name: 'folder', type: 'folder', children: [icon('child')] },
      ],
    },
    { id: 'b', name: 'B', children: [] },
  ]
  return desktop as Desktop & { navConfig: { id: string; name: string; children: Record<string, Json>[] }[] }
}
const drop = (overrides: Partial<DragResult> = {}): DragResult => ({
  dragId: 'one',
  fromDraggableId: 'a',
  toDraggableId: 'a',
  fromIndex: 0,
  toIndex: 2,
  willFolder: false,
  willFolderTargetId: '',
  layoutMode: 'dense',
  gridPlaced: false,
  moved: true,
  movedItems: [],
  ...overrides,
})
describe('原版拖拽结果适配', () => {
  it('排序使用排除原条目后的占位索引', () => {
    const desktop = fixture()
    applyDrag(desktop, drop(), 'a', 8)
    expect(desktop.navConfig[0].children.map((item) => item.id)).toEqual(['two', 'wide', 'one', 'folder'])
  })
  it('悬停合并保留配置与目标位置且不丢失其他条目', () => {
    const desktop = fixture()
    desktop.navConfig[0].children[1].pos = '8:2,1'
    applyDrag(desktop, drop({ willFolder: true, willFolderTargetId: 'two' }), 'a', 8)
    const folder = desktop.navConfig[0].children[0]
    expect(folder.type).toBe('folder')
    expect(folder.pos).toBe('8:2,1')
    expect((folder.children as Record<string, Json>[]).map((item) => item.id)).toEqual(['two', 'one'])
    expect(desktop.navConfig[0].children).toHaveLength(3)
  })
  it('文件夹内部排序与移出仍保持唯一条目', () => {
    const desktop = fixture()
    applyDrag(desktop, drop({ willFolder: true, willFolderTargetId: 'folder' }), 'a', 8)
    applyDrag(desktop, drop({ fromDraggableId: 'folder', toDraggableId: 'folder', toIndex: 0 }), 'a', 8, 'folder')
    expect((desktop.navConfig[0].children[2].children as Record<string, Json>[]).map((item) => item.id)).toEqual(['one', 'child'])
    applyDrag(desktop, drop({ fromDraggableId: 'folder', toIndex: 0 }), 'a', 8)
    expect(desktop.navConfig[0].children[0].id).toBe('one')
    expect((desktop.navConfig[0].children[3].children as Record<string, Json>[]).map((item) => item.id)).toEqual(['child'])
  })
  it('悬停展开的临时文件夹在真正落入弹层时创建，离开预览则不合并', () => {
    const desktop = fixture()
    const folderData = { folder: { id: 'preview' }, replaceId: 'two' }
    applyDrag(desktop, drop({ toDraggableId: 'folder', folderData }), 'a', 8, 'preview')
    expect(desktop.navConfig[0].children[0].id).toBe('preview')
    expect((desktop.navConfig[0].children[0].children as Record<string, Json>[]).map((item) => item.id)).toEqual(['two', 'one'])
    const other = fixture()
    applyDrag(other, drop({ folderData }), 'a', 8)
    expect(other.navConfig[0].children).toHaveLength(4)
    expect(other.navConfig[0].children[2].id).toBe('one')
  })
  it('跨组未明确落格时追加到目标组', () => {
    const desktop = fixture()
    desktop.navConfig[1].children.push(icon('existing'))
    applyDrag(desktop, drop({ toDraggableId: 'b', toIndex: 0 }), 'b', 8)
    expect(desktop.navConfig[1].children.map((item) => item.id)).toEqual(['existing', 'one'])
  })
  it('禁止文件夹嵌套、文件夹内部互相合并及大图标发起合并', () => {
    const desktop = fixture()
    expect(canMergeDrag(desktop, 'folder', 'two')).toBe(false)
    expect(canMergeDrag(desktop, 'child', 'two')).toBe(false)
    expect(canMergeDrag(desktop, 'wide', 'two')).toBe(false)
    expect(canMergeDrag(desktop, 'wide', 'folder')).toBe(true)
  })
  it('自由布局只更新当前屏幕列数对应的位置', () => {
    const desktop = fixture()
    desktop.navConfig[0].children[0].pos = '4:1,2;8:1,1'
    applyDrag(desktop, drop({ layoutMode: 'sparse', movedItems: [{ id: 'one', x: 3, y: 2, w: 1, h: 1 }] }), 'a', 8)
    expect(desktop.navConfig[0].children[2].pos).toBe('4:1,2;8:3,2')
    writePosition(desktop.navConfig[0].children[2], 8, 4, 3)
    expect(desktop.navConfig[0].children[2].pos).toBe('4:1,2;8:4,3')
  })
  it('原版碰撞排布保持所有图标互不重叠', () => {
    const store = new GridStore(4)
    store.add({ id: 'a', x: 1, y: 1, w: 2, h: 2 })
    store.add({ id: 'b', x: 3, y: 1, w: 2, h: 1 })
    const moved = store.clone()
    moved.move('a', 3, 1)
    expect(store.get('a')?.x).toBe(1)
    expect(moved.get('a')?.x).toBe(3)
    const [a, b] = moved.getAll()
    expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true)
  })
})

/** 碰撞应按阅读顺序向右推移，不受拖入方向或左侧空位影响。 */
describe('自由布局碰撞向右顺延', () => {
  it.each([
    [1, 2],
    [5, 2],
    [3, 1],
    [3, 3],
  ])('从 (%i, %i) 拖入时被碰撞图标都向右移动', (x, y) => {
    const store = new GridStore(6)
    store.add({ id: 'drag', x, y, w: 1, h: 1 })
    store.add({ id: 'hit', x: 3, y: 2, w: 1, h: 1 })
    expect(store.move('drag', 3, 2)).toEqual([
      { id: 'drag', x: 3, y: 2, w: 1, h: 1 },
      { id: 'hit', x: 4, y: 2, w: 1, h: 1 },
    ])
  })

  it('连续碰撞逐个右移，行末换行并继续推动下一行图标', () => {
    const store = new GridStore(4)
    for (const cell of [
      { id: 'drag', x: 1, y: 1 },
      { id: 'hit', x: 3, y: 1 },
      { id: 'right', x: 4, y: 1 },
      { id: 'next-row', x: 1, y: 2 },
      { id: 'far', x: 4, y: 4 },
    ])
      store.add({ ...cell, w: 1, h: 1 })
    expect(store.move('drag', 3, 1)).toEqual([
      { id: 'drag', x: 3, y: 1, w: 1, h: 1 },
      { id: 'hit', x: 4, y: 1, w: 1, h: 1 },
      { id: 'right', x: 1, y: 2, w: 1, h: 1 },
      { id: 'next-row', x: 2, y: 2, w: 1, h: 1 },
    ])
    expect(store.get('far')).toEqual({ id: 'far', x: 4, y: 4, w: 1, h: 1 })
  })

  it('多格组件向右让位时保持完整尺寸并推动右侧图标', () => {
    const store = new GridStore(8)
    store.add({ id: 'drag', x: 1, y: 1, w: 2, h: 2 })
    store.add({ id: 'wide', x: 3, y: 2, w: 2, h: 2 })
    store.add({ id: 'right', x: 5, y: 2, w: 1, h: 1 })
    expect(store.move('drag', 3, 2)).toEqual([
      { id: 'drag', x: 3, y: 2, w: 2, h: 2 },
      { id: 'wide', x: 5, y: 2, w: 2, h: 2 },
      { id: 'right', x: 7, y: 2, w: 1, h: 1 },
    ])
  })

  it('多格组件在右边界换行时避开拖动项仍占用的下一行', () => {
    const store = new GridStore(4)
    store.add({ id: 'drag', x: 1, y: 1, w: 4, h: 2 })
    store.add({ id: 'wide', x: 3, y: 3, w: 2, h: 2 })
    expect(store.move('drag', 1, 3)).toEqual([
      { id: 'drag', x: 1, y: 3, w: 4, h: 2 },
      { id: 'wide', x: 1, y: 5, w: 2, h: 2 },
    ])
  })

  it('无碰撞仅移动拖动项，重复落位不产生移动记录', () => {
    const store = new GridStore(4)
    store.add({ id: 'drag', x: 1, y: 1, w: 1, h: 1 })
    store.add({ id: 'far', x: 4, y: 4, w: 1, h: 1 })
    expect(store.move('drag', 2, 2)).toEqual([{ id: 'drag', x: 2, y: 2, w: 1, h: 1 }])
    expect(store.move('drag', 2, 2)).toEqual([])
    expect(store.get('far')).toEqual({ id: 'far', x: 4, y: 4, w: 1, h: 1 })
  })

  it('同时碰撞多行图标按位置向右移动，不受列表顺序影响', () => {
    const store = new GridStore(6)
    store.add({ id: 'drag', x: 1, y: 1, w: 2, h: 2 })
    store.add({ id: 'lower', x: 3, y: 3, w: 1, h: 1 })
    store.add({ id: 'upper', x: 3, y: 2, w: 1, h: 1 })
    expect(store.move('drag', 3, 2)).toEqual([
      { id: 'drag', x: 3, y: 2, w: 2, h: 2 },
      { id: 'upper', x: 5, y: 2, w: 1, h: 1 },
      { id: 'lower', x: 5, y: 3, w: 1, h: 1 },
    ])
  })

  it('右移后的碰撞链保存再渲染位置一致，其他屏幕的位置保留', () => {
    const desktop = fixture()
    desktop.navConfig[0].children = [
      { ...icon('one'), pos: '8:1,1;4:1,2' },
      { ...icon('two'), pos: '8:2,1;4:2,2' },
      { ...icon('three'), pos: '8:3,1;4:3,2' },
    ]
    const store = new GridStore(8)
    for (const cell of placeEntries(groupEntries(desktop, 'a'), 8)) {
      store.add({ id: cell.entry.id, x: cell.x, y: cell.y, w: cell.w, h: cell.h })
    }
    const movedItems = store.move('one', 2, 1)
    applyDrag(desktop, drop({ layoutMode: 'sparse', gridPlaced: true, toIndex: 0, movedItems }), 'a', 8)
    expect(desktop.navConfig[0].children.map((item) => item.pos)).toEqual(['4:1,2;8:2,1', '4:2,2;8:3,1', '4:3,2;8:4,1'])
    expect(placeEntries(groupEntries(desktop, 'a'), 8).map((cell) => [cell.entry.id, cell.x, cell.y])).toEqual([
      ['one', 2, 1],
      ['two', 3, 1],
      ['three', 4, 1],
    ])
  })
})

/** 框选整组拖动：同组保持相对位置，未选中项按原规则让位。 */
describe('多选整组网格移动', () => {
  const cells = [
    { id: 'a', x: 1, y: 1, w: 1, h: 1 },
    { id: 'b', x: 1, y: 2, w: 1, h: 1 },
    { id: 'c', x: 3, y: 1, w: 1, h: 1 },
    { id: 'd', x: 4, y: 2, w: 1, h: 1 },
  ]
  it('两个选中项同时右移一格，被撞项顺延且其他项不动', () => {
    const result = applyGroupGridMove(
      cells,
      new Map([
        ['a', { x: 2, y: 1 }],
        ['b', { x: 2, y: 2 }],
      ]),
      6,
    )
    expect(Object.fromEntries(result.cells.map((cell) => [cell.id, `${cell.x},${cell.y}`]))).toEqual({
      a: '2,1',
      b: '2,2',
      c: '3,1',
      d: '4,2',
    })
    expect(result.changed.map((cell) => cell.id).sort()).toEqual(['a', 'b'])
  })
  it('目标格被未选中项占用时碰撞链向右推移并在行末换行', () => {
    const result = applyGroupGridMove(
      [
        { id: 'a', x: 1, y: 1, w: 1, h: 1 },
        { id: 'b', x: 2, y: 1, w: 1, h: 1 },
        { id: 'c', x: 3, y: 1, w: 1, h: 1 },
        { id: 'd', x: 4, y: 1, w: 1, h: 1 },
        { id: 'next', x: 1, y: 2, w: 1, h: 1 },
      ],
      new Map([
        ['a', { x: 3, y: 1 }],
        ['b', { x: 4, y: 1 }],
      ]),
      4,
    )
    expect(Object.fromEntries(result.cells.map((cell) => [cell.id, `${cell.x},${cell.y}`]))).toEqual({
      a: '3,1',
      b: '4,1',
      c: '2,2',
      d: '1,2',
      next: '3,2',
    })
  })
  it('多格组件整组移动保持尺寸且越界横坐标收回', () => {
    const result = applyGroupGridMove(
      [
        { id: 'wide', x: 1, y: 1, w: 2, h: 2 },
        { id: 'small', x: 3, y: 1, w: 1, h: 1 },
        { id: 'far', x: 5, y: 4, w: 1, h: 1 },
      ],
      new Map([['wide', { x: 12, y: 2 }]]),
      8,
    )
    expect(result.cells.find((cell) => cell.id === 'wide')).toMatchObject({ x: 7, y: 2, w: 2, h: 2 })
    expect(result.cells.find((cell) => cell.id === 'small')).toMatchObject({ x: 3, y: 1, w: 1, h: 1 })
    expect(result.cells.find((cell) => cell.id === 'far')).toMatchObject({ x: 5, y: 4 })
  })
  it('落点撞到固定项时该选中项留在原位，固定项不被推移', () => {
    const result = applyGroupGridMove(
      [
        { id: 'a', x: 1, y: 1, w: 1, h: 1 },
        { id: 'pinned', x: 3, y: 1, w: 1, h: 1, fixed: true },
      ],
      new Map([['a', { x: 3, y: 1 }]]),
      6,
    )
    expect(result.cells.find((cell) => cell.id === 'a')).toMatchObject({ x: 1, y: 1 })
    expect(result.cells.find((cell) => cell.id === 'pinned')).toMatchObject({ x: 3, y: 1, fixed: true })
  })
})
