import { describe, expect, it } from 'vitest'
// 单元夹具使用固定骨架，避免完整默认分组干扰组件场景。
import { createBootstrapDesktop as createDesktop } from '../src/native-model'
import { OFFICIAL_WIDGETS, OFFICIAL_WIDGETS_VERSION, migrateOfficialWidgets } from '../src/desktop/official-widgets'
import { OFFICIAL_CLOUD_PLUGIN_IDS } from '../src/desktop/official-cloud-plugin-ids'

describe('已安装官方组件的源码刷新', () => {
  it('迁移标记未变时也更新旧搜索源码与闭源标记，保留实例状态且不补回已删除组件', () => {
    const desktop = createDesktop()
    const search = structuredClone(OFFICIAL_WIDGETS.find((item) => item.id === 'native-search')!)
    const entry = {
      id: 'my-search',
      component: 'xtabScript',
      name: '搜索框',
      size: '1x6',
      pos: '12:3,2',
      config: {
        scriptUid: search.scriptUid,
        sourceScript: '// 旧版搜索菜单仍使用高度过渡',
        scriptEnabled: false,
        scriptStorage: { history: ['保留的搜索记录'] },
        scriptData: { searchJson: '{"useSearch":"bing"}' },
        pluginOpenSource: true,
      },
    }
    const before = structuredClone(entry)
    // 已迁移的桌面只保留一个搜索实例，模拟用户删除时钟后再升级扩展。
    desktop.navConfig[0].children = []
    desktop.navConfig.push({ ...desktop.navConfig[0], id: 'extra', children: [entry] })
    desktop.baseConfig.officialWidgets = OFFICIAL_WIDGETS_VERSION

    expect(migrateOfficialWidgets(desktop)).toBe(true)
    expect(desktop.navConfig[0].children).toEqual([])
    expect(desktop.navConfig[1].children).toEqual([
      { ...before, name: '', config: { ...before.config, sourceScript: search.source, pluginOpenSource: false } },
    ])
    expect(migrateOfficialWidgets(desktop)).toBe(false)
  })

  it('已安装官方组件只有桌面名称时也会清空并触发保存', () => {
    const desktop = createDesktop()
    const clock = (desktop.navConfig[0].children as Record<string, any>[]).find((item) => item.id === 'native-clock')!
    clock.name = '时钟'

    expect(migrateOfficialWidgets(desktop)).toBe(true)
    expect(clock.name).toBe('')
    expect(migrateOfficialWidgets(desktop)).toBe(false)
  })

  it('当前标记下保留自定义脚本和已删除的官方组件', () => {
    const desktop = createDesktop()
    const custom = { id: 'custom', component: 'xtabScript', config: { scriptUid: 'my-search', sourceScript: '// 自定义' } }
    desktop.navConfig[0].children = [custom]
    const before = structuredClone(desktop)

    expect(migrateOfficialWidgets(desktop)).toBe(false)
    expect(desktop).toEqual(before)
  })

  it('已归属云端官方插件的天气/日历/新闻/备忘录不被内置组件迁移改动', () => {
    const desktop = createDesktop()
    const legacyWeather = [
      '// ==UserScript==',
      '// @name 天气',
      '// @description 原版天气卡片与详情',
      '// @version 1.0.0',
      '// @author 云创未来',
      '// ==/UserScript==',
      "const marker = 'wx-detail weather-icon wx-source'",
    ].join('\n')
    const legacyCalendar = [
      '// ==UserScript==',
      '// @name 日历',
      '// @description 原版日历独立插件',
      '// @version 1.0.1',
      '// @author 云创未来',
      '// ==/UserScript==',
      "const marker = 'calendar-plugin'",
      'function openDetail() { GM_openDetail({ width: 850, height: 610 }) }',
    ].join('\n')
    const legacyNews = [
      '// ==UserScript==',
      '// @name 新闻',
      '// @description 热搜榜：聚合新闻热点',
      '// @version 1.2.2',
      '// @author 云创未来',
      '// ==/UserScript==',
      "const title = '热搜榜'",
      'function detail() { GM_openDetail({ width: 850, height: 560, header: false, radius: 20 }) }',
    ].join('\n')
    const legacyNotes = [
      '// ==UserScript==',
      '// @name 备忘录',
      '// @description 记录备忘、搜索内容、固定到桌面与富文本编辑。',
      '// @version 1.2.1',
      '// @author 云创未来',
      '// ==/UserScript==',
      "const storageKey = 'notes:v1'",
      'const storage = GM_cloudStorage',
      'function openDetail() { GM_openDetail({ width: 1000, height: 602, header: false, radius: 20, frame: true }) }',
    ].join('\n')
    desktop.navConfig[0].children = [
      {
        id: 'cloud-weather',
        type: 'component',
        component: 'xtabScript',
        config: { sourceScript: legacyWeather, pluginId: OFFICIAL_CLOUD_PLUGIN_IDS.weather, pluginVersion: '1.3.8' },
      },
      {
        id: 'cloud-calendar',
        type: 'component',
        component: 'xtabScript',
        config: { sourceScript: legacyCalendar, pluginId: OFFICIAL_CLOUD_PLUGIN_IDS.calendar, pluginVersion: '1.0.5' },
      },
      {
        id: 'cloud-news',
        type: 'component',
        component: 'xtabScript',
        config: { sourceScript: legacyNews, pluginId: OFFICIAL_CLOUD_PLUGIN_IDS.news, pluginVersion: '1.2.3' },
      },
      {
        id: 'cloud-notes',
        type: 'component',
        component: 'xtabScript',
        config: { sourceScript: legacyNotes, pluginId: OFFICIAL_CLOUD_PLUGIN_IDS.notes, pluginVersion: '1.2.1' },
      },
    ]
    desktop.baseConfig.officialWidgets = OFFICIAL_WIDGETS_VERSION
    const before = structuredClone(desktop)

    expect(migrateOfficialWidgets(desktop)).toBe(false)
    expect(desktop).toEqual(before)
  })
})
