import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import { createDesktop } from '../src/native-model'
import {
  NATIVE_WIDGETS,
  NATIVE_WIDGETS_VERSION,
  createNativeWidgetEntry,
  isNativeWidget,
  migrateNativeWidgets,
  nativeWidgetSize,
} from '../src/desktop/native-widgets'

type Entry = Record<string, any>

const openEntries = (desktop: ReturnType<typeof createDesktop>): Entry[] =>
  (desktop.navConfig[0].children as Entry[]).filter((item) => NATIVE_WIDGETS.some((widget) => widget.scriptUid === item.config?.scriptUid))

describe('开源时钟与搜索框组件', () => {
  it('目录固定包含两个开源脚本模板，尺寸符合行列协议', () => {
    expect(NATIVE_WIDGETS.map((item) => item.id)).toEqual(['native-clock', 'native-search'])
    expect(NATIVE_WIDGETS.every((item) => item.component === 'xtabScript' && item.source.includes('// ==UserScript=='))).toBe(true)
    expect(nativeWidgetSize('native-clock')).toEqual({ rows: 2, cols: 5 })
    expect(nativeWidgetSize('native-search')).toEqual({ rows: 1, cols: 7 })
    expect(nativeWidgetSize('native-other')).toBeNull()
    // 旧模板仍被识别，用于兼容未升级的云端快照。
    expect(isNativeWidget('native-clock')).toBe(true)
    expect(isNativeWidget('clock')).toBe(false)
  })

  it('默认桌面直接放入开源脚本组件，重复迁移不会重复添加', () => {
    const desktop = createDesktop()
    expect(openEntries(desktop).map((item) => item.id)).toEqual(['native-clock', 'native-search'])
    expect(openEntries(desktop).every((item) => item.config.pluginOpenSource === true && item.component === 'xtabScript')).toBe(true)
    expect(desktop.baseConfig.nativeWidgets).toBe(NATIVE_WIDGETS_VERSION)
    expect(migrateNativeWidgets(desktop)).toBe(false)
    expect(openEntries(desktop)).toHaveLength(2)
  })

  it('时钟初始数据带桌面时间设置，搜索带引擎与默认引擎', () => {
    const desktop = createDesktop()
    const [clock, search] = openEntries(desktop)
    expect(JSON.parse(clock.config.scriptData.timeJson)).toMatchObject({ show: true, hour24: true, sec: true, month: 'inline' })
    const searchData = JSON.parse(search.config.scriptData.searchJson)
    expect(searchData.searchEngine.length).toBeGreaterThan(0)
    expect(searchData.useSearch).toBe('baidu')
  })

  it('用户删除后保留迁移标记，不再自动加回', () => {
    const desktop = createDesktop()
    desktop.navConfig[0].children = []
    expect(migrateNativeWidgets(desktop)).toBe(false)
    expect(desktop.navConfig[0].children).toEqual([])
  })

  it('已有脚本模板不重复添加，缺的模板仍会补齐', () => {
    const desktop = createDesktop()
    const clock = openEntries(desktop)[0]
    desktop.navConfig[0].children = [clock]
    delete desktop.baseConfig.nativeWidgets
    expect(migrateNativeWidgets(desktop)).toBe(true)
    expect(openEntries(desktop).map((item) => item.id)).toEqual(['native-clock', 'native-search'])
    expect(openEntries(desktop)[0]).toBe(clock)
  })

  it('旧原生条目原地升级为脚本组件并继承位置与设置', () => {
    const desktop = createDesktop()
    const legacy: Entry = {
      id: 'native-clock',
      type: 'component',
      component: 'xtabBuiltin',
      customIcon: true,
      name: '时钟',
      size: '2x5',
      pos: '4:2,1',
      pinnedId: 'pinned-clock',
      config: {
        builtinTemplate: 'native-clock',
        templateVersion: 7,
        nativeStorage: {},
        scriptData: { template: 'native-clock' },
        scriptStorage: {},
      },
    }
    const children = desktop.navConfig[0].children as Entry[]
    children.splice(0, children.length, legacy)
    delete desktop.baseConfig.nativeWidgets
    expect(migrateNativeWidgets(desktop)).toBe(true)
    expect(children[0]).toMatchObject({ id: 'native-clock', component: 'xtabScript', pos: '4:2,1', pinnedId: 'pinned-clock' })
    expect(children[0].config.sourceScript).toContain('card.menu.add')
    expect(JSON.parse(children[0].config.scriptData.timeJson)).toMatchObject({ size: 89 })
    expect(openEntries(desktop).map((item) => item.id)).toEqual(['native-clock', 'native-search'])
  })

  it('两个组件都取消卡片悬浮效果，时间设置移入属性面板', () => {
    const settings = fs.readFileSync('src/desktop/DesktopSettings.vue', 'utf8')
    expect(settings).not.toContain('SettingsTime')
    expect(settings).not.toContain('时间 / 日期')
    for (const widget of NATIVE_WIDGETS) expect(widget.source).toContain("card.style.setProperty('box-shadow', 'none')")
    const clock = NATIVE_WIDGETS.find((item) => item.id === 'native-clock')!
    expect(clock.source).toContain("card.menu.add({ label: '属性'")
    expect(clock.source).toContain('GM_openDetail')
  })

  it('默认位置在常见列数下居中且不越出网格', () => {
    const entry = createNativeWidgetEntry('native-search')
    const parts = String(entry.pos).split(';')
    expect(parts).toHaveLength(27)
    for (const part of parts) {
      const [columns, point] = part.split(':')
      const [x, y] = point.split(',').map(Number)
      const width = Math.min(7, Number(columns))
      expect(x).toBeGreaterThanOrEqual(1)
      expect(x + width - 1).toBeLessThanOrEqual(Number(columns))
      expect(y).toBe(3)
    }
  })
})
