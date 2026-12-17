import { readStore, watchStore } from './storage'

export interface ConfigLocation {
  status: 'ok' | 'unavailable'
  source: 'ip'
  city: {
    name: string
    latitude: number
    longitude: number
    id?: string | number
    admin1?: string
    country?: string
    countryCode?: string
    timezone?: string
  } | null
}

/** 只接受城市级白名单，不把原始 IP、账号或任意响应字段暴露给组件。 */
export function normalizeConfigLocation(value: unknown): ConfigLocation {
  const unavailable: ConfigLocation = { status: 'unavailable', source: 'ip', city: null }
  if (!value || typeof value !== 'object') return unavailable
  const row = value as Record<string, any>,
    city = row.city
  if (
    row.status !== 'ok' ||
    row.source !== 'ip' ||
    !city ||
    typeof city !== 'object' ||
    typeof city.name !== 'string' ||
    !city.name.trim() ||
    city.name.length > 100 ||
    !Number.isFinite(city.latitude) ||
    !Number.isFinite(city.longitude) ||
    Math.abs(city.latitude) > 90 ||
    Math.abs(city.longitude) > 180
  )
    return unavailable
  const result: NonNullable<ConfigLocation['city']> = { name: city.name, latitude: city.latitude, longitude: city.longitude }
  if ((typeof city.id === 'string' && city.id.length <= 100) || (typeof city.id === 'number' && Number.isSafeInteger(city.id)))
    result.id = city.id
  for (const key of ['admin1', 'country', 'countryCode', 'timezone'] as const)
    if (typeof city[key] === 'string' && city[key].length <= 100) result[key] = city[key]
  return { status: 'ok', source: 'ip', city: result }
}

/** 仅读本地统一配置；首次配置晚到时有界等待，不补发定位或 config 请求。 */
export async function getConfigLocation(): Promise<ConfigLocation> {
  return new Promise((resolve) => {
    let finished = false,
      generation = 0
    let stop = () => {}
    const finish = (value: unknown) => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      stop()
      resolve(normalizeConfigLocation(value))
    }
    const read = async () => {
      const current = ++generation
      try {
        const config = await readStore<{ location?: unknown }>('initConfig')
        if (current === generation && config && 'location' in config) finish(config.location)
      } catch {
        if (current === generation) finish(undefined)
      }
    }
    const timer = setTimeout(() => finish(undefined), 10000)
    stop = watchStore((key) => {
      if (key === 'initConfig') void read()
    })
    void read()
  })
}
