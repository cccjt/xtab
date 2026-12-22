import { describe, expect, it } from 'vitest'
import { createDesktop } from '../src/native-model'
import { aloneInRows, flowEntries, readEntries, type GridPlacement } from '../src/desktop/layout'
import { pinGroupLayout, writePosition } from '../src/desktop/drag-model'
import { findEntry, removeEntry } from '../src/desktop/model'

/** 与真实桌面一致：大多数条目最近保存坐标是 16 列，窗口较窄时列数不同，位置串还保留了旧断点。 */
const savedItems = [
  { id: 'clock', name: '时钟', type: 'component', size: '2x8', pos: '4:1,1;6:1,1;8:2,1;10:3,1;12:4,1;13:5,1;14:5,1;15:6,1;16:5,2' },
  { id: 'search', name: '搜索', type: 'component', size: '1x8', pos: '4:1,3;6:1,3;8:1,3;10:2,3;12:3,3;13:4,3;14:4,3;15:5,3;16:5,4' },
  { id: 'weather', name: '天气', type: 'component', size: '2x4', pos: '16:1,5' },
  { id: 'calendar', name: '日历', type: 'component', size: '2x4', pos: '16:5,5' },
  { id: 'news', name: '新闻', type: 'component', size: '2x4', pos: '16:9,5' },
  { id: 'notes', name: '备忘录', type: 'component', size: '2x4', pos: '16:13,5' },
  { id: 'bili', name: 'B站优化版', type: 'component', size: '1x2', pos: '16:1,7' },
  { id: 'douyin', name: '抖音优化版', type: 'component', size: '1x2', pos: '16:3,7' },
  { id: 'movie', name: '看电影', type: 'component', size: '1x2', pos: '16:5,7' },
  { id: 'zhihu', name: '知乎', type: 'icon', size: '1x1', pos: '4:2,12;10:1,6;12:6,5;13:3,4;14:10,3;15:10,3;16:3,8' },
  { id: 'doubao', name: '豆包', type: 'icon', size: '1x1', pos: '4:4,13;10:9,4;12:11,3;14:6,4;15:15,4;17:6,3;16:11,8' },
  { id: 'jd', name: '京东商城', type: 'icon', size: '1x1', pos: '4:4,9;10:9,1;12:5,3;14:7,3;15:15,2;17:17,2;16:4,8' },
  { id: 'taobao', name: '淘宝', type: 'icon', size: '1x2', pos: '4:3,9;10:10,1;12:6,3;14:5,3;15:15,1;17:17,1;16:11,7' },
  { id: 'google', name: '谷歌', type: 'icon', size: '1x2', pos: '16:7,7' },
  { id: 'map', name: '百度地图', type: 'icon', size: '1x2', pos: '4:2,16;10:1,5;12:5,4;14:10,5;17:15,3;16:13,7' },
  { id: 'translate', name: '百度翻译', type: 'icon', size: '1x1', pos: '16:9,8' },
  { id: 'youtube', name: 'YouTube', type: 'icon', size: '1x2', pos: '16:9,7' },
  { id: 'weiyun', name: '微云', type: 'icon', size: '1x2', pos: '16:15,7' },
  { id: 'gemini', name: 'gemini', type: 'icon', size: '1x2', pos: '16:1,8' },
  { id: 'gnews', name: '谷歌新闻', type: 'icon', size: '1x1', pos: '16:10,8' },
  { id: 'coding', name: 'Coding', type: 'text', size: '1x1', pos: '16:5,8' },
  { id: 'wxdev', name: '微信开发者平台', type: 'text', size: '1x1', pos: '16:6,8' },
  { id: 'wxmp', name: '微信公众平台', type: 'icon', size: '1x1', pos: '16:7,8' },
  { id: 'ycwl', name: '登录-宇诚网络', type: 'icon', size: '1x1', pos: '16:8,8' },
  { id: 'zhaopin', name: '智联招聘', type: 'text', size: '1x1', pos: '16:12,8' },
  { id: 'boss', name: 'BOSS直聘', type: 'text', size: '1x1', pos: '16:13,8' },
  { id: 'liepin', name: '猎聘网', type: 'icon', size: '1x1', pos: '16:14,8' },
]

function desktopWithItems() {
  const desktop = createDesktop()
  const group = desktop.navConfig[0]
  group.children = JSON.parse(JSON.stringify(savedItems))
  return { desktop, groupId: String(group.id) }
}


/** 与桌面渲染一致：独占行居中的组件只看行号与尺寸，其他条目比较完整格位。 */
function visualPositions(cells: GridPlacement[], columns: number): Array<[string, string]> {
  return cells.map((cell): [string, string] => [
    cell.entry.id,
    aloneInRows(cell, cells, columns) ? `center:${cell.y}:${cell.w}` : `${cell.x},${cell.y}`,
  ])
}

describe('固定布局删除图标不重排其余图标', () => {
  it('保存列位在当前宽度内时保留空位，不把同行条目整体左移', () => {
    const desktop = createDesktop()
    desktop.navConfig[0].children = [
      { id: 'a', name: 'A', type: 'icon', size: '1x1', pos: '16:1,1' },
      { id: 'b', name: 'B', type: 'icon', size: '1x1', pos: '16:5,1' },
      { id: 'c', name: 'C', type: 'icon', size: '1x1', pos: '16:9,1' },
    ]
    const cells = flowEntries(readEntries(desktop.navConfig[0].children), 16)
    expect(cells.map(({ entry, x, y }) => [entry.id, x, y])).toEqual([
      ['a', 1, 1],
      ['b', 5, 1],
      ['c', 9, 1],
    ])
  })

  it.each([16, 15, 14, 13, 12, 10, 8])('列数 %i 时删除任意图标后其余图标位置完全不变', (columns) => {
    const { desktop, groupId } = desktopWithItems()
    const before = flowEntries(readEntries(desktop.navConfig[0].children), columns)
    const positions = new Map(visualPositions(before, columns))
    for (const target of savedItems) {
      const next = JSON.parse(JSON.stringify(desktop))
      // 与桌面删除链路一致：删除前先固定当前显示位置，再移除条目。
      pinGroupLayout(next, groupId, columns)
      expect(removeEntry(next, target.id)).toBe(true)
      const after = flowEntries(readEntries(next.navConfig[0].children), columns)
      expect(visualPositions(after, columns)).toEqual(
        [...positions.entries()].filter(([id]) => id !== target.id),
      )
    }
  })

  it('连续删除一半图标，每一步其余图标都不移动', () => {
    const { desktop, groupId } = desktopWithItems()
    const columns = 14
    const order = savedItems.filter((_, index) => index % 2 === 0).map((item) => item.id)
    const current = JSON.parse(JSON.stringify(desktop))
    let expected = flowEntries(readEntries(current.navConfig[0].children), columns)
    for (const id of order) {
      const positions = new Map(visualPositions(expected, columns))
      pinGroupLayout(current, groupId, columns)
      expect(removeEntry(current, id)).toBe(true)
      expected = flowEntries(readEntries(current.navConfig[0].children), columns)
      expect(visualPositions(expected, columns)).toEqual(
        [...positions.entries()].filter(([entryId]) => entryId !== id),
      )
    }
  })

  it('撤销删除时写回删除前格位即可完整恢复原布局', () => {
    const { desktop, groupId } = desktopWithItems()
    const columns = 13
    const before = flowEntries(readEntries(desktop.navConfig[0].children), columns)
    const original = new Map(visualPositions(before, columns))
    for (const target of [savedItems[3], savedItems[9], savedItems[20]]) {
      const next = JSON.parse(JSON.stringify(desktop))
      const allCells = flowEntries(readEntries(next.navConfig[0].children), columns)
      const placed = allCells.find((cell) => cell.entry.id === target.id)!
      const removedNode = JSON.parse(
        JSON.stringify((next.navConfig[0].children as Record<string, unknown>[]).find((item) => item.id === target.id)),
      )
      const removedIndex = (next.navConfig[0].children as Record<string, unknown>[]).findIndex(
        (item) => item.id === target.id,
      )
      pinGroupLayout(next, groupId, columns)
      removeEntry(next, target.id)
      ;(next.navConfig[0].children as Record<string, unknown>[]).splice(removedIndex, 0, removedNode)
      const restored = findEntry(next, target.id)!
      writePosition(restored.node, columns, placed.x, placed.y) // 目标均为非居中条目
      const after = flowEntries(readEntries(next.navConfig[0].children), columns)
      expect(visualPositions(after, columns)).toEqual([...original.entries()])
    }
  })

  it('固定坐标会保留旧断点坐标，只追加当前列数的一条', () => {
    const { desktop, groupId } = desktopWithItems()
    const previous = String(findEntry(desktop, 'zhihu')!.node.pos).split(';')
    pinGroupLayout(desktop, groupId, 14)
    const segments = String(findEntry(desktop, 'zhihu')!.node.pos).split(';')
    expect(segments.filter((part) => !part.startsWith('14:')).sort()).toEqual(
      previous.filter((part) => !part.startsWith('14:')).sort(),
    )
    expect(segments[segments.length - 1]).toMatch(/^14:\d+,\d+$/)
    expect(segments.filter((part) => part.startsWith('14:'))).toHaveLength(1)
  })
})
