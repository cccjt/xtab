import { expect, it } from 'vitest'
import { createDesktop } from '../src/native-model'
import { findEntry } from '../src/desktop/model'
import { resizeDesktopEntry } from '../src/desktop/resize-model'
import { applyDrag } from '../src/desktop/drag-model'
import type { DragResult } from '../src/desktop/grid-draggable'
import { pinEntry, unpinEntry, reconcilePinnedEntries } from '../src/desktop/pinning'
import { freeGridMetrics, gridMetrics, groupEntries } from '../src/desktop/layout'
import { canvasPlacements, canvasPoint, setCanvasMode, moveCanvasEntry } from '../src/desktop/canvas-layout'

/** 使用完整桌面快照验证两套位置不会互相覆盖。 */
function fixture() {
  const desktop = createDesktop()
  desktop.navConfig = [
    {
      id: 'a',
      name: '页面一',
      children: [
        { id: 'one', name: '图标', type: 'text', size: '1x1', pos: '16:1,1' },
        { id: 'two', name: '组件', type: 'component', size: '2x4' },
      ],
    },
  ]
  return desktop
}

it('全屏网格初始排列保留搜索框下方间距，不把旧首行放到屏幕顶部', () => {
  const desktop = fixture()
  const grid = freeGridMetrics(desktop, 1920)
  const cells = canvasPlacements(desktop, 'a', grid, gridMetrics(desktop, 1920), 280)
  expect(canvasPoint(cells[0], grid).y).toBeGreaterThanOrEqual(280)
  expect(canvasPoint(cells[0], grid).x).toBeGreaterThan(0)
})

it('自由布局按像素保存，反复切换布局和序列化后两套位置不变', () => {
  const desktop = fixture()
  const grid = freeGridMetrics(desktop, 1920)
  const cells = canvasPlacements(desktop, 'a', grid, gridMetrics(desktop, 1920), 280)
  const seed = new Map([['a', cells]])
  setCanvasMode(desktop, false, grid, seed)
  const initial = groupEntries(desktop, 'a')[0]
  expect(initial.freePosition).toEqual(canvasPoint(cells[0], grid))
  expect(moveCanvasEntry(desktop, 'one', { x: 137, y: 83 }, { width: 1000, height: 700 }, { width: 60, height: 60 })).toBe(true)
  setCanvasMode(desktop, true, grid, seed)
  setCanvasMode(desktop, false, grid, seed)
  const restored = groupEntries(JSON.parse(JSON.stringify(desktop)), 'a')[0]
  expect(restored.freePosition).toEqual({ x: 137, y: 83 })
  expect(restored.gridPosition).toBe(initial.gridPosition)
})

it('像素拖动限制在画布范围，固定项和文件夹子项不可移动', () => {
  const desktop = fixture()
  moveCanvasEntry(desktop, 'one', { x: 5000, y: -10 }, { width: 1000, height: 700 }, { width: 60, height: 60 })
  expect(groupEntries(desktop, 'a')[0].freePosition).toEqual({ x: 940, y: 0 })
  findEntry(desktop, 'one')!.node.pinnedId = 'pin'
  expect(moveCanvasEntry(desktop, 'one', { x: 1, y: 2 }, { width: 1000, height: 700 }, { width: 60, height: 60 })).toBe(false)
})

it('网格尺寸调整读取整页坐标，邻居让位和越界追加同步保存，像素位置不受影响', () => {
  const desktop = fixture()
  const first = findEntry(desktop, 'one')!.node,
    second = findEntry(desktop, 'two')!.node
  Object.assign(first, { gridPosition: '8:3,5', freePosition: { x: 137, y: 83 } })
  Object.assign(second, { size: '1x1', gridPosition: '8:4,5' })
  expect(resizeDesktopEntry(desktop, 'one', '1x2', { cols: 8, rows: 10 }, 8, 'sparse')).toBe(true)
  expect(first.gridPosition).toBe('16:1,1;8:3,5')
  expect(second.gridPosition).not.toBe('8:4,5')
  expect(first.freePosition).toEqual({ x: 137, y: 83 })
  first.gridPosition = '8:8,2'
  expect(resizeDesktopEntry(desktop, 'one', '1x3', { cols: 8, rows: 10 }, 8, 'sparse')).toBe(true)
  expect(first.gridPosition).not.toBe('8:8,2')
  expect(first.gridPosition).toBe(first.pos)
})

it('网格合并文件夹继承目标两套坐标，不再次套用旧内容区偏移', () => {
  const desktop = fixture()
  Object.assign(findEntry(desktop, 'two')!.node, { type: 'text', size: '1x1', gridPosition: '8:3,5', freePosition: { x: 137, y: 83 } })
  applyDrag(desktop, { dragId: 'one', willFolder: true, willFolderTargetId: 'two' } as DragResult, 'a', 8)
  const folder = groupEntries(desktop, 'a')[0]
  expect(folder.type).toBe('folder')
  expect(folder.gridPosition).toBe('8:3,5')
  expect(folder.freePosition).toEqual({ x: 137, y: 83 })
})

it('像素位置固定后切换布局和页面保持屏幕坐标，取消后各页保留像素位置', () => {
  const desktop = fixture()
  desktop.navConfig.push({ id: 'b', name: '页面二', children: [] })
  const grid = freeGridMetrics(desktop, 1920)
  const cells = canvasPlacements(desktop, 'a', grid, gridMetrics(desktop, 1920), 280)
  setCanvasMode(desktop, false, grid, new Map([['a', cells]]))
  pinEntry(desktop, 'one', grid.columns, cells[0].x, cells[0].y, { x: 0, y: 300 }, { x: 137, y: 83 })
  const before = structuredClone(desktop)
  setCanvasMode(desktop, true, grid, new Map([['a', cells]]))
  reconcilePinnedEntries(desktop, before)
  expect(groupEntries(desktop, 'b')[0].pinnedPixel).toEqual({ x: 137, y: 83 })
  unpinEntry(desktop, 'one')
  expect(groupEntries(desktop, 'b')[0].freePosition).toEqual({ x: 137, y: 83 })
  expect(groupEntries(desktop, 'a')[0].freePosition).toEqual({ x: 137, y: 83 })
})
