import { api, type Session } from './auth'
import { readStore, writeStore } from './storage'

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Values = Record<string, Json>
const actions = new Set(['get', 'set', 'remove', 'keys', 'poll', 'seed', 'preview'])
const localQueues = new Map<string, Promise<unknown>>()

/** 独立保存组件业务数据，不把存储内容混入桌面快照或调度器缓存。 */
export function scriptStorageKey(component: string): string {
  return 'script-storage:' + component
}

/** 校验完整 JSON 后复制，禁止静默丢字段、数字变 null 或执行自定义序列化。 */
export function jsonCopy(value: unknown): Json {
  const ancestors = new Set<object>()
  const work: { value: unknown; leave?: boolean }[] = [{ value }]
  while (work.length) {
    const item = work.pop()!
    const current = item.value
    if (current === null || typeof current === 'string' || typeof current === 'boolean') continue
    if (typeof current === 'number' && Number.isFinite(current)) continue
    if (typeof current !== 'object' || current === null) throw Error('存储值必须是普通 JSON')
    if (item.leave) {
      ancestors.delete(current)
      continue
    }
    const prototype = Object.getPrototypeOf(current)
    if ((!Array.isArray(current) && prototype !== Object.prototype && prototype !== null) || ancestors.has(current))
      throw Error('存储值必须是普通 JSON，不能包含循环引用')
    if (Object.getOwnPropertySymbols(current).length) throw Error('存储值必须是普通 JSON')
    ancestors.add(current)
    work.push({ value: current, leave: true })
    const names = Object.getOwnPropertyNames(current).filter((name) => !Array.isArray(current) || name !== 'length')
    if (Array.isArray(current) && (names.length !== current.length || names.some((name, index) => name !== String(index))))
      throw Error('存储值必须是普通 JSON 数组')
    for (const name of names) {
      const descriptor = Object.getOwnPropertyDescriptor(current, name)!
      if (!Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) throw Error('存储值必须是普通 JSON，不能包含访问器或隐藏属性')
      work.push({ value: descriptor.value })
    }
  }
  try {
    return JSON.parse(JSON.stringify(value)) as Json
  } catch {
    throw Error('存储 JSON 序列化失败')
  }
}

/** 串行存储操作并使用浏览器跨页锁，避免本地更新丢失及云端写入乱序。 */
async function withLocalLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = localQueues.get(key) ?? Promise.resolve()
  const pending = previous
    .catch(() => undefined)
    .then(async () => {
      if (globalThis.navigator?.locks) return await navigator.locks.request(key, task)
      return await task()
    })
  localQueues.set(key, pending)
  try {
    return await pending
  } finally {
    if (localQueues.get(key) === pending) localQueues.delete(key)
  }
}

/** 字符串键可包含任意 JSON 属性名；属性通过安全定义写入，防止原型污染。 */
function storageKey(value: unknown): string {
  if (typeof value !== 'string') throw Error('存储键必须是字符串')
  return value
}

/** 读取旧数据时也校验结构；损坏数据不能当作空存储覆盖。 */
async function localValues(component: string): Promise<Values> {
  const saved = await readStore<unknown>(scriptStorageKey(component))
  if (saved === undefined) return {}
  const result = jsonCopy(saved)
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw Error('脚本本地存储数据损坏，已保留原数据')
  return result
}

/** 以单次调用捕获的会话完成所有请求，账号改变时丢弃迟到结果。 */
async function assertSession(session: Session): Promise<void> {
  const current = await readStore<Session | null>('session')
  if (current?.token !== session.token || current?.profile.userId !== session.profile.userId) throw Error('账号已切换，请重新读取存储')
}

/** 迁移旧数据时写入一次云端脚本存储；已存在的键不覆盖，未登录时直接跳过。 */
export async function seedScriptCloudStorage(component: string, key: string, value: unknown): Promise<void> {
  const session = await readStore<Session | null>('session')
  if (!session?.token) return
  const saved = await scriptStorageService({ key: component, params: { component, kind: 'cloud', action: 'get', key } })
  if (saved !== null && saved !== undefined) return
  await scriptStorageService({ key: component, params: { component, kind: 'cloud', action: 'set', key, value } })
}

/** 宿主内部存储入口：脚本不能指定组件 ID、会话或存储命名空间。 */
export async function scriptStorageService(message: { key: string; params?: Record<string, unknown> }): Promise<unknown> {
  const params = message.params ?? {}
  const component = params.component
  if (typeof component !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(component)) throw Error('组件标识无效')
  const kind = params.kind
  // 配置与正文交给统一协调器；旧云存储接口不参与这两条调用路径。
  if (kind === 'config' || kind === 'notes') {
    const { dispatch } = await import('./coordinator')
    const session = await readStore<Session | null>('session')
    const result = await dispatch({
      type: 'componentStorage',
      componentStorage: {
        component,
        kind,
        action: String(params.action),
        key: params.key,
        value: params.value,
        expectedSession: session?.token ?? '',
      },
    })
    return result.storageResult
  }
  if (kind !== 'local' && kind !== 'cloud') throw Error('存储类型无效')
  const action = params.action
  if (typeof action !== 'string' || !actions.has(action)) throw Error('不支持此存储操作')
  // 预览只复制当前本地业务数据，缺失时使用旧快照，绝不创建持久化记录。
  if (action === 'preview') {
    if (kind !== 'local') throw Error('仅本地存储支持预览副本')
    return withLocalLock(scriptStorageKey(component), async () => {
      const saved = await readStore(scriptStorageKey(component))
      const values = jsonCopy(saved === undefined ? params.value : saved)
      if (!values || typeof values !== 'object' || Array.isArray(values)) throw Error('预览存储必须是 JSON 对象')
      return values
    })
  }
  // 旧快照迁移仅供宿主初始化：记录即使为空也已迁移，不能再次恢复删除的数据。
  if (action === 'seed') {
    if (kind !== 'local') throw Error('仅本地存储支持初始化')
    const initial = jsonCopy(params.value)
    if (!initial || typeof initial !== 'object' || Array.isArray(initial)) throw Error('初始化存储必须是 JSON 对象')
    return withLocalLock(scriptStorageKey(component), async () => {
      if ((await readStore(scriptStorageKey(component))) === undefined) await writeStore(scriptStorageKey(component), initial)
    })
  }
  const key = action === 'keys' || action === 'poll' ? '' : storageKey(params.key)
  const value = action === 'set' ? jsonCopy(params.value) : null
  const withTarget = params.withTarget === true
  let selected: string[] | undefined
  if (action === 'poll' && params.keys !== undefined) {
    if (!Array.isArray(params.keys)) throw Error('监听键必须是字符串数组')
    selected = params.keys.map(storageKey)
  }
  // 每次调用重新选择目标；未登录的云端调用严格复用本地路径。
  const session = kind === 'cloud' ? await readStore<Session | null>('session') : null
  if (!session)
    return withLocalLock(scriptStorageKey(component), async () => {
      const values = await localValues(component)
      if (action === 'get') return Object.hasOwn(values, key) ? values[key] : null
      if (action === 'keys') return Object.keys(values)
      if (action === 'poll')
        return {
          target: 'local',
          values: Object.fromEntries(Object.entries(values).filter(([name]) => !selected?.length || selected.includes(name))),
        }
      if (action === 'set') Object.defineProperty(values, key, { value, enumerable: true, writable: true, configurable: true })
      else if (!Object.hasOwn(values, key)) return withTarget ? { target: 'local' } : undefined
      else delete values[key]
      await writeStore(scriptStorageKey(component), values)
      return withTarget ? { target: 'local' } : undefined
    })

  const token = session.token
  // 服务端响应仍使用现有包装格式，在此统一成 GM 存储返回值。
  const get = async (name: string): Promise<Json> => {
    const result = await api<{ value: unknown }>(
      '/xtab/script-storage/item',
      token,
      undefined,
      { component, key: name },
      { timeout: 60000 },
    )
    await assertSession(session)
    return jsonCopy(result.value)
  }
  const keys = async (): Promise<string[]> => {
    const result = await api<{ keys: unknown }>('/xtab/script-storage/keys', token, undefined, { component }, { timeout: 30000 })
    await assertSession(session)
    if (!Array.isArray(result.keys)) throw Error('云存储响应无效')
    return result.keys.map(storageKey)
  }
  if (action === 'get') return get(key)
  if (action === 'keys') return keys()
  if (action === 'poll') {
    const names = (await keys()).filter((name) => !selected?.length || selected.includes(name))
    const entries = await Promise.all(names.map(async (name) => [name, await get(name)] as const))
    await assertSession(session)
    return { target: 'cloud:' + session.profile.userId, values: Object.fromEntries(entries) }
  }
  // 先捕获账号和令牌再排队；等待前一笔确认期间切换账号不能改变本次写入归属。
  const userId = session.profile.userId
  return withLocalLock('script-cloud-storage:' + JSON.stringify([userId, component]), async () => {
    if (action === 'remove') await api('/xtab/script-storage/delete', token, { component, key }, undefined, { timeout: 30000 })
    else await api('/xtab/script-storage/item', token, { component, key, value }, undefined, { timeout: 120000 })
    // 内部回执只描述已确认写入的目标；宿主据此隔离账号切换后的通知，不再次选择写入账号。
    if (withTarget) return { target: 'cloud:' + userId }
    await assertSession(session)
  })
}
