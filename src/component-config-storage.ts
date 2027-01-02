import { type Desktop, type Json } from './native-model'
import bundledDesktop from './default-desktop.json'
import type { LocalDocument } from './sync'
import { readStore } from './storage'
import { jsonCopy, scriptStorageKey } from './script-storage'
import { shareablePluginId } from '../native/script-share.js'
import { DEFAULT_SEARCH_ENHANCE, isValidSearchEnhanceConfig } from './search-enhance/settings'

type RecordValue = Record<string, Json>
export interface ComponentStorageRequest {
  expectedSession?: string
  component: string
  kind: 'config' | 'notes'
  action: string
  key?: unknown
  value?: unknown
}
const pluginKinds: Record<string, string> = {
  'p-7b98e5524bd64d52bbcb80bb': 'weather',
  'p-7f967b23ab974582b38566ae': 'hotSearch',
  'p-90e9f29331b94c4f9fbbac80': 'calendar',
  'p-32d72fc788094a7ca827f910': 'notes',
  'p-d91737422ffa4961be3de7f9': 'bilibili',
  'p-2d84dc698262433ba19dc79a': 'movie',
  'p-e8aa2714d7d449c29266a116': 'translate',
}

/** 普通 JSON 对象缺省为空，已有损坏记录必须报错而非覆盖。 */
function record(value: unknown, optional = false): RecordValue {
  if (optional && value === undefined) return {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('组件配置格式无效，已保留原数据')
  return jsonCopy(value) as RecordValue
}

/** 仅查找真实安装身份，沙箱不能自行选择其他组件的配置命名空间。 */
async function installed(desktop: Desktop, component: string): Promise<{ kind: string; config: RecordValue }> {
  const pending: Json[] = desktop.navConfig.flatMap((group) => (Array.isArray(group.children) ? group.children : []))
  while (pending.length) {
    const item = pending.shift()
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    if (Array.isArray(item.children)) pending.push(...item.children)
    if (item.id !== component && item.scriptStorageId !== component) continue
    if (item.component !== 'xtabScript') continue
    const config = record(item.config)
    const uid = config.scriptUid
    const kind = pluginKinds[String(config.pluginId)] || (uid === 'xtab-open-clock' ? 'clock' : uid === 'xtab-open-search' ? 'search' : '')
    return { kind, config }
  }
  if (component.startsWith('page-')) {
    const plugins = await readStore<{ id: string; source?: string }[]>('pagePlugins')
    const plugin = plugins?.find((item) => 'page-' + item.id === component)
    if (plugin) return { kind: pluginKinds[plugin.id] || '', config: {} }
  }
  // 分享详情页未安装组件时使用 share-<pluginId> 隔离命名空间，只允许该公开组件的默认配置。
  const sharedPluginId = shareablePluginId(component.startsWith('share-') ? component.slice('share-'.length) : '')
  if (sharedPluginId && sharedPluginId.length >= 8) return { kind: pluginKinds[sharedPluginId] || '', config: {} }
  throw Error('组件未安装或已经移除')
}

/** 城市选择保留元数据；天气实况与预报只能由独立业务缓存提供。 */
function city(value: Json | undefined): Json {
  const source = record(value, true)
  return Object.fromEntries(
    Object.entries(source).filter(([key, item]) =>
      key === 'isAuto'
        ? typeof item === 'boolean'
        : ['id', 'name', 'adm1', 'adm2', 'country', 'coords', 'label'].includes(key) && typeof item === 'string',
    ),
  )
}

/** 只比较内容，不把属性顺序差异误判成数据混入。 */
function canonical(value: Json): string {
  return JSON.stringify(value, (_key, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([left], [right]) => left.localeCompare(right)))
      : item,
  )
}

/** 历史偏好迁移使用白名单，业务响应不进入新配置。 */
function weatherPreferences(value: Json): RecordValue {
  const source = record(value)
  const result = Object.fromEntries(
    Object.entries(source).filter(([key]) => ['autoLocate', 'autoLocateChosen', 'cacheTtlMs'].includes(key)),
  )
  for (const key of ['location', 'manualLocation']) if (source[key] !== undefined) result[key] = city(source[key])
  if (Array.isArray(source.recentCities))
    result.recentCities = source.recentCities.map((row) => ({ location: city(record(row).location ?? row) }))
  return result
}

/** 将统一默认配置映射到组件公开存储键，不建立另一份默认源。 */
function defaults(desktop: Desktop, kind: string): RecordValue {
  const bundled = bundledDesktop.componentConfig as RecordValue
  const saved = desktop.componentConfig?.[kind]
  let value: Json | undefined = saved ?? bundled[kind]
  if (kind === 'hotSearch' && Array.isArray(saved))
    value = { ...record(bundled.hotSearch, true), subscriptions: saved.map((row) => record(row).id) }
  else if (value && typeof value === 'object' && !Array.isArray(value)) value = { ...record(bundled[kind], true), ...record(value) }
  if (['weather', 'hotSearch', 'notes'].includes(kind)) return value ? { preferences: jsonCopy(value) } : {}
  if (kind === 'movie') return value ? { 'movie:settings': jsonCopy(value) } : {}
  if (kind === 'clock') return { settings: value ?? desktop.baseConfig.time ?? {} }
  if (kind === 'search') {
    const search = record(value, true)
    return {
      engines: {
        engines: search.searchEngine ?? [],
        active: search.useSearch ?? 'baidu',
        history: search.history ?? true,
        openInNewTab: false,
        width: search.width ?? 100,
        height: search.height ?? 46,
        radius: search.radius ?? 23,
        alpha: search.bgColor ?? 0.5,
        // 搜索结果增强默认全部关闭，避免升级后改变用户结果页行为。
        enhance: { ...DEFAULT_SEARCH_ENHANCE, blockRules: [], customCss: '' },
      },
    }
  }
  return value ? record(value) : {}
}

/** 已知偏好只接受声明字段及其值类型，不能借合法键嵌入业务响应。 */
function preferenceShape(value: Json, fields: Record<string, (value: Json) => boolean>): boolean {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.entries(value).every(([key, item]) => Object.hasOwn(fields, key) && fields[key](item))
  )
}

/** B站优化版偏好与读取结果类型保持一致：主题、打开方式、布局、卡片宽度与播放器面板尺寸。 */
function validBilibiliPreference(key: string, value: Json): boolean {
  const finite = (item: Json) => typeof item === 'number' && Number.isFinite(item)
  const positive = (item: Json) => finite(item) && (item as number) > 0
  if (key === 'listTheme' || key === 'playerTheme') return value === 'light' || value === 'dark'
  if (key === 'playbackMode') return value === 'popup' || value === 'pip' || value === 'page' || value === 'last'
  if (key === 'playbackLast') return value === 'popup' || value === 'pip' || value === 'page'
  if (key === 'playbackLayout') return value === 'douyin' || value === 'original'
  if (key === 'cardWidth') return typeof value === 'number' && Number.isInteger(value) && value >= 200 && value <= 800
  if (key === 'playerPanel') return finite(value) && (value as number) >= 0 && (value as number) <= 1200
  if (key === 'playerRect')
    return preferenceShape(value, { left: finite, top: finite, width: positive, height: positive })
  return false
}

/** 已知组件拒绝业务键和嵌套响应；第三方配置仍遵循普通 JSON 契约。 */
function checkPreference(kind: string, key: string, value: Json): void {
  const keys: Record<string, string[]> = {
    weather: ['preferences'],
    hotSearch: ['preferences'],
    notes: ['preferences'],
    calendar: ['weekBegin1'],
    bilibili: ['playbackMode', 'playbackLayout', 'cardWidth', 'listTheme', 'playerTheme', 'playbackLast', 'playerPanel', 'playerRect'],
    movie: ['movie:settings', 'movie:sites', 'movie:siteId'],
    clock: ['settings'],
    search: ['engines'],
    translate: ['from', 'to', 'appid', 'secret'],
  }
  if (kind === 'bilibili' && key.startsWith('legacyMigrated:')) {
    // 旧站点偏好迁移标记只允许 B 站优化版已知配置键与布尔 true。
    if (!keys.bilibili.includes(key.slice('legacyMigrated:'.length))) throw Error('该键不是组件配置，业务数据请使用独立接口')
    if (value !== true) throw Error('组件偏好值类型无效')
    return
  }
  if (keys[kind] && !keys[kind].includes(key)) throw Error('该键不是组件配置，业务数据请使用独立接口')
  const string = (item: Json) => typeof item === 'string'
  const boolean = (item: Json) => typeof item === 'boolean'
  const number = (item: Json) => typeof item === 'number' && Number.isFinite(item)
  const dimension = (item: Json) => string(item) || number(item)
  const cities = (item: Json) => canonical(city(item)) === canonical(item)
  const sites = (item: Json) =>
    Array.isArray(item) && item.every((site) => preferenceShape(site, { id: string, name: string, base: string }))
  if (
    kind === 'weather' &&
    (canonical(weatherPreferences(value)) !== canonical(value) ||
      !preferenceShape(value, {
        autoLocate: boolean,
        autoLocateChosen: boolean,
        cacheTtlMs: number,
        location: cities,
        manualLocation: cities,
        recentCities: (item) => Array.isArray(item) && item.every((row) => preferenceShape(row, { location: cities })),
      }))
  )
    throw Error('天气配置不能包含实况、预报或其他业务数据')
  if (
    kind === 'hotSearch' &&
    !preferenceShape(value, {
      subscriptions: (item) => Array.isArray(item) && item.every(string),
      active: string,
      layout: string,
      cacheTtlMs: number,
    })
  )
    throw Error('新闻配置不能包含榜单响应')
  if (kind === 'notes' && !preferenceShape(value, { sourceMode: boolean })) throw Error('备忘录正文不属于配置')
  if (
    (kind === 'calendar' && !boolean(value)) ||
    (kind === 'translate' && !string(value)) ||
    (kind === 'bilibili' && !validBilibiliPreference(key, value))
  )
    throw Error('组件偏好值类型无效')
  if (
    kind === 'movie' &&
    !(key === 'movie:sites'
      ? sites(value)
      : key === 'movie:siteId'
        ? string(value)
        : preferenceShape(value, {
            version: number,
            sites,
            siteId: string,
            preferences: (item) => preferenceShape(item, { fullscreen: boolean, width: dimension, height: dimension, theme: string }),
          }))
  )
    throw Error('电影配置不能包含影片响应')
  if (
    kind === 'clock' &&
    !preferenceShape(value, {
      size: number,
      color: string,
      fontWeight: dimension,
      font: string,
      dateSize: number,
      dateFont: string,
      dateGap: number,
      hour24: boolean,
      sec: boolean,
      month: string,
      week: string,
      lunar: string,
      show: boolean,
      weekBegin1: boolean,
    })
  )
    throw Error('时钟配置格式无效')
  if (
    kind === 'search' &&
    !preferenceShape(value, {
      engines: (item) =>
        Array.isArray(item) && item.every((engine) => preferenceShape(engine, { key: string, title: string, href: string })),
      active: string,
      history: boolean,
      openInNewTab: boolean,
      width: number,
      height: number,
      radius: number,
      alpha: number,
      enhance: (item) => isValidSearchEnhanceConfig(item),
    })
  )
    throw Error('搜索配置不能包含搜索结果')
}

/** 合并旧偏好与默认值，仅首次进入新配置区迁移；空区代表用户已删除，不能复活。 */
async function initialValues(desktop: Desktop, component: string, kind: string, config: RecordValue): Promise<RecordValue> {
  const migrated = await readStore('component-config-migrated:' + component)
  const saved = migrated ? {} : await readStore(scriptStorageKey(component))
  const legacy = record(saved === undefined ? config.scriptStorage : saved, true)
  if (!migrated && kind === 'weather' && legacy.preferences === undefined && desktop.storage.weather !== undefined)
    legacy.preferences = weatherPreferences(desktop.storage.weather)
  const values = defaults(desktop, kind)
  const known = new Set(Object.keys(values))
  if (
    kind === 'movie' &&
    legacy['movie:settings'] === undefined &&
    (legacy['movie:sites'] !== undefined || legacy['movie:siteId'] !== undefined)
  ) {
    const settings = record(values['movie:settings'], true)
    if (legacy['movie:sites'] !== undefined) settings.sites = legacy['movie:sites']
    if (legacy['movie:siteId'] !== undefined) settings.siteId = legacy['movie:siteId']
    values['movie:settings'] = settings
  }
  for (const [key, raw] of Object.entries(legacy)) {
    if (!known.has(key)) continue
    const value = kind === 'weather' ? weatherPreferences(raw) : raw
    checkPreference(kind, key, value)
    values[key] =
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      values[key] &&
      typeof values[key] === 'object' &&
      !Array.isArray(values[key])
        ? { ...record(values[key]), ...record(value) }
        : value
  }
  return values
}

/** 在协调器锁内执行读写；仅返回当前实例的数据，不暴露整个桌面或同步状态。 */
export async function operateComponentStorage(
  document: LocalDocument,
  request: ComponentStorageRequest,
): Promise<{ result: unknown; changed: boolean }> {
  const { component, kind, action } = request
  if (
    !/^[A-Za-z0-9_-]{1,100}$/.test(component) ||
    ['__proto__', 'prototype', 'constructor'].includes(component) ||
    !['get', 'set', 'remove', 'keys', 'poll'].includes(action)
  )
    throw Error('组件存储请求无效')
  if (!['config', 'notes'].includes(kind)) throw Error('组件存储类型无效')
  const { kind: componentKind, config } = await installed(document.snapshot, component)
  const key = action === 'keys' || action === 'poll' ? '' : request.key
  if (typeof key !== 'string') throw Error('存储键必须是字符串')
  if (kind === 'notes') return notesStorage(document, component, action, key, request.value, config)
  const before = JSON.stringify(document.snapshot.componentConfig)
  const components = record(document.snapshot.componentConfig, true)
  const instances = record(components.instances, true)
  const values = Object.hasOwn(instances, component)
    ? record(instances[component])
    : await initialValues(document.snapshot, component, componentKind, config)
  if (action === 'set') {
    const value = jsonCopy(request.value)
    checkPreference(componentKind, key, value)
    Object.defineProperty(values, key, { value, enumerable: true, configurable: true, writable: true })
  } else if (action === 'remove') delete values[key]
  Object.defineProperty(instances, component, { value: values, enumerable: true, configurable: true, writable: true })
  components.instances = instances
  document.snapshot.componentConfig = components
  const result =
    action === 'get'
      ? Object.hasOwn(values, key)
        ? values[key]
        : null
      : action === 'keys'
        ? Object.keys(values)
        : action === 'poll'
          ? { target: 'config', values }
          : { target: 'config' }
  return { result: jsonCopy(result), changed: before !== JSON.stringify(components) }
}

/** 正文只接独立 notes 管道；实例前缀隔离 ID，迁移标记留在本地元数据中。 */
async function notesStorage(
  document: LocalDocument,
  component: string,
  action: string,
  key: string,
  input: unknown,
  config: RecordValue,
): Promise<{ result: unknown; changed: boolean }> {
  if (key && key !== 'notes:v1') throw Error('备忘录数据键无效')
  const before = JSON.stringify(document.snapshot.notes)
  const prefix = component + ':'
  let rows = document.snapshot.notes.filter(
    (row) => row && typeof row === 'object' && !Array.isArray(row) && String(row.id).startsWith(prefix),
  ) as RecordValue[]
  let migrated = false
  if (!document.componentNotesMigrated?.includes(component)) {
    const migratedBefore = await readStore('component-notes-migrated:' + component)
    const local = migratedBefore ? undefined : await readStore(scriptStorageKey(component))
    const saved = migratedBefore ? undefined : record(local === undefined ? config.scriptStorage : local, true)['notes:v1']
    if (!rows.length && saved !== undefined) {
      const legacy = Array.isArray(saved) ? saved : record(saved).notes
      if (!Array.isArray(legacy)) throw Error('旧备忘录数据无效，已保留原数据')
      rows = legacy.map((row) => ({ ...record(row), id: prefix + String(record(row).id) }))
      document.snapshot.notes.push(...rows)
    }
    document.componentNotesMigrated = [...(document.componentNotesMigrated ?? []), component]
    migrated = true
  }
  if (action === 'set' || action === 'remove') {
    const value = action === 'remove' ? { version: 1, notes: [] } : record(input)
    if (value.version !== 1 || !Array.isArray(value.notes)) throw Error('备忘录数据格式无效')
    rows = value.notes.map((item) => {
      const row = record(item)
      if (typeof row.id !== 'string' || !row.id || typeof row.title !== 'string' || typeof row.content !== 'string')
        throw Error('备忘录条目无效')
      return { ...row, id: prefix + row.id }
    })
    document.snapshot.notes = document.snapshot.notes
      .filter((row) => !row || typeof row !== 'object' || Array.isArray(row) || !String(row.id).startsWith(prefix))
      .concat(rows)
  }
  const value = { version: 1, notes: rows.map((row) => ({ ...row, id: String(row.id).slice(prefix.length) })) }
  return {
    result:
      action === 'get'
        ? value
        : action === 'keys'
          ? ['notes:v1']
          : action === 'poll'
            ? { target: 'notes', values: { 'notes:v1': value } }
            : { target: 'notes' },
    changed: migrated || before !== JSON.stringify(document.snapshot.notes),
  }
}
