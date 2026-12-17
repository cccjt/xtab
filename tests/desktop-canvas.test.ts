import { expect, it } from 'vitest'
// 单元夹具使用固定骨架，避免完整默认分组干扰编辑场景。
import { createBootstrapDesktop as createDesktop, type Json } from '../src/native-model'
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
  canvasViewport,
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

it.each([false, true])('高度不足时整组上移，到顶停止，恢复高度后回到原位（自由布局：%s）', (free) => {
  const desktop = fixture()
  const grid = { ...gridMetrics(desktop, 1000), cell: 60, rowGap: 30 }
  const entries = groupEntries(desktop, 'a')
  // 固定布局第一项在第二行；自由布局使用不同的像素坐标，防止误用网格坐标。
  const cells = [
    { entry: { ...entries[0], freePosition: { x: 10, y: 120 } }, x: 1, y: 2, w: 1, h: 1 },
    { entry: { ...entries[1], freePosition: { x: 90, y: 390 } }, x: 2, y: 5, w: 4, h: 2 },
  ]
  const before = JSON.stringify(cells)
  // 底部包括名称预留 28px：固定为 538，自由为 568。
  expect(canvasViewport(cells, grid, free, 600)).toEqual({ offset: 0, height: 600 })
  expect(canvasViewport(cells, grid, free, 500)).toEqual(free ? { offset: 68, height: 568 } : { offset: 38, height: 538 })
  expect(canvasViewport(cells, grid, free, 300)).toEqual(free ? { offset: 120, height: 568 } : { offset: 90, height: 538 })
  expect(canvasViewport(cells, grid, free, 600)).toEqual({ offset: 0, height: 600 })
  expect(JSON.stringify(cells)).toBe(before)
})

it('顶部没有空位时不再上移，未测量和空分组不产生偏移', () => {
  const desktop = fixture()
  const grid = gridMetrics(desktop, 1000)
  const cells = canvasPlacements(desktop, 'a', grid, grid, 0, undefined, true)
  expect(canvasViewport(cells, grid, false, 50).offset).toBe(0)
  expect(canvasViewport(cells, grid, false, 0).offset).toBe(0)
  expect(canvasViewport([], grid, true, 500)).toEqual({ offset: 0, height: 500 })
})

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

it('首次切换自由布局继承固定布局的居中排列和换行位置', () => {
  const desktop = fixture()
  desktop.baseConfig.icon = { autoSort: true, width: 500, iconSize: 60, iconY: 30, iconX: 20 }
  desktop.baseConfig.sidebar = { width: 50 }
  const children = desktop.navConfig[0].children as Json[]
  children.splice(1, 0, { id: 'middle', name: '第二个图标', type: 'text', size: '1x1' })
  const fixed = gridMetrics(desktop, 1000)
  const free = freeGridMetrics(desktop, 1000)
  // 固定四列在自由网格间距下宽 340，画布宽 900；组件换到第二行。
  const cells = canvasPlacements(desktop, 'a', fixed, fixed, 280, undefined, true)
  setCanvasMode(desktop, false, free, new Map([['a', cells]]), fixed)
  expect(groupEntries(desktop, 'a').map((entry) => entry.freePosition)).toEqual([
    { x: 280, y: 0 },
    { x: 373, y: 0 },
    { x: 280, y: 80 },
  ])
})

it('首次切换时为多列组件保留目标间距，右侧图标不会被变宽的组件覆盖', () => {
  const desktop = fixture()
  desktop.baseConfig.icon = { autoSort: true, width: 700, iconSize: 60, iconY: 30 }
  desktop.baseConfig.sidebar = { width: 50 }
  findEntry(desktop, 'one')!.node.size = '1x4'
  findEntry(desktop, 'two')!.node.size = '1x1'
  const fixed = gridMetrics(desktop, 780)
  const free = freeGridMetrics(desktop, 780)
  const cells = canvasPlacements(desktop, 'a', fixed, fixed, 0, undefined, true)
  setCanvasMode(desktop, false, free, new Map([['a', cells]]), fixed)
  const [component, icon] = groupEntries(desktop, 'a')
  expect(component.freePosition).toEqual({ x: 0, y: 0 })
  expect(icon.freePosition).toEqual({ x: 413, y: 0 })
  expect(icon.freePosition!.x).toBeGreaterThanOrEqual(component.freePosition!.x + 370)
})

it('固定布局编辑不提前初始化自由位置，首次切换使用最新排布', () => {
  const desktop = fixture()
  const grid = gridMetrics(desktop, 1920)
  const seed = new Map([['a', canvasPlacements(desktop, 'a', grid, grid, 0, undefined, true)]])
  setCanvasMode(desktop, true, grid, seed)
  expect(groupEntries(desktop, 'a').every((entry) => !entry.freePosition && !entry.gridPosition)).toBe(true)
  findEntry(desktop, 'one')!.node.pos = `${grid.columns}:1,3`
  seed.set('a', canvasPlacements(desktop, 'a', grid, grid, 0, undefined, true))
  setCanvasMode(desktop, false, grid, seed, grid)
  expect(groupEntries(desktop, 'a')[0].freePosition?.y).toBe(grid.cell * 2 + grid.rowGap * 2)
})

it('各分组只补齐缺失自由位置，已有零坐标也不会被覆盖', () => {
  const desktop = fixture()
  desktop.navConfig.push({ id: 'b', name: '页面二', children: [{ id: 'three', type: 'text', size: '1x1' }] })
  findEntry(desktop, 'one')!.node.freePosition = { x: 0, y: 0 }
  const grid = gridMetrics(desktop, 1920)
  const seed = new Map(['a', 'b'].map((id) => [id, canvasPlacements(desktop, id, grid, grid, 0, undefined, true)]))
  setCanvasMode(desktop, false, grid, seed, grid)
  expect(groupEntries(desktop, 'a')[0].freePosition).toEqual({ x: 0, y: 0 })
  expect(groupEntries(desktop, 'b')[0].freePosition).toEqual({ x: 0, y: 0 })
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
