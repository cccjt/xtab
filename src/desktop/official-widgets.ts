import type { Desktop, Json } from '../native-model'
import { OFFICIAL_WIDGET_UIDS } from './official-widget-limits'
import { isOfficialCloudPluginId } from './official-cloud-plugin-ids'
import clockSource from './open-widgets/clock.js?raw'
import searchSource from './open-widgets/search.js?raw'
import weatherSource from '../../plugins/weather/main.js?raw'
import newsSource from '../../plugins/news/main.js?raw'
import calendarSource from '../../plugins/calendar/main.js?raw'
import notesSource from '../../plugins/notes/main.js?raw'

/** 随扩展交付的天气/日历/新闻/备忘录源码；云端官方插件迁移时作为离线回退。 */
export const OFFICIAL_WEATHER_SOURCE = weatherSource
export const OFFICIAL_CALENDAR_SOURCE = calendarSource
export const OFFICIAL_NEWS_SOURCE = newsSource
export const OFFICIAL_NOTES_SOURCE = notesSource

/** 官方内置组件的旧模板标识；仅用于识别历史快照，新实例统一是 xtabScript 脚本组件。 */
export type OfficialWidgetTemplate = 'native-clock' | 'native-search'

/** 官方内置组件目录项；字段与服务端组件目录保持一致，便于复用添加弹窗。 */
export interface OfficialWidgetCatalogItem {
  id: OfficialWidgetTemplate
  component: string
  name: string
  description: string
  category: string
  /** 老版尺寸协议「行 x 列」。 */
  size: string
  kind: string
  /** 脚本版本，和源码头部的 @version 保持一致。 */
  version: string
  /** 是否开源：开源展示源码并允许下载 zip，闭源只允许使用。 */
  openSource: boolean
  /** 随扩展交付的组件脚本源码；闭源仅用于运行和迁移，不在详情页展示。 */
  source: string
  /** 固定存储命名空间，组件实例的设置有稳定归属。 */
  scriptUid: string
}

/** 跟随扩展交付的官方内置组件目录；不依赖服务端 `/xtab/catalog`。 */
export const OFFICIAL_WIDGETS: OfficialWidgetCatalogItem[] = [
  {
    id: 'native-clock',
    component: 'xtabScript',
    name: '时钟',
    description: '数字时钟与日期，右键「设置」可实时预览并分别设置时间/日期的字体字号、显示项、日期行距和颜色。',
    category: '效率',
    size: '2x5',
    kind: 'clock',
    version: '1.1.4',
    openSource: false,
    source: clockSource,
    scriptUid: OFFICIAL_WIDGET_UIDS.clock,
  },
  {
    id: 'native-search',
    component: 'xtabScript',
    name: '搜索框',
    description: '搜索组件，自带搜索引擎、历史与设置面板；引擎支持增加、修改与删除。',
    category: '效率',
    size: '1x7',
    kind: 'search',
    version: '2.3.3',
    openSource: false,
    source: searchSource,
    scriptUid: OFFICIAL_WIDGET_UIDS.search,
  },
]

/** 判断模板是否为旧快照里的官方内置模板；新条目使用 xtabScript，不再走这个分支。 */
export function isOfficialWidgetTemplate(template: string): template is OfficialWidgetTemplate {
  return template === 'native-clock' || template === 'native-search'
}

/** 读取目录项；非法模板返回空值。 */
export function officialWidgetById(id: string): OfficialWidgetCatalogItem | null {
  return OFFICIAL_WIDGETS.find((entry) => entry.id === id) || null
}

/** 读取模板的推荐跨度；非法模板返回空值。 */
export function officialWidgetSize(template: string): { rows: number; cols: number } | null {
  const item = officialWidgetById(template)
  if (!item) return null
  const match = /^(\d+)x(\d+)$/.exec(item.size)
  return match ? { rows: Number(match[1]), cols: Number(match[2]) } : null
}

/** 典型列数下的居中默认位置；首行放时钟，搜索框排在其下，避免互相压住。 */
function defaultPosition(template: OfficialWidgetTemplate): string {
  const size = officialWidgetSize(template)
  if (!size) return ''
  const y = template === 'native-clock' ? 1 : 3
  const parts: string[] = []
  // 4~30 列覆盖常见视口；与桌面尺寸串协议一致，只在对应列数下生效。
  for (let columns = 4; columns <= 30; columns++) {
    const width = Math.min(size.cols, columns)
    const x = Math.max(1, Math.floor((columns - width) / 2) + 1)
    parts.push(`${columns}:${x},${y}`)
  }
  return parts.join(';')
}

/** 把桌面已有的时间/搜索设置转成开源组件的初始数据；用 JSON 字符串避免跨窗口原型差异。 */
function initialData(template: OfficialWidgetTemplate, base: Record<string, Json>): Record<string, Json> {
  if (template === 'native-clock') return { timeJson: JSON.stringify(base.time ?? {}) }
  return { searchJson: JSON.stringify({ searchEngine: base.searchEngine ?? [], useSearch: base.useSearch ?? '' }) }
}

/** 生成可直接写入分组 children 的官方脚本组件条目；可指定分组内唯一标识。 */
export function createOfficialWidgetEntry(
  template: OfficialWidgetTemplate,
  data?: Record<string, Json>,
  id?: string,
): Record<string, Json> {
  const item = officialWidgetById(template)!
  return {
    // 首个分组沿用模板固定标识；其余分组传入派生标识，避免全桌面标识重复。
    id: id || template,
    type: 'component',
    component: 'xtabScript',
    customIcon: true,
    // 桌面卡片不显示标题，商城与详情仍使用目录里的组件名。
    name: '',
    size: item.size,
    pos: defaultPosition(template),
    config: {
      sourceScript: item.source,
      scriptEnabled: true,
      // 空原型对象可跨窗口校验，避免脚本配置在跨 realm 环境被误判为非 JSON。
      scriptStorage: Object.create(null),
      scriptData: Object.assign(Object.create(null), data ?? initialData(template, {})),
      scriptUid: item.scriptUid,
      pluginOpenSource: item.openSource,
    },
  }
}

/** 桌面结构迁移标记；官方脚本源码独立检查，避免同一迁移版本内的修复无法送达。 */
export const OFFICIAL_WIDGETS_VERSION = 8

/** 读取分组对象的 children 数组，非对象或缺失时返回空。 */
function groupChildren(group: Json): Json[] | null {
  if (!group || typeof group !== 'object' || Array.isArray(group)) return null
  const children = (group as Record<string, Json>).children
  return Array.isArray(children) ? children : null
}

/** 官方天气插件随扩展交付的源码版本，用于升级旧安装实例。 */
const WEATHER_PLUGIN_VERSION = /^\/\/\s*@version\s+(\S+)/m.exec(weatherSource)?.[1] ?? '1.1.0'

/** 比较脚本版本号是否低于当前版本；缺少规范版本号时按旧版处理。 */
function olderPluginVersion(version: string, current: string): boolean {
  const parse = (value: string) => (/^\d+\.\d+\.\d+$/.test(value) ? value.split('.').map(Number) : null)
  const left = parse(version),
    right = parse(current)
  if (!left || !right) return true
  for (let index = 0; index < 3; index++) if (left[index] !== right[index]) return left[index] < right[index]
  return false
}

/** 判断是否为需要升级的旧版官方天气插件源码。 */
function isLegacyWeatherSource(source: Json | undefined): source is string {
  if (typeof source !== 'string' || source === weatherSource) return false
  const text = source.replace(/\r\n/g, '\n')
  if (
    !/^\/\/[ \t]*@name[ \t]+天气[ \t]*$/m.test(text) ||
    !(/^\/\/[ \t]*@author[ \t]+云创未来[ \t]*$/m.test(text) || text.includes('原版天气卡片与详情')) ||
    !text.includes('wx-detail') ||
    !text.includes('weather-icon')
  )
    return false
  const version = /^\/\/[ \t]*@version[ \t]+(\S+)/m.exec(text)?.[1] || ''
  // 版本号可能被实例元数据写新，仍按旧详情特征（来源栏、可滚动根、旧折线高度）识别，确保升级到无滚动条的新详情。
  const oldDetail =
    text.includes('wx-source') || text.includes('#root{overflow:auto') || text.includes("height:'92px'") || text.includes("height:'150px'")
  return oldDetail || !text.includes('wx-fullscreen') || olderPluginVersion(version, WEATHER_PLUGIN_VERSION)
}

/** 已归属云端官方插件的实例由云端版本与运行包维护，旧源码刷新不能覆盖。 */
function isCloudManagedPlugin(config: Record<string, Json>): boolean {
  return isOfficialCloudPluginId(config.pluginId)
}

/** 判断是否为官方天气脚本（当前版本或历史版本）；供云端官方插件迁移识别。 */
export function isOfficialWeatherScript(source: Json | undefined): boolean {
  return source === weatherSource || isLegacyWeatherSource(source)
}

/** 判断是否为官方日历脚本（当前版本或历史版本）；供云端官方插件迁移识别。 */
export function isOfficialCalendarScript(source: Json | undefined): boolean {
  return source === calendarSource || isLegacyCalendarSource(source)
}

/** 刷新旧版官方天气插件源码：补上详情内「刷新 → 全屏 → 关闭」按钮顺序并保留实例存储。 */
function refreshLegacyWeather(item: Record<string, Json>): boolean {
  if (item.component !== 'xtabScript') return false
  const config = item.config && typeof item.config === 'object' && !Array.isArray(item.config) ? (item.config as Record<string, Json>) : {}
  if (isCloudManagedPlugin(config)) return false
  if (!isLegacyWeatherSource(config.sourceScript) || config.sourceScript === weatherSource) return false
  item.config = { ...config, sourceScript: weatherSource, pluginVersion: WEATHER_PLUGIN_VERSION }
  return true
}

/** 官方新闻（热搜榜）插件随扩展交付的源码版本，用于升级旧安装实例。 */
const NEWS_PLUGIN_VERSION = /^\/\/\s*@version\s+(\S+)/m.exec(newsSource)?.[1] ?? '1.2.6'

/** 判断是否为需要升级的旧版官方新闻插件源码。 */
function isLegacyNewsSource(source: Json | undefined): source is string {
  if (typeof source !== 'string' || source === newsSource) return false
  const text = source.replace(/\r\n/g, '\n')
  if (
    !/^\/\/[ \t]*@name[ \t]+新闻[ \t]*$/m.test(text) ||
    !/^\/\/[ \t]*@author[ \t]+云创未来[ \t]*$/m.test(text) ||
    !text.includes('热搜榜')
  )
    return false
  const version = /^\/\/[ \t]*@version[ \t]+(\S+)/m.exec(text)?.[1] || ''
  // 旧版详情弹窗固定 850×560、头部 64px；低于随扩展交付的版本同样升级。
  return text.includes('width: 850, height: 560') || olderPluginVersion(version, NEWS_PLUGIN_VERSION)
}

/** 判断是否为官方新闻脚本（当前版本或历史版本）；供云端官方插件迁移识别。 */
export function isOfficialNewsScript(source: Json | undefined): boolean {
  return source === newsSource || isLegacyNewsSource(source)
}

/** 刷新旧版官方新闻插件源码：详情弹窗与卡片字号随扩展版本生效，保留实例存储与订阅设置。 */
function refreshLegacyNews(item: Record<string, Json>): boolean {
  if (item.component !== 'xtabScript') return false
  const config = item.config && typeof item.config === 'object' && !Array.isArray(item.config) ? (item.config as Record<string, Json>) : {}
  if (isCloudManagedPlugin(config)) return false
  if (!isLegacyNewsSource(config.sourceScript) || config.sourceScript === newsSource) return false
  item.config = { ...config, sourceScript: newsSource, pluginVersion: NEWS_PLUGIN_VERSION }
  return true
}

/** 官方日历插件随扩展交付的源码版本，用于升级旧安装实例。 */
const CALENDAR_PLUGIN_VERSION = /^\/\/\s*@version\s+(\S+)/m.exec(calendarSource)?.[1] ?? '1.0.2'

/** 判断是否为需要升级的旧版官方日历插件源码。 */
function isLegacyCalendarSource(source: Json | undefined): source is string {
  if (typeof source !== 'string' || source === calendarSource) return false
  const text = source.replace(/\r\n/g, '\n')
  if (
    !/^\/\/[ \t]*@name[ \t]+日历[ \t]*$/m.test(text) ||
    !/^\/\/[ \t]*@author[ \t]+云创未来[ \t]*$/m.test(text) ||
    !text.includes('calendar-plugin')
  )
    return false
  const version = /^\/\/[ \t]*@version[ \t]+(\S+)/m.exec(text)?.[1] || ''
  // 旧详情弹窗固定 850×610；低于随扩展交付的版本同样升级。
  return text.includes('width: 850, height: 610') || olderPluginVersion(version, CALENDAR_PLUGIN_VERSION)
}

/** 刷新旧版官方日历插件源码：详情弹窗宽高增加 10% 后随扩展生效，保留实例存储。 */
function refreshLegacyCalendar(item: Record<string, Json>): boolean {
  if (item.component !== 'xtabScript') return false
  const config = item.config && typeof item.config === 'object' && !Array.isArray(item.config) ? (item.config as Record<string, Json>) : {}
  if (isCloudManagedPlugin(config)) return false
  if (!isLegacyCalendarSource(config.sourceScript) || config.sourceScript === calendarSource) return false
  item.config = { ...config, sourceScript: calendarSource, pluginVersion: CALENDAR_PLUGIN_VERSION }
  return true
}

/** 官方备忘录插件随扩展交付的源码版本，用于升级旧安装实例。 */
const NOTES_PLUGIN_VERSION = /^\/\/\s*@version\s+(\S+)/m.exec(notesSource)?.[1] ?? '1.2.2'

/**
 * 判断是否为需要升级的旧版官方备忘录源码。
 * 通过名称、作者和备忘录用存储键识别身份；版本被外部写新时仍按旧弹窗尺寸识别。
 */
function isLegacyNotesSource(source: Json | undefined): source is string {
  if (typeof source !== 'string' || source === notesSource) return false
  const text = source.replace(/\r\n/g, '\n')
  if (
    !/^\/\/[ \t]*@name[ \t]+备忘录[ \t]*$/m.test(text) ||
    !/^\/\/[ \t]*@author[ \t]+云创未来[ \t]*$/m.test(text) ||
    !text.includes('notes:v1') ||
    (!text.includes('GM_cloudStorage') && !text.includes('GM_storage'))
  )
    return false
  const version = /^\/\/[ \t]*@version[ \t]+(\S+)/m.exec(text)?.[1] || ''
  // 旧详情弹窗为 1000×602，即使实例元数据写了新版本号也要换成随扩展交付的新源码。
  return text.includes('width: 1000, height: 602') || olderPluginVersion(version, NOTES_PLUGIN_VERSION)
}

/** 判断是否为官方备忘录脚本（当前版本或历史版本）；供云端官方插件迁移识别。 */
export function isOfficialNotesScript(source: Json | undefined): boolean {
  return source === notesSource || isLegacyNotesSource(source)
}

/** 刷新旧版官方备忘录源码：把详情弹窗放大 10% 并保留实例存储。 */
function refreshLegacyNotes(item: Record<string, Json>): boolean {
  if (item.component !== 'xtabScript') return false
  const config = item.config && typeof item.config === 'object' && !Array.isArray(item.config) ? (item.config as Record<string, Json>) : {}
  if (isCloudManagedPlugin(config)) return false
  if (!isLegacyNotesSource(config.sourceScript)) return false
  item.config = { ...config, sourceScript: notesSource, pluginVersion: NOTES_PLUGIN_VERSION }
  return true
}

/** 遍历桌面分组与文件夹，刷新已安装的旧版官方插件；不修改自定义脚本。 */
function refreshLegacyPluginSources(desktop: Desktop): boolean {
  let changed = false
  const visit = (items: Json[] | null): void => {
    for (const item of items || []) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const node = item as Record<string, Json>
      if (refreshLegacyWeather(node)) changed = true
      if (refreshLegacyNews(node)) changed = true
      if (refreshLegacyCalendar(node)) changed = true
      if (refreshLegacyNotes(node)) changed = true
      if (node.type === 'folder' && Array.isArray(node.children)) visit(node.children)
    }
  }
  for (const group of Array.isArray(desktop.navConfig) ? desktop.navConfig : []) visit(groupChildren(group))
  return changed
}

/** 旧内置条目就地升级为官方脚本条目，已是脚本条目时只识别并刷新源码与开源状态。 */
function upgradeWidget(item: Json, base: Record<string, Json>): OfficialWidgetTemplate | '' {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return ''
  const node = item as Record<string, Json>
  const config = node.config && typeof node.config === 'object' && !Array.isArray(node.config) ? (node.config as Record<string, Json>) : {}
  const builtin = typeof config.builtinTemplate === 'string' ? config.builtinTemplate : ''
  if (node.component === 'xtabBuiltin' && isOfficialWidgetTemplate(builtin)) {
    const widget = officialWidgetById(builtin)!
    node.component = 'xtabScript'
    node.name = ''
    node.config = {
      sourceScript: widget.source,
      scriptEnabled: true,
      scriptStorage: Object.create(null),
      scriptData: Object.assign(Object.create(null), initialData(builtin, base)),
      scriptUid: widget.scriptUid,
      pluginOpenSource: widget.openSource,
    }
    return builtin
  }
  if (node.component === 'xtabScript') {
    const widget = OFFICIAL_WIDGETS.find((entry) => entry.scriptUid === config.scriptUid)
    if (!widget) return ''
    // 交付组件的源码与开源状态随扩展升级，保留实例自己的存储、数据和开关状态。
    if (node.name !== '') node.name = ''
    const patch: Record<string, Json> = {}
    if (config.sourceScript !== widget.source) patch.sourceScript = widget.source
    if (config.pluginOpenSource !== widget.openSource) patch.pluginOpenSource = widget.openSource
    if (Object.keys(patch).length) node.config = { ...config, ...patch }
    return widget.id
  }
  return ''
}

/** 收集桌面全部标识：分组、文件夹与条目共用一个命名空间，新增组件不能与之冲突。 */
function usedIds(desktop: Desktop): Set<string> {
  const ids = new Set<string>()
  const visit = (items: Json[] | null | undefined): void => {
    for (const item of items || []) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const node = item as Record<string, Json>
      if (typeof node.id === 'string' && node.id) ids.add(node.id)
      if (node.type === 'folder') {
        const nested = node.children
        if (Array.isArray(nested)) visit(nested)
      }
    }
  }
  for (const groupValue of Array.isArray(desktop.navConfig) ? desktop.navConfig : []) {
    if (!groupValue || typeof groupValue !== 'object' || Array.isArray(groupValue)) continue
    const group = groupValue as Record<string, Json>
    if (typeof group.id === 'string' && group.id) ids.add(group.id)
    visit(groupChildren(group))
  }
  return ids
}

/** 为分组生成稳定且唯一的组件标识；首个分组沿用固定标识，其余按分组标识派生并避让冲突。 */
function widgetIdFor(template: OfficialWidgetTemplate, groupId: string, primary: boolean, used: Set<string>): string {
  const clean = groupId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 60) || 'group'
  const base = primary ? template : `${template}-${clean}`.slice(0, 100)
  let id = base
  let index = 2
  while (used.has(id)) {
    const suffix = '-' + index++
    id = base.slice(0, 100 - suffix.length) + suffix
  }
  used.add(id)
  return id
}

/** 给单个分组补齐缺失的时钟与搜索框；已有官方组件或容量已满时跳过。 */
function addMissingGroupWidgets(
  desktop: Desktop,
  base: Record<string, Json>,
  group: Record<string, Json>,
  groupIndex: number,
  present: Set<OfficialWidgetTemplate>,
  used: Set<string>,
): boolean {
  const children = groupChildren(group)
  if (!children) return false
  let changed = false
  for (const widget of OFFICIAL_WIDGETS) {
    if (present.has(widget.id) || children.length >= 200) continue
    const id = widgetIdFor(widget.id, typeof group.id === 'string' ? group.id : '', groupIndex === 0, used)
    children.push(createOfficialWidgetEntry(widget.id, initialData(widget.id, base), id))
    present.add(widget.id)
    changed = true
  }
  return changed
}

/** 为新建分组补入默认的时钟与搜索框，保持每个分组各自拥有独立实例。 */
export function addOfficialWidgetsForGroup(desktop: Desktop, group: Record<string, Json>, groupIndex?: number): boolean {
  const base =
    desktop.baseConfig && typeof desktop.baseConfig === 'object' && !Array.isArray(desktop.baseConfig)
      ? (desktop.baseConfig as Record<string, Json>)
      : {}
  const groups = Array.isArray(desktop.navConfig) ? desktop.navConfig : []
  const index = groupIndex ?? groups.indexOf(group)
  const present = new Set<OfficialWidgetTemplate>()
  for (const item of groupChildren(group) || []) {
    const template = upgradeWidget(item, base)
    if (template) present.add(template)
  }
  return addMissingGroupWidgets(desktop, base, group, index, present, usedIds(desktop))
}

/** 旧版桌面迁移后补齐全部分组的时钟与搜索框；不依赖迁移标记，仅补缺失项。 */
export function addOfficialWidgetsToEveryGroup(desktop: Desktop): boolean {
  const base =
    desktop.baseConfig && typeof desktop.baseConfig === 'object' && !Array.isArray(desktop.baseConfig)
      ? (desktop.baseConfig as Record<string, Json>)
      : {}
  const groups = Array.isArray(desktop.navConfig) ? desktop.navConfig : []
  const used = usedIds(desktop)
  let changed = false
  groups.forEach((groupValue, groupIndex) => {
    if (!groupValue || typeof groupValue !== 'object' || Array.isArray(groupValue)) return
    const group = groupValue as Record<string, Json>
    const present = new Set<OfficialWidgetTemplate>()
    for (const item of groupChildren(group) || []) {
      const template = upgradeWidget(item, base)
      if (template) present.add(template)
    }
    if (addMissingGroupWidgets(desktop, base, group, groupIndex, present, used)) changed = true
  })
  return changed
}

/**
 * 一次性把时钟与搜索框升级为官方脚本组件：
 * - 旧原生条目原地转换，保留 ID、位置与尺寸；
 * - 每个分组分别补齐缺失的时钟与搜索框，已在分组内的官方组件不重复添加；
 * - 新分组使用独立标识，避免全桌面标识冲突；
 * - 写入标记后用户删除的组件不会被自动加回。
 */
export function migrateOfficialWidgets(desktop: Desktop): boolean {
  // 损坏快照交给原有校验处理，迁移只处理结构完整的桌面。
  if (!desktop || !desktop.baseConfig || typeof desktop.baseConfig !== 'object' || Array.isArray(desktop.baseConfig)) return false
  const base = desktop.baseConfig as Record<string, Json>
  if (base.officialWidgets === OFFICIAL_WIDGETS_VERSION) {
    // 已完成结构迁移也要刷新现存组件源码；不补入条目，尊重用户删除状态。
    let changed = false
    for (const group of Array.isArray(desktop.navConfig) ? desktop.navConfig : []) {
      for (const item of groupChildren(group) || []) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue
        const previousConfig = item.config,
          previousName = item.name
        upgradeWidget(item, base)
        if (item.config !== previousConfig || item.name !== previousName) changed = true
      }
    }
    if (refreshLegacyPluginSources(desktop)) changed = true
    return changed
  }
  // 只有旧标记且从未写过新版本号时才视为旧迁移；同时存在新版本号时仍需补齐所有分组。
  const legacyMarked = Object.hasOwn(base, 'nativeWidgets') && base.officialWidgets === undefined
  const groups = Array.isArray(desktop.navConfig) ? desktop.navConfig : []
  const used = usedIds(desktop)
  for (const [groupIndex, groupValue] of groups.entries()) {
    if (!groupValue || typeof groupValue !== 'object' || Array.isArray(groupValue)) continue
    const group = groupValue as Record<string, Json>
    const present = new Set<OfficialWidgetTemplate>()
    for (const item of groupChildren(group) || []) {
      const template = upgradeWidget(item, base)
      if (template) present.add(template)
    }
    if (!legacyMarked) addMissingGroupWidgets(desktop, base, group, groupIndex, present, used)
  }
  refreshLegacyPluginSources(desktop)
  base.officialWidgets = OFFICIAL_WIDGETS_VERSION
  // 旧版标记只用于兼容，迁移完成后清理，避免继续使用“原生组件”语义。
  delete base.nativeWidgets
  return true
}
