import { expect, it, vi } from 'vitest'
import { isDeepStrictEqual } from 'node:util'
import bundled from '../src/default-desktop.json'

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
