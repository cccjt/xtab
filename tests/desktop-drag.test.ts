import { describe, expect, it } from 'vitest'
import { createDesktop, type Desktop, type Json } from '../src/native-model'
import { applyDrag, canMergeDrag, writePosition, setAutoSort } from '../src/desktop/drag-model'
import type { DragResult } from '../src/desktop/grid-draggable'
import { GridStore } from '../src/desktop/grid-store.js'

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
