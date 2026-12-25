import { describe, it, expect } from 'vitest'
// 布局公式使用固定尺寸骨架，完整内置数据另有独立初始化回归。
import { createBootstrapDesktop as createDesktop, legacyResourceRoot } from '../src/native-model'
import { hotSearchComponentConfig } from '../src/desktop/component-config'
import {
  aloneInRows,
  assetPath,
  clockConfig,
  clockParts,
  dateText,
  desktopGroups,
  entryCardHeight,
  entrySpan,
  flowEntries,
  freeGridMetrics,
  gridMetrics,
  groupEntries,
  lunarDayName,
  placeEntries,
  readEntries,
  readEntry,
  searchConfig,
  searchUrl,
  wallpaperMask,
  wallpaperSource,
} from '../src/desktop/layout'

/** 自研桌面渲染模型：只依赖已校验的结构，坏数据必须被安静过滤。 */
describe('自研桌面渲染模型', () => {
  it('hotSearch 优先读取顶层组件配置，空数组不重新启用骨架订阅', () => {
    const desktop = createDesktop()
    desktop.baseConfig.hotSearch = [{ id: 'base', name: '骨架热榜' }]
    desktop.componentConfig = { hotSearch: [{ id: 'new', name: '新热榜' }] }
    expect(hotSearchComponentConfig(desktop)).toEqual([{ id: 'new', name: '新热榜' }])
    desktop.componentConfig.hotSearch = []
    expect(hotSearchComponentConfig(desktop)).toEqual([])
    delete desktop.componentConfig.hotSearch
    expect(hotSearchComponentConfig(desktop)).toEqual([{ id: 'base', name: '骨架热榜' }])
  })
  it('已移除的品牌图标回落到自有图标，支付图片回落占位且不影响外部地址', () => {
    for (const root of ['/media/', '/xtab/', legacyResourceRoot()]) {
      expect(assetPath(root + 'catalog/010.svg')).toBe('/icons/icon128.png')
      expect(assetPath(root + 'icon/logo.svg?v=2')).toBe('/icons/icon128.png')
      expect(assetPath(root + 'sponsor/wechat-pay.webp')).toBe('/media/offline/unavailable.svg')
    }
    expect(assetPath('/media/catalog/002.svg')).toBe('/media/catalog/002.svg')
    expect(assetPath('https://example.com/media/icon/logo.svg')).toBe('https://example.com/media/icon/logo.svg')
  })

  it('独占整行的卡片才居中，多卡共享行保持原格位', () => {
    const cell = (id: string, x: number, y: number, w: number, h: number) => ({ entry: readEntry({ id, type: 'component' })!, x, y, w, h })
    // 7 列窄窗口里 4 列卡片各占一行：前后卡片不共享行，可以居中。
    const weather = cell('weather', 1, 5, 4, 2),
      calendar = cell('calendar', 1, 7, 4, 2)
    expect(aloneInRows(weather, [weather, calendar], 7)).toBe(true)
    // 已经铺满整行的卡片无需居中。
    const wide = cell('wide', 1, 1, 7, 1)
    expect(aloneInRows(wide, [wide], 7)).toBe(false)
    // 同一行放了两张卡片时保持左右排布。
    const pair = [cell('a', 1, 1, 4, 2), cell('b', 5, 1, 4, 2)]
    expect(aloneInRows(pair[0]!, pair, 8)).toBe(false)
    // 跨行卡片与另一行的卡片重叠行时也不能居中，避免跳位。
    const stacked = [cell('a', 1, 1, 4, 2), cell('b', 5, 1, 2, 1)]
    expect(aloneInRows(stacked[0]!, stacked, 8)).toBe(false)
  })

  it.each(['icon', 'text', 'folder'])('固定布局末行仅剩一个 %s 时保留最左侧格位', (type) => {
    // 前两行填满后，末行单项仍应使用真实格位，不能套用组件的整行居中。
    const entries = readEntries([
      ...Array.from({ length: 8 }, (_, index) => ({ id: `icon-${index}`, type: 'icon', size: '1x1' })),
      { id: 'last', type, size: '1x1' },
    ])
    const cells = flowEntries(entries, 4)
    const last = cells.find((cell) => cell.entry.id === 'last')!
    expect(last).toMatchObject({ x: 1, y: 3, w: 1, h: 1 })
    expect(aloneInRows(last, cells, 4)).toBe(false)
  })

  it('独占行组件被手动拖到左侧后不再强制居中，默认与居中位置保持居中', () => {
    const entries = readEntries([
      { id: 'left', type: 'component', size: '1x1', pos: '14:1,3' },
      { id: 'center', type: 'component', size: '1x1', pos: '14:8,5' },
      { id: 'old-width', type: 'component', size: '1x1', pos: '16:1,7' },
    ])
    const cells = flowEntries(entries, 14)
    const byId = new Map(cells.map((cell) => [cell.entry.id, cell]))
    // 14 列中 1x1 的居中列位约在 7.5，保存为第 1 列说明用户主动拖到最左。
    expect(aloneInRows(byId.get('left')!, cells, 14)).toBe(false)
    expect(aloneInRows(byId.get('center')!, cells, 14)).toBe(true)
    // 旧断点坐标仍按默认居中处理。
    expect(aloneInRows(byId.get('old-width')!, cells, 14)).toBe(true)
  })

  it('条目转换丢弃缺少标识的数据并展开文件夹一层', () => {
    expect(readEntry({ name: '缺少标识' })).toBeNull()
    expect(readEntry({ id: 'a' })).toMatchObject({ id: 'a', name: '' })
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

  it('分组与条目按标识读取，尺寸按「行 x 列」解析', () => {
    const desktop = createDesktop()
    desktop.navConfig[0].children = [
      { id: 'icon-1', name: '淘宝', type: 'icon', url: 'https://www.taobao.com' },
      { id: 'card-1', name: '天气', type: 'component', size: '2x4' },
      { id: 'folder-1', name: '文件夹', type: 'folder', children: [] },
    ]
    expect(desktopGroups(desktop)[0]).toMatchObject({ id: 'home', name: '主页' })
    const entries = groupEntries(desktop, 'home')
    expect(entries.map((entry) => entry.id)).toEqual(['icon-1', 'card-1', 'folder-1'])
    expect(entrySpan(entries[1])).toEqual({ rows: 2, cols: 4 })
    expect(entrySpan(entries[0])).toEqual({ rows: 1, cols: 1 })
    expect(entrySpan({ ...entries[0], size: 'bad' })).toEqual({ rows: 1, cols: 1 })
    expect(groupEntries(desktop, 'missing')).toEqual([])
  })

  it('内置时钟卡片高度固定 140px，其他条目保持网格槽位', () => {
    const clock = readEntry({
      id: 'clock',
      type: 'component',
      component: 'xtabScript',
      config: { scriptUid: 'xtab-open-clock' },
    })!
    // 默认 2 行 × 68 + 30 行距 = 166，时钟视觉高度 140，其余 26px 留给桌面 Y 间距。
    expect(entryCardHeight(clock, 2, 68, 30)).toBe(140)
    expect(entryCardHeight(clock, 3, 68, 30)).toBe(238)
    expect(entryCardHeight(readEntry({ id: 'card', type: 'component' })!, 2, 68, 30)).toBe(166)
    // 小屏槽位不足 140 时贴合槽位，不越出网格。
    expect(entryCardHeight(clock, 2, 52, 20)).toBe(124)
  })

  it('网格按参考公式计算列数与宽度', () => {
    const desktop = createDesktop()
    const metrics = gridMetrics(desktop, 1572)
    // 1540 - 2*50 = 1440 内容宽；floor((1440+30)/(60+30)) = 16 列；16*60 + 15*30 = 1410。
    expect(metrics).toMatchObject({ columns: 16, cell: 60, gap: 30, width: 1410, sidebar: 50, maxWidth: 1540 })
    // 视口窄于设定宽度时按比例缩放，低于 0.72 时按 0.72 兜底。
    const narrow = gridMetrics(desktop, 1100)
    expect(narrow.cell).toBeCloseTo(60 * Math.max(0.72, 1100 / 1540), 5)
  })

  it('位置优先用保存坐标，冲突或缺失按阅读顺序补位', () => {
    const desktop = createDesktop()
    desktop.navConfig[0].children = [
      { id: 'a', name: 'A', type: 'icon', size: '1x1', pos: '16:3,1' },
      { id: 'b', name: 'B', type: 'icon', size: '1x1', pos: '16:3,1' },
      { id: 'c', name: 'C', type: 'icon', size: '1x1' },
      { id: 'd', name: 'D', type: 'component', size: '2x4', pos: '16:1,2' },
    ]
    const placements = placeEntries(groupEntries(desktop, 'home'), 16)
    // b 的保存坐标被 a 占用，按参考实现找最近的空位：(2,1) 与 (4,1) 同距离时取更靠左的一个。
    expect(placements.map(({ entry, x, y, w, h }) => [entry.id, x, y, w, h])).toEqual([
      ['a', 3, 1, 1, 1],
      ['b', 2, 1, 1, 1],
      ['c', 1, 1, 1, 1],
      ['d', 1, 2, 4, 2],
    ])
  })

  it('窄屏网格不再为侧栏留白，也不按桌面最大宽度把图标缩到最小比例', () => {
    const desktop = createDesktop()
    const mobile = gridMetrics(desktop, 390)
    expect(mobile).toMatchObject({ sidebar: 0, cell: 60, gap: 20, rowGap: 20 })
    expect(mobile.columns).toBeGreaterThanOrEqual(4)
    const free = freeGridMetrics(desktop, 390)
    expect(free.sidebar).toBe(0)
    expect(free.width).toBeCloseTo(390, 5)
  })

  it('非同步间距分别保留行距与列距，百分比宽度不按像素解释', () => {
    const desktop = createDesktop()
    desktop.baseConfig.icon = { ...(desktop.baseConfig.icon as object), iconX: 45, iconY: 20 }
    expect(gridMetrics(desktop, 1540)).toMatchObject({ gap: 20, rowGap: 45, columns: 18, width: 1420 })
    expect(gridMetrics(desktop, 1100)).toMatchObject({ gap: 14.399999999999999, rowGap: 32.4 })
    desktop.baseConfig.icon = { ...(desktop.baseConfig.icon as object), unit: '%', width: 80 }
    expect(gridMetrics(desktop, 1500)).toMatchObject({ frameWidth: '80%', cell: 60, columns: 14, width: 1100 })
  })

  it('自由布局网格左右各留侧栏宽度后铺满主区，并把余量均摊到列间距', () => {
    const desktop = createDesktop()
    const wide = freeGridMetrics(desktop, 1572)
    // 视口 1572 - 左右侧栏 2*50 = 1472 可用宽；16 列，余量均摊后宽度正好 1472。
    expect(wide).toMatchObject({ columns: 16, cell: 60, rowGap: 30, sidebar: 50 })
    expect(wide.width).toBeCloseTo(1472, 5)
    expect(wide.gap).toBeCloseTo((1472 - 16 * 60) / 15, 5)
    const narrow = freeGridMetrics(desktop, 785)
    // 窄屏同样扣除两侧侧栏：785 - 100 = 685，10 列。
    expect(narrow.columns).toBe(10)
    expect(narrow.width).toBeCloseTo(685, 5)
  })

  it('自由布局列数变化时沿用最接近的旧坐标，越界横坐标收回到最右侧', () => {
    const desktop = createDesktop()
    desktop.navConfig[0].children = [
      { id: 'a', name: 'A', type: 'icon', size: '1x1', pos: '16:14,2' },
      { id: 'b', name: 'B', type: 'icon', size: '1x1', pos: '11:1,1' },
    ]
    const entries = groupEntries(desktop, 'home')
    // 固定布局仍只认当前列数；自由布局回退到旧列数并收回右边界。
    expect(placeEntries(entries, 11).map(({ entry, x, y }) => [entry.id, x, y])).toEqual([
      ['a', 1, 1],
      ['b', 2, 1],
    ])
    expect(placeEntries(entries, 11, true).map(({ entry, x, y }) => [entry.id, x, y])).toEqual([
      ['a', 11, 2],
      ['b', 1, 1],
    ])
  })

  it('列数变化导致保存位置冲突时只向下让位，不接受上方空位', () => {
    const desktop = createDesktop()
    desktop.navConfig[0].children = [
      { id: 'a', name: 'A', type: 'icon', size: '1x1', pos: '4:4,2' },
      // 旧列数下的 (4,2) 被 a 占用；上方 (4,1) 虽然更近，但宽度变化后不允许向上回填。
      { id: 'b', name: 'B', type: 'icon', size: '1x1', pos: '8:4,2' },
    ]
    const placements = placeEntries(groupEntries(desktop, 'home'), 4, true)
    expect(placements.map(({ entry, x, y }) => [entry.id, x, y])).toEqual([
      ['a', 4, 2],
      ['b', 3, 2],
    ])
    expect(placements.find((cell) => cell.entry.id === 'b')!.y).toBeGreaterThanOrEqual(2)
  })

  it('固定布局按顺序流式换行，变窄后图标只向下移动且不回填上方空位', () => {
    const desktop = createDesktop()
    desktop.navConfig[0].children = [
      { id: 'w1', name: '天气', type: 'component', size: '2x4' },
      { id: 'w2', name: '日历', type: 'component', size: '2x4' },
      { id: 'w3', name: '热搜榜', type: 'component', size: '2x4' },
      { id: 'i1', name: '图标', type: 'icon', size: '1x1' },
    ]
    const entries = groupEntries(desktop, 'home')
    const wide = flowEntries(entries, 16)
    const narrow = flowEntries(entries, 11)
    const wideById = new Map(wide.map((cell) => [cell.entry.id, cell]))
    // 变窄后所有条目保持原位或向下换行，不会跳到上方空位。
    for (const cell of narrow) expect(cell.y).toBeGreaterThanOrEqual(wideById.get(cell.entry.id)!.y)
    // 第三个组件放不下时整体换到下一行，后续图标跟着顺排，不回头填第一行末尾的空位。
    expect(narrow.map(({ entry, x, y }) => [entry.id, x, y])).toEqual([
      ['w1', 1, 1],
      ['w2', 5, 1],
      ['w3', 1, 3],
      ['i1', 5, 3],
    ])
  })

  it('固定布局行带有 2 格高度时条目从顶格开始排，不出现半行错位', () => {
    const desktop = createDesktop()
    desktop.navConfig[0].children = [
      { id: 'weather', name: '天气', type: 'component', size: '2x4', pos: '16:1,1' },
      { id: 'calendar', name: '日历', type: 'component', size: '2x4', pos: '16:9,1' },
      { id: 'notes', name: '备忘录', type: 'component', size: '2x4', pos: '16:13,1' },
      { id: 'news', name: '新闻', type: 'component', size: '2x4', pos: '16:5,2' },
      { id: 'bili', name: 'B站优化版', type: 'component', size: '1x2', pos: '16:9,3' },
      { id: 'douyin', name: '抖音优化版', type: 'component', size: '1x2', pos: '16:11,3' },
    ]
    const cells = flowEntries(readEntries(desktop.navConfig[0].children), 16)
    const at = (id: string) => cells.find((cell) => cell.entry.id === id)!
    // 行带顶行（第 1 行）有空位时，保存在第 2 行的跨行卡片回到行带顶格。
    expect(at('news')).toMatchObject({ x: 5, y: 1, w: 4, h: 2 })
    // 下方行带的单行图标保持从该行带顶格开始排。
    expect(at('bili')).toMatchObject({ x: 9, y: 3, w: 2, h: 1 })
    expect(at('douyin')).toMatchObject({ x: 11, y: 3, w: 2, h: 1 })
    // 一行只有 1 格高度（上方全是单格图标）时，第二行是行带顶格，不应被上移。
    const single = createDesktop()
    single.navConfig[0].children = [
      { id: 'a', name: 'A', type: 'icon', size: '1x1', pos: '4:1,1' },
      { id: 'b', name: 'B', type: 'icon', size: '1x1', pos: '4:2,1' },
      { id: 'c', name: 'C', type: 'icon', size: '1x1', pos: '4:3,1' },
      { id: 'd', name: 'D', type: 'icon', size: '1x1', pos: '4:4,1' },
      { id: 'next', name: 'N', type: 'icon', size: '1x1', pos: '4:1,2' },
    ]
    expect(flowEntries(readEntries(single.navConfig[0].children), 4).find((cell) => cell.entry.id === 'next')).toMatchObject({
      x: 1,
      y: 2,
      w: 1,
      h: 1,
    })
  })

  it('跨行卡片的行带内单行图标从前导顶格开始排，顶行已满的图标保留第二行', () => {
    const desktop = createDesktop()
    desktop.navConfig[0].children = [
      { id: 'memo', name: '备忘录', type: 'component', size: '2x4', pos: '16:1,2' },
      { id: 'calendar', name: '日历', type: 'component', size: '2x4', pos: '16:6,1' },
      { id: 'news', name: '新闻', type: 'component', size: '2x4', pos: '16:10,1' },
      { id: 'weather', name: '天气', type: 'component', size: '2x4', pos: '16:5,3' },
      { id: 'taobao', name: '淘宝', type: 'component', size: '1x2', pos: '16:9,3' },
      { id: 'weiyun', name: '微云', type: 'component', size: '1x2', pos: '16:11,3' },
      { id: 'bili', name: 'B站优化版', type: 'component', size: '1x2', pos: '16:13,3' },
      { id: 'movie', name: '看电影', type: 'component', size: '1x2', pos: '16:1,4' },
      { id: 'google', name: '谷歌', type: 'component', size: '1x2', pos: '16:3,4' },
      { id: 'map', name: '百度地图', type: 'component', size: '1x2', pos: '16:9,4' },
    ]
    const cells = flowEntries(readEntries(desktop.navConfig[0].children), 16)
    const at = (id: string) => cells.find((cell) => cell.entry.id === id)!
    // 第 1 行行带：备忘录从第 2 行回到行带顶格。
    expect(at('memo')).toMatchObject({ x: 1, y: 1, w: 4, h: 2 })
    // 第 3 行行带：天气卡片撑起两行高度，左侧前导空位的图标从顶行排起。
    expect(at('movie')).toMatchObject({ x: 1, y: 3, w: 2, h: 1 })
    expect(at('google')).toMatchObject({ x: 3, y: 3, w: 2, h: 1 })
    // 顶行已满时，百度地图继续填行带第二行，不越位也不被挤走。
    expect(at('map')).toMatchObject({ x: 9, y: 4, w: 2, h: 1 })
  })

  it('窗口变窄时沿用最近保存的排列顺序，不恢复旧宽度的过期顺序', () => {
    const desktop = createDesktop()
    // 曾在窄窗口排成 B、A，之后在宽窗口调整为 A、B；缩窗不能撤销这次排序。
    desktop.navConfig[0].children = [
      { id: 'a', name: 'A', type: 'component', size: '2x4', pos: '8:5,1;16:1,1' },
      { id: 'b', name: 'B', type: 'component', size: '2x4', pos: '8:1,1;16:5,1' },
      { id: 'c', name: 'C', type: 'component', size: '2x4', pos: '8:1,3;16:9,1' },
      { id: 'd', name: 'D', type: 'icon', size: '1x1', pos: '8:5,3;16:13,1' },
    ]
    const entries = groupEntries(desktop, 'home')
    const before = structuredClone(entries)
    for (const columns of [8, 6, 8]) {
      const cells = flowEntries(entries, columns)
      expect([...cells].sort((a, b) => a.y - b.y || a.x - b.x).map((cell) => cell.entry.id)).toEqual(['a', 'b', 'c', 'd'])
    }
    expect(flowEntries(entries, 8).map(({ x, y }) => [x, y])).toEqual([
      [1, 1],
      [5, 1],
      [1, 3],
      [5, 3],
    ])
    expect(flowEntries(entries, 16).map(({ x, y }) => [x, y])).toEqual([
      [1, 1],
      [5, 1],
      [9, 1],
      [13, 1],
    ])
    expect(entries).toEqual(before)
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
    expect(dateText(date)).toBe('12月12日 星期六')
    // 农历日名与原版写法一致：初一…初十、十一…十九、二十、廿一…廿九、三十。
    expect(lunarDayName(1)).toBe('初一')
    expect(lunarDayName(10)).toBe('初十')
    expect(lunarDayName(14)).toBe('十四')
    expect(lunarDayName(20)).toBe('二十')
    expect(lunarDayName(24)).toBe('廿四')
    expect(lunarDayName(30)).toBe('三十')
    expect(lunarDayName(0)).toBe('')
  })

  it('优先读取顶层 componentConfig，兼容旧 baseConfig 字段', () => {
    const desktop = createDesktop()
    desktop.baseConfig.time = { color: '#000', size: 40 }
    desktop.baseConfig.searchEngine = [{ key: 'legacy', title: '旧引擎', href: 'https://old.example/?q=' }]
    desktop.componentConfig = {
      clock: { color: '#fff', size: 94, hour24: false, show: true },
      search: {
        bgColor: 0.2,
        show: true,
        height: 50,
        radius: 25,
        searchEngine: [{ key: 'new', title: '新引擎', href: 'https://new.example/?q=%s' }],
        useSearch: 'new',
      },
      hotSearch: [{ id: 'a', name: 'A' }],
    }
    expect(clockConfig(desktop)).toMatchObject({ color: '#fff', size: 94, hour24: false })
    const config = searchConfig(desktop)
    expect(config.engines).toEqual([{ key: 'new', title: '新引擎', href: 'https://new.example/?q=%s' }])
    expect(config.active).toBe('new')
    expect(config.alpha).toBe(0.2)
  })

  it('自定义引擎替换关键词占位，清空编辑时仍保留启用状态', () => {
    const desktop = createDesktop()
    desktop.baseConfig.searchEngine = [{ key: 'custom', title: '自定义', href: 'https://example.com/?q=%s&from=tab' }]
    const config = searchConfig(desktop)
    expect(searchUrl(config.engines, 'custom', '中文 a')).toBe('https://example.com/?q=' + encodeURIComponent('中文 a') + '&from=tab')
    desktop.baseConfig.searchEngine = [{ key: 'custom', title: '自定义', href: '' }]
    expect(searchConfig(desktop).engines).toHaveLength(1)
    expect(searchUrl(searchConfig(desktop).engines, 'custom', 'abc')).toBe('')
  })

  it('壁纸地址指向自有资源副本，遮罩强度限制在 0~1', () => {
    const desktop = createDesktop()
    desktop.baseConfig.wallpaper = { src: '/xtab/assets/startup-wallpaper.svg', mask: 8 }
    expect(wallpaperSource(desktop)).toBe('/media/assets/startup-wallpaper.svg')
    expect(wallpaperMask(desktop)).toBe(1)
    desktop.baseConfig.wallpaper = { src: '', mask: -3 }
    expect(wallpaperSource(desktop)).toBe('')
    expect(wallpaperMask(desktop)).toBe(0)
    desktop.baseConfig.wallpaper = { src: 42, mask: 'x' }
    expect(wallpaperSource(desktop)).toBe('')
    expect(wallpaperMask(desktop)).toBe(0)
  })

  it('渲染前把历史资源根路径归一到自有资源副本', () => {
    const desktop = createDesktop()
    desktop.baseConfig.wallpaper = { src: legacyResourceRoot() + 'catalog/000.webp', mask: 0 }
    expect(wallpaperSource(desktop)).toBe('/media/catalog/000.webp')
    const entry = readEntry({ id: 'i1', name: '淘宝', type: 'icon', src: legacyResourceRoot() + 'catalog/005.svg' })
    expect(entry?.src).toBe('/media/catalog/005.svg')
    // 外部地址与 blob 不参与替换。
    expect(readEntry({ id: 'i2', name: 'A', type: 'icon', src: 'https://example.com/a.png' })?.src).toBe('https://example.com/a.png')
  })
})
