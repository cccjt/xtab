import type { InjectionKey } from 'vue'
import type { Desktop, Json } from '../native-model'
import clockSource from './open-widgets/clock.js?raw'
import searchSource from './open-widgets/search.js?raw'

/** 内置组件模板标识；与旧版已下线的时钟/搜索内置模板区分，避免接管历史实例。 */
export type NativeWidgetTemplate = 'native-clock' | 'native-search'

/** 内置组件目录项；字段与服务端组件目录保持一致，便于复用添加弹窗。 */
export interface NativeWidgetCatalogItem {
  id: NativeWidgetTemplate
  component: string
  name: string
  description: string
  category: string
  /** 老版尺寸协议「行 x 列」。 */
  size: string
  kind: string
  /** 随扩展交付的开源组件脚本源码，可在详情页查看。 */
  source: string
  /** 固定存储命名空间，组件实例的设置有稳定归属。 */
  scriptUid: string
}

/** 跟随扩展交付的组件目录；不依赖服务端 `/xtab/catalog`。 */
export const NATIVE_WIDGETS: NativeWidgetCatalogItem[] = [
  {
    id: 'native-clock',
    component: 'xtabScript',
    name: '时钟',
    description: '数字时钟与日期，右键「属性」可设置显示项、字号、字体和颜色。',
    category: '效率',
    size: '2x5',
    kind: 'clock',
    source: clockSource,
    scriptUid: 'xtab-open-clock',
  },
  {
    id: 'native-search',
    component: 'xtabScript',
    name: '搜索框',
    description: '开源搜索组件，自带搜索引擎、历史与设置面板。',
    category: '效率',
    size: '1x7',
    kind: 'search',
    source: searchSource,
    scriptUid: 'xtab-open-search',
  },
]

/** 判断模板是否由本文件的原生组件渲染。 */
export function isNativeWidget(template: string): template is NativeWidgetTemplate {
  return template === 'native-clock' || template === 'native-search'
}

/** 时钟卡片所需状态，全部由 DesktopShell 通过响应式对象注入。 */
export interface ClockWidgetController {
  parts: { hour: string; minute: string; second: string; meridiem: string }
  dateLine: { monthDay: string; week: string; lunar: string }
  fontAlign: boolean
}

/** 搜索卡片所需状态与动作；保持与顶部原搜索框完全一致的交互能力。 */
export interface SearchWidgetController {
  blocked: boolean
  engines: { key: string; title: string; href: string }[]
  activeEngine: string
  query: string
  browserSearch: boolean
  engineOpen: boolean
  engineReady: boolean
  historyVisible: boolean
  historyReady: boolean
  historyItems: string[]
  historyIndex: number
  composing: boolean
  viewportWidth: number
  setInput: (input: HTMLInputElement | null) => void
  openEngineMenu: () => void
  selectEngine: (key: string) => void
  removeEngine: (key: string) => void
  addEngine: () => void
  submitSearch: (keyword?: string, disposition?: 'new' | 'current') => void
  inputSearch: () => void
  openSearchHistory: () => void
  clearSearch: () => void
  compositionEnd: () => void
  removeHistory: (index: number) => void
  searchKeydown: (event: KeyboardEvent) => void
  openMenu: (event: MouseEvent) => void
  sortEngines: (from: number, to: number) => void
}

export const CLOCK_WIDGET_KEY: InjectionKey<ClockWidgetController> = Symbol('xtab-clock-widget')
export const SEARCH_WIDGET_KEY: InjectionKey<SearchWidgetController> = Symbol('xtab-search-widget')

/** 读取模板的推荐跨度；非法模板返回空值。 */
export function nativeWidgetSize(template: string): { rows: number; cols: number } | null {
  const item = NATIVE_WIDGETS.find((entry) => entry.id === template)
  if (!item) return null
  const match = /^(\d+)x(\d+)$/.exec(item.size)
  return match ? { rows: Number(match[1]), cols: Number(match[2]) } : null
}

/** 典型列数下的居中默认位置；首行放时钟，搜索框排在其下，避免互相压住。 */
function defaultPosition(template: NativeWidgetTemplate): string {
  const size = nativeWidgetSize(template)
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
function initialData(template: NativeWidgetTemplate, base: Record<string, Json>): Record<string, Json> {
  if (template === 'native-clock') return { timeJson: JSON.stringify(base.time ?? {}) }
  return { searchJson: JSON.stringify({ searchEngine: base.searchEngine ?? [], useSearch: base.useSearch ?? '' }) }
}

/** 生成可直接写入分组 children 的开源脚本组件条目。 */
export function createNativeWidgetEntry(template: NativeWidgetTemplate, data?: Record<string, Json>): Record<string, Json> {
  const item = NATIVE_WIDGETS.find((entry) => entry.id === template)!
  return {
    // 固定标识让默认桌面可重复生成且与云端快照稳定比较；从商城再次添加时仍走随机标识。
    id: template,
    type: 'component',
    component: 'xtabScript',
    customIcon: true,
    name: item.name,
    size: item.size,
    pos: defaultPosition(template),
    config: {
      sourceScript: item.source,
      scriptEnabled: true,
      // 空原型对象可跨窗口校验，避免脚本配置在跨 realm 环境被误判为非 JSON。
      scriptStorage: Object.create(null),
      scriptData: Object.assign(Object.create(null), data ?? initialData(template, {})),
      scriptUid: item.scriptUid,
      pluginOpenSource: true,
    },
  }
}

/** 迁移标记版本；递增后才会再次补入或升级组件。 */
export const NATIVE_WIDGETS_VERSION = 2

/** 读取分组对象的 children 数组，非对象或缺失时返回空。 */
function groupChildren(group: Json): Json[] | null {
  if (!group || typeof group !== 'object' || Array.isArray(group)) return null
  const children = (group as Record<string, Json>).children
  return Array.isArray(children) ? children : null
}

/** 旧原生条目就近升级为开源脚本条目，已是脚本条目时只识别不覆盖。 */
function upgradeWidget(item: Json, base: Record<string, Json>): NativeWidgetTemplate | '' {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return ''
  const node = item as Record<string, Json>
  const config = node.config && typeof node.config === 'object' && !Array.isArray(node.config) ? (node.config as Record<string, Json>) : {}
  const builtin = typeof config.builtinTemplate === 'string' ? config.builtinTemplate : ''
  if (node.component === 'xtabBuiltin' && isNativeWidget(builtin)) {
    const widget = NATIVE_WIDGETS.find((entry) => entry.id === builtin)!
    node.component = 'xtabScript'
    node.config = {
      sourceScript: widget.source,
      scriptEnabled: true,
      scriptStorage: Object.create(null),
      scriptData: Object.assign(Object.create(null), initialData(builtin, base)),
      scriptUid: widget.scriptUid,
      pluginOpenSource: true,
    }
    return builtin
  }
  if (node.component === 'xtabScript') return NATIVE_WIDGETS.find((entry) => entry.scriptUid === config.scriptUid)?.id || ''
  return ''
}

/**
 * 一次性把时钟与搜索框升级为开源脚本组件：
 * - 旧原生条目原地转换，保留 ID、位置、尺寸与固定状态；
 * - 已有脚本条目（含其他分组）不重复添加；
 * - 缺失的条目优先加入第一个仍有容量的分组；
 * - 无论是否成功插入都写入标记，用户删除后不会被自动加回。
 */
export function migrateNativeWidgets(desktop: Desktop): boolean {
  // 损坏快照交给原有校验处理，迁移只处理结构完整的桌面。
  if (!desktop || !desktop.baseConfig || typeof desktop.baseConfig !== 'object' || Array.isArray(desktop.baseConfig)) return false
  const base = desktop.baseConfig as Record<string, Json>
  if (base.nativeWidgets === NATIVE_WIDGETS_VERSION) return false
  const groups = Array.isArray(desktop.navConfig) ? desktop.navConfig : []
  const existing = new Set<NativeWidgetTemplate>()
  for (const group of groups) {
    for (const item of groupChildren(group) || []) {
      const template = upgradeWidget(item, base)
      if (template) existing.add(template)
    }
  }
  const target = groups.map(groupChildren).find((children): children is Json[] => !!children && children.length <= 198)
  if (target) {
    for (const item of NATIVE_WIDGETS) {
      if (existing.has(item.id) || target.length > 198) continue
      target.push(createNativeWidgetEntry(item.id, initialData(item.id, base)))
    }
  }
  base.nativeWidgets = NATIVE_WIDGETS_VERSION
  return true
}
