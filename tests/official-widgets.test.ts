import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
// 单元夹具使用固定骨架，避免完整默认分组干扰组件场景。
import { createBootstrapDesktop as createDesktop, createDesktop as createFullDesktop } from '../src/native-model'
import {
  OFFICIAL_WIDGETS,
  OFFICIAL_WIDGETS_VERSION,
  createOfficialWidgetEntry,
  isOfficialWidgetTemplate,
  migrateOfficialWidgets,
  officialWidgetSize,
} from '../src/desktop/official-widgets'
import { officialWidgetLimit } from '../src/desktop/official-widget-limits'
import { addGroup } from '../src/desktop/model'
import { flowEntries, groupEntries } from '../src/desktop/layout'

type Entry = Record<string, any>

const openEntries = (desktop: ReturnType<typeof createDesktop>): Entry[] =>
  (desktop.navConfig[0].children as Entry[]).filter((item) =>
    OFFICIAL_WIDGETS.some((widget) => widget.scriptUid === item.config?.scriptUid),
  )

describe('官方内置组件', () => {
  it('目录固定包含两个闭源脚本模板，尺寸符合行列协议', () => {
    expect(OFFICIAL_WIDGETS.map((item) => item.id)).toEqual(['native-clock', 'native-search'])
    expect(OFFICIAL_WIDGETS.every((item) => item.component === 'xtabScript' && item.source.includes('// ==UserScript=='))).toBe(true)
    expect(OFFICIAL_WIDGETS.every((item) => item.openSource === false)).toBe(true)
    // 目录版本必须和源码头部的 @version 一致，商城与导出 zip 才能显示正确版本。
    for (const item of OFFICIAL_WIDGETS) expect(item.source).toContain('@version ' + item.version)
    // 时钟与搜索框脚本的 @name 留空，详情标题栏不显示脚本名。
    const clockSource = OFFICIAL_WIDGETS.find((item) => item.id === 'native-clock')!.source
    expect(/^\/\/ @name[ \t]*$/m.test(clockSource)).toBe(true)
    const search = OFFICIAL_WIDGETS.find((item) => item.id === 'native-search')!
    expect(/^\/\/ @name[ \t]*$/m.test(search.source)).toBe(true)
    expect(search.description).not.toContain('开源')
    expect(search.source).not.toContain('开源组件')
    expect(officialWidgetSize('native-clock')).toEqual({ rows: 2, cols: 5 })
    expect(officialWidgetSize('native-search')).toEqual({ rows: 1, cols: 7 })
    expect(officialWidgetSize('native-other')).toBeNull()
    // 旧模板仍被识别，用于兼容未升级的云端快照。
    expect(isOfficialWidgetTemplate('native-clock')).toBe(true)
    expect(isOfficialWidgetTemplate('clock')).toBe(false)
  })

  it('官方组件尺寸下限覆盖目录，搜索框高度最低为 1', () => {
    for (const item of OFFICIAL_WIDGETS) expect(officialWidgetLimit(item.scriptUid)).not.toBeNull()
    expect(officialWidgetLimit('xtab-open-search')).toEqual({ rows: 1, cols: 2 })
    expect(officialWidgetLimit('xtab-open-clock')).toEqual({ rows: 2, cols: 2 })
  })

  it('默认桌面直接放入开源脚本组件，重复迁移不会重复添加', () => {
    const desktop = createDesktop()
    expect(openEntries(desktop).map((item) => item.id)).toEqual(['native-clock', 'native-search'])
    expect(openEntries(desktop).every((item) => item.component === 'xtabScript' && item.name === '')).toBe(true)
    expect(openEntries(desktop).map((item) => item.config.pluginOpenSource)).toEqual([false, false])
    expect(desktop.baseConfig.officialWidgets).toBe(OFFICIAL_WIDGETS_VERSION)
    expect(desktop.baseConfig.nativeWidgets).toBeUndefined()
    expect(migrateOfficialWidgets(desktop)).toBe(false)
    expect(openEntries(desktop)).toHaveLength(2)
  })

  it('时钟与搜索默认偏好保存在统一组件配置，内置实例配置不包含业务与初始数据', () => {
    const desktop = createFullDesktop()
    const [clock, search] = openEntries(desktop)
    expect(desktop.componentConfig?.clock).toMatchObject({ show: true, hour24: true, sec: true, month: 'inline' })
    const searchData = desktop.componentConfig?.search as Record<string, any>
    expect(searchData.searchEngine.length).toBeGreaterThan(0)
    expect(searchData.useSearch).toBe('baidu')
    for (const entry of [clock, search]) {
      expect('scriptData' in entry.config).toBe(false)
      expect('scriptStorage' in entry.config).toBe(false)
      expect('sourceScript' in entry.config).toBe(false)
    }
  })

  it('迁移为每个分组补齐独立的时钟与搜索框，已有实例不重复且标识不冲突', () => {
    const desktop = createDesktop()
    const home = desktop.navConfig[0] as Entry
    const firstClock = openEntries(desktop)[0]
    desktop.navConfig.push(
      { id: 'work', name: '工作', icon: '', children: [] },
      {
        id: 'ideas',
        name: '灵感',
        icon: '',
        children: [{ id: 'link', type: 'icon', name: '示例', url: 'https://example.com' }],
      },
    )
    // 模拟旧版本已迁移桌面：移除标记后只补齐缺失分组。
    delete desktop.baseConfig.officialWidgets
    expect(migrateOfficialWidgets(desktop)).toBe(true)
    for (const group of desktop.navConfig) {
      const widgets = (group.children as Entry[]).filter((item) =>
        OFFICIAL_WIDGETS.some((widget) => widget.scriptUid === item.config?.scriptUid),
      )
      expect(widgets.map((item) => item.config?.scriptUid).sort()).toEqual(['xtab-open-clock', 'xtab-open-search'])
    }
    expect((home.children as Entry[])[0]).toBe(firstClock)
    const allIds = desktop.navConfig.flatMap((group) => [group.id as string, ...(group.children as Entry[]).map((item) => item.id)])
    expect(new Set(allIds).size).toBe(allIds.length)
    expect(migrateOfficialWidgets(desktop)).toBe(false)
    // 当前版本下用户主动删除某分组的组件后不会再次补回。
    const work = desktop.navConfig[1] as Entry
    work.children = []
    expect(migrateOfficialWidgets(desktop)).toBe(false)
    expect(work.children).toEqual([])
  })

  it('用户删除后保留迁移标记，不再自动加回', () => {
    const desktop = createDesktop()
    desktop.navConfig[0].children = []
    expect(migrateOfficialWidgets(desktop)).toBe(false)
    expect(desktop.navConfig[0].children).toEqual([])
  })

  it('旧标记迁移只刷新已有实例，不补回用户删除的组件', () => {
    const desktop = createDesktop()
    const clock = openEntries(desktop).find((item) => item.id === 'native-clock')!
    desktop.navConfig[0].children = [clock]
    delete desktop.baseConfig.officialWidgets
    desktop.baseConfig.nativeWidgets = 6
    expect(migrateOfficialWidgets(desktop)).toBe(true)
    expect(openEntries(desktop).map((item) => item.id)).toEqual(['native-clock'])
    expect(desktop.baseConfig.officialWidgets).toBe(OFFICIAL_WIDGETS_VERSION)
    expect(desktop.baseConfig.nativeWidgets).toBeUndefined()
  })

  it('已有脚本模板不重复添加，缺的模板仍会补齐', () => {
    const desktop = createDesktop()
    const clock = openEntries(desktop)[0]
    desktop.navConfig[0].children = [clock]
    delete desktop.baseConfig.officialWidgets
    expect(migrateOfficialWidgets(desktop)).toBe(true)
    expect(openEntries(desktop).map((item) => item.id)).toEqual(['native-clock', 'native-search'])
    expect(openEntries(desktop)[0]).toBe(clock)
  })

  it('官方内置组件闭源标记随版本升级刷新，源码不进入配置且实例设置保持不变', () => {
    const desktop = createDesktop()
    const clock = openEntries(desktop)[0]
    clock.config.scriptStorage = { keep: '旧业务字段' }
    clock.config.scriptData = { timeJson: '{"size":64}' }
    clock.config.pluginOpenSource = true
    desktop.baseConfig.officialWidgets = OFFICIAL_WIDGETS_VERSION - 1
    expect(migrateOfficialWidgets(desktop)).toBe(true)
    expect('sourceScript' in clock.config).toBe(false)
    expect(clock.config.pluginOpenSource).toBe(false)
    expect('scriptStorage' in clock.config).toBe(false)
    expect('scriptData' in clock.config).toBe(false)
    expect(openEntries(desktop)[1].config.pluginOpenSource).toBe(false)
  })

  it('旧内置条目原地升级为闭源脚本组件并继承位置与设置', () => {
    const desktop = createDesktop()
    const legacy: Entry = {
      id: 'native-clock',
      type: 'component',
      component: 'xtabBuiltin',
      customIcon: true,
      name: '时钟',
      size: '2x5',
      pos: '4:2,1',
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
    delete desktop.baseConfig.officialWidgets
    expect(migrateOfficialWidgets(desktop)).toBe(true)
    expect(children[0]).toMatchObject({
      id: 'native-clock',
      component: 'xtabScript',
      name: '',
      pos: '4:2,1',
    })
    expect('sourceScript' in children[0].config).toBe(false)
    expect(children[0].config.pluginOpenSource).toBe(false)
    expect(children[0].config.scriptUid).toBe(OFFICIAL_WIDGETS.find((widget) => widget.id === 'native-clock')!.scriptUid)
    expect('scriptData' in children[0].config).toBe(false)
    expect('scriptStorage' in children[0].config).toBe(false)
    expect(openEntries(desktop).map((item) => item.id)).toEqual(['native-clock', 'native-search'])
  })

  it('旧内置搜索框原地升级为闭源脚本组件', () => {
    const desktop = createDesktop()
    const legacy: Entry = {
      id: 'native-search',
      type: 'component',
      component: 'xtabBuiltin',
      customIcon: true,
      name: '搜索框',
      size: '1x7',
      pos: '4:1,3',
      config: {
        builtinTemplate: 'native-search',
        templateVersion: 7,
        nativeStorage: {},
        scriptData: { template: 'native-search' },
        scriptStorage: {},
      },
    }
    const children = desktop.navConfig[0].children as Entry[]
    children.splice(0, children.length, legacy)
    delete desktop.baseConfig.officialWidgets
    expect(migrateOfficialWidgets(desktop)).toBe(true)
    expect(children[0]).toMatchObject({ id: 'native-search', component: 'xtabScript', name: '', pos: '4:1,3' })
    expect(children[0].config.pluginOpenSource).toBe(false)
    expect('sourceScript' in children[0].config).toBe(false)
    expect(children[0].config.scriptUid).toBe(OFFICIAL_WIDGETS.find((widget) => widget.id === 'native-search')!.scriptUid)
  })

  it('两个内置组件都取消卡片悬浮效果，时钟设置移入设置面板', () => {
    const settings = fs.readFileSync('src/desktop/DesktopSettings.vue', 'utf8')
    expect(settings).not.toContain('SettingsTime')
    expect(settings).not.toContain('时间 / 日期')
    for (const widget of OFFICIAL_WIDGETS) expect(widget.source).toContain("card.style.setProperty('box-shadow', 'none')")
    const clock = OFFICIAL_WIDGETS.find((item) => item.id === 'native-clock')!
    // 右键入口改叫「设置」，详情窗口收紧高度避免底部留白。
    expect(clock.source).toContain("card.menu.add({ label: '设置'")
    expect(clock.source).not.toContain("label: '属性'")
    expect(clock.source).toContain('GM_openDetail({ width: 520, height: 660 })')
  })

  it('默认位置在常见列数下居中且不越出网格', () => {
    const entry = createOfficialWidgetEntry('native-search')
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

  it('新建分组的时钟与搜索框沿用默认分组的位置并居中排布', () => {
    const desktop = createDesktop()
    const groupId = addGroup(desktop, '新分组')
    const entries = groupEntries(desktop, groupId)
    const clock = entries.find((entry) => entry.config?.scriptUid === 'xtab-open-clock')!
    const search = entries.find((entry) => entry.config?.scriptUid === 'xtab-open-search')!
    // 与默认桌面分组一致：8 列宽，标准 16 列下时钟在第 2 行、搜索在第 4 行且横向居中。
    expect(clock).toMatchObject({ size: '2x8' })
    expect(clock.pos.endsWith('16:5,2')).toBe(true)
    expect(search).toMatchObject({ size: '1x8' })
    expect(search.pos.endsWith('16:5,4')).toBe(true)
    const placed = flowEntries(entries, 16)
    expect(placed.find((cell) => cell.entry.id === clock.id)).toMatchObject({ x: 5, y: 2, w: 8, h: 2 })
    expect(placed.find((cell) => cell.entry.id === search.id)).toMatchObject({ x: 5, y: 4, w: 8, h: 1 })
  })

  it('时钟设置面板分别控制时间与日期字体字号，显示项用方块按钮且时间常显', () => {
    const clock = OFFICIAL_WIDGETS.find((item) => item.id === 'native-clock')!
    // 去掉显示时间总开关，时间始终展示。
    expect(clock.source).not.toContain('显示时间')
    expect(clock.source).not.toContain('v-show="settings.show"')
    // 日期行单独设置字体、字号与行距，并与时间设置互不干扰。
    expect(clock.source).toContain('dateSize: 14')
    expect(clock.source).toContain('dateFont:')
    expect(clock.source).toContain('dateGap:')
    expect(clock.source).toContain('--date-size')
    expect(clock.source).toContain('--date-font')
    expect(clock.source).toContain('--date-gap')
    expect(clock.source).toContain('v-model.number="settings.dateSize"')
    expect(clock.source).toContain('v-model="settings.dateFont"')
    expect(clock.source).toContain('v-model.number="settings.dateGap"')
    // 时分秒之间的间距单独可调，用冒号两侧外边距保持基线抬升。
    expect(clock.source).toContain('timeGap: 0')
    expect(clock.source).toContain('--time-gap')
    expect(clock.source).toContain('v-model.number="settings.timeGap"')
    expect(clock.source).toContain('margin:0 var(--time-gap,0px)')
    // 时间与日期显示项都改用 checkbox-btn 方块按钮。
    expect(clock.source).toContain('class="check-row"')
    expect(clock.source).toContain('class="check-btn"')
    expect(clock.source).toContain('@click="toggleFlag(\'hour24\')"')
    expect(clock.source).toContain('@click="toggleText(\'month\')"')
    // 字号等输入行与上方按钮组留出间隔，避免紧贴。
    expect(clock.source).toContain('.check-row+.fields{margin-top:12px}')
    // 面板顶部内嵌实时预览，与卡片共用 rootStyle，调整时立即生效。
    expect(clock.source).toContain('<div class="preview"><div class="clock" :style="rootStyle">')
    expect(clock.source).toContain('.settings .preview{height:110px')
  })

  it('搜索框展开不做逐帧动画，并按布局尺寸立即声明浮层', () => {
    const search = OFFICIAL_WIDGETS.find((item) => item.id === 'native-search')!
    // 引擎菜单直接切换高度，避免动画帧与浮层同步互相抢布局；浮层用布局尺寸立即声明。
    expect(search.source).not.toContain('transition:transform .2s,opacity .2s')
    expect(search.source).toContain('v-show="engineReady"')
    expect(search.source).toContain('dropdownEl.value.offsetWidth')
    expect(search.source).toContain('dropdownEl.value.offsetHeight')
  })

  it('搜索下拉移除引擎删除与添加入口，改为最右侧齿轮打开搜索设置', () => {
    const search = OFFICIAL_WIDGETS.find((item) => item.id === 'native-search')!
    // 引擎的删除与添加统一收敛到设置面板，下拉只负责切换引擎。
    expect(search.source).not.toContain('class="se-engine-del"')
    expect(search.source).not.toContain('se-engine is-add')
    expect(search.source).toContain('class="se-engine is-settings"')
    expect(search.source).toContain('title="搜索设置"')
    // 设置面板继续提供引擎增删改，并承接原桌面外观中的搜索栏外观项。
    expect(search.source).toContain('class="picker-title">搜索设置')
    expect(search.source).toContain('@click="startEdit(engine)"')
    expect(search.source).toContain('@click="removeEngine(engine)"')
    expect(search.source).toContain('@click="saveAdd"')
    expect(search.source).toContain('aria-label="搜索栏高度"')
    expect(search.source).toContain('aria-label="搜索栏圆角"')
    expect(search.source).toContain('aria-label="搜索栏透明"')
  })

  it('搜索设置顶部使用标签切换，并提供结果增强与屏蔽规则设置', () => {
    const search = OFFICIAL_WIDGETS.find((item) => item.id === 'native-search')!
    expect(search.source).toContain('class="picker-tabs"')
    expect(search.source).toContain('role="tablist"')
    expect(search.source).toContain('settingsTab === \'engines\'')
    expect(search.source).toContain('settingsTab === \'enhance\'')
    expect(search.source).toContain("toggleEnhance('redirect')")
    expect(search.source).toContain("toggleEnhance('autoPage')")
    expect(search.source).toContain("toggleEnhance('blockEnabled')")
    expect(search.source).toContain('aria-label="屏蔽网站规则"')
    expect(search.source).toContain('aria-label="自定义样式 CSS"')
    expect(search.source).toContain('enhance: { ...enhance.value, updatedAt: Date.now() }')
  })
})
