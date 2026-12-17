import { describe, expect, it, vi } from 'vitest'
// 单元夹具使用固定骨架，避免完整默认分组干扰组件场景。
import { createBootstrapDesktop as createDesktop } from '../src/native-model'
import { migrateOfficialCloudPlugins } from '../src/desktop/official-cloud-plugins'
import { OFFICIAL_CLOUD_PLUGIN_IDS } from '../src/desktop/official-cloud-plugin-ids'
import {
  OFFICIAL_CALENDAR_SOURCE,
  OFFICIAL_NEWS_SOURCE,
  OFFICIAL_NOTES_SOURCE,
  OFFICIAL_WEATHER_SOURCE,
} from '../src/desktop/official-widgets'

const city = {
  id: '1815286',
  name: '成都',
  adm1: '四川',
  adm2: '',
  country: '中国',
  coords: '104.06667,30.66667',
  label: '成都 · 四川 · 中国',
}

function builtinWeather() {
  return {
    id: 'builtin-weather',
    type: 'component',
    component: 'xtabBuiltin',
    name: '天气',
    size: '2x4',
    pos: '12:4,2',
    fixed: true,
    config: {
      builtinTemplate: 'weather',
      templateVersion: 7,
      nativeStorage: {
        weather: JSON.stringify({ location: city, recentCities: [city] }),
        'newtab:v2:weather-city': JSON.stringify({ city }),
      },
      scriptData: { template: 'weather' },
      scriptStorage: {},
    },
  }
}

/** 固定远程版本，升级内置源码不改变迁移前后版本的测试边界。 */
function withVersion(source: string, version = '9.8.7'): string {
  return source.replace(/(@version\s+)[^\r\n]+/, '$1' + version)
}

function runtimeFor(source: string) {
  return vi.fn(async (id: string) =>
    (Object.values(OFFICIAL_CLOUD_PLUGIN_IDS) as string[]).includes(id) ? { source: withVersion(source) } : null,
  )
}

describe('天气/日历自动迁移为云端官方插件', () => {
  it.each([true, false])('旧日历云端编号仅在新运行包可用时迁移（下载成功：%s）', async (available) => {
    const desktop = createDesktop()
    const item = {
      id: 'old-calendar',
      type: 'component',
      component: 'xtabScript',
      name: '日历',
      size: '2x2',
      config: {
        pluginId: 'p-16dac78d7d6c4a9ea58ec6cb',
        pluginVersion: '1.0.4',
        sourceScript: OFFICIAL_CALENDAR_SOURCE,
        scriptUid: 'keep-uid',
        scriptStorage: { weekBegin1: false },
      },
    }
    desktop.navConfig[0].children = [item]
    const before = structuredClone(desktop)
    const runtime = vi.fn(async () => {
      if (!available) throw Error('offline')
      return { source: withVersion(OFFICIAL_CALENDAR_SOURCE, '1.0.3') }
    })
    expect(await migrateOfficialCloudPlugins(desktop, { runtime })).toBe(available)
    expect(runtime).toHaveBeenCalledWith(OFFICIAL_CLOUD_PLUGIN_IDS.calendar)
    if (!available) expect(desktop).toEqual(before)
    else
      expect(desktop.navConfig[0].children![0]).toMatchObject({
        id: item.id,
        config: {
          pluginId: OFFICIAL_CLOUD_PLUGIN_IDS.calendar,
          pluginVersion: '1.0.3',
          scriptUid: 'keep-uid',
          scriptStorage: { weekBegin1: false },
        },
      })
  })

  it('内置天气保留位置、尺寸、固定状态和城市后原地升级', async () => {
    const desktop = createDesktop()
    desktop.navConfig[0].children = [builtinWeather()]
    const runtime = runtimeFor(OFFICIAL_WEATHER_SOURCE)

    expect(await migrateOfficialCloudPlugins(desktop, { runtime })).toBe(true)
    const item = desktop.navConfig[0].children![0] as Record<string, any>
    expect(item).toMatchObject({ id: 'builtin-weather', component: 'xtabScript', name: '天气', size: '2x4', pos: '12:4,2', fixed: true })
    expect(item.config).toMatchObject({
      pluginId: OFFICIAL_CLOUD_PLUGIN_IDS.weather,
      pluginVersion: '9.8.7',
      pluginOpenSource: true,
      pluginPackage: true,
      scriptEnabled: true,
      scriptUid: OFFICIAL_CLOUD_PLUGIN_IDS.weather,
      scriptData: { template: 'weather' },
    })
    expect(item.config.builtinTemplate).toBeUndefined()
    expect(item.config.nativeStorage).toBeDefined()
    expect(item.config.scriptStorage.preferences).toMatchObject({
      location: expect.objectContaining({ name: '成都', coords: '104.06667,30.66667' }),
      autoLocate: false,
    })
    expect(item.config.scriptStorage.preferences.recentCities).toHaveLength(1)
    expect(runtime).toHaveBeenCalledWith(OFFICIAL_CLOUD_PLUGIN_IDS.weather)

    // 已迁移条目不会再次触发下载或改写。
    expect(await migrateOfficialCloudPlugins(desktop, { runtime })).toBe(false)
    expect(runtime).toHaveBeenCalledTimes(1)
  })

  it('内置日历迁移周起始设置并支持文件夹嵌套', async () => {
    const desktop = createDesktop()
    desktop.baseConfig.time = { weekBegin1: false }
    desktop.navConfig[0].children = [
      {
        id: 'folder',
        type: 'folder',
        name: '生活',
        children: [
          {
            id: 'builtin-calendar',
            type: 'component',
            component: 'xtabBuiltin',
            name: '日历',
            size: '2x2',
            config: { builtinTemplate: 'calendar', templateVersion: 7, scriptStorage: {}, scriptData: { template: 'calendar' } },
          },
        ],
      },
    ]
    const runtime = runtimeFor(OFFICIAL_CALENDAR_SOURCE)

    expect(await migrateOfficialCloudPlugins(desktop, { runtime })).toBe(true)
    const folder = desktop.navConfig[0].children![0] as Record<string, any>
    const item = folder.children[0]
    expect(item.component).toBe('xtabScript')
    expect(item.config).toMatchObject({
      pluginId: OFFICIAL_CLOUD_PLUGIN_IDS.calendar,
      pluginVersion: '9.8.7',
      pluginOpenSource: true,
      pluginPackage: true,
    })
    expect(item.config.scriptStorage.weekBegin1).toBe(false)
    expect(runtime).toHaveBeenCalledWith(OFFICIAL_CLOUD_PLUGIN_IDS.calendar)
  })

  it('内置新闻保留位置尺寸并迁移卡片视图模式', async () => {
    const desktop = createDesktop()
    desktop.navConfig[0].children = [
      {
        id: 'builtin-news',
        type: 'component',
        component: 'xtabBuiltin',
        name: '新闻',
        size: '2x4',
        pos: '12:5,2',
        fixed: true,
        config: {
          builtinTemplate: 'topsearch',
          templateVersion: 7,
          nativeStorage: { topsearchViewMode: JSON.stringify('grid') },
          scriptData: { template: 'news' },
          scriptStorage: {},
        },
      },
    ]
    const runtime = runtimeFor(OFFICIAL_NEWS_SOURCE)

    expect(await migrateOfficialCloudPlugins(desktop, { runtime })).toBe(true)
    const item = desktop.navConfig[0].children![0] as Record<string, any>
    expect(item).toMatchObject({ id: 'builtin-news', component: 'xtabScript', name: '新闻', size: '2x4', pos: '12:5,2', fixed: true })
    expect(item.config).toMatchObject({
      pluginId: OFFICIAL_CLOUD_PLUGIN_IDS.news,
      pluginVersion: '9.8.7',
      pluginOpenSource: true,
      pluginPackage: true,
      scriptEnabled: true,
      scriptUid: OFFICIAL_CLOUD_PLUGIN_IDS.news,
      scriptData: { template: 'news' },
    })
    expect(item.config.builtinTemplate).toBeUndefined()
    expect(item.config.scriptStorage.preferences).toEqual({ subscriptions: [], active: '', layout: 'grid' })
    expect(runtime).toHaveBeenCalledWith(OFFICIAL_CLOUD_PLUGIN_IDS.news)

    expect(await migrateOfficialCloudPlugins(desktop, { runtime })).toBe(false)
    expect(runtime).toHaveBeenCalledTimes(1)
  })

  it('内置备忘录仅保留本地迁移正文，不调用旧云端脚本存储', async () => {
    const desktop = createDesktop()
    desktop.notes = [
      { id: 'keep', title: '待办', content: '买牛奶', fixed: true, ct: 100, ut: 200 },
      { id: 'deleted', title: '已删除', content: '', deleted: true },
      { id: 'sync', title: '同步占位', content: '', _meta: 'sync' },
    ]
    desktop.navConfig[0].children = [
      {
        id: 'builtin-notes',
        type: 'component',
        component: 'xtabBuiltin',
        name: '备忘录',
        size: '2x2',
        config: { builtinTemplate: 'notes', templateVersion: 7, scriptData: { template: 'notes' }, scriptStorage: {} },
      },
    ]
    const runtime = runtimeFor(OFFICIAL_NOTES_SOURCE)
    const seedCloud = vi.fn(async () => {})

    const deps = { runtime, seedCloud }
    expect(await migrateOfficialCloudPlugins(desktop, deps)).toBe(true)
    const item = desktop.navConfig[0].children![0] as Record<string, any>
    const seeded = { version: 1, notes: [{ id: 'keep', title: '待办', content: '买牛奶', fixed: true, ct: 100, ut: 200 }] }
    expect(item.config).toMatchObject({
      pluginId: OFFICIAL_CLOUD_PLUGIN_IDS.notes,
      pluginVersion: '9.8.7',
      pluginOpenSource: true,
      pluginPackage: true,
      scriptUid: OFFICIAL_CLOUD_PLUGIN_IDS.notes,
      scriptStorage: { 'notes:v1': seeded },
    })
    expect(seedCloud).not.toHaveBeenCalled()
    // 旧便签仍留在桌面快照中作为备份。
    expect(desktop.notes).toHaveLength(3)
  })

  it('历史官方新闻/备忘录脚本切换云端归属，已有便签存储不被覆盖', async () => {
    const desktop = createDesktop()
    const storage = { 'notes:v1': { version: 1, notes: [{ id: 'a', title: '已有', content: '正文', fixed: false, ct: 1, ut: 2 }] } }
    desktop.notes = [{ id: 'b', title: '桌面便签', content: '', ct: 1, ut: 1 }]
    desktop.navConfig[0].children = [
      {
        id: 'news-card',
        type: 'component',
        component: 'xtabScript',
        name: '我的新闻',
        size: '2x4',
        pos: '10:1,1',
        config: {
          sourceScript: OFFICIAL_NEWS_SOURCE,
          scriptEnabled: false,
          scriptStorage: {},
          pluginId: 'local-news',
          pluginVersion: '1.2.3',
        },
      },
      {
        id: 'notes-card',
        type: 'component',
        component: 'xtabScript',
        name: '我的备忘录',
        size: '2x2',
        config: { sourceScript: OFFICIAL_NOTES_SOURCE, scriptStorage: storage, pluginId: 'local-notes', pluginVersion: '1.2.1' },
      },
      {
        id: 'notes-empty',
        type: 'component',
        component: 'xtabScript',
        name: '空白备忘录',
        size: '2x2',
        config: { sourceScript: OFFICIAL_NOTES_SOURCE, scriptStorage: {}, pluginId: 'local-notes-empty' },
      },
    ]
    const runtime = vi.fn(async (id: string) => ({
      source: withVersion(id === OFFICIAL_CLOUD_PLUGIN_IDS.news ? OFFICIAL_NEWS_SOURCE : OFFICIAL_NOTES_SOURCE),
    }))
    const seedCloud = vi.fn(async () => {})

    const deps = { runtime, seedCloud }
    expect(await migrateOfficialCloudPlugins(desktop, deps)).toBe(true)
    const [news, notes, empty] = desktop.navConfig[0].children as Record<string, any>[]
    expect(news.config).toMatchObject({ pluginId: OFFICIAL_CLOUD_PLUGIN_IDS.news, pluginVersion: '9.8.7', scriptEnabled: false })
    expect(news.name).toBe('我的新闻')
    expect(notes.config).toMatchObject({
      pluginId: OFFICIAL_CLOUD_PLUGIN_IDS.notes,
      pluginVersion: '9.8.7',
      scriptStorage: storage,
    })
    // 没有历史存储的脚本实例只补入本地正文，交给独立数据入口迁移。
    const seeded = { version: 1, notes: [{ id: 'b', title: '桌面便签', content: '', fixed: false, ct: 1, ut: 1 }] }
    expect(empty.config.scriptStorage['notes:v1']).toEqual(seeded)
    expect(seedCloud).not.toHaveBeenCalled()
  })

  it('历史官方天气脚本只替换云端归属，保留用户存储、位置与启停状态', async () => {
    const desktop = createDesktop()
    const storage = { preferences: { location: city, manualLocation: city, autoLocate: false, recentCities: [] } }
    desktop.navConfig[0].children = [
      {
        id: 'weather-card',
        type: 'component',
        component: 'xtabScript',
        name: '我的天气',
        size: '2x4',
        pos: '10:1,1',
        config: {
          sourceScript: OFFICIAL_WEATHER_SOURCE,
          scriptEnabled: false,
          scriptStorage: storage,
          scriptData: { template: 'weather' },
          pluginId: 'local-weather',
          pluginVersion: '1.0.0',
          pluginPackage: true,
        },
      },
    ]
    const runtime = runtimeFor(OFFICIAL_WEATHER_SOURCE)

    expect(await migrateOfficialCloudPlugins(desktop, { runtime })).toBe(true)
    const item = desktop.navConfig[0].children![0] as Record<string, any>
    expect(item).toMatchObject({ component: 'xtabScript', name: '我的天气', size: '2x4', pos: '10:1,1' })
    expect(item.config).toMatchObject({
      sourceScript: withVersion(OFFICIAL_WEATHER_SOURCE),
      scriptEnabled: false,
      pluginId: OFFICIAL_CLOUD_PLUGIN_IDS.weather,
      pluginVersion: '9.8.7',
      pluginOpenSource: true,
      pluginPackage: true,
      scriptStorage: storage,
      scriptData: { template: 'weather' },
    })
  })

  it('自定义天气脚本和其他云端组件不会被抢占', async () => {
    const desktop = createDesktop()
    const custom = OFFICIAL_WEATHER_SOURCE.replace('@author 云创未来', '@author 其他作者')
    desktop.navConfig[0].children = [
      { id: 'custom', type: 'component', component: 'xtabScript', config: { sourceScript: custom, scriptEnabled: true } },
      {
        id: 'other-cloud',
        type: 'component',
        component: 'xtabScript',
        config: { sourceScript: OFFICIAL_WEATHER_SOURCE, pluginId: 'p-other-plugin' },
      },
    ]
    const runtime = runtimeFor(OFFICIAL_WEATHER_SOURCE)

    expect(await migrateOfficialCloudPlugins(desktop, { runtime })).toBe(false)
    expect(runtime).not.toHaveBeenCalled()
    expect((desktop.navConfig[0].children![0] as Record<string, any>).config.pluginId).toBeUndefined()
    expect((desktop.navConfig[0].children![1] as Record<string, any>).config.pluginId).toBe('p-other-plugin')
  })

  it('运行包下载失败时保留旧实例，等待下次重试', async () => {
    const desktop = createDesktop()
    desktop.navConfig[0].children = [builtinWeather()]
    const before = structuredClone(desktop)
    const runtime = vi.fn(async () => {
      throw Error('offline')
    })

    expect(await migrateOfficialCloudPlugins(desktop, { runtime })).toBe(false)
    expect(desktop).toEqual(before)
  })
})
