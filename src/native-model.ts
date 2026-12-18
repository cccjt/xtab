import bootstrap from './bootstrap-defaults.json'
import bundled from './default-desktop.json'
import { validateDesktop as validateLegacy } from './model'
import { addOfficialWidgetsToEveryGroup, migrateOfficialWidgets } from './desktop/official-widgets'

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
export interface Desktop {
  schemaVersion: 2
  baseConfig: Record<string, Json>
  /** 顶层组件配置：按组件分组保存，旧快照可缺省并回退读取 baseConfig 旧字段。 */
  componentConfig?: Record<string, Json>
  navConfig: Record<string, Json>[]
  storage: Record<string, Json>
  notes: Json[]
}
export const STORAGE_KEYS = [
  'menuActiveId',
  'app-openFolder',
  'todo',
  'todoFolder',
  'noteSortBy',
  'calculatorSortBy',
  'app-worldClock',
  'app-worldClock-tzList',
  'app-clock-isShowSecond',
  'app-countdown-dayoff',
  'daysmatter-festival',
  'eatMenus',
  'xtab-city',
  'weather',
  'weather-default-city',
  'weather-list',
  'topsearchViewMode',
  'searchTopCategory',
  'search-custom-href',
  'searchHistory',
  'searchList',
  'db:todo',
  'db:todoFolder',
  'db:notes',
]
/**
 * 旧版本品牌前缀：只用于迁移历史数据，用字符码拼装，避免仓库再次出现旧品牌字样。
 * 旧版天气城市键、便签元数据标识和笔记迁移标记都以它开头。
 * 必须逐字符拼接，避免构建工具把字符码常量折叠回旧品牌字面量。
 */
const LEGACY_CODES = [0x69, 0x74, 0x61, 0x62]
const LEGACY_BRAND = LEGACY_CODES.reduce((text, code) => text + String.fromCharCode(code), '')
/** 拼出旧版键名，集中管理，便于以后统一移除兼容代码。 */
export function legacyKey(suffix: string): string {
  return LEGACY_BRAND + suffix
}
/** 旧版笔记迁移标记字段名，挂在组件 config 上，只在清理旧副本时读取。 */
export const LEGACY_NOTES_MIGRATED = LEGACY_BRAND + 'NotesMigrated'
/** 旧版便签元数据记录标识，迁移后统一改为 xtab 前缀。 */
export const LEGACY_NOTES_META = '__' + LEGACY_BRAND + 'NotesMeta__'
/** 旧版资源目录根路径，历史快照里的壁纸与图标都指向这里。 */
export function legacyResourceRoot(): string {
  return '/' + LEGACY_BRAND + '/'
}
/** 递归把历史快照中的旧资源路径换到新目录，避免改名后壁纸与图标 404。 */
function migrateResourcePaths(value: Json): Json {
  const root = legacyResourceRoot()
  if (typeof value === 'string') return value.startsWith(root) ? '/xtab/' + value.slice(root.length) : value
  if (Array.isArray(value)) return value.map(migrateResourcePaths)
  if (value && typeof value === 'object') {
    const record = value as Record<string, Json>
    for (const key of Object.keys(record)) record[key] = migrateResourcePaths(record[key])
    return record
  }
  return value
}
/** 固定位置功能已移除；这些字段只用于旧快照迁移，完成后统一清除。 */
const PINNED_FIELDS = ['pinned', 'pinnedId', 'pinnedSourceId', 'pinnedPosition', 'pinnedOffset', 'pinnedPixel'] as const
/**
 * 旧版跨页固定项收敛为普通条目：同一关联标识只保留源条目（源已删除则保留首个副本），
 * 其余页面副本一并移除；保留项保留原有位置、业务存储身份与组件内容。
 */
function migrateLegacyPinnedEntries(desktop: Desktop): void {
  const linked = new Map<string, { node: Record<string, Json>; children: Json[] }[]>()
  for (const group of desktop.navConfig) {
    const children = group.children
    if (!Array.isArray(children)) continue
    for (const item of children) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const node = item as Record<string, Json>
      if (typeof node.pinnedId !== 'string' || !node.pinnedId) continue
      const siblings = linked.get(node.pinnedId) || []
      siblings.push({ node, children })
      linked.set(node.pinnedId, siblings)
    }
  }
  for (const siblings of linked.values()) {
    const keep = siblings.find((entry) => entry.node.id === entry.node.pinnedSourceId) || siblings[0]!
    for (const entry of siblings) {
      if (entry === keep) continue
      const index = entry.children.indexOf(entry.node)
      if (index >= 0) entry.children.splice(index, 1)
    }
    const node = keep.node
    if (typeof node.pinnedPosition === 'string' && node.pinnedPosition) node.pos = node.pinnedPosition
    const pixel = node.pinnedPixel
    // 旧版取消固定会把固定像素点写回自由布局坐标，迁移沿用同一口径。
    if (pixel && typeof pixel === 'object' && !Array.isArray(pixel)) {
      const point = pixel as Record<string, Json>
      if (typeof point.x === 'number' && Number.isFinite(point.x) && typeof point.y === 'number' && Number.isFinite(point.y))
        node.freePosition = { x: point.x, y: point.y }
    }
  }
  // 清掉所有旧字段与固定标记，避免残留状态继续影响布局或交互。
  for (const group of desktop.navConfig) {
    if (!Array.isArray(group.children)) continue
    for (const item of group.children) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const node = item as Record<string, Json>
      for (const key of PINNED_FIELDS) delete node[key]
    }
  }
}

/** 完整内置桌面只初始化一次；接口缓存优先，已有用户桌面由协调器保护。 */
let bundledDesktop: Desktop | undefined
let defaultDesktop: Desktop | undefined
/** 由首次启动配置缓存设置默认桌面，避免各入口重复读取内置数据。 */
export function setDefaultDesktop(value: Desktop): void {
  defaultDesktop = structuredClone(value)
}
/** 首次离线启动也使用与后端同源的完整默认桌面；每次返回独立副本。 */
export function createDesktop(): Desktop {
  const desktop = structuredClone(defaultDesktop ?? (bundledDesktop ??= validateDesktop(bundled)))
  // 默认桌面带上当前官方开源时钟/搜索组件；用户主动删除后由标记阻止重复补回。
  migrateOfficialWidgets(desktop)
  return desktop
}
/** 轻量骨架仅供加载占位和离线背景兜底，不作为匿名用户的完整默认数据。 */
export function createBootstrapDesktop(): Desktop {
  const desktop = structuredClone(bootstrap) as Desktop
  migrateOfficialWidgets(desktop)
  return desktop
}
/** 对原版可扩展组件配置逐层限界，禁止原型污染、凭据及可执行 URL。 */
function walk(value: unknown, key = '', depth = 0, scriptConfigs = new Set<unknown>(), scriptData = false, path = ''): void {
  // 脚本数据只在隔离环境解释，不应用桌面 URL/凭据字段规则，也不限制容量。
  if (scriptData) {
    const seen = new Set<object>()
    const check = (item: unknown): void => {
      if (item === null || typeof item === 'string' || typeof item === 'boolean' || (typeof item === 'number' && Number.isFinite(item)))
        return
      if (!item || typeof item !== 'object' || seen.has(item)) throw Error('脚本存储必须是普通 JSON')
      const proto = Object.getPrototypeOf(item)
      // 跨 realm 的 JSON 对象拥有另一份 Object.prototype，仍属于普通对象。
      const plain =
        proto === null ||
        proto === Object.prototype ||
        (!!proto &&
          Object.getPrototypeOf(proto) === null &&
          Object.getOwnPropertyNames(proto).includes('hasOwnProperty') &&
          (proto as { constructor?: { name?: string } }).constructor?.name === 'Object')
      if (!Array.isArray(item) && !plain) throw Error('脚本存储必须是普通 JSON')
      seen.add(item)
      Object.values(item).forEach(check)
      seen.delete(item)
    }
    check(value)
    return
  }
  if (depth > 25) throw Error('桌面嵌套过深')
  if (typeof value === 'string') {
    if (
      /^(?:src|url|href|iframeSrc|thumb|bgColor)$/i.test(key) &&
      /^\s*(?:javascript|vbscript|file):/i.test(value.replace(/[\u0000-\u0020\u007f]/g, ''))
    )
      throw Error('禁止执行型网址')
    if (
      /^(?:src|url|href|iframeSrc|thumb)$/i.test(key) &&
      /^\s*data:/i.test(value) &&
      !/^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(value)
    )
      throw Error('不支持此数据地址')
    if (key === 'content' && /<\s*(?:script|iframe|object|embed)|\son\w+\s*=|javascript\s*:/i.test(value)) throw Error('便签包含不安全内容')
    return
  }
  if (value === null || typeof value === 'boolean') return
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw Error('无效数值')
    return
  }
  if (Array.isArray(value)) {
    if (value.length > 1000) throw Error('桌面项目过多')
    value.forEach((item) => walk(item, key, depth + 1, scriptConfigs, false, path + '[]'))
    return
  }
  if (typeof value !== 'object') throw Error('无效桌面数据')
  const entries = Object.entries(value)
  if (entries.length > 300) throw Error('桌面字段过多')
  for (const [field, item] of entries) {
    if (/^(?:__proto__|prototype|constructor|token|accessToken|refreshToken|password|smsCode|authorization)$/i.test(field))
      throw Error('桌面不能包含凭据或危险字段')
    const fieldPath = path + '.' + field
    walk(
      item,
      field,
      depth + 1,
      scriptConfigs,
      (scriptConfigs.has(value) && ['scriptStorage', 'scriptData'].includes(field)) || fieldPath === '.componentConfig.instances',
      fieldPath,
    )
  }
}
/** v2 保留原版布局结构，同时保证导入和云端数据满足基础约束。 */
export function validateDesktop(input: unknown): Desktop {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('桌面格式无效')
  const value = input as Desktop
  if (Number(value.schemaVersion) === 1) return migrateLegacy(input)
  // 公共默认配置不包含正文；本地聚合快照仍为独立正文通道提供空容器。
  if (!Object.hasOwn(value, 'notes')) value.notes = []
  const topKeys = Object.keys(value).sort().join(',')
  if (
    value.schemaVersion !== 2 ||
    !['baseConfig,navConfig,notes,schemaVersion,storage', 'baseConfig,componentConfig,navConfig,notes,schemaVersion,storage'].includes(
      topKeys,
    )
  )
    throw Error('桌面版本或字段无效')
  if (
    value.componentConfig !== undefined &&
    (!value.componentConfig || typeof value.componentConfig !== 'object' || Array.isArray(value.componentConfig))
  )
    throw Error('桌面结构无效')
  // 旧版跨页固定项统一收敛为普通条目并清理多余副本，避免残留状态影响渲染与布局。
  migrateLegacyPinnedEntries(value)
  // 升级旧版存储键与便签元数据标识：老用户的天气城市、云快照和导入文件继续可用。
  const storage = value.storage
  if (storage && typeof storage === 'object' && !Array.isArray(storage)) {
    for (const key of ['notesEnableV2', 'isNotesInited', 'showAddIconFlag']) delete storage[key]
    const legacyCity = legacyKey('-city')
    if (legacyCity in storage) {
      if (storage['xtab-city'] === undefined) storage['xtab-city'] = storage[legacyCity]
      delete storage[legacyCity]
    }
  }
  const legacyMeta = LEGACY_NOTES_META
  if (Array.isArray(value.notes))
    for (const note of value.notes)
      if (note && typeof note === 'object' && !Array.isArray(note) && note._meta === 'sync' && note.id === legacyMeta)
        note.id = '__xtabNotesMeta__'
  // 仅桌面实际脚本卡片的 config 数据采用普通 JSON 规则，其他位置不能借字段名绕过校验。
  const scriptConfigs = new Set<unknown>()
  const collect = (items: unknown, nested = false): void => {
    if (!Array.isArray(items)) return
    for (const item of items) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      if (item.type === 'component' && item.component === 'xtabScript' && item.config && typeof item.config === 'object')
        scriptConfigs.add(item.config)
      if (!nested && item.type === 'folder') collect(item.children, true)
    }
  }
  if (Array.isArray(value.navConfig)) for (const group of value.navConfig) if (group && typeof group === 'object') collect(group.children)
  walk(value, '', 0, scriptConfigs)
  if (
    !value.baseConfig ||
    Array.isArray(value.baseConfig) ||
    !Array.isArray(value.navConfig) ||
    !value.navConfig.length ||
    value.navConfig.length > 30 ||
    !value.storage ||
    Array.isArray(value.storage) ||
    !Array.isArray(value.notes)
  )
    throw Error('桌面结构无效')
  // 历史快照仍指向旧资源目录，进入渲染前统一换到新路径，旧 iframe 与自研桌面都受益。
  value.baseConfig = migrateResourcePaths(value.baseConfig) as Record<string, Json>
  if (value.componentConfig !== undefined)
    for (const key of Object.keys(value.componentConfig))
      if (key !== 'instances') value.componentConfig[key] = migrateResourcePaths(value.componentConfig[key])
  value.navConfig = migrateResourcePaths(value.navConfig) as Record<string, Json>[]
  value.storage = migrateResourcePaths(value.storage) as Record<string, Json>
  value.notes = migrateResourcePaths(value.notes) as Json[]
  for (const key of ['icon', 'sidebar', 'wallpaper', 'layout', 'theme', 'open'])
    if (!value.baseConfig[key] || typeof value.baseConfig[key] !== 'object' || Array.isArray(value.baseConfig[key]))
      throw Error('缺少桌面设置')
  const component = (value.componentConfig ?? {}) as Record<string, Json>
  for (const key of ['clock', 'search'])
    if (key in component && (!component[key] || typeof component[key] !== 'object' || Array.isArray(component[key])))
      throw Error('缺少桌面设置')
  // 原版新标签页快照把热榜命名为 topSearch；进入校验前统一迁移为 hotSearch，
  // 已存在 hotSearch 时丢弃旧副本，避免历史云桌面和导入数据被直接拒绝。
  if (value.baseConfig.topSearch !== undefined) {
    if (value.baseConfig.hotSearch === undefined) value.baseConfig.hotSearch = value.baseConfig.topSearch
    delete value.baseConfig.topSearch
  }
  if (component.topSearch !== undefined) {
    if (component.hotSearch === undefined) component.hotSearch = component.topSearch
    delete component.topSearch
  }
  if ('topSearch' in component || 'topSearch' in value.baseConfig) throw Error('搜索配置无效')
  if ('instances' in component) {
    const instances = component.instances
    if (!instances || typeof instances !== 'object' || Array.isArray(instances)) throw Error('组件实例配置无效')
    for (const [id, config] of Object.entries(instances))
      if (!id || /^(?:__proto__|prototype|constructor)$/i.test(id) || !config || typeof config !== 'object' || Array.isArray(config))
        throw Error('组件实例配置无效')
  }
  const hasComponentClock = Object.prototype.hasOwnProperty.call(component, 'clock')
  const hasComponentSearch = Object.prototype.hasOwnProperty.call(component, 'search')
  const clock = hasComponentClock ? component.clock : value.baseConfig.time
  if (!clock || typeof clock !== 'object' || Array.isArray(clock)) throw Error('缺少桌面设置')
  const search = hasComponentSearch ? component.search : value.baseConfig.search
  if (!search || typeof search !== 'object' || Array.isArray(search)) throw Error('缺少桌面设置')
  const searchEngines = hasComponentSearch ? (search as Record<string, Json>).searchEngine : value.baseConfig.searchEngine
  // 热榜统一使用 hotSearch，启动骨架从 baseConfig 读取同名字段。
  const hotSearch = Object.prototype.hasOwnProperty.call(component, 'hotSearch') ? component.hotSearch : value.baseConfig.hotSearch
  const newsPreferences = hotSearch && typeof hotSearch === 'object' && !Array.isArray(hotSearch) ? hotSearch : null
  if (newsPreferences) {
    const subscriptions = newsPreferences.subscriptions
    if (
      !Array.isArray(subscriptions) ||
      subscriptions.length > 30 ||
      subscriptions.some((id) => typeof id !== 'string' || !id) ||
      typeof newsPreferences.active !== 'string' ||
      typeof newsPreferences.layout !== 'string' ||
      !newsPreferences.layout ||
      typeof newsPreferences.cacheTtlMs !== 'number' ||
      newsPreferences.cacheTtlMs <= 0
    )
      throw Error('搜索配置无效')
  }
  const requiredLists: [Json | undefined, string[]][] = [[searchEngines, ['key', 'href']]]
  if (!newsPreferences) requiredLists.push([hotSearch, ['id', 'name']])
  for (const [items, fields] of requiredLists) {
    if (
      !Array.isArray(items) ||
      !items.length ||
      items.length > 30 ||
      items.some(
        (item) =>
          !item ||
          typeof item !== 'object' ||
          Array.isArray(item) ||
          fields.some((field) => typeof item[field] !== 'string' || !item[field]),
      )
    )
      throw Error('搜索配置无效')
  }
  const measure = (section: unknown, key: string, min: number, max: number) => {
    const n = (section as Record<string, Json>)[key]
    if (typeof n !== 'number' || n < min || n > max) throw Error('布局尺寸无效')
  }
  measure(value.baseConfig.icon, 'iconSize', 1, 500)
  measure(value.baseConfig.icon, 'iconX', 0, 500)
  measure(value.baseConfig.icon, 'iconY', 0, 500)
  measure(value.baseConfig.icon, 'width', 1, 10000)
  measure(clock, 'size', 0, 500)
  measure(value.baseConfig.sidebar, 'width', 0, 500)
  measure(search, 'height', 1, 500)
  const ids = new Set<string>()
  const identity = (item: Record<string, Json>) => {
    if (typeof item.id !== 'string' || !item.id || item.id.length > 100 || ids.has(item.id)) throw Error('桌面标识无效或重复')
    ids.add(item.id)
  }
  const itemCheck = (item: Json, nested = false) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw Error('图标结构无效')
    identity(item)
    if (
      !['icon', 'text', 'component', 'folder'].includes(String(item.type)) ||
      typeof item.name !== 'string' ||
      (item.component !== 'xtabScript' && item.name.length > 100)
    )
      throw Error('图标内容无效')
    if (item.type === 'folder') {
      if (nested || !Array.isArray(item.children) || item.children.length > 200) throw Error('文件夹结构无效')
      item.children.forEach((child) => itemCheck(child, true))
    }
  }
  for (const group of value.navConfig) {
    identity(group)
    if (
      typeof group.name !== 'string' ||
      !group.name.trim() ||
      group.name.length > 40 ||
      !Array.isArray(group.children) ||
      group.children.length > 200
    )
      throw Error('分组结构无效')
    group.children.forEach((item) => itemCheck(item))
  }
  if (Object.keys(value.storage).some((key) => !STORAGE_KEYS.includes(key))) throw Error('组件存储字段无效')
  const noteIds = new Set<string>()
  for (const note of value.notes) {
    if (
      !note ||
      typeof note !== 'object' ||
      Array.isArray(note) ||
      !['string', 'number'].includes(typeof note.id) ||
      !String(note.id) ||
      String(note.id).length > 100 ||
      noteIds.has(String(note.id))
    )
      throw Error('便签标识无效或重复')
    noteIds.add(String(note.id))
    if (note._meta === 'sync') {
      if (note.id !== '__xtabNotesMeta__') throw Error('便签元数据无效')
    } else if (typeof note.title !== 'string' || typeof note.content !== 'string') throw Error('便签内容无效')
  }
  return JSON.parse(JSON.stringify(value))
}
/** 本机文件地址不进入云端或备份；完整本机选择继续留在本地桌面。 */
export function portableDesktop(input: Desktop): Desktop {
  const value = validateDesktop(input),
    wallpaper = value.baseConfig.wallpaper as Record<string, Json>
  if (typeof wallpaper.src === 'string' && /^(?:blob|opfs):/.test(wallpaper.src))
    value.baseConfig.wallpaper = structuredClone(createDesktop().baseConfig.wallpaper)
  return value
}
/** 将上一版的站点、分组和本地组件内容转入原版结构，避免升级清空用户数据。 */
export function migrateLegacy(input: unknown): Desktop {
  const old = validateLegacy(input),
    next = createDesktop()
  next.navConfig = old.groups.map((group) => ({
    id: group.id,
    name: group.name,
    icon: group.icon,
    children: group.items.map((item): Json =>
      item.kind === 'folder'
        ? {
            id: item.id,
            type: 'folder',
            name: item.name,
            size: '2x2',
            children: item.children.map((link) => ({
              id: link.id,
              type: 'text',
              name: link.name,
              url: link.url,
              iconText: link.glyph || link.name.slice(0, 2),
              backgroundColor: link.color,
              size: '1x1',
            })),
          }
        : {
            id: item.id,
            type: 'text',
            name: item.name,
            url: item.url,
            iconText: item.glyph || item.name.slice(0, 2),
            backgroundColor: item.color,
            size: '1x1',
          },
    ),
  }))
  next.notes = old.widgets
    .filter((item) => item.kind === 'note')
    .map((item) => ({ id: item.id, title: item.title, content: item.text || '', ct: Date.now(), ut: Date.now(), deleted: false }))
  next.storage['db:todo'] = old.widgets
    .flatMap((item) => item.todos || [])
    .map((item) => ({
      id: item.id,
      content: item.text,
      folderId: '',
      expire: '',
      color: '',
      done: item.done,
      ct: Date.now(),
      ut: Date.now(),
    }))
  next.baseConfig.open = { iconBlank: old.settings.newWindow }
  // 旧版迁移得到的分组同样补齐时钟与搜索框，保证每个分组都能看到时间与搜索。
  addOfficialWidgetsToEveryGroup(next)
  return validateDesktop(next)
}
