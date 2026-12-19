import { expect, it, vi } from 'vitest'
import { isDeepStrictEqual } from 'node:util'
import bundled from '../src/default-desktop.json'

it('公共默认配置不包含正文占位和废弃标记，仍保留当前桌面分组', () => {
  expect(bundled).not.toHaveProperty('notes')
  expect(bundled.storage).toEqual({ menuActiveId: '1' })
})

it('天气默认偏好只放组件配置，不携带实时天气或旧 storage.weather', () => {
  const desktop: any = bundled
  expect(desktop.storage).not.toHaveProperty('weather')
  expect(desktop.componentConfig.weather).toMatchObject({ autoLocate: true, recentCities: [] })
  expect(Object.keys(desktop.componentConfig.weather).sort()).toEqual(
    ['autoLocate', 'autoLocateChosen', 'cacheTtlMs', 'location', 'manualLocation', 'recentCities'].sort(),
  )
  expect(desktop.componentConfig.weather).toMatchObject({ autoLocateChosen: false, cacheTtlMs: 7200000 })
})

it('所有内置组件的首次偏好来自统一默认源，实例区域不携带用户数据', () => {
  expect(bundled.componentConfig).toMatchObject({
    hotSearch: { subscriptions: ['Jb0vmloB1G', 'KqndgxeLl9', 'DpQvNABoNE'], active: 'Jb0vmloB1G', layout: 'list', cacheTtlMs: 14400000 },
    calendar: { weekBegin1: true },
    bilibili: { playbackMode: 'popup', playbackLayout: 'douyin', cardWidth: 360 },
    movie: { version: 1, siteId: 'yyzy', preferences: { fullscreen: false, width: '90%', height: '88%', theme: 'dark' } },
    translate: { from: 'auto', to: 'zh', appid: '', secret: '' },
    notes: { sourceMode: false },
    instances: {},
  })
  expect((bundled.componentConfig as any).instances).toEqual({})
})

it('默认搜索引擎去掉综合搜索并包含谷歌搜索', () => {
  const desktop: any = bundled
  expect(desktop.componentConfig.search.searchEngine.map((item: any) => item.key)).toEqual(['baidu', 'bing', 'google'])
  const searchEntry = desktop.navConfig
    .flatMap((group: any) => group.children || [])
    .find((item: any) => item.config?.scriptUid === 'xtab-open-search')
  const data = JSON.parse(searchEntry.config.scriptData.searchJson)
  expect(data.searchEngine.map((item: any) => item.key)).toEqual(['baidu', 'bing', 'google'])
})

it('无缓存时使用完整内置默认桌面，而不是只有时钟搜索的骨架', async () => {
  vi.resetModules()
  const { createDesktop, validateDesktop } = await import('../src/native-model')
  const { migrateOfficialWidgets } = await import('../src/desktop/official-widgets')
  const expected = validateDesktop(bundled)
  migrateOfficialWidgets(expected)
  // 布局由唯一数据源决定；避免断言失败时输出整份组件源码。
  expect(isDeepStrictEqual(createDesktop(), expected)).toBe(true)
  expect(createDesktop().navConfig.map((group) => group.name)).toEqual(bundled.navConfig.map((group) => group.name))
  const changed = createDesktop()
  changed.navConfig[0].name = '用户修改'
  expect(createDesktop().navConfig[0].name).toBe(bundled.navConfig[0].name)
})

it('完整默认副本不替代加载占位与离线背景的轻量骨架', async () => {
  const { createBootstrapDesktop } = await import('../src/native-model')
  const desktop = createBootstrapDesktop()
  expect(desktop.navConfig).toHaveLength(1)
  expect(desktop.navConfig[0].children).toHaveLength(2)
  expect(desktop.baseConfig.wallpaper).toMatchObject({ src: '/xtab/assets/startup-wallpaper.svg' })
})
