import { expect, it } from 'vitest'
import { createDesktop } from '../src/native-model'
import { findEntry } from '../src/desktop/model'
import { resizeDesktopEntry } from '../src/desktop/resize-model'
import { applyDrag } from '../src/desktop/drag-model'
import type { DragResult } from '../src/desktop/grid-draggable'
import { freeGridMetrics, gridMetrics, groupEntries } from '../src/desktop/layout'
import {
  appendEntryPlacement,
  appendGroupPlacement,
  applyAppendPlacement,
  canvasPlacements,
  canvasPoint,
  setCanvasMode,
  moveCanvasEntry,
} from '../src/desktop/canvas-layout'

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

it('固定布局按顺序流式排列，不叠加整页画布顶部偏移', () => {
  const desktop = fixture()
  const grid = gridMetrics(desktop, 1920)
  const cells = canvasPlacements(desktop, 'a', grid, grid, 280, undefined, true)
  // 第一行仍保持在网格首行，不因整页画布的顶部偏移被推到下一行。
  expect(cells[0]).toMatchObject({ x: 1, y: 1 })
  // 后续条目紧接着向右顺排，不压住已有条目。
  expect(cells[1]).toMatchObject({ x: 2, y: 1 })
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

it('像素拖动限制在画布范围，找不到条目时不写入坐标', () => {
  const desktop = fixture()
  moveCanvasEntry(desktop, 'one', { x: 5000, y: -10 }, { width: 1000, height: 700 }, { width: 60, height: 60 })
  expect(groupEntries(desktop, 'a')[0].freePosition).toEqual({ x: 940, y: 0 })
  expect(moveCanvasEntry(desktop, 'missing', { x: 1, y: 2 }, { width: 1000, height: 700 }, { width: 60, height: 60 })).toBe(false)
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

it('固定布局新增条目追加在最后一个图标/卡片之后，不回填前面的空位', () => {
  const desktop = createDesktop()
  desktop.navConfig[0].children = [
    { id: 'a', type: 'icon', name: 'A', size: '1x1', pos: '8:1,1' },
    { id: 'b', type: 'component', name: 'B', size: '2x4', pos: '8:1,2' },
    { id: 'c', type: 'icon', name: 'C', size: '1x1', pos: '8:6,3' },
  ]
  const entries = groupEntries(desktop, 'home')
  const grid = { columns: 8, cell: 60, gap: 30, rowGap: 30 }
  // 最后一个是 C(6,3)，新图标接在 (7,3)，而不是行首附近的空位。
  expect(appendEntryPlacement(entries, { rows: 1, cols: 1 }, grid, true)).toEqual({ x: 7, y: 3, columns: 8 })
  // 末列放不下 2 列宽的卡片时换到下一个可用行首。
  const filled = Array.from({ length: 8 }, (_, index) => ({
    id: `edge-${index}`,
    type: 'icon',
    name: 'E',
    size: '1x1',
    pos: `8:${index + 1},1`,
  })) as unknown as typeof entries
  expect(appendEntryPlacement(filled, { rows: 1, cols: 2 }, grid, true)).toEqual({ x: 1, y: 2, columns: 8 })
})

it('自由布局新增条目按最后条目的像素坐标追加，放不下时换行', () => {
  const desktop = createDesktop()
  desktop.baseConfig.icon = { ...(desktop.baseConfig.icon as object), autoSort: false }
  desktop.navConfig[0].children = [
    { id: 'a', type: 'icon', name: 'A', size: '1x1', freePosition: { x: 0, y: 90 } },
    { id: 'b', type: 'component', name: 'B', size: '2x4', freePosition: { x: 180, y: 90 } },
  ]
  const entries = groupEntries(desktop, 'home')
  const grid = { columns: 8, cell: 60, gap: 30, rowGap: 30, width: 8 * 60 + 7 * 30 }
  // B 占 4 列宽 330px，新图标接在 x=180+330+30=540。
  expect(appendEntryPlacement(entries, { rows: 1, cols: 1 }, grid, false)).toEqual({
    x: 7,
    y: 2,
    columns: 8,
    freePosition: { x: 540, y: 90 },
  })
  // 末列放不下时换到所有条目最底行下方的行首。
  const edgeDesktop = createDesktop()
  edgeDesktop.navConfig[0].children = [
    { id: 'left', type: 'icon', name: 'L', size: '1x1', freePosition: { x: 0, y: 90 } },
    { id: 'right', type: 'icon', name: 'R', size: '1x1', freePosition: { x: 630, y: 90 } },
  ]
  expect(appendEntryPlacement(groupEntries(edgeDesktop, 'home'), { rows: 1, cols: 1 }, grid, false)).toMatchObject({
    x: 1,
    y: 3,
    freePosition: { x: 0, y: 180 },
  })
})

it('追加落点写回位置串与自由布局像素坐标，分组计算复用同一套布局', () => {
  const desktop = createDesktop()
  desktop.baseConfig.icon = { ...(desktop.baseConfig.icon as object), autoSort: false }
  desktop.navConfig[0].children = [{ id: 'a', type: 'icon', name: 'A', size: '1x1', pos: '8:1,1', freePosition: { x: 0, y: 90 } }]
  const grid = freeGridMetrics(desktop, 1920)
  const legacy = gridMetrics(desktop, 1920)
  const placement = appendGroupPlacement(desktop, 'home', { rows: 1, cols: 1 }, grid, legacy, 0, false)
  const node: Record<string, any> = { id: 'new' }
  applyAppendPlacement(node, placement, false)
  expect(node.pos).toBe(`${grid.columns}:2,2`)
  expect(node.gridPosition).toBe(node.pos)
  expect(node.freePosition).toEqual({ x: 93, y: 90 })
})

it('固定布局的追加落点只写网格位置，不覆盖自由布局字段', () => {
  const node: Record<string, any> = { id: 'new' }
  applyAppendPlacement(node, { x: 7, y: 3, columns: 8 }, true)
  expect(node).toEqual({ id: 'new', pos: '8:7,3' })
})
