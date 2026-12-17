import { shallowRef } from 'vue'

type Values = Record<string, any>
type Service = (name: string, params: Record<string, any>) => Promise<any>
/** 内置组件复用现有实例存储，不另建缓存；首帧直接使用桌面已带的本地设置。 */
export function createNativeWidgetStorage(component: string, initial: Values, service: Service, onError: (error: unknown) => void) {
  const values = shallowRef<Values>({ ...initial })
  let alive = true,
    revision = 0,
    reading = 0
  const writes = new Map<string, number>()
  const call = (action: string, extra = {}) => service('scriptStorage', { component, kind: 'local', action, ...extra })
  // seed 只补缺失记录，后续更新继续由宿主队列和统一配置同步管理。
  const ready = call('seed', { value: initial })
  ready.catch((error) => {
    if (alive) onError(error)
  })
  async function refresh() {
    const version = revision,
      request = ++reading
    try {
      await ready
      if (!alive) return
      const result = await call('poll')
      if (alive && version === revision && request === reading && result?.values) values.value = result.values
    } catch (error) {
      if (alive) onError(error)
    }
  }
  /** 写入立即绑定当前宿主；慢读取不能覆盖刚提交的设置，卸载后不再发起操作。 */
  async function setItem(key: string, value: unknown) {
    if (!alive) throw Error('组件已停止')
    const version = ++revision
    writes.set(key, version)
    const copy = JSON.parse(JSON.stringify(value))
    try {
      await call('set', { key, value: copy })
      // 不同键可以同时保存；只忽略同一键较旧的回执。
      if (alive && writes.get(key) === version) values.value = { ...values.value, [key]: copy }
    } catch (error) {
      if (alive) onError(error)
      throw error
    } finally {
      if (writes.get(key) === version) writes.delete(key)
    }
  }
  void refresh()
  return {
    values,
    refresh,
    setItem,
    dispose: () => {
      alive = false
      reading++
      writes.clear()
    },
  }
}
