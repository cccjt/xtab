import { describe, expect, it } from 'vitest'
import { createDesktop, type Json } from '../src/native-model'
import { edgeResizeSpan, entrySizeRange, resizeDesktopEntry, shiftResizeAnchor } from '../src/desktop/resize-model'

/** 使用独立的已保存坐标，防止测试跟随被测装箱算法一起变化。 */
function fixture() {
  const desktop = createDesktop()
  const items: Record<string, Json>[] = [
    { id: 'before', name: 'before', size: '1x1', pos: '4:2,2', type: 'icon' },
    { id: 'target', name: 'target', size: '1x1', pos: '8:6,6;4:1,2', type: 'icon' },
    { id: 'after', name: 'after', size: '1x1', pos: '4:1,3', type: 'icon' },
    { id: 'far', name: 'far', size: '1x1', pos: '4:4,5', type: 'icon' },
  ]
  desktop.navConfig = [{ id: 'group', name: 'group', children: items }]
  return { desktop, items }
}

describe('尺寸编辑范围与自由布局保存', () => {
  it('从原始条目的 layoutBounds 读取上下限并收紧到可见容量', () => {
    expect(entrySizeRange({ layoutBounds: { min: { w: 3, h: 2 }, max: { w: 8, h: 4 } } }, { cols: 5, rows: 3 })).toEqual({
      minCols: 3,
      minRows: 2,
      maxCols: 5,
      maxRows: 3,
    })
  })
  it('脚本组件至少两格，普通图标仍可一格', () => {
    expect(entrySizeRange({ component: 'xtabScript', layoutBounds: { max: { w: 1, h: 1 } } }, { cols: 1, rows: 1 })).toEqual({
      minCols: 2,
      minRows: 2,
      maxCols: 2,
      maxRows: 2,
    })
    expect(entrySizeRange({}, { cols: 4, rows: 3 })).toEqual({ minCols: 1, minRows: 1, maxCols: 4, maxRows: 3 })
  })
  it('放大目标优先占位，按列表顺序把碰撞项移到目标之后并保存坐标', () => {
    const { desktop, items } = fixture()
    expect(resizeDesktopEntry(desktop, 'target', '2x2', { cols: 4, rows: 4 }, 4, 'sparse')).toBe(true)
    expect(items.map((item) => item.pos)).toEqual(['4:3,2', '8:6,6;4:1,2', '4:4,2', '4:4,5'])
    expect(items[1].size).toBe('2x2')
  })
  it('右边界放不下时把目标追加到网格末尾，邻居不动', () => {
    const { desktop, items } = fixture()
    items[1].pos = '8:6,6;4:4,2'
    resizeDesktopEntry(desktop, 'target', '2x2', { cols: 4, rows: 4 }, 4, 'sparse')
    expect(items.map((item) => item.pos)).toEqual(['4:2,2', '8:6,6;4:1,6', '4:1,3', '4:4,5'])
  })
  it('固定布局改尺寸不移动自由布局记录', () => {
    const { desktop, items } = fixture()
    resizeDesktopEntry(desktop, 'target', '2x2', { cols: 4, rows: 4 }, 4, 'dense')
    expect(items.map((item) => item.pos)).toEqual(['4:2,2', '8:6,6;4:1,2', '4:1,3', '4:4,5'])
    expect(items[1].size).toBe('2x2')
  })
  it('提交时重新应用条目范围和容量，防止菜单打开后缩窗越界', () => {
    const { desktop, items } = fixture()
    items[1].layoutBounds = { min: { w: 2, h: 2 }, max: { w: 6, h: 6 } }
    resizeDesktopEntry(desktop, 'target', '1x8', { cols: 3, rows: 3 }, 4, 'dense')
    expect(items[1].size).toBe('2x3')
  })
  it('文件夹子项始终按固定布局改尺寸，不挤走桌面其他图标', () => {
    const { desktop, items } = fixture()
    const child = { id: 'child', name: 'child', size: '1x1', type: 'icon', pos: '4:1,1' }
    items[1].type = 'folder'
    items[1].children = [child]
    resizeDesktopEntry(desktop, 'child', '2x2', { cols: 4, rows: 4 }, 4, 'sparse')
    expect(child.size).toBe('2x2')
    expect(items.map((item) => item.pos)).toEqual(['4:2,2', '8:6,6;4:1,2', '4:1,3', '4:4,5'])
  })
  it('非法尺寸与不存在条目不修改快照并报告失败', () => {
    const { desktop } = fixture()
    const before = JSON.stringify(desktop)
    expect(resizeDesktopEntry(desktop, 'target', '0x2', { cols: 4, rows: 4 }, 4, 'sparse')).toBe(false)
    expect(resizeDesktopEntry(desktop, 'missing', '2x2', { cols: 4, rows: 4 }, 4, 'sparse')).toBe(false)
    expect(JSON.stringify(desktop)).toBe(before)
  })
})

describe('四边拖拽的整格吸附', () => {
  const metrics = { cell: 60, gap: 30, rowGap: 30, columns: 6 }
  const range = { minCols: 1, minRows: 1, maxCols: 5, maxRows: 4 }
  const start = { cols: 2, rows: 2 }

  it('左右边只改列、上下边只改行，且不足半格不改变跨度', () => {
    expect(edgeResizeSpan(start, 'right', 44, metrics, range)).toMatchObject({ cols: 2, rows: 2 })
    expect(edgeResizeSpan(start, 'right', 45, metrics, range)).toMatchObject({ cols: 3, rows: 2 })
    expect(edgeResizeSpan(start, 'bottom', 90, metrics, range)).toMatchObject({ cols: 2, rows: 3 })
    expect(edgeResizeSpan(start, 'left', -46, metrics, range)).toMatchObject({ cols: 3, rows: 2 })
    expect(edgeResizeSpan(start, 'top', -90, metrics, range)).toMatchObject({ cols: 2, rows: 3 })
  })
  it('左/上边反向平移格数保持对边不动，并受网格左上角限制', () => {
    expect(edgeResizeSpan(start, 'left', -90, metrics, range, { x: 4, y: 3 }).shift).toEqual({ cols: 1, rows: 0 })
    expect(edgeResizeSpan(start, 'top', -90, metrics, range).shift).toEqual({ cols: 0, rows: 0 })
    expect(edgeResizeSpan(start, 'left', -90, metrics, range, { x: 1, y: 1 }).shift).toEqual({ cols: 0, rows: 0 })
  })
  it('收缩时反向平移为负，跨度同时受组件上限与网格列数限制', () => {
    expect(edgeResizeSpan({ cols: 3, rows: 3 }, 'left', 90, metrics, range).shift).toEqual({ cols: -1, rows: 0 })
    expect(edgeResizeSpan({ cols: 4, rows: 1 }, 'right', 900, metrics, range)).toMatchObject({ cols: 5, rows: 1 })
    expect(edgeResizeSpan({ cols: 5, rows: 3 }, 'right', 900, { ...metrics, columns: 4 }, range)).toMatchObject({
      cols: 4,
      rows: 3,
    })
    expect(edgeResizeSpan({ cols: 2, rows: 1 }, 'top', 900, metrics, range)).toMatchObject({ cols: 2, rows: 1 })
  })
  it('预览像素尺寸仍与桌面条目宽度、高度公式一致', () => {
    expect(edgeResizeSpan({ cols: 3, rows: 2 }, 'right', 0, metrics, range)).toEqual({
      cols: 3,
      rows: 2,
      width: 3 * 60 + 2 * 30,
      height: 2 * 60 + 1 * 30,
      shift: { cols: 0, rows: 0 },
    })
  })
  it('改尺寸后同步平移网格、自由像素与固定像素起点', () => {
    const { desktop, items } = fixture()
    items[1].gridPosition = items[1].pos
    items[1].freePosition = { x: 100, y: 80 }
    items[1].pinnedPixel = { x: 100, y: 80 }
    expect(shiftResizeAnchor(desktop, 'target', 4, metrics, { cols: 1, rows: 1 })).toBe(true)
    expect(items[1].gridPosition).toContain('4:1,1')
    expect(items[1].freePosition).toEqual({ x: 10, y: 0 })
    expect(items[1].pinnedPixel).toEqual({ x: 10, y: 0 })
  })
})
