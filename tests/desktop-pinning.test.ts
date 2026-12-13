import { describe, expect, it } from 'vitest'
import { createDesktop, validateDesktop, type Desktop, type Json } from '../src/native-model'
import { addGroup, findEntry, removeEntry, removeGroup } from '../src/desktop/model'
import { groupEntries, placeEntries } from '../src/desktop/layout'
import { applyDrag, canMergeDrag } from '../src/desktop/drag-model'
import { resizeDesktopEntry } from '../src/desktop/resize-model'
import { GridStore } from '../src/desktop/grid-store.js'
import { pinEntry, unpinEntry, reconcilePinnedEntries, desktopPlacements, pinnedEntries } from '../src/desktop/pinning'

/** 独立坐标与组件数据，覆盖其他页面已有占位的情形。 */
function fixture() {
  const desktop = createDesktop()
  desktop.navConfig = [
    {
      id: 'a',
      name: '页面一',
      children: [
        {
          id: 'target',
          name: '组件',
          type: 'component',
          component: 'xtabScript',
          size: '2x2',
          pos: '4:2,2',
          config: { scriptStorage: { text: '保留数据' } },
        },
      ],
    },
    { id: 'b', name: '页面二', children: [{ id: 'other', name: '普通图标', type: 'icon', size: '1x1', pos: '4:2,2' }] },
  ]
  return desktop
}

/** 从完整 JSON 快照读取页面固定项，避免测试使用待测复制实现生成预期。 */
function pins(desktop: Desktop) {
  return desktop.navConfig.flatMap((g) => (g.children as Record<string, Json>[]).filter((n) => n.pinnedId))
}

describe('跨页固定位置', () => {
  it('显示层始终使用原组件身份，切页、新增页面和重排页面都不重建实例', () => {
    const desktop = fixture()
    pinEntry(desktop, 'target', 4, 2, 2)
    expect(pinnedEntries(desktop).map((entry) => entry.id)).toEqual(['target'])
    desktop.navConfig.reverse()
    const before = structuredClone(desktop)
    addGroup(desktop, '新增')
    reconcilePinnedEntries(desktop, before)
    expect(pinnedEntries(desktop).map((entry) => entry.id)).toEqual(['target'])
    removeGroup(desktop, 'a')
    expect(pinnedEntries(desktop)).toHaveLength(1)
    expect(pinnedEntries(desktop)[0].pinnedId).toBe(pins(desktop)[0].pinnedId)
  })
  it('保存固定时的滚动偏移，切页沿用同一屏幕位置，取消后清除显示层偏移', () => {
    const desktop = fixture()
    pinEntry(desktop, 'target', 4, 2, 10, { x: 0, y: 480 })
    expect(pins(desktop).map((item) => item.pinnedOffset)).toEqual([
      { x: 0, y: 480 },
      { x: 0, y: 480 },
    ])
    expect(groupEntries(desktop, 'b')[1].pinnedOffset).toEqual({ x: 0, y: 480 })
    unpinEntry(desktop, 'target')
    expect(groupEntries(desktop, 'a')[0].pinnedOffset).toBeUndefined()
  })
  it('拖动预览不能把固定项及其后方邻居推走，碰撞链绕开固定项', () => {
    const grid = new GridStore(6)
    grid.add({ id: 'drag', x: 1, y: 1, w: 1, h: 1 })
    grid.add({ id: 'pin', x: 2, y: 1, w: 1, h: 1, fixed: true })
    grid.add({ id: 'neighbor', x: 3, y: 1, w: 1, h: 1 })
    expect(grid.move('drag', 2, 1)).toEqual([])
    expect(grid.get('neighbor')).toMatchObject({ x: 3, y: 1 })
    expect(grid.move('pin', 5, 1)).toEqual([])
    grid.add({ id: 'incoming', x: 1, y: 2, w: 1, h: 1 })
    grid.move('incoming', 1, 1)
    expect(grid.get('pin')).toMatchObject({ x: 2, y: 1 })
    expect(grid.get('drag')).toMatchObject({ x: 3, y: 1 })
    expect(grid.get('neighbor')).toMatchObject({ x: 4, y: 1 })
  })

  it('组件副本沿用原存储身份，取消固定只解除位置关联，业务数据身份不变', () => {
    const desktop = fixture()
    pinEntry(desktop, 'target', 4, 2, 2)
    expect(pins(desktop).map((n) => n.scriptStorageId)).toEqual(['target', 'target'])
    unpinEntry(desktop, 'target')
    expect(groupEntries(desktop, 'a')[0].scriptStorageId).toBe('target')
    expect(groupEntries(desktop, 'b')[1].scriptStorageId).toBe('target')
  })
  it('固定项调大不能挤走另一固定项或越界改变自己的位置', () => {
    const desktop = fixture()
    desktop.navConfig[0].children = [
      { id: 'first', name: '一', type: 'icon', size: '1x1', pos: '4:2,1' },
      { id: 'second', name: '二', type: 'icon', size: '1x1', pos: '4:3,1' },
    ]
    pinEntry(desktop, 'first', 4, 2, 1)
    pinEntry(desktop, 'second', 4, 3, 1)
    const before = structuredClone(desktop)
    expect(resizeDesktopEntry(desktop, 'first', '1x2', { cols: 4, rows: 4 }, 4, 'sparse')).toBe(false)
    expect(resizeDesktopEntry(desktop, 'second', '1x3', { cols: 4, rows: 4 }, 4, 'dense')).toBe(false)
    expect(desktop).toEqual(before)
  })
  it('复制组件到所有页面，使用独立标识且通过保存校验', () => {
    const desktop = fixture()
    expect(pinEntry(desktop, 'target', 4, 2, 2)).toBe(true)
    expect(pins(desktop)).toHaveLength(2)
    expect(new Set(pins(desktop).map((n) => n.id)).size).toBe(2)
    expect(pins(desktop).map((n) => n.pos)).toEqual(['4:2,2', '4:2,2'])
    expect(validateDesktop(JSON.parse(JSON.stringify(desktop)))).toEqual(desktop)
    expect(pinEntry(desktop, 'target', 4, 2, 2)).toBe(false)
  })

  it('固定项优先占位，其他页面的普通图标让位，窄屏仍保持跨页一致', () => {
    const desktop = fixture()
    pinEntry(desktop, 'target', 4, 2, 2)
    for (const columns of [4, 2, 8]) {
      const cells = desktop.navConfig.map((g) => desktopPlacements(desktop, String(g.id), columns, 'sparse'))
      const fixed = cells.map((list) => list.find((c) => c.entry.pinnedId)!)
      expect(fixed.map((c) => [c.x, c.y])).toEqual(
        columns === 2
          ? [
              [1, 2],
              [1, 2],
            ]
          : [
              [2, 2],
              [2, 2],
            ],
      )
      const other = cells[1].find((c) => c.entry.id === 'other')!
      expect(other.x < fixed[1].x || other.x >= fixed[1].x + 2 || other.y < 2 || other.y >= 4).toBe(true)
    }
  })

  it('自动布局也预留固定坐标，普通图标从空位顺序排列', () => {
    const desktop = fixture()
    pinEntry(desktop, 'target', 4, 2, 2)
    expect(desktopPlacements(desktop, 'b', 4, 'dense').map((c) => [c.entry.id === 'other' ? 'other' : 'pin', c.x, c.y])).toEqual([
      ['other', 1, 1],
      ['pin', 2, 2],
    ])
  })

  it('从任何页面取消固定，各页面保留组件与数据且后续独立编辑删除', () => {
    const desktop = fixture()
    pinEntry(desktop, 'target', 4, 2, 2)
    const before = structuredClone(desktop)
    const second = pins(desktop)[1]
    expect(unpinEntry(desktop, String(second.id))).toBe(true)
    reconcilePinnedEntries(desktop, before)
    expect(pins(desktop)).toHaveLength(0)
    expect(groupEntries(desktop, 'a')).toHaveLength(1)
    expect(groupEntries(desktop, 'b')).toHaveLength(2)
    ;(findEntry(desktop, 'target')!.node.config as Record<string, Json>).scriptStorage = { text: '修改' }
    expect(findEntry(desktop, String(second.id))!.node.config).toEqual({ scriptStorage: { text: '保留数据' } })
    removeEntry(desktop, 'target')
    reconcilePinnedEntries(desktop, before)
    expect(findEntry(desktop, String(second.id))).not.toBeNull()
  })

  it('新增页面继承固定项，删除原页面不会删除其他页面的固定项', () => {
    const desktop = fixture()
    pinEntry(desktop, 'target', 4, 2, 2)
    let before = structuredClone(desktop)
    const id = addGroup(desktop, '新增页面')
    reconcilePinnedEntries(desktop, before)
    expect(groupEntries(desktop, id)).toHaveLength(1)
    before = structuredClone(desktop)
    removeGroup(desktop, 'a')
    reconcilePinnedEntries(desktop, before)
    expect(pins(desktop)).toHaveLength(2)
  })

  it('从任意页面编辑同步所有固定副本，删除固定项同步删除', () => {
    const desktop = fixture()
    pinEntry(desktop, 'target', 4, 2, 2)
    let before = structuredClone(desktop)
    pins(desktop)[1].name = '修改名称'
    reconcilePinnedEntries(desktop, before)
    expect(pins(desktop).map((n) => n.name)).toEqual(['修改名称', '修改名称'])
    before = structuredClone(desktop)
    removeEntry(desktop, String(pins(desktop)[1].id))
    reconcilePinnedEntries(desktop, before)
    expect(pins(desktop)).toHaveLength(0)
    expect(groupEntries(desktop, 'b').map((e) => e.id)).toEqual(['other'])
  })

  it('拖动与碰撞不能移动固定项，也不能把它合入文件夹', () => {
    const desktop = fixture()
    pinEntry(desktop, 'other', 4, 2, 2)
    const id = String(pins(desktop).find((n) => n.id !== 'other')!.id)
    expect(canMergeDrag(desktop, 'target', id)).toBe(false)
    const before = structuredClone(desktop)
    applyDrag(
      desktop,
      {
        dragId: 'other',
        fromDraggableId: 'b',
        toDraggableId: 'a',
        toIndex: 0,
        layoutMode: 'sparse',
        movedItems: [{ id: 'other', x: 4, y: 4 }],
      } as any,
      'a',
      4,
    )
    expect(desktop).toEqual(before)
    const entries = groupEntries(desktop, 'a').reverse()
    expect(placeEntries(entries, 4).find((c) => c.entry.pinnedId)).toMatchObject({ x: 2, y: 2 })
  })

  it('页面满员时不做部分固定；文件夹和文件夹内条目不直接固定', () => {
    const desktop = fixture()
    desktop.navConfig[1].children = Array.from({ length: 200 }, (_, i) => ({ id: `full-${i}`, name: '图标', type: 'icon' }))
    const before = structuredClone(desktop)
    expect(pinEntry(desktop, 'target', 4, 2, 2)).toBe(false)
    expect(desktop).toEqual(before)
    desktop.navConfig[1].children = [
      { id: 'folder', name: '文件夹', type: 'folder', children: [{ id: 'inner', name: '图标', type: 'icon' }] },
    ]
    expect(pinEntry(desktop, 'folder', 4, 1, 1)).toBe(false)
    expect(pinEntry(desktop, 'inner', 4, 1, 1)).toBe(false)
  })
})
