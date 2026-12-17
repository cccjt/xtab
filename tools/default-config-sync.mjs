import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import { format, resolveConfig } from 'prettier'

const root = fileURLToPath(new URL('../', import.meta.url))
const sourceFile =
  process.env.XTAB_DEFAULT_DESKTOP_SOURCE || path.resolve(root, '../ycwlsoft-java/xtab/src/main/resources/xtab/default-desktop.json')
const targetFile = path.join(root, 'src/default-desktop.json')
const configUrl = 'https://api.ycwlsoft.com/xtab/config'

/** 对象键排序，数组保持原顺序；比较完整业务数据而不是文件格式或固定版本号。 */
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical(value[key])]),
    )
  return value
}

/** 摘要不暴露组件源码、地址签名或用户字段值。 */
function digest(value) {
  return createHash('sha256')
    .update(JSON.stringify(canonical(value)))
    .digest('hex')
}

/** 生成入口检查新版协议外形；构建还必须通过 defaults:validate 的真实客户端校验。 */
function assertDesktop(value) {
  const record = (item) => item !== null && typeof item === 'object' && !Array.isArray(item)
  if (
    !record(value) ||
    value.schemaVersion !== 2 ||
    !record(value.baseConfig) ||
    !record(value.storage) ||
    !Array.isArray(value.navConfig) ||
    !value.navConfig.length
  )
    throw Error('默认桌面结构无效：需要完整 v2 desktop')
  // 默认文件只能记录稳定资源身份，短期凭证由 config 响应单独签发。
  for (const key of ['src', 'thumb']) {
    const valueUrl = value.baseConfig.wallpaper?.[key]
    if (typeof valueUrl === 'string' && /^https:\/\/api\.ycwlsoft\.com\/xtab\/wallpapers\/official\//.test(valueUrl)) {
      const url = new URL(valueUrl)
      if (['e', 'f', 's'].some((parameter) => url.searchParams.has(parameter))) throw Error('默认壁纸不能保存临时签名')
    }
  }
  const components = value.componentConfig
  if (
    !record(components) ||
    !record(components.clock) ||
    !record(components.search) ||
    !record(components.hotSearch) ||
    !Array.isArray(components.hotSearch.subscriptions) ||
    components.hotSearch.subscriptions.length > 30 ||
    components.hotSearch.subscriptions.some((id) => typeof id !== 'string' || !id) ||
    Object.keys(components.hotSearch).some((key) => !['subscriptions', 'active', 'layout', 'cacheTtlMs'].includes(key)) ||
    typeof components.hotSearch.active !== 'string' ||
    typeof components.hotSearch.layout !== 'string' ||
    !components.hotSearch.layout ||
    !Number.isFinite(components.hotSearch.cacheTtlMs) ||
    components.hotSearch.cacheTtlMs <= 0 ||
    'topSearch' in components ||
    'topSearch' in value.baseConfig
  )
    throw Error('默认组件配置无效：必须使用 clock/search/hotSearch，不保留 topSearch')
  // 天气偏好属于组件配置；实时响应和响应缓存不进入默认配置文档。
  const weather = components.weather
  const preferences = new Set(['autoLocate', 'autoLocateChosen', 'location', 'manualLocation', 'recentCities', 'cacheTtlMs'])
  const cityFields = new Set(['id', 'name', 'adm1', 'adm2', 'country', 'coords', 'label', 'isAuto'])
  const cityPreference = (city) => record(city) && Object.keys(city).every((key) => cityFields.has(key))
  if (
    !record(weather) ||
    typeof weather.autoLocate !== 'boolean' ||
    typeof weather.autoLocateChosen !== 'boolean' ||
    !Number.isFinite(weather.cacheTtlMs) ||
    weather.cacheTtlMs <= 0 ||
    !cityPreference(weather.location) ||
    !cityPreference(weather.manualLocation) ||
    !Array.isArray(weather.recentCities) ||
    Object.keys(weather).some((key) => !preferences.has(key)) ||
    weather.recentCities.some(
      (city) => !record(city) || Object.keys(city).some((key) => key !== 'location') || !cityPreference(city.location),
    ) ||
    ['weather', 'weather-list', 'weather-default-city', 'xtab-city'].some((key) => key in value.storage)
  )
    throw Error('默认天气配置无效：偏好只能放在 componentConfig.weather，天气数据使用独立接口')
  if (
    ['calendar', 'bilibili', 'movie', 'translate', 'notes', 'instances'].some((key) => !record(components[key])) ||
    Object.keys(components.instances).length ||
    typeof components.calendar.weekBegin1 !== 'boolean' ||
    typeof components.bilibili.playbackMode !== 'string' ||
    typeof components.bilibili.playbackLayout !== 'string' ||
    !Number.isFinite(components.bilibili.cardWidth) ||
    components.bilibili.cardWidth <= 0 ||
    !Number.isInteger(components.movie.version) ||
    !Array.isArray(components.movie.sites) ||
    !components.movie.sites.length ||
    components.movie.sites.some(
      (site) => !record(site) || ['id', 'name', 'base'].some((key) => typeof site[key] !== 'string' || !site[key]),
    ) ||
    typeof components.movie.siteId !== 'string' ||
    !record(components.movie.preferences) ||
    typeof components.movie.preferences.fullscreen !== 'boolean' ||
    ['width', 'height', 'theme'].some((key) => typeof components.movie.preferences[key] !== 'string') ||
    ['from', 'to', 'appid', 'secret'].some((key) => typeof components.translate[key] !== 'string') ||
    typeof components.notes.sourceMode !== 'boolean'
  )
    throw Error('默认组件配置不完整或包含用户实例数据')
  if (['notesEnableV2', 'isNotesInited', 'showAddIconFlag'].some((key) => key in value.storage)) throw Error('默认配置不能包含废弃桌面标记')
  const allowed = new Set(['schemaVersion', 'baseConfig', 'componentConfig', 'navConfig', 'storage'])
  if (Object.keys(value).some((key) => !allowed.has(key))) throw Error('默认桌面不能包含接口包装或动态身份字段')
  return value
}

/** 读取 JSON 后再校验，失败时不触碰已有内置副本。 */
async function readDesktop(file) {
  return assertDesktop(JSON.parse(await readFile(file, 'utf8')))
}

/** 只报告差异路径，不把可能很大的源码或签名输出到发布日志。 */
function differences(left, right, location = 'desktop', result = []) {
  if (result.length >= 12 || digest(left ?? null) === digest(right ?? null)) return result
  if (left && right && typeof left === 'object' && typeof right === 'object') {
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)]))
      differences(left[key], right[key], `${location}.${key}`, result)
  } else result.push(location)
  return result
}

/** 两端必须完全相等；缺字段或数组顺序变化都视为漂移。 */
function assertEqual(expected, actual, label) {
  if (digest(expected) !== digest(actual))
    throw Error(`${label}不一致：${differences(expected, actual).join(', ')}。请同步默认文件并配套部署后端。`)
  return digest(expected)
}

/** 每次构建重新生成完整默认桌面，禁止人工维护第二份业务数据。 */
export async function syncDefaultDesktop({ source = sourceFile, target = targetFile } = {}) {
  const desktop = await readDesktop(source)
  const content = await format(JSON.stringify(desktop), { ...(await resolveConfig(root)), parser: 'json' })
  await writeFile(target, content)
  return digest(desktop)
}

/** CI 可独立核对检入副本是否过期，不改写任何文件。 */
export async function checkDefaultDesktop({ source = sourceFile, target = targetFile } = {}) {
  return assertEqual(await readDesktop(source), await readDesktop(target), '后端默认文件与内置副本')
}

/** 临时签名已过期时，即使两份 JSON 相同也不能视为可发布。 */
function assertWallpaperFresh(desktop) {
  for (const field of ['src', 'thumb']) {
    const value = desktop.baseConfig.wallpaper?.[field]
    if (typeof value !== 'string' || !/^https?:\/\//.test(value)) continue
    const url = new URL(value)
    if (/^https:\/\/api\.ycwlsoft\.com\/xtab\/wallpapers\/official\//.test(value)) {
      if (
        !/^[0-9a-f]{32}$/.test(url.searchParams.get('f') || '') ||
        !/^[A-Za-z0-9_-]{43}$/.test(url.searchParams.get('s') || '') ||
        !url.searchParams.has('e')
      )
        throw Error(`默认壁纸 ${field} 缺少同资源有效签名`)
    }
    const expires = url.searchParams.get('e')
    if (expires !== null && (!/^\d+$/.test(expires) || Number(expires) * 1000 <= Date.now()))
      throw Error(`默认壁纸 ${field} 签名已过期或无效；不能将临时失效地址作为发布默认值`)
  }
}

/** 发布检查只读匿名 config.desktop；动态登录状态、版本清单等不进入内置数据。 */
export async function checkCloudDesktop({ source = sourceFile, target = targetFile, fetcher = fetch, version } = {}) {
  await checkDefaultDesktop({ source, target })
  const bundled = await readDesktop(target)
  const clientVersion = version ?? JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version
  const response = await fetcher(configUrl, {
    headers: { 'X-XTab-Client': 'web', 'X-XTab-Version': clientVersion },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw Error(`config 请求失败：HTTP ${response.status}`)
  const envelope = await response.json()
  if (envelope?.code !== 200) throw Error('config 业务响应失败，发布检查未通过')
  if ('wallpaperAccess' in (envelope.data || {})) throw Error('config 不能包含重复的 wallpaperAccess')
  const cloud = structuredClone(envelope.data?.desktop)
  assertWallpaperFresh(cloud)
  for (const field of ['src', 'thumb']) {
    const value = cloud.baseConfig.wallpaper?.[field]
    if (typeof value !== 'string' || !/^https:\/\/api\.ycwlsoft\.com\/xtab\/wallpapers\/official\//.test(value)) continue
    const url = new URL(value)
    for (const key of ['e', 'f', 's']) url.searchParams.delete(key)
    cloud.baseConfig.wallpaper[field] = url.href
  }
  assertDesktop(cloud)
  const hash = assertEqual(bundled, cloud, '云端 config.desktop 与内置副本')
  return hash
}

/** 普通构建允许离线；正式 release 必须显式通过线上一致性检查。 */
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const commands = { '--sync': syncDefaultDesktop, '--check': checkDefaultDesktop, '--cloud': checkCloudDesktop }
    const command = commands[process.argv[2]]
    if (!command || process.argv.length !== 3) throw Error('用法：node tools/default-config-sync.mjs --sync|--check|--cloud')
    console.log(`默认桌面 ${process.argv[2]} 通过，SHA-256：${await command()}`)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
