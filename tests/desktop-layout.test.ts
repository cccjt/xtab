import { describe, it, expect } from 'vitest'
import { createDesktop, legacyResourceRoot } from '../src/native-model'
import {
  clockParts,
  dateText,
  desktopGroups,
  entrySpan,
  groupEntries,
  readEntries,
  readEntry,
  searchConfig,
  searchUrl,
  wallpaperMask,
  wallpaperSource,
} from '../src/desktop/layout'

/** 自研桌面渲染模型：只依赖已校验的结构，坏数据必须被安静过滤。 */
describe('自研桌面渲染模型', () => {
  it('条目转换丢弃坏数据并展开文件夹一层', () => {
    expect(readEntry({ name: '缺少标识' })).toBeNull()
    expect(readEntry({ id: 'a' })).toBeNull()
    const folder = readEntry({
      id: 'folder-1',
      name: '工具',
      type: 'folder',
      children: [{ id: 'child-1', name: '子项', type: 'icon', url: 'https://example.com' }, { bad: true }],
    })
    expect(folder?.children.map((child) => child.id)).toEqual(['child-1'])
    // 嵌套文件夹不再继续展开，避免无限递归。
    const nested = readEntry(
      { id: 'f2', name: '外层', type: 'folder', children: [{ id: 'f3', name: '内层', type: 'folder', children: [] }] },
      true,
    )
    expect(nested?.children).toEqual([])
    expect(readEntries('not-an-array')).toEqual([])
  })

  it('分组与条目按标识读取，组件卡片占 2×2', () => {
    const desktop = createDesktop()
    desktop.navConfig[0].children = [
      { id: 'icon-1', name: '淘宝', type: 'icon', url: 'https://www.taobao.com' },
      { id: 'card-1', name: '天气', type: 'component', size: '2x4' },
      { id: 'folder-1', name: '文件夹', type: 'folder', children: [] },
    ]
    expect(desktopGroups(desktop)[0]).toMatchObject({ id: 'home', name: '主页' })
    const entries = groupEntries(desktop, 'home')
    expect(entries.map((entry) => entry.id)).toEqual(['icon-1', 'card-1', 'folder-1'])
    expect(entrySpan(entries[1])).toEqual({ columns: 2, rows: 2 })
    expect(entrySpan(entries[0])).toEqual({ columns: 1, rows: 1 })
    expect(groupEntries(desktop, 'missing')).toEqual([])
  })

  it('搜索配置回退到第一个引擎并正确编码查询', () => {
    const desktop = createDesktop()
    const config = searchConfig(desktop)
    expect(config.engines.length).toBeGreaterThan(0)
    expect(config.active).toBe('baidu')
    expect(searchUrl(config.engines, config.active, ' 你好 世界 ')).toBe('https://www.baidu.com/s?wd=' + encodeURIComponent('你好 世界'))
    expect(searchUrl(config.engines, 'unknown', 'x')).toBe(config.engines[0].href + encodeURIComponent('x'))
    expect(searchUrl(config.engines, config.active, '   ')).toBe('')
  })

  it('时钟按 12/24 小时输出，日期含星期', () => {
    const date = new Date(2026, 11, 12, 20, 5, 7)
    expect(clockParts(date, true, true)).toEqual({ hour: '20', minute: '05', second: '07', meridiem: '' })
    const noon = clockParts(new Date(2026, 11, 12, 12, 0, 0), false, false)
    expect(noon).toEqual({ hour: '12', minute: '00', second: '', meridiem: '下午' })
    const morning = clockParts(new Date(2026, 11, 12, 0, 30, 0), false, false)
    expect(morning).toMatchObject({ hour: '12', meridiem: '上午' })
    expect(dateText(date)).toBe('12 月 12 日 星期六')
  })

  it('壁纸地址原样返回，遮罩强度限制在 0~1', () => {
    const desktop = createDesktop()
    desktop.baseConfig.wallpaper = { src: '/xtab/assets/startup-wallpaper.svg', mask: 8 }
    expect(wallpaperSource(desktop)).toBe('/xtab/assets/startup-wallpaper.svg')
    expect(wallpaperMask(desktop)).toBe(1)
    desktop.baseConfig.wallpaper = { src: '', mask: -3 }
    expect(wallpaperSource(desktop)).toBe('')
    expect(wallpaperMask(desktop)).toBe(0)
    desktop.baseConfig.wallpaper = { src: 42, mask: 'x' }
    expect(wallpaperSource(desktop)).toBe('')
    expect(wallpaperMask(desktop)).toBe(0)
  })

  it('渲染前把历史资源根路径归一到新目录', () => {
    const desktop = createDesktop()
    desktop.baseConfig.wallpaper = { src: legacyResourceRoot() + 'catalog/000.webp', mask: 0 }
    expect(wallpaperSource(desktop)).toBe('/xtab/catalog/000.webp')
    const entry = readEntry({ id: 'i1', name: '淘宝', type: 'icon', src: legacyResourceRoot() + 'catalog/005.svg' })
    expect(entry?.src).toBe('/xtab/catalog/005.svg')
  })
})
