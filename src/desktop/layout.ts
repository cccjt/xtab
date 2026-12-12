import { legacyResourceRoot, type Desktop, type Json } from '../native-model'

/** 渲染用的标准条目：只保留画桌面需要的字段，坏数据在转换阶段丢弃。 */
export interface DesktopEntry {
  id: string
  name: string
  type: 'icon' | 'text' | 'component' | 'folder'
  url: string
  src: string
  background: string
  component: string
  template: string
  size: string
  children: DesktopEntry[]
}

/** 分组条目：侧栏只需要标识、名称和图标名。 */
export interface DesktopGroup {
  id: string
  name: string
  icon: string
}

/** 搜索引擎条目。 */
export interface SearchEngine {
  key: string
  title: string
  href: string
}

/** 原版结构里字段都是松散 JSON，读取前统一收敛为普通对象。 */
function objectOf(value: Json | undefined): Record<string, Json> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, Json>) : {}
}

/** 只接受字符串，数字与布尔一律忽略，避免把异常值拼进样式或地址。 */
function textOf(value: Json | undefined): string {
  return typeof value === 'string' ? value : ''
}

/** 历史数据仍可能带旧资源根路径，渲染前统一换到新目录，避免整页 404。 */
function assetPath(value: string): string {
  const root = legacyResourceRoot()
  return value.startsWith(root) ? '/xtab/' + value.slice(root.length) : value
}

/** 把原版条目转成渲染模型；缺少标识或名称的条目视为坏数据并跳过。 */
export function readEntry(value: Json, nested = false): DesktopEntry | null {
  const item = objectOf(value),
    id = textOf(item.id),
    name = textOf(item.name)
  if (!id || !name) return null
  const type = (['icon', 'text', 'component', 'folder'] as const).find((kind) => kind === item.type) ?? 'icon'
  const config = objectOf(item.config)
  return {
    id,
    name,
    type,
    url: textOf(item.url),
    src: assetPath(textOf(item.src)),
    background: textOf(item.backgroundColor),
    component: textOf(item.component),
    template: textOf(config.builtinTemplate),
    size: textOf(item.size),
    // 文件夹只展开一层，与原版结构保持一致，避免无限嵌套。
    children: type === 'folder' && !nested ? readEntries(item.children) : [],
  }
}

/** 批量转换条目，过滤坏数据后保持原顺序。 */
export function readEntries(value: Json | undefined): DesktopEntry[] {
  if (!Array.isArray(value)) return []
  const result: DesktopEntry[] = []
  for (const item of value) {
    const entry = readEntry(item)
    if (entry) result.push(entry)
  }
  return result
}

/** 列出分组，供侧栏切换；名称缺失时用序号兜底。 */
export function desktopGroups(desktop: Desktop): DesktopGroup[] {
  if (!Array.isArray(desktop.navConfig)) return []
  return desktop.navConfig
    .map((group, index) => {
      const item = objectOf(group)
      const id = textOf(item.id)
      return id ? { id, name: textOf(item.name) || `分组 ${index + 1}`, icon: textOf(item.icon) } : null
    })
    .filter((group): group is DesktopGroup => !!group)
}

/** 读取指定分组的条目；分组不存在时返回空列表，不抛错打断整页渲染。 */
export function groupEntries(desktop: Desktop, groupId: string): DesktopEntry[] {
  const group = (Array.isArray(desktop.navConfig) ? desktop.navConfig : []).map(objectOf).find((item) => textOf(item.id) === groupId)
  return group ? readEntries(group.children) : []
}

/**
 * 网格跨度：组件卡片占 2×2，图标与文件夹占 1×1。
 * 原版 `size`（如 2x4）描述的是参考实现的格子单位，这里只取"是否为大卡片"，
 * 精确还原留到布局对齐阶段再处理。
 */
export function entrySpan(entry: DesktopEntry): { columns: number; rows: number } {
  return entry.type === 'component' ? { columns: 2, rows: 2 } : { columns: 1, rows: 1 }
}

/** 壁纸地址：空值表示使用纯色兜底，其余地址原样交给浏览器解析（旧根路径先归一到新目录）。 */
export function wallpaperSource(desktop: Desktop): string {
  const wallpaper = objectOf(desktop.baseConfig.wallpaper)
  return assetPath(textOf(wallpaper.src))
}

/** 壁纸遮罩强度，限制在 0~1，防止异常值把桌面压成全黑。 */
export function wallpaperMask(desktop: Desktop): number {
  const wallpaper = objectOf(desktop.baseConfig.wallpaper)
  const mask = typeof wallpaper.mask === 'number' ? wallpaper.mask : 0
  return Math.min(1, Math.max(0, mask))
}

/** 时间设置：是否显示、24 小时制、是否带秒、字号与颜色。 */
export function clockConfig(desktop: Desktop) {
  const time = objectOf(desktop.baseConfig.time),
    size = typeof time.size === 'number' ? time.size : 89
  return {
    show: time.show !== false,
    hour24: time.hour24 !== false,
    second: time.sec === true,
    size: Math.min(240, Math.max(24, size)),
    color: textOf(time.color) || '#fff',
  }
}

/** 拆分时分秒；12 小时制时返回上午/下午标识。 */
export function clockParts(date: Date, hour24: boolean, second: boolean) {
  const hour = date.getHours()
  return {
    hour: String(hour24 ? hour : hour % 12 || 12).padStart(2, '0'),
    minute: String(date.getMinutes()).padStart(2, '0'),
    second: second ? String(date.getSeconds()).padStart(2, '0') : '',
    meridiem: hour24 ? '' : hour < 12 ? '上午' : '下午',
  }
}

/** 日期行：x 月 x 日 星期几。 */
export function dateText(date: Date): string {
  const week = ['日', '一', '二', '三', '四', '五', '六'][date.getDay()]
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日 星期${week}`
}

/** 搜索引擎列表与当前选中项；缺省时回退到第一个可用引擎。 */
export function searchConfig(desktop: Desktop): { engines: SearchEngine[]; active: string; blank: boolean } {
  const base = desktop.baseConfig
  const engines = (Array.isArray(base.searchEngine) ? base.searchEngine : [])
    .map((item) => {
      const engine = objectOf(item)
      return { key: textOf(engine.key), title: textOf(engine.title), href: textOf(engine.href) }
    })
    .filter((engine) => engine.key && engine.href)
  const selected = textOf(base.useSearch)
  return {
    engines,
    active: engines.some((engine) => engine.key === selected) ? selected : (engines[0]?.key ?? ''),
    blank: objectOf(base.open).searchBlank !== false,
  }
}

/** 把输入文本拼成搜索地址；空查询返回空串，交由调用方忽略。 */
export function searchUrl(engines: SearchEngine[], active: string, query: string): string {
  const text = query.trim()
  if (!text) return ''
  const engine = engines.find((item) => item.key === active) ?? engines[0]
  return engine ? engine.href + encodeURIComponent(text) : ''
}
