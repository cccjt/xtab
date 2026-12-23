import { afterEach, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'

const cleanups: (() => void)[] = []
it('跨页占位等待中暂停或销毁，不会迟到启动任务或泄漏名额', async () => {
  for (const dispose of [false, true]) {
    const s = setup(), h = s.host(), lease = deferred<any>(), release = vi.fn(async () => {})
    s.ctx.claimScriptPoll = () => lease.promise
    const registration = h.poll('register')
    const observed = registration.catch((error: Error) => error)
    await settle()
    expect(h.api.canSleep()).toBe(false)
    if (dispose) h.api.stop(); else h.api.pause()
    lease.resolve(release)
    const result = await observed
    expect(release).toHaveBeenCalledOnce()
    expect(h.loads()).toHaveLength(0)
    if (dispose) expect(result).toMatchObject({ name: 'AbortError' })
    else {
      expect(result).toBeUndefined()
      await h.poll('stop')
    }
  }
})
it('同组件的不同宿主不能注册不同 poll，释放后才能换 key', async () => {
  const s = setup(), first = s.host(), second = s.host()
  await first.poll('register')
  await expect(second.poll('register', { key: 'other' })).rejects.toThrow('一个')
  await first.poll('stop')
  await expect(second.poll('register', { key: 'other' })).resolves.toBeUndefined()
})
it('同 key 的并行宿主各自接收结果，停止其中一个不会停止另一个', async () => {
  const s = setup(), first = s.host(), second = s.host()
  await first.poll('register'); await second.poll('register'); await settle()
  expect(first.loads()).toHaveLength(1)
  expect(second.loads()).toHaveLength(1)
  first.api.stop()
  second.api.result({ callId: second.loads()[0].callId, data: 2 })
  await settle()
  expect(second.send.mock.calls.some(([m]) => m.type === 'xtab-script:pollData' && m.data === 2)).toBe(true)
})
it('宿主也提高 poll 间隔，并拒绝第二任务及暂停时追加任务', async () => {
  const s = setup(), h = s.host(true)
  await h.poll('register', { interval: 1000, retryInterval: 600000 })
  await settle()
  const load = h.loads()[0]
  h.api.result({ callId: load.callId, data: { temp: 2 } })
  await settle()
  expect(h.api.getWakeSchedule().retryInterval).toBe(3600000)
  await expect(h.poll('register', { taskId: 'other', key: 'other' })).rejects.toThrow('一个')
  h.api.pause()
  await expect(h.poll('register', { taskId: 'other', key: 'other' })).rejects.toThrow('一个')
  await h.poll('stop')
  await expect(h.poll('register', { taskId: 'other', key: 'other' })).resolves.toBeUndefined()
})

it('休眠屏障等待配置保存，失败后保持存活以保留未保存状态', async () => {
  const s = setup(), h = s.host(), saved = deferred<void>()
  await settle()
  const original = s.call.getMockImplementation()!
  s.call.mockImplementation(async (name, params) => { if (name === 'scriptStorage' && params.action === 'set') await saved.promise; return original(name, params) })
  const write = h.storage('config', 'set', { key: 'preferences', value: { city: '上海' } })
  let idle = false; const barrier = h.api.waitForIdle().then(() => { idle = true })
  await settle(); expect(idle).toBe(false); expect(h.api.canSleep()).toBe(false)
  saved.resolve(); await write; await barrier; expect(h.api.canSleep()).toBe(true)
  s.call.mockImplementation(async () => { throw Error('磁盘写入失败') })
  await expect(h.storage('config', 'set', { key: 'preferences', value: { city: '北京' } })).rejects.toThrow('磁盘写入失败')
  expect(h.api.canSleep()).toBe(false)
  await expect(h.api.waitForIdle()).rejects.toThrow()
})
it('已授权的独立后台不要求桌面卡片常驻', async () => {
  const runtime=setup(),onBackground=vi.fn(async()=>({state:'running'}))
  const h=runtime.host(false,{onBackground})
  await h.api.handle('background-connect','background',{action:'connect'})
  expect(onBackground).toHaveBeenCalled()
  expect(h.api.canSleep()).toBe(true)
  h.api.stop()
  expect(onBackground).toHaveBeenCalledTimes(1)
})
it('卡片不能借媒体对象阻止冻结，详情媒体能力保持独立', async () => {
  const runtime=setup(),onMedia=vi.fn()
  const h=runtime.host(false,{freezeCard:true,onMedia})
  await expect(h.api.handle('media','media',{action:'create'})).rejects.toThrow('静态卡片不运行媒体')
  expect(onMedia).not.toHaveBeenCalled()
  expect(h.api.canSleep()).toBe(true)
})
it('通用任务文件输出只能由后台宿主承接，卡片和预览拒绝', async () => {
  const runtime = setup(), output = vi.fn(async () => 'saved')
  const preview = runtime.host(true, { background: true, onTaskOutput: output })
  const card = runtime.host(false, { onTaskOutput: output })
  await expect(preview.api.handle('o1', 'taskOutput', {})).rejects.toThrow('仅支持扩展后台')
  await expect(card.api.handle('o2', 'taskOutput', {})).rejects.toThrow('仅支持扩展后台')
  expect(output).not.toHaveBeenCalled()
  const worker = runtime.host(false, { background: true, onTaskOutput: output })
  await expect(worker.api.handle('o3', 'taskOutput', { filename: 'result.txt' })).resolves.toBe('saved')
  expect(output).toHaveBeenCalledWith({ filename: 'result.txt' })
})
it('定位只从宿主读取，预览不暴露用户真实城市', async () => {
  const runtime = setup()
  const preview = runtime.host(true)
  const before = runtime.call.mock.calls.length
  expect(await preview.api.handle('location', 'location')).toMatchObject({ status: 'unavailable', city: null })
  expect(runtime.call.mock.calls.length).toBe(before)
  const desktop = runtime.host()
  await desktop.api.handle('location', 'location')
  expect(runtime.call).toHaveBeenLastCalledWith('location')
})
it('桌面提醒服务转发给宿主浮层，宿主未提供时明确拒绝', async () => {
  const s = setup(), onNotify = vi.fn(async () => ({ shown: true }))
  const host = s.host(false, { onNotify })
  await expect(host.api.handle('notify', 'notify', { id: 'r1', title: '喝水' })).resolves.toEqual({ shown: true })
  expect(onNotify).toHaveBeenCalledWith({ id: 'r1', title: '喝水' })
  const unsupported = s.host()
  await expect(unsupported.api.handle('notify', 'notify', { title: '喝水' })).rejects.toThrow('不支持桌面提醒')
})
it('配置与正文使用不同服务类型，预览副本不互相串写或落盘', async () => {
  const runtime = setup()
  const host = runtime.host(true)
  await host.storage('config', 'set', { key: 'preferences', value: { sourceMode: true } })
  await host.storage('notes', 'set', { key: 'notes:v1', value: { version: 1, notes: [] } })
  expect(await host.storage('local', 'keys')).toEqual([])
  expect(await host.storage('config', 'keys')).toEqual(['preferences'])
  expect(await host.storage('notes', 'keys')).toEqual(['notes:v1'])
  expect(runtime.call).not.toHaveBeenCalled()
})
it('卡片与详情交接同一轮询缓存，详情刷新后卡片恢复读取新结果', async () => {
  const s = setup()
  const card = s.host(false, { component: 'weather-card' })
  await card.poll('register')
  await settle()
  card.api.result({ callId: card.loads()[0].callId, data: { condition: '毛毛雨' } })
  await settle()
  card.api.pause()
  // 详情保留独立运行身份，只复用所属卡片的轮询缓存。
  const detail = s.host(false, { component: 'weather-card:detail', cacheComponent: 'weather-card' })
  await detail.poll('register')
  await settle()
  const dataEvents = (h: typeof card) =>
    h.send.mock.calls.map(([message]) => message).filter((message) => message.type === 'xtab-script:pollData')
  expect(detail.loads()).toHaveLength(0)
  expect(dataEvents(detail).at(-1).data).toEqual({ condition: '毛毛雨' })
  const refreshing = detail.poll('refresh', { force: true })
  await settle()
  detail.api.result({ callId: detail.loads()[0].callId, data: { condition: '阴' } })
  await refreshing
  detail.api.stop()
  card.api.resume()
  await settle()
  expect(card.loads()).toHaveLength(1)
  expect(dataEvents(card).at(-1).data).toEqual({ condition: '阴' })
  expect([...s.schedules.keys()]).toEqual(['desktop:weather-card:"weather"'])
  // 其他卡片即便业务 key 相同，也不能读到这一实例的天气缓存。
  const other = s.host(false, { component: 'other-card' })
  await other.poll('register')
  await settle()
  expect(other.loads()).toHaveLength(1)
  expect(dataEvents(other)).toHaveLength(0)
})
it('跨页组件使用同一存储身份，但调度任务仍按各自实例隔离', async () => {
  const s = setup()
  const card = s.host(false, { component: 'copy', storageComponent: 'original' })
  await card.storage('local', 'set', { key: 'memo', value: '内容' })
  await card.storage('cloud', 'get', { key: 'memo' })
  const requests = s.call.mock.calls.filter(([name]) => name === 'scriptStorage')
  expect(requests.length).toBeGreaterThan(2)
  expect(requests.every(([, params]) => params.component === 'original')).toBe(true)
})
it('自动预览不携带浏览器凭据或打开独立页面，正式桌面保留调用能力', async () => {
  const s = setup(),
    onPage = vi.fn(),
    onRoute = vi.fn()
  const preview = s.host(true, { onPage, onRoute })
  await preview.api.handle('fetch', 'fetch', { url: 'https://example.com', options: { credentials: 'include' } })
  expect(s.call).toHaveBeenLastCalledWith('scriptFetch', expect.objectContaining({ options: { credentials: 'omit' } }))
  await expect(preview.api.handle('page', 'page')).rejects.toThrow('预览')
  await expect(preview.api.handle('route', 'route')).rejects.toThrow('预览')
  expect(onPage).not.toHaveBeenCalled()
  expect(onRoute).not.toHaveBeenCalled()
  const desktop = s.host(false, { onPage, onRoute })
  await desktop.api.handle('fetch', 'fetch', { url: 'https://example.com', options: { credentials: 'include' } })
  expect(s.call).toHaveBeenLastCalledWith('scriptFetch', expect.objectContaining({ options: { credentials: 'include' } }))
  await desktop.api.handle('page', 'page')
  expect(onPage).toHaveBeenCalledOnce()
})
it('商城预览不读取账号资料或打开账号面板，桌面使用当前会话资料', async () => {
  const s = setup()
  const opened = vi.fn()
  Object.assign(s.window, { __XTAB_USER: () => ({ id: 'current', name: '当前用户', avatar: '', token: 'token-current' }), __XTAB_OPEN: opened })
  const preview = s.host(true)
  expect(await preview.api.handle('user', 'user')).toBeNull()
  await preview.api.handle('account', 'account')
  expect(opened).not.toHaveBeenCalled()
  expect(await s.host().api.handle('user', 'user')).toEqual({ id: 'current', name: '当前用户', avatar: '', token: 'token-current' })
})
it('宿主暂停后停止轮询与存储检查，恢复时按原参数重新注册', async () => {
  const s = setup(),
    h = s.host(false)
  await h.storage('local', 'subscribe', { kind: 'local' })
  await settle()
  await h.poll('register')
  await settle()
  expect(h.loads()).toHaveLength(1)
  h.api.result({ callId: h.loads()[0].callId, data: { value: 1 } })
  await settle()
  // 暂停后不再派发存储变更，也不再发起新的轮询取数。
  h.api.pause()
  s.values.local.changed = '外部更新'
  await h.api.check()
  await settle()
  expect(h.events().some((message) => message.event.key === 'changed')).toBe(false)
  expect(h.loads()).toHaveLength(1)
  // 恢复后补发暂停期间的外部变更，并按原任务标识重新注册轮询。
  h.api.resume()
  await settle()
  expect(h.events().some((message) => message.event.key === 'changed')).toBe(true)
  // 重新注册后的任务仍能取数；沙箱回执由停止时的清理取消。
  void h.poll('refresh', { force: true }).catch(() => {})
  await settle()
  expect(h.loads().length).toBeGreaterThan(1)
  expect(h.loads().at(-1).taskId).toBe('task')
})
afterEach(() => {
  for (const stop of cleanups.splice(0)) stop()
  vi.useRealTimers()
})

// 同时执行交付的宿主、协议与调度器，服务替身只负责可控存储和离线故障。
function setup() {
  vi.useFakeTimers()
  const window = new EventTarget(),
    document = Object.assign(new EventTarget(), { hidden: false })
  const values: Record<string, any> = { local: {}, 'cloud:alice': {}, 'cloud:bob': {} }
  const schedules = new Map<string, any>()
  let target = 'local',
    failPoll = false,
    failAfterWrite = false,
    switchAfterWrite = ''
  const call = vi.fn(async (name: string, params: any) => {
    if (name === 'scriptSchedule') {
      if (params.action === 'get') return structuredClone(schedules.get(params.id))
      schedules.set(params.id, structuredClone(params.value))
      return
    }
    if (name !== 'scriptStorage') return
    const selected = params.kind === 'local' ? 'local' : target
    const data = values[selected]!
    if (params.action === 'seed') return
    if (params.action === 'poll') {
      if (failPoll) throw Error('snapshot offline')
      return { target: selected, values: structuredClone(data) }
    }
    if (params.action === 'get') return data[params.key] ?? null
    if (params.action === 'keys') return Object.keys(data)
    if (params.action === 'set') data[params.key] = structuredClone(params.value)
    if (params.action === 'remove') delete data[params.key]
    if (failAfterWrite) failPoll = true
    if (switchAfterWrite) target = switchAfterWrite
    if (params.withTarget) return { target: selected, value: undefined }
  })
  Object.assign(window, { __XTAB_SERVICE: call })
  const ctx = vm.createContext({ window, document, console, AbortController, DOMException, setTimeout, clearTimeout, URL, Request })
  for (const file of ['script-model', 'script-scheduler', 'script-poll-registry', 'script-host'])
    vm.runInContext(
      fs
        .readFileSync(`native/${file}.js`, 'utf8')
        .replace(/^import .*;\s*$/gm, '')
        .replaceAll('export function', 'function')
        .replaceAll('export async function', 'async function')
        .replaceAll('export const', 'const'),
      ctx,
    )
  let run = 0
  function host(preview = false, options = {}) {
    const send = vi.fn(),
      onError = vi.fn()
    const api = ctx.createScriptHost({
      component: 'card',
      runId: String(++run),
      preview,
      send,
      onError,
      onDetail: async () => {},
      call,
      ...options,
    })
    cleanups.push(() => api.stop())
    return {
      api,
      send,
      onError,
      storage: (kind: string, action: string, extra = {}) => api.handle('storage', 'storage', { kind, action, ...extra }),
      poll: (action: string, extra = {}) =>
        api.handle('poll', 'poll', { action, taskId: 'task', key: 'weather', interval: 1000, ...extra }),
      events: () => send.mock.calls.map(([message]) => message).filter((message) => message.type === 'xtab-script:storageChange'),
      loads: () => send.mock.calls.map(([message]) => message).filter((message) => message.type === 'xtab-script:pollLoad'),
    }
  }
  return {
    host,
    window,
    ctx,
    values,
    schedules,
    call,
    target: (value: string) => {
      target = value
    },
    offline: (value: boolean) => {
      failPoll = value
    },
    failAfterWrite: () => {
      failAfterWrite = true
    },
    switchAfterWrite: (value: string) => {
      switchAfterWrite = value
    },
  }
}

// 异步回执明确由测试控制，清空有限微任务链不推进轮询时钟。
async function settle() {
  for (let i = 0; i < 70; i++) await Promise.resolve()
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((yes) => {
    resolve = yes
  })
  return { promise, resolve }
}

it('非法轮询结果拒绝共享刷新，不抛出桥接异常或留下永久等待', async () => {
  const s = setup(),
    host = s.host(true)
  await host.poll('register')
  await settle()
  const refresh = host.poll('refresh'),
    rejected = expect(refresh).rejects.toThrow('JSON')
  expect(() => host.api.result({ callId: host.loads()[0].callId, data: undefined })).not.toThrow()
  await rejected
  expect(host.send.mock.calls.some(([message]) => message.type === 'xtab-script:pollError')).toBe(true)
})

it('已成功写入不因后续通知快照读取失败而拒绝，并发送自身成功通知', async () => {
  const s = setup(),
    host = s.host()
  await host.storage('local', 'subscribe')
  s.failAfterWrite()
  await expect(host.storage('local', 'set', { key: 'city', value: '杭州' })).resolves.toBeUndefined()
  expect(s.values.local.city).toBe('杭州')
  expect(host.events()).toEqual([{ type: 'xtab-script:storageChange', kind: 'local', event: { key: 'city', remote: false } }])
  expect(host.onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'snapshot offline' }))
})

it('本地存储继续通知其他实例，云端存储不再接收轮询通知', async () => {
  const s = setup(),
    owner = s.host(),
    other = s.host()
  await owner.storage('local', 'subscribe')
  await owner.storage('cloud', 'subscribe')
  await other.storage('local', 'subscribe')
  await other.storage('cloud', 'subscribe')
  await owner.storage('local', 'set', { key: 'city', value: '杭州' })
  await settle()
  await owner.api.check()
  await other.api.check()
  expect(owner.events().map((message) => [message.kind, message.event])).toEqual([['local', { key: 'city', remote: false }]])
  expect(other.events().map((message) => [message.kind, message.event])).toEqual([['local', { key: 'city', remote: true }]])
})

it('云端写入只通知本页自身，不再轮询账号目标变化', async () => {
  const s = setup(),
    host = s.host()
  s.target('cloud:alice')
  await host.storage('cloud', 'subscribe')
  s.switchAfterWrite('cloud:bob')
  await host.storage('cloud', 'set', { key: 'city', value: '杭州' })
  expect(s.values['cloud:alice'].city).toBe('杭州')
  expect(s.values['cloud:bob']).toEqual({})
  expect(host.events()).toEqual([{ type: 'xtab-script:storageChange', kind: 'cloud', event: { key: 'city', remote: false } }])
  await host.api.check()
  expect(host.events()).toHaveLength(1)
})

it('云端存储不再轮询，断线恢复与联网事件不产生数据通知', async () => {
  const s = setup(),
    host = s.host()
  s.target('cloud:alice')
  await host.storage('cloud', 'subscribe')
  s.offline(true)
  await host.api.check()
  s.offline(false)
  await host.api.check()
  expect(host.events()).toEqual([])
  s.window.dispatchEvent(new Event('online'))
  await settle()
  expect(host.events()).toEqual([])
})

it('取消监听期间迟到的注册快照不得重新绑定监听', async () => {
  const s = setup(),
    host = s.host(),
    reading = deferred<any>()
  await settle()
  s.call.mockImplementationOnce(() => reading.promise)
  const subscribing = host.storage('local', 'subscribe')
  await settle()
  await host.storage('local', 'unsubscribe')
  reading.resolve({ target: 'local', values: {} })
  await subscribing
  s.values.local.city = '杭州'
  await host.api.check()
  expect(host.events()).toEqual([])
})

it('停止轮询取消等待刷新和沙箱请求，迟到结果不写入持久缓存', async () => {
  const s = setup(),
    host = s.host()
  await host.poll('register')
  await settle()
  const callId = host.loads()[0].callId,
    refreshing = host.poll('refresh')
  const rejected = expect(refreshing).rejects.toMatchObject({ name: 'AbortError' })
  await host.poll('stop')
  await rejected
  host.api.result({ callId, data: { late: true } })
  await settle()
  expect(s.schedules.size).toBe(0)
  expect(host.send.mock.calls.some(([message]) => message.type === 'xtab-script:pollAbort')).toBe(true)
  expect(host.send.mock.calls.some(([message]) => message.type === 'xtab-script:pollData')).toBe(false)
  host.api.stop()
  await expect(host.storage('local', 'get', { key: 'city' })).rejects.toMatchObject({ name: 'AbortError' })
})

it('同组件的并行预览各自取数与缓存，存储和调度均不写桌面服务', async () => {
  const s = setup(),
    first = s.host(true),
    second = s.host(true)
  await first.storage('cloud', 'set', { key: 'city', value: '杭州' })
  expect(await first.storage('local', 'get', { key: 'city' })).toBe('杭州')
  expect(await second.storage('local', 'get', { key: 'city' })).toBeNull()
  await first.poll('register')
  await second.poll('register')
  await settle()
  expect(first.loads()).toHaveLength(1)
  expect(second.loads()).toHaveLength(1)
  first.api.result({ callId: first.loads()[0].callId, data: { city: '杭州' } })
  second.api.result({ callId: second.loads()[0].callId, data: { city: '北京' } })
  await settle()
  expect(s.call).not.toHaveBeenCalled()
})

it('自身保存回执等待期间的轮询不将本次写入误报为远端更新', async () => {
  const s = setup(),
    host = s.host(),
    saved = deferred<void>()
  await host.storage('local', 'subscribe')
  const original = s.call.getMockImplementation()!
  s.call.mockImplementation(async (name, params) => {
    const result = await original(name, params)
    if (name === 'scriptStorage' && params.action === 'set') await saved.promise
    return result
  })
  const writing = host.storage('local', 'set', { key: 'city', value: '杭州' })
  await settle()
  await host.api.check()
  expect(host.events()).toEqual([])
  saved.resolve()
  await writing
  await settle()
  expect(host.events().map((message) => message.event)).toEqual([{ key: 'city', remote: false }])
})

it('保存期间发生的其他键变更仍作为远端更新通知，不被新基线吞掉', async () => {
  const s = setup(),
    host = s.host()
  await host.storage('local', 'subscribe')
  const original = s.call.getMockImplementation()!
  s.call.mockImplementation(async (name, params) => {
    const result = await original(name, params)
    if (name === 'scriptStorage' && params.action === 'set') s.values.local.remote = 'changed'
    return result
  })
  await host.storage('local', 'set', { key: 'city', value: '杭州' })
  expect(host.events().map((message) => message.event)).toEqual([
    { key: 'city', remote: false },
    { key: 'remote', remote: true },
  ])
})

it('写入不等待额外账号快照，停用和切换账号后不会向新账号迟发写入', async () => {
  const s = setup(),
    host = s.host(),
    oldSnapshot = deferred<any>()
  s.target('cloud:alice')
  await settle()
  const original = s.call.getMockImplementation()!
  s.call.mockImplementation((name, params) => (params.action === 'poll' ? oldSnapshot.promise : original(name, params)))
  const writing = host.storage('cloud', 'set', { key: 'city', value: '杭州' })
  await settle()
  host.api.stop()
  s.target('cloud:bob')
  oldSnapshot.resolve({ target: 'cloud:alice', values: {} })
  await writing
  expect(s.values['cloud:bob']).toEqual({})
  expect(s.values['cloud:alice']).toEqual({ city: '杭州' })
  expect(s.call.mock.calls.filter(([, params]) => params.action === 'poll')).toHaveLength(0)
  expect(s.call).toHaveBeenCalledWith('scriptStorage', expect.objectContaining({ action: 'set', withTarget: true }))
})

it('初始化期间已提交的写入固定原账号，停用后的新写入不发送', async () => {
  const s = setup(),
    ready = deferred<any>()
  s.target('cloud:alice')
  s.call.mockImplementationOnce(() => ready.promise)
  const host = s.host(),
    writing = host.storage('cloud', 'set', { key: 'city', value: '杭州' })
  const result = writing.catch((error: unknown) => error)
  await settle()
  host.api.stop()
  s.target('cloud:bob')
  await expect(host.storage('cloud', 'set', { key: 'late', value: true })).rejects.toMatchObject({ name: 'AbortError' })
  ready.resolve(undefined)
  expect(await result).toBeUndefined()
  expect(s.call.mock.calls.filter(([, params]) => params.action === 'set')).toHaveLength(1)
  expect(s.values['cloud:alice']).toEqual({ city: '杭州' })
  expect(s.values['cloud:bob']).toEqual({})
})

it('云端监听首次读取失败后不再轮询重试', async () => {
  const s = setup(),
    host = s.host()
  s.target('cloud:alice')
  s.offline(true)
  await expect(host.storage('cloud', 'subscribe')).rejects.toThrow('snapshot offline')
  expect(host.events()).toEqual([])
  s.offline(false)
  s.values['cloud:alice'].city = '杭州'
  await host.api.check()
  expect(host.events()).toEqual([])
  s.values['cloud:alice'].city = '北京'
  await host.api.check()
  expect(host.events()).toEqual([])
})

it('云端写入回执成功后只通知本页自身，不再探测账号快照', async () => {
  const s = setup(),
    host = s.host()
  s.target('cloud:alice')
  await host.storage('cloud', 'subscribe')
  s.failAfterWrite()
  s.switchAfterWrite('cloud:bob')
  await host.storage('cloud', 'set', { key: 'city', value: '杭州' })
  expect(s.values['cloud:alice'].city).toBe('杭州')
  expect(host.events()).toEqual([{ type: 'xtab-script:storageChange', kind: 'cloud', event: { key: 'city', remote: false } }])
  await host.api.check()
  expect(host.events()).toHaveLength(1)
})

it('前次写入通知等待期间发起的第二次写入立即绑定调用时账号', async () => {
  const s = setup(),
    host = s.host(),
    notifying = deferred<any>()
  s.target('cloud:alice')
  await host.storage('cloud', 'subscribe')
  const original = s.call.getMockImplementation()!
  let firstSnapshot = true
  s.call.mockImplementation((name, params) => {
    if (params.action === 'poll' && firstSnapshot) {
      firstSnapshot = false
      return notifying.promise
    }
    return original(name, params)
  })
  const first = host.storage('cloud', 'set', { key: 'first', value: 1 })
  await settle()
  const second = host.storage('cloud', 'set', { key: 'second', value: 2 })
  await settle()
  s.target('cloud:bob')
  notifying.resolve({ target: 'cloud:alice', values: { first: 1, second: 2 } })
  await Promise.all([first, second])
  expect(s.values['cloud:alice']).toEqual({ first: 1, second: 2 })
  expect(s.values['cloud:bob']).toEqual({})
})

it('初始化尚未完成时读取与列键也在调用时绑定账号', async () => {
  const s = setup(),
    ready = deferred<any>()
  s.target('cloud:alice')
  s.values['cloud:alice'].city = '杭州'
  s.values['cloud:bob'].different = true
  s.call.mockImplementationOnce(() => ready.promise)
  const host = s.host(),
    reading = host.storage('cloud', 'get', { key: 'city' }),
    listing = host.storage('cloud', 'keys')
  s.target('cloud:bob')
  ready.resolve(undefined)
  expect(await reading).toBe('杭州')
  expect(await listing).toEqual(['city'])
})

it('两个自身并发写入不同键时各只通知自身成功，不重复误报远端变化', async () => {
  const s = setup(),
    host = s.host()
  await host.storage('local', 'subscribe')
  await Promise.all([host.storage('local', 'set', { key: 'first', value: 1 }), host.storage('local', 'set', { key: 'second', value: 2 })])
  expect(host.events().map((message) => message.event)).toEqual([
    { key: 'first', remote: false },
    { key: 'second', remote: false },
  ])
})

it('排队的自身写入失败时不能吞掉同键真实远端变化', async () => {
  const s = setup(),
    host = s.host()
  await host.storage('local', 'subscribe')
  const original = s.call.getMockImplementation()!
  s.call.mockImplementation((name, params) => {
    if (params.action === 'set' && params.key === 'second') {
      s.values.local.second = 'external'
      return Promise.reject(Error('own write failed'))
    }
    return original(name, params)
  })
  const first = host.storage('local', 'set', { key: 'first', value: 1 })
  const second = expect(host.storage('local', 'set', { key: 'second', value: 'own' })).rejects.toThrow('own write failed')
  await Promise.all([first, second])
  expect(host.events().map((message) => message.event)).toEqual([
    { key: 'first', remote: false },
    { key: 'second', remote: true },
  ])
})

it('账号资料与备忘录共用登录态，返回展示字段与会话令牌并可打开账号面板', async () => {
  const s = setup(),
    host = s.host()
  expect(await host.api.handle('user', 'user', {})).toBeNull()
  ;(s.ctx as any).localStorage = {
    getItem: (key: string) =>
      key === 'userInfo'
        ? JSON.stringify({ _id: 'u-1', nickname: '云创用户', avatar: 'data:image/svg+xml,%3Csvg%3E', token: 'secret' })
        : null,
  }
  expect(await host.api.handle('user', 'user', {})).toEqual({
    id: 'u-1',
    name: '云创用户',
    avatar: 'data:image/svg+xml,%3Csvg%3E',
    token: '',
  })
  const opened: string[] = []
  ;(s.window as any).__XTAB_OPEN = (panel: string) => opened.push(panel)
  await host.api.handle('account', 'account', {})
  expect(opened).toEqual(['account'])
})

it('页面渲染由宿主服务执行，预览拒绝，取消和停止都会通知后台中止临时页', async () => {
  const s = setup()
  const preview = s.host(true)
  await expect(preview.api.handle('r1', 'render', { url: 'https://top.baidu.com/board', options: {} })).rejects.toThrow('预览')
  expect(s.call.mock.calls.some(([name]) => name === 'scriptRender')).toBe(false)

  const pending = deferred<any>()
  s.call.mockImplementation(async (name: string) => (name === 'scriptRender' ? pending.promise : undefined))
  const desktop = s.host(false)
  const task = desktop.api.handle('r1', 'render', {
    url: 'https://top.baidu.com/board?tab=realtime',
    options: { extract: { title: { selector: 'title' } } },
  })
  await settle()
  expect(s.call).toHaveBeenLastCalledWith(
    'scriptRender',
    expect.objectContaining({
      url: 'https://top.baidu.com/board?tab=realtime',
      requestKey: expect.stringContaining('render:r1'),
      options: { extract: { title: { selector: 'title' } } },
    }),
  )
  desktop.api.cancel('r1')
  expect(s.call).toHaveBeenLastCalledWith(
    'scriptRender',
    expect.objectContaining({ action: 'abort', requestKey: expect.stringContaining('render:r1') }),
  )
  pending.resolve({ title: '百度热搜', mode: 'tab', data: {} })
  await expect(task).resolves.toEqual({ title: '百度热搜', mode: 'tab', data: {} })

  const second = deferred<any>()
  s.call.mockImplementation(async (name: string) => (name === 'scriptRender' ? second.promise : undefined))
  const other = s.host(false)
  const running = other.api.handle('r2', 'render', { url: 'https://a.test/', options: { extract: { title: { selector: 'title' } } } })
  await settle()
  const key = s.call.mock.calls.filter(([name, params]) => name === 'scriptRender' && params.requestKey).at(-1)![1].requestKey
  other.api.stop()
  expect(s.call).toHaveBeenCalledWith('scriptRender', expect.objectContaining({ action: 'abort', requestKey: key }))
  second.resolve({})
  await running
})
