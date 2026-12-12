import { describe, expect, it } from 'vitest'
import { createDesktop, type Json } from '../src/native-model'
import { entrySizeRange, resizeDesktopEntry } from '../src/desktop/resize-model'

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
