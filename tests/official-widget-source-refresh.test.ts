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

  it('刷新已安装的旧版官方天气源码，补上刷新后的全屏按钮并保留实例设置', () => {
    const desktop = createDesktop()
    const legacy = [
      '// ==UserScript==',
      '// @name 天气',
      '// @description 原版天气卡片与详情，支持城市查询、自动定位、逐小时和七日预报',
      '// @version 1.0.0',
      '// @author 云创未来',
      '// ==/UserScript==',
      "const marker = 'wx-detail weather-icon'",
    ].join('\n')
    const weather = {
      id: 'old-weather',
      type: 'component',
      component: 'xtabScript',
      size: '2x4',
      config: {
        sourceScript: legacy,
        scriptEnabled: false,
        scriptStorage: { preferences: { city: '武汉' } },
        scriptData: { template: 'weather' },
        pluginId: 'local-weather',
        pluginVersion: '1.0.0',
        pluginPackage: true,
      },
    }
    const customSource = legacy.replace('云创未来', '其他作者').replace('原版天气卡片与详情', '自定义天气')
    const custom = {
      id: 'custom-weather',
      type: 'component',
      component: 'xtabScript',
      config: { sourceScript: customSource, scriptEnabled: true },
    }
    // 上一版 1.1.0 已带全屏按钮但仍有底部来源栏，也要升级到当前源码。
    const previous = {
      id: 'previous-weather',
      type: 'component',
      component: 'xtabScript',
      config: {
        sourceScript: legacy
          .replace('1.0.0', '1.1.0')
          .replace("const marker = 'wx-detail weather-icon'", "const marker = 'wx-detail weather-icon wx-source'"),
        scriptEnabled: true,
      },
    }
    desktop.navConfig[0].children = [weather, custom, previous]
    desktop.baseConfig.officialWidgets = OFFICIAL_WIDGETS_VERSION

    expect(migrateOfficialWidgets(desktop)).toBe(true)
    const config = weather.config
    expect(config.sourceScript).toContain('@version 1.3.11')
    expect(config.sourceScript).toContain('GM_setDetailFullscreen')
    expect(config.sourceScript).not.toContain('wx-source')
    expect(config.sourceScript.indexOf("button('刷新天气'")).toBeGreaterThan(0)
    expect(config.sourceScript.indexOf("button('刷新天气'")).toBeLessThan(config.sourceScript.indexOf('wx-fullscreen'))
    expect(config.sourceScript.indexOf('wx-fullscreen')).toBeLessThan(config.sourceScript.indexOf("button('关闭天气'"))
    expect(config).toMatchObject({
      scriptEnabled: false,
      scriptStorage: { preferences: { city: '武汉' } },
      scriptData: { template: 'weather' },
      pluginId: 'local-weather',
      pluginVersion: '1.3.11',
      pluginPackage: true,
    })
    expect(previous.config.sourceScript).toBe(config.sourceScript)
    expect(custom.config.sourceScript).toBe(customSource)
    expect(migrateOfficialWidgets(desktop)).toBe(false)
  })

  it('版本号写成新版但详情仍是旧界面的天气实例也会升级', () => {
    const desktop = createDesktop()
    const oldDetail = [
      '// ==UserScript==',
      '// @name 天气',
      '// @description 原版天气卡片与详情，支持城市查询、自动定位、逐小时和七日预报',
      '// @version 1.2.0',
      '// @author 云创未来',
      '// ==/UserScript==',
      '#root{overflow:auto;color:#fff}',
      "chart('wx-chart',{height:'92px'})",
      "chart('wx-week-chart',{height:'150px'})",
      "h('footer',{class:'wx-source'},'天气数据：Open-Meteo')",
      "const marker = 'wx-detail weather-icon wx-fullscreen'",
    ].join('\n')
    const weather = {
      id: 'stale-weather',
      type: 'component',
      component: 'xtabScript',
      size: '2x4',
      config: {
        sourceScript: oldDetail,
        scriptEnabled: true,
        scriptStorage: { preferences: { city: '武汉' } },
        scriptData: { template: 'weather' },
        pluginId: 'local-weather',
        pluginVersion: '1.2.0',
        pluginPackage: true,
      },
    }
    desktop.navConfig[0].children = [weather]
    desktop.baseConfig.officialWidgets = OFFICIAL_WIDGETS_VERSION

    expect(migrateOfficialWidgets(desktop)).toBe(true)
    const config = weather.config
    expect(config.sourceScript).not.toBe(oldDetail)
    expect(config.sourceScript).not.toContain('wx-source')
    expect(config.sourceScript).not.toContain("height:'92px'")
    expect(config.sourceScript).toContain('#root{overflow:hidden')
    expect(config.sourceScript).toContain('wx-fullscreen')
    expect(config).toMatchObject({ scriptEnabled: true, scriptStorage: { preferences: { city: '武汉' } }, pluginId: 'local-weather' })
    expect(migrateOfficialWidgets(desktop)).toBe(false)
  })

  it('版本号 1.2.0 但详情高度仍是 600 的天气实例会升级到当前源码', () => {
    const desktop = createDesktop()
    const oldSource = [
      '// ==UserScript==',
      '// @name 天气',
      '// @description 原版天气卡片与详情，支持城市查询、自动定位、逐小时和七日预报',
      '// @version 1.2.0',
      '// @author 云创未来',
      '// ==/UserScript==',
      'const open=()=>GM_openDetail({width:920,height:600,header:false,radius:22})',
      "const marker = 'wx-detail weather-icon wx-fullscreen #root{overflow:hidden'",
      "height:'64px' height:'96px'",
    ].join('\n')
    const weather = {
      id: 'cached-weather',
      type: 'component',
      component: 'xtabScript',
      size: '2x4',
      config: {
        sourceScript: oldSource,
        scriptEnabled: true,
        scriptStorage: { preferences: { city: '成都' } },
        pluginId: 'p-dd6f7da2d90648e58f86bab7',
        pluginVersion: '1.2.0',
        pluginPackage: false,
      },
    }
    desktop.navConfig[0].children = [weather]
    desktop.baseConfig.officialWidgets = OFFICIAL_WIDGETS_VERSION

    expect(migrateOfficialWidgets(desktop)).toBe(true)
    const config = weather.config
    expect(config.sourceScript).toContain('@version 1.3.11')
    expect(config.sourceScript).toContain('height:600')
    expect(config.sourceScript).toContain('wx-hero-temp{font-size:60px}')
    expect(config).toMatchObject({
      pluginId: 'p-dd6f7da2d90648e58f86bab7',
      pluginVersion: '1.3.11',
      pluginPackage: false,
      scriptStorage: { preferences: { city: '成都' } },
    })
    expect(migrateOfficialWidgets(desktop)).toBe(false)
  })

  it('刷新已安装的旧版官方新闻源码，换成新版详情与卡片字号并保留订阅设置', () => {
    const desktop = createDesktop()
    const legacy = [
      '// ==UserScript==',
      '// @name 新闻',
      '// @description 热搜榜：聚合新闻热点',
      '// @version 1.1.0',
      '// @author 云创未来',
      '// ==/UserScript==',
      "const title = '热搜榜'",
      'function detail() { GM_openDetail({ width: 850, height: 560, header: false, radius: 20 }) }',
    ].join('\n')
    const news = {
      id: 'old-news',
      type: 'component',
      component: 'xtabScript',
      size: '4:2',
      config: {
        sourceScript: legacy,
        scriptEnabled: true,
        scriptStorage: { subscriptions: ['Jb0vmloB1G'] },
        scriptData: { template: 'news' },
        pluginId: 'local-news',
        pluginVersion: '1.1.0',
        pluginPackage: true,
      },
    }
    const customSource = legacy.replace('云创未来', '其他作者')
    const custom = {
      id: 'custom-news',
      type: 'component',
      component: 'xtabScript',
      config: { sourceScript: customSource, scriptEnabled: true },
    }
    desktop.navConfig[0].children = [news, custom]
    desktop.baseConfig.officialWidgets = OFFICIAL_WIDGETS_VERSION

    expect(migrateOfficialWidgets(desktop)).toBe(true)
    const config = news.config
    // 新版详情头部 44px、弹窗 1000×662，卡片字号按短边/9 缩放。
    expect(config.sourceScript).toContain('@version 1.2.10')
    expect(config.sourceScript).toContain('style="height: 44px"')
    expect(config.sourceScript).toContain('width: 1000, height: 662')
    expect(config.sourceScript).toContain('Math.min(width, height) / 9')
    expect(config).toMatchObject({
      scriptEnabled: true,
      scriptStorage: { subscriptions: ['Jb0vmloB1G'] },
      scriptData: { template: 'news' },
      pluginId: 'local-news',
      pluginVersion: '1.2.10',
      pluginPackage: true,
    })
    expect(custom.config.sourceScript).toBe(customSource)
    expect(migrateOfficialWidgets(desktop)).toBe(false)
  })

  it('刷新已安装的旧版官方日历源码，详情弹窗换成 935×671 并保留实例设置', () => {
    const desktop = createDesktop()
    const legacy = [
      '// ==UserScript==',
      '// @name 日历',
      '// @description 原版日历独立插件：公历、农历、节日节气、黄历与日期计算，离线可用。',
      '// @version 1.0.1',
      '// @author 云创未来',
      '// ==/UserScript==',
      "const marker = 'calendar-plugin calendar-icon'",
      'function openDetail() { GM_openDetail({ width: 850, height: 610, header: false, radius: 20 }) }',
    ].join('\n')
    const calendar = {
      id: 'old-calendar',
      type: 'component',
      component: 'xtabScript',
      size: '2x2',
      config: {
        sourceScript: legacy,
        scriptEnabled: false,
        scriptStorage: { weekBegin1: true },
        scriptData: { template: 'calendar' },
        pluginId: 'local-calendar',
        pluginVersion: '1.0.1',
        pluginPackage: true,
      },
    }
    const customSource = legacy.replace('云创未来', '其他作者')
    const custom = {
      id: 'custom-calendar',
      type: 'component',
      component: 'xtabScript',
      config: { sourceScript: customSource, scriptEnabled: true },
    }
    desktop.navConfig[0].children = [calendar, custom]
    desktop.baseConfig.officialWidgets = OFFICIAL_WIDGETS_VERSION

    expect(migrateOfficialWidgets(desktop)).toBe(true)
    const config = calendar.config
    expect(config.sourceScript).toContain('@version 1.0.6')
    expect(config.sourceScript).toContain('width: 935, height: 671')
    expect(config.sourceScript).not.toContain('width: 850, height: 610')
    expect(config).toMatchObject({
      scriptEnabled: false,
      scriptStorage: { weekBegin1: true },
      scriptData: { template: 'calendar' },
      pluginId: 'local-calendar',
      pluginVersion: '1.0.6',
      pluginPackage: true,
    })
    expect(custom.config.sourceScript).toBe(customSource)
    expect(migrateOfficialWidgets(desktop)).toBe(false)
  })

  it('已归属云端官方插件的天气/日历/新闻/备忘录源码不被扩展内置源码刷新覆盖', () => {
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

  it('刷新已安装的旧版官方备忘录源码，详情弹窗换成 1100×662 并保留实例设置', () => {
    const desktop = createDesktop()
    const legacy = [
      '// ==UserScript==',
      '// @name 备忘录',
      '// @description 记录备忘、搜索内容、固定到桌面与富文本编辑。',
      '// @version 1.2.0',
      '// @author 云创未来',
      '// ==/UserScript==',
      "const storageKey = 'notes:v1'",
      'const storage = GM_cloudStorage',
      'function openDetail() { GM_openDetail({ width: 1000, height: 602, header: false, radius: 20, frame: true }) }',
    ].join('\n')
    const notes = {
      id: 'old-notes',
      type: 'component',
      component: 'xtabScript',
      size: '2x2',
      config: {
        sourceScript: legacy,
        scriptEnabled: false,
        scriptStorage: { notes: [{ id: 'a', title: '旧备忘', content: '正文' }] },
        scriptData: { template: 'notes' },
        pluginId: 'local-notes',
        pluginVersion: '1.2.0',
        pluginPackage: true,
      },
    }
    const customSource = legacy.replace('云创未来', '其他作者')
    const custom = {
      id: 'custom-notes',
      type: 'component',
      component: 'xtabScript',
      config: { sourceScript: customSource, scriptEnabled: true },
    }
    desktop.navConfig[0].children = [notes, custom]
    desktop.baseConfig.officialWidgets = OFFICIAL_WIDGETS_VERSION

    expect(migrateOfficialWidgets(desktop)).toBe(true)
    const config = notes.config
    expect(config.sourceScript).toContain('@version 1.2.7')
    expect(config.sourceScript).toContain('width: 1100, height: 662')
    expect(config.sourceScript).not.toContain('width: 1000, height: 602')
    expect(config).toMatchObject({
      scriptEnabled: false,
      scriptStorage: { notes: [{ id: 'a', title: '旧备忘', content: '正文' }] },
      scriptData: { template: 'notes' },
      pluginId: 'local-notes',
      pluginVersion: '1.2.7',
      pluginPackage: true,
    })
    expect(custom.config.sourceScript).toBe(customSource)
    expect(migrateOfficialWidgets(desktop)).toBe(false)
  })
})
