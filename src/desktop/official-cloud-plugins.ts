import type { Desktop, Json } from '../native-model'
import { clockComponentConfig } from './component-config'
import {
  OFFICIAL_CALENDAR_SOURCE,
  OFFICIAL_NEWS_SOURCE,
  OFFICIAL_NOTES_SOURCE,
  OFFICIAL_WEATHER_SOURCE,
  isOfficialCalendarScript,
  isOfficialNewsScript,
  isOfficialNotesScript,
  isOfficialWeatherScript,
} from './official-widgets'
import { OFFICIAL_CLOUD_PLUGIN_IDS, retiredOfficialCloudPluginKind, type OfficialCloudPluginKind } from './official-cloud-plugin-ids'

/** 云端官方组件定义；版本从脚本头部读取，与云端发布版本保持一致。 */
const DEFINITIONS: Record<OfficialCloudPluginKind, { id: string; source: string; fallbackVersion: string }> = {
  weather: { id: OFFICIAL_CLOUD_PLUGIN_IDS.weather, source: OFFICIAL_WEATHER_SOURCE, fallbackVersion: '1.3.7' },
  calendar: { id: OFFICIAL_CLOUD_PLUGIN_IDS.calendar, source: OFFICIAL_CALENDAR_SOURCE, fallbackVersion: '1.0.4' },
  news: { id: OFFICIAL_CLOUD_PLUGIN_IDS.news, source: OFFICIAL_NEWS_SOURCE, fallbackVersion: '1.2.7' },
  notes: { id: OFFICIAL_CLOUD_PLUGIN_IDS.notes, source: OFFICIAL_NOTES_SOURCE, fallbackVersion: '1.2.3' },
}

export interface OfficialCloudPluginDeps {
  /** 下载并缓存云端运行包；失败时保留旧实例，避免离线时丢失素材。 */
  runtime: (id: string) => Promise<{ source?: string } | null>
  /** 登录后把旧便签正文写入该实例的云端脚本存储；未登录时跳过，本地存储仍会获得同一份数据。 */
  seedCloud?: (component: string, key: string, value: Json) => Promise<void>
}

/** 脚本头部版本；缺少规范三段版本时使用云端发布版本。 */
function sourceVersion(source: string, fallback: string): string {
  const version = /^\/\/\s*@version\s+(\S+)/m.exec(source)?.[1] || ''
  return /^\d+\.\d+\.\d+$/.test(version) ? version : fallback
}

function objectOf(value: Json | undefined): Record<string, Json> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, Json>) : {}
}

/** 原生存储可能是字符串化的 JSON，也可能是已解析对象。 */
function parsed(value: Json | undefined): Json | undefined {
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value) as Json
  } catch {
    return undefined
  }
}

/** 坐标允许数字或数字字符串；空值与非数值不当作 0 度。 */
function coordinate(value: Json | undefined): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

/** 把旧原生城市对象转成脚本天气使用的城市结构；缺少有效坐标时返回空值。 */
function cityOf(value: Json | undefined): Record<string, Json> | null {
  const city = objectOf(parsed(value))
  const readText = (key: string): string => (typeof city[key] === 'string' ? (city[key] as string) : '')
  const longitude = coordinate(city.longitude),
    latitude = coordinate(city.latitude)
  const coords =
    typeof city.coords === 'string' && /^[-+]?\d+(?:\.\d+)?,[-+]?\d+(?:\.\d+)?$/.test(city.coords)
      ? city.coords
      : longitude !== null && latitude !== null
        ? longitude + ',' + latitude
        : ''
  if (!coords) return null
  const [savedLongitude, savedLatitude] = coords.split(',').map(Number)
  if (!Number.isFinite(savedLongitude) || !Number.isFinite(savedLatitude) || Math.abs(savedLongitude) > 180 || Math.abs(savedLatitude) > 90)
    return null
  return {
    id: String(city.id ?? coords),
    name: readText('name') || '所选城市',
    adm1: readText('adm1'),
    adm2: readText('adm2'),
    country: readText('country'),
    coords,
    label: readText('label') || [readText('name'), readText('adm1'), readText('country')].filter(Boolean).join(' · '),
  }
}

/** 旧内置天气把选中的城市写在原生存储中，两种历史位置都要兼容。 */
function savedWeatherCity(native: Record<string, Json>): Record<string, Json> | null {
  const stored = objectOf(parsed(native['newtab:v2:weather-city']))
  const direct = cityOf(stored.city)
  if (direct) return direct
  return cityOf(objectOf(parsed(native.weather)).location)
}

/** 最近城市只迁移结构完整的记录，无效条目直接丢弃。 */
function recentWeatherCities(native: Record<string, Json>): Json[] {
  const rows = objectOf(parsed(native.weather)).recentCities
  if (!Array.isArray(rows)) return []
  return rows
    .map((row) => cityOf(row))
    .filter((city): city is Record<string, Json> => !!city)
    .slice(0, 10)
}

/** 旧内置新闻只保存过卡片视图模式，转成新插件的订阅偏好；订阅本身使用新插件默认值。 */
function legacyNewsPreferences(native: Record<string, Json>): Record<string, Json> | null {
  const mode = parsed(native.topsearchViewMode)
  if (mode !== 'grid' && mode !== 'list') return null
  return { subscriptions: [], active: '', layout: mode }
}

/** 旧便签正文转成备忘录插件 notes:v1 结构；旧数据仍留在桌面快照里备份。 */
function legacyNotesValue(rows: Json[]): Record<string, Json> | null {
  const notes = rows.flatMap((raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return []
    const row = raw as Record<string, Json>
    if (row._meta === 'sync' || row.deleted === true) return []
    const id = row.id === undefined || row.id === null ? '' : String(row.id)
    if (!id) return []
    const number = (value: Json | undefined) => (Number.isFinite(Number(value)) ? Math.max(0, Math.trunc(Number(value))) : 0)
    return [
      {
        id,
        title: typeof row.title === 'string' ? row.title : '',
        content: typeof row.content === 'string' ? row.content : '',
        fixed: row.fixed === true || row.pinned === true,
        ct: number(row.ct ?? row.createdAt),
        ut: number(row.ut ?? row.updatedAt ?? row.ct),
      },
    ]
  })
  return notes.length ? { version: 1, notes } : null
}

/** 内置天气/日历/新闻/备忘录转换为脚本后，把能识别的用户设置写成组件存储。 */
function migrateStorage(kind: OfficialCloudPluginKind, config: Record<string, Json>, desktop: Desktop): Record<string, Json> {
  const storage = Object.assign(Object.create(null), objectOf(config.scriptStorage))
  if (kind === 'weather' && !cityOf(objectOf(storage.preferences).location)) {
    const native = objectOf(config.nativeStorage)
    const location = savedWeatherCity(native)
    if (location) {
      storage.preferences = {
        location,
        manualLocation: location,
        autoLocate: false,
        recentCities: recentWeatherCities(native),
      }
    }
  }
  if (kind === 'calendar' && storage.weekBegin1 === undefined) {
    const time = clockComponentConfig(desktop)
    if (typeof time.weekBegin1 === 'boolean') storage.weekBegin1 = time.weekBegin1
  }
  if (kind === 'news' && storage.preferences === undefined) {
    const preferences = legacyNewsPreferences(objectOf(config.nativeStorage))
    if (preferences) storage.preferences = preferences
  }
  if (kind === 'notes' && storage['notes:v1'] === undefined) {
    const notes = legacyNotesValue(Array.isArray(desktop.notes) ? desktop.notes : [])
    if (notes) storage['notes:v1'] = notes
  }
  return storage
}

/** 判断当前条目是否属于待迁移的官方云端插件；已有其他云端归属时不抢占。 */
function pendingKind(item: Record<string, Json>): OfficialCloudPluginKind | '' {
  const config = objectOf(item.config)
  if (item.component === 'xtabBuiltin') {
    if (config.builtinTemplate === 'weather') return 'weather'
    if (config.builtinTemplate === 'calendar') return 'calendar'
    // 旧新闻的模板标识沿用历史命名 topsearch。
    if (config.builtinTemplate === 'topsearch') return 'news'
    if (config.builtinTemplate === 'notes') return 'notes'
    return ''
  }
  if (item.component !== 'xtabScript') return ''
  const source = config.sourceScript
  if (typeof source !== 'string') return ''
  const pluginId = typeof config.pluginId === 'string' ? config.pluginId.trim() : ''
  // 旧日历的云端记录已退役，仍需同时核验源码，不能把自建脚本按名称强行绑定。
  if (retiredOfficialCloudPluginKind(pluginId) === 'calendar') return isOfficialCalendarScript(source) ? 'calendar' : ''
  if (pluginId && !pluginId.startsWith('local-')) return ''
  if (isOfficialWeatherScript(source)) return 'weather'
  if (isOfficialCalendarScript(source)) return 'calendar'
  if (isOfficialNewsScript(source)) return 'news'
  if (isOfficialNotesScript(source)) return 'notes'
  return ''
}

/**
 * 把已安装的旧内置天气/日历/新闻/备忘录与历史官方脚本原地升级为云端官方插件实例。
 * 只有运行包成功缓存后才切换，离线或网络失败时保留原有可运行实例，下次启动重试。
 */
export async function migrateOfficialCloudPlugins(desktop: Desktop, deps: OfficialCloudPluginDeps): Promise<boolean> {
  if (!desktop || !Array.isArray(desktop.navConfig)) return false
  const candidates: { item: Record<string, Json>; kind: OfficialCloudPluginKind }[] = []
  const visit = (items: Json[] | undefined): void => {
    for (const raw of items || []) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
      const item = raw as Record<string, Json>
      if (item.type === 'folder' && Array.isArray(item.children)) visit(item.children)
      const kind = pendingKind(item)
      if (kind) candidates.push({ item, kind })
    }
  }
  for (const group of desktop.navConfig) {
    if (!group || typeof group !== 'object' || Array.isArray(group)) continue
    visit(Array.isArray(group.children) ? group.children : undefined)
  }
  if (!candidates.length) return false

  // 同一插件只下载一次运行包；下载失败的类型整体跳过，不影响其他组件。
  const runtimes = new Map<OfficialCloudPluginKind, { source?: string } | null>()
  for (const kind of new Set(candidates.map((candidate) => candidate.kind))) {
    try {
      runtimes.set(kind, await deps.runtime(DEFINITIONS[kind].id))
    } catch {
      runtimes.set(kind, null)
    }
  }

  let changed = false
  for (const { item, kind } of candidates) {
    const runtime = runtimes.get(kind)
    if (!runtime) continue
    const definition = DEFINITIONS[kind]
    const source = runtime.source || definition.source
    const version = sourceVersion(source, definition.fallbackVersion)
    const config = objectOf(item.config)
    const wasBuiltin = item.component === 'xtabBuiltin'
    const scriptEnabled = typeof config.scriptEnabled === 'boolean' ? config.scriptEnabled : true
    const scriptUid = typeof config.scriptUid === 'string' && config.scriptUid.trim() ? config.scriptUid.trim() : definition.id
    const previousStorage = objectOf(config.scriptStorage)
    // 旧便签正文只在迁移时补一次；已有插件的 notes:v1 不覆盖。
    const notesSeed =
      kind === 'notes' && previousStorage['notes:v1'] === undefined
        ? legacyNotesValue(Array.isArray(desktop.notes) ? desktop.notes : [])
        : null
    const storage = wasBuiltin ? migrateStorage(kind, config, desktop) : Object.assign(Object.create(null), previousStorage)
    if (notesSeed && storage['notes:v1'] === undefined) storage['notes:v1'] = notesSeed
    const next: Record<string, Json> = wasBuiltin
      ? {
          sourceScript: source,
          scriptEnabled,
          scriptStorage: storage,
          scriptData: Object.assign(Object.create(null), objectOf(config.scriptData)),
          scriptUid,
          pluginId: definition.id,
          pluginVersion: version,
          pluginOpenSource: true,
          pluginPackage: true,
        }
      : {
          ...config,
          sourceScript: source,
          scriptStorage: storage,
          scriptUid,
          pluginId: definition.id,
          pluginVersion: version,
          pluginOpenSource: true,
          pluginPackage: true,
        }
    // 原生备份与旧详情数据继续保留，便于回滚或后续兼容读取。
    for (const key of ['nativeStorage', 'legacyBuiltin'] as const)
      if (config[key] !== undefined && next[key] === undefined) next[key] = config[key]
    // 内置模板标记会让脚本宿主按旧实现运行，必须移除后才能使用云端运行包。
    delete next.builtinTemplate
    delete next.templateVersion
    item.component = 'xtabScript'
    item.config = next
    // 登录用户的备忘录读云端存储；写入失败时本地种子仍可用，旧正文保留在桌面快照备份中。
    if (notesSeed && deps.seedCloud && typeof item.id === 'string') {
      try {
        await deps.seedCloud(item.id, 'notes:v1', notesSeed)
      } catch {
        /* 云端不可用时下次启动继续读取本地数据。 */
      }
    }
    changed = true
  }
  return changed
}
