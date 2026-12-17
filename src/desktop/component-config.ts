import type { Desktop, Json } from '../native-model'

type ConfigObject = Record<string, Json>

/** 松散 JSON 统一收敛为普通对象，非对象与数组返回空对象。 */
function objectOf(value: Json | undefined): ConfigObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as ConfigObject) : {}
}

/** 顶层组件配置容器；旧快照没有该字段时返回空对象。 */
export function componentConfigOf(desktop: Desktop): ConfigObject {
  return objectOf(desktop.componentConfig)
}

/** 时钟配置：优先 componentConfig.clock，兼容旧 baseConfig.time。 */
export function clockComponentConfig(desktop: Desktop): ConfigObject {
  const clock = objectOf(componentConfigOf(desktop).clock)
  return Object.keys(clock).length ? clock : objectOf(desktop.baseConfig?.time)
}

/** 搜索配置：优先 componentConfig.search（含 searchEngine/useSearch），兼容旧 baseConfig 分散字段。 */
export function searchComponentConfig(desktop: Desktop): ConfigObject {
  const search = objectOf(componentConfigOf(desktop).search)
  if (Object.keys(search).length) return search
  const base = objectOf(desktop.baseConfig)
  const legacy = objectOf(base.search)
  return {
    ...legacy,
    ...(Array.isArray(base.searchEngine) ? { searchEngine: base.searchEngine } : {}),
    ...(typeof base.useSearch === 'string' ? { useSearch: base.useSearch } : {}),
  }
}

/** 话题热榜统一使用 hotSearch，本机启动骨架仍可放在 baseConfig。 */
export function hotSearchComponentConfig(desktop: Desktop): Json[] {
  const component = componentConfigOf(desktop)
  if (Array.isArray(component.hotSearch)) return component.hotSearch
  if (component.hotSearch && typeof component.hotSearch === 'object') {
    const subscriptions = objectOf(component.hotSearch).subscriptions
    return Array.isArray(subscriptions)
      ? subscriptions.filter((id): id is string => typeof id === 'string').map((id) => ({ id, name: id }))
      : []
  }
  return Array.isArray(desktop.baseConfig?.hotSearch) ? desktop.baseConfig.hotSearch : []
}
