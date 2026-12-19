import type { Desktop, Json } from '../native-model'
import { clockComponentConfig, searchComponentConfig } from './component-config'
import { OFFICIAL_WIDGET_UIDS } from './official-widget-limits'
import clockSource from './open-widgets/clock.js?raw'
import searchSource from './open-widgets/search.js?raw'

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
    description: '数字时钟与日期，右键「设置」可实时预览并分别设置时间/日期的字体字号、时分秒间距、显示项、日期行距和颜色。',
    category: '效率',
    size: '2x5',
    kind: 'clock',
    version: '1.1.6',
    openSource: false,
    source: clockSource,
    scriptUid: OFFICIAL_WIDGET_UIDS.clock,
  },
  {
    id: 'native-search',
    component: 'xtabScript',
    name: '搜索框',
    description: '搜索组件，自带搜索引擎、历史、外观与设置面板；支持多选引擎分列聚合搜索，以及重定向优化、图标、双列、自动翻页、网站屏蔽与自定义样式等结果增强。',
    category: '效率',
    size: '1x7',
    kind: 'search',
    version: '2.5.0',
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

/** 默认分组内置时钟与搜索框的尺寸和位置串；新分组沿用同一布局，显示位置与其他分组一致。 */
const GROUP_WIDGET_LAYOUT: Record<OfficialWidgetTemplate, { size: string; pos: string }> = {
  'native-clock': {
    size: '2x8',
    pos: '4:1,1;5:1,1;6:1,1;7:2,1;8:2,1;9:3,1;10:3,1;11:4,1;12:4,1;13:5,1;14:5,1;15:6,1;17:7,1;18:7,1;19:8,1;20:8,1;21:9,1;22:9,1;23:10,1;24:10,1;25:11,1;26:11,1;27:12,1;28:12,1;29:13,1;30:13,1;16:5,2',
  },
  'native-search': {
    size: '1x8',
    pos: '4:1,3;5:1,3;6:1,3;7:1,3;8:1,3;9:2,3;10:2,3;11:3,3;12:3,3;13:4,3;14:4,3;15:5,3;17:6,3;18:6,3;19:7,3;20:7,3;21:8,3;22:8,3;23:9,3;24:9,3;25:10,3;26:10,3;27:11,3;28:11,3;29:12,3;30:12,3;16:5,4',
  },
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
function initialData(template: OfficialWidgetTemplate, desktop?: Desktop): Record<string, Json> {
  if (template === 'native-clock') return { timeJson: JSON.stringify(desktop ? clockComponentConfig(desktop) : {}) }
  const search = desktop ? searchComponentConfig(desktop) : {}
  return {
    searchJson: JSON.stringify({
      searchEngine: Array.isArray(search.searchEngine) ? search.searchEngine : [],
      useSearch: typeof search.useSearch === 'string' ? search.useSearch : '',
    }),
  }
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
      scriptData: Object.assign(Object.create(null), data ?? initialData(template)),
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

/** 旧内置条目就地升级为官方脚本条目，已是脚本条目时只识别并刷新源码与开源状态。 */
function upgradeWidget(item: Json, desktop: Desktop): OfficialWidgetTemplate | '' {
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
      scriptData: Object.assign(Object.create(null), initialData(builtin, desktop)),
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
    const layout = GROUP_WIDGET_LAYOUT[widget.id]
    children.push({ ...createOfficialWidgetEntry(widget.id, initialData(widget.id, desktop), id), size: layout.size, pos: layout.pos })
    present.add(widget.id)
    changed = true
  }
  return changed
}

/** 为新建分组补入默认的时钟与搜索框，保持每个分组各自拥有独立实例。 */
export function addOfficialWidgetsForGroup(desktop: Desktop, group: Record<string, Json>, groupIndex?: number): boolean {
  const groups = Array.isArray(desktop.navConfig) ? desktop.navConfig : []
  const index = groupIndex ?? groups.indexOf(group)
  const present = new Set<OfficialWidgetTemplate>()
  for (const item of groupChildren(group) || []) {
    const template = upgradeWidget(item, desktop)
    if (template) present.add(template)
  }
  return addMissingGroupWidgets(desktop, group, index, present, usedIds(desktop))
}

/** 旧版桌面迁移后补齐全部分组的时钟与搜索框；不依赖迁移标记，仅补缺失项。 */
export function addOfficialWidgetsToEveryGroup(desktop: Desktop): boolean {
  const groups = Array.isArray(desktop.navConfig) ? desktop.navConfig : []
  const used = usedIds(desktop)
  let changed = false
  groups.forEach((groupValue, groupIndex) => {
    if (!groupValue || typeof groupValue !== 'object' || Array.isArray(groupValue)) return
    const group = groupValue as Record<string, Json>
    const present = new Set<OfficialWidgetTemplate>()
    for (const item of groupChildren(group) || []) {
      const template = upgradeWidget(item, desktop)
      if (template) present.add(template)
    }
    if (addMissingGroupWidgets(desktop, group, groupIndex, present, used)) changed = true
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
        upgradeWidget(item, desktop)
        if (item.config !== previousConfig || item.name !== previousName) changed = true
      }
    }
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
      const template = upgradeWidget(item, desktop)
      if (template) present.add(template)
    }
    if (!legacyMarked) addMissingGroupWidgets(desktop, group, groupIndex, present, used)
  }
  base.officialWidgets = OFFICIAL_WIDGETS_VERSION
  // 旧版标记只用于兼容，迁移完成后清理，避免继续使用“原生组件”语义。
  delete base.nativeWidgets
  return true
}
