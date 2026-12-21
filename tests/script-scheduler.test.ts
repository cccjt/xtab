import { describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'

it('两个标签页到期后在同一业务锁内回读，只请求一次且旧响应不能倒序覆盖', async () => {
  const ctx = vm.createContext({ AbortController, DOMException, console, setTimeout, clearTimeout })
  vm.runInContext(fs.readFileSync('native/script-scheduler.js', 'utf8').replaceAll('export function', 'function'), ctx)
  let tail = Promise.resolve(), record: any, release!: (value: any) => void
  const withLock = (_id: string, _signal: AbortSignal, work: (protectedRead: boolean) => Promise<any>) => {
    const pending = tail.then(() => work(true)); tail = pending.catch(() => {}); return pending
  }
  const io = { read: async () => structuredClone(record), write: async (_id: string, value: any) => { record = structuredClone(value) }, withLock, now: () => 1000, setTimer: () => 0, clearTimer() {} }
  const first = ctx.createScriptScheduler(io), second = ctx.createScriptScheduler(io)
  const load = vi.fn(() => new Promise(resolve => { release = resolve })), otherLoad = vi.fn(async () => ({ stale: true }))
  const data = vi.fn(), otherData = vi.fn()
  first.register('same:weather', { key: 'weather', interval: 1000, load, onData: data })
  second.register('same:weather', { key: 'weather', interval: 1000, load: otherLoad, onData: otherData })
  await settle()
  expect(load).toHaveBeenCalledTimes(1)
  expect(otherLoad).not.toHaveBeenCalled()
  release({ city: '上海', temperature: 26 }); await settle()
  expect(record.data).toEqual({ city: '上海', temperature: 26 })
  expect(otherData).toHaveBeenLastCalledWith({ city: '上海', temperature: 26 }, expect.objectContaining({ fromCache: true }))
  expect(otherLoad).not.toHaveBeenCalled()
  first.dispose(); second.dispose()
})

it('休眠接管只读取真实期限且保存中保持 busy，不重置缓存期限', async () => {
  const s = setup({ data: { city: '北京' }, updatedAt: 500, nextRunAt: 1500, interval: 1000, retryInterval: 200 })
  const task = s.scheduler.register('card:weather', s.options)
  await task.refresh()
  expect(s.scheduler.describe('card:weather')).toMatchObject({ nextRunAt: 1500, interval: 1000, retryInterval: 200, busy: false })
  task.stop()
  expect(s.scheduler.describe('card:weather')).toBeNull()
  s.scheduler.dispose()
})

it('同页独立运行句柄共享稳定缓存与业务锁，停止旧句柄不影响另一视图', async () => {
  const ctx = vm.createContext({ AbortController, DOMException, console, setTimeout, clearTimeout })
  vm.runInContext(fs.readFileSync('native/script-scheduler.js', 'utf8').replaceAll('export function', 'function'), ctx)
  let tail = Promise.resolve(), record: any
  const withLock = (_id: string, _signal: AbortSignal, work: Function) => {
    const result = tail.then(() => work(true)); tail = result.catch(() => {}); return result
  }
  const read = vi.fn(async () => record), write = vi.fn(async (_id, value) => { record = value })
  const scheduler = ctx.createScriptScheduler({ read, write, withLock, now: () => 1000, setTimer: () => 0, clearTimer() {} })
  const load = vi.fn(async () => 42), firstData = vi.fn(), secondData = vi.fn()
  const first = scheduler.register('run-a', { key: 'weather', cacheId: 'shared', interval: 3600000, load, onData: firstData })
  const second = scheduler.register('run-b', { key: 'weather', cacheId: 'shared', interval: 3600000, load, onData: secondData })
  await settle()
  expect(load).toHaveBeenCalledTimes(1)
  expect(firstData).toHaveBeenCalled(); expect(secondData).toHaveBeenCalled()
  expect(write).toHaveBeenCalledWith('shared', expect.objectContaining({ data: 42 }))
  first.stop(); await second.refresh()
  expect(load).toHaveBeenCalledTimes(1)
  scheduler.dispose()
})

it('跨标签锁内回读失败按重试期限等待，不覆盖缓存或立即循环请求', async () => {
  const ctx = vm.createContext({ AbortController, DOMException, console, setTimeout, clearTimeout })
  vm.runInContext(fs.readFileSync('native/script-scheduler.js', 'utf8').replaceAll('export function', 'function'), ctx)
  const read = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValue(Error('storage unavailable'))
  const load = vi.fn(), write = vi.fn(), fail = vi.fn()
  let delay = -1
  const scheduler = ctx.createScriptScheduler({ read, write, now: () => 1000, withLock: (_id: string, _signal: unknown, work: Function) => work(true), setTimer: (_fn: Function, ms: number) => { delay = ms; return 0 }, clearTimer() {} })
  scheduler.register('card', { key: 'weather', interval: 1000, retryInterval: 200, load, onData() {}, onError: fail })
  await settle()
  expect(fail).toHaveBeenCalledWith(expect.objectContaining({ message: 'storage unavailable' }))
  expect(delay).toBe(200)
  expect(load).not.toHaveBeenCalled(); expect(write).not.toHaveBeenCalled()
  scheduler.dispose()
})

// 使用可控系统时间与单次唤醒器验证真实调度模块，避免等待真实网络和计时器。
function setup(initial?: unknown) {
  let time = 1000,
    timerId = 0
  const timers = new Map<number, { fn: () => void; delay: number }>()
  const records = new Map<string, any>(initial === undefined ? [] : [['card:weather', initial]])
  const read = vi.fn(async (id: string) => structuredClone(records.get(id)))
  const write = vi.fn(async (id: string, record: any) => {
    records.set(id, structuredClone(record))
  })
  const errors = vi.fn()
  const ctx = vm.createContext({ AbortController, DOMException, console, setTimeout, clearTimeout })
  vm.runInContext(fs.readFileSync('native/script-scheduler.js', 'utf8').replaceAll('export function', 'function'), ctx)
  const scheduler = ctx.createScriptScheduler({
    read,
    write,
    now: () => time,
    onError: errors,
    setTimer: (fn: () => void, delay: number) => {
      const id = ++timerId
      timers.set(id, { fn, delay })
      return id
    },
    clearTimer: (id: number) => timers.delete(id),
  })
  const load = vi.fn(async (_context: { signal: AbortSignal }) => ({ value: 'fresh' }))
  const onData = vi.fn(),
    onError = vi.fn()
  const options = { key: 'weather', interval: 1000, retryInterval: 200, load, onData, onError }
  return {
    scheduler,
    records,
    read,
    write,
    errors,
    timers,
    options,
    load,
    onData,
    onError,
    setTime: (value: number) => {
      time = value
    },
    fire: () => {
      const [id, timer] = [...timers][0]!
      timers.delete(id)
      timer.fn()
    },
  }
}

// 等待所有短异步持久化链完成，延迟步骤由 deferred 显式控制。
async function settle() {
  for (let i = 0; i < 40; i++) await Promise.resolve()
}
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
const cached = { data: { value: 'cached' }, updatedAt: 500, nextRunAt: 1500, interval: 1000, retryInterval: 200 }

describe('持久化脚本统一调度器', () => {
  it('保存成功后才公布新数据，并以成功时间安排下次请求', async () => {
    const s = setup(),
      saved = deferred<void>()
    s.write.mockImplementationOnce(async (id, record) => {
      await saved.promise
      s.records.set(id, record)
    })
    s.scheduler.register('card:weather', s.options)
    await settle()
    expect(s.onData).not.toHaveBeenCalled()
    saved.resolve()
    await settle()
    expect(s.records.get('card:weather')).toEqual({
      data: { value: 'fresh' },
      updatedAt: 1000,
      nextRunAt: 2000,
      interval: 1000,
      retryInterval: 200,
    })
    expect(s.onData).toHaveBeenCalledWith({ value: 'fresh' }, { updatedAt: 1000, fromCache: false, stale: false })
    expect(s.timers.size).toBe(1)
  })

  it('恢复未到期缓存不会重置截止时间，绝对到期时才刷新', async () => {
    const s = setup(cached)
    const task = s.scheduler.register('card:weather', s.options)
    await settle()
    await task.refresh()
    expect(s.load).not.toHaveBeenCalled()
    expect(s.write).not.toHaveBeenCalled()
    expect(s.onData).toHaveBeenLastCalledWith({ value: 'cached' }, { updatedAt: 500, fromCache: true, stale: false })
    expect([...s.timers.values()][0]!.delay).toBe(500)
    s.setTime(1500)
    s.fire()
    await settle()
    expect(s.load).toHaveBeenCalledTimes(1)
    expect(s.records.get('card:weather').nextRunAt).toBe(2500)
  })

  it('休眠与系统校时只补一次请求，回拨保持绝对截止时间', async () => {
    const s = setup(cached)
    s.scheduler.register('card:weather', s.options)
    await settle()
    s.setTime(200)
    s.fire()
    await settle()
    expect(s.load).not.toHaveBeenCalled()
    expect([...s.timers.values()][0]!.delay).toBe(1300)
    s.setTime(20000)
    s.scheduler.wake()
    s.scheduler.wake()
    await settle()
    expect(s.load).toHaveBeenCalledTimes(1)
    expect(s.records.get('card:weather').nextRunAt).toBe(21000)
  })

  it('所有任务共用一个包含系统时间校准的唤醒器', async () => {
    const s = setup()
    s.scheduler.register('card:a', { ...s.options, interval: 3_600_000 })
    s.scheduler.register('card:b', { ...s.options, interval: 7_200_000 })
    await settle()
    expect(s.timers.size).toBe(1)
    expect([...s.timers.values()][0]!.delay).toBeLessThanOrEqual(60_000)
    s.setTime(9_000_000)
    s.fire()
    await settle()
    expect(s.load).toHaveBeenCalledTimes(4)
    s.scheduler.dispose()
    expect(s.timers.size).toBe(0)
  })

  it('到期先公布旧缓存，失败保留成功时间并恢复重试时间', async () => {
    const s = setup(cached),
      failure = new Error('offline')
    s.setTime(2000)
    s.load.mockRejectedValueOnce(failure)
    s.scheduler.register('card:weather', s.options)
    await settle()
    expect(s.onData).toHaveBeenCalledWith({ value: 'cached' }, { updatedAt: 500, fromCache: true, stale: true })
    expect(s.onError).toHaveBeenCalledWith(failure)
    expect(s.records.get('card:weather')).toEqual({ ...cached, nextRunAt: 2200, failedAt: 2000 })
    s.scheduler.dispose()
    const restored = setup(s.records.get('card:weather'))
    restored.setTime(2100)
    const task = restored.scheduler.register('card:weather', restored.options)
    await settle()
    await task.refresh()
    expect(restored.load).not.toHaveBeenCalled()
    restored.setTime(2200)
    restored.fire()
    await settle()
    expect(restored.records.get('card:weather')).not.toHaveProperty('failedAt')
  })

  it('没有缓存的重试等待拒绝普通刷新，强制刷新忽略等待', async () => {
    const s = setup()
    s.load.mockRejectedValueOnce(new Error('offline'))
    const task = s.scheduler.register('card:weather', s.options)
    await settle()
    await expect(task.refresh()).rejects.toMatchObject({ name: 'RetryPendingError', nextRunAt: 1200 })
    expect(s.onError).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'RetryPendingError' }))
    await task.refresh({ force: true })
    expect(s.load).toHaveBeenCalledTimes(2)
  })

  it('重新注册改变间隔时以原成功或失败时间计算', async () => {
    for (const [record, next] of [
      [cached, 2500],
      [{ ...cached, failedAt: 900, nextRunAt: 1100 }, 1400],
    ] as const) {
      const s = setup(record)
      s.scheduler.register('card:weather', { ...s.options, interval: 2000, retryInterval: 500 })
      await settle()
      expect(s.records.get('card:weather').nextRunAt).toBe(next)
      expect(s.load).not.toHaveBeenCalled()
    }
  })

  it('重复注册保留原句柄、配置与回调并合并初始化和请求', async () => {
    const s = setup(),
      reading = deferred<any>(),
      loading = deferred<any>()
    s.read.mockImplementationOnce(() => reading.promise)
    s.load.mockImplementationOnce(() => loading.promise)
    const task = s.scheduler.register('card:weather', s.options)
    const otherLoad = vi.fn()
    expect(s.scheduler.register('card:weather', { ...s.options, load: otherLoad })).toBe(task)
    const first = task.refresh(),
      second = task.refresh({ force: true })
    await settle()
    expect(s.load).not.toHaveBeenCalled()
    reading.resolve(cached)
    await settle()
    expect(s.load).toHaveBeenCalledTimes(1)
    loading.resolve({ value: 'latest' })
    await Promise.all([first, second])
    await settle()
    expect(otherLoad).not.toHaveBeenCalled()
    expect(s.read).toHaveBeenCalledTimes(1)
    expect(s.records.get('card:weather').data).toEqual({ value: 'latest' })
  })

  it('停止立即拒绝等待中的刷新，取消信号并丢弃迟到结果', async () => {
    const s = setup(),
      loading = deferred<any>()
    s.load.mockImplementationOnce(() => loading.promise)
    const task = s.scheduler.register('card:weather', s.options)
    await settle()
    const refresh = task.refresh()
    const rejected = expect(refresh).rejects.toMatchObject({ name: 'AbortError' })
    task.stop()
    task.stop()
    await rejected
    expect(s.load.mock.calls[0]![0].signal.aborted).toBe(true)
    loading.resolve({ value: 'late' })
    await settle()
    expect(s.write).not.toHaveBeenCalled()
    expect(s.onData).not.toHaveBeenCalled()
    expect(s.onError).not.toHaveBeenCalled()
    await expect(task.refresh()).rejects.toMatchObject({ name: 'AbortError' })
    const next = s.scheduler.register('card:weather', s.options)
    task.stop()
    await next.refresh()
    expect(s.records.get('card:weather').data).toEqual({ value: 'fresh' })
  })

  it('缓存读取未结束时停止同样立即拒绝刷新', async () => {
    const s = setup(),
      reading = deferred<any>()
    s.read.mockImplementationOnce(() => reading.promise)
    const task = s.scheduler.register('card:weather', s.options),
      refresh = task.refresh()
    const rejected = expect(refresh).rejects.toMatchObject({ name: 'AbortError' })
    task.stop()
    await rejected
    reading.resolve(cached)
    await settle()
    expect(s.load).not.toHaveBeenCalled()
    expect(s.onData).not.toHaveBeenCalled()
  })

  it('缓存写入失败不公布新数据且本轮仍按内存重试时间调度', async () => {
    const s = setup(cached),
      failure = new Error('quota')
    const task = s.scheduler.register('card:weather', s.options)
    await settle()
    s.write.mockRejectedValue(failure)
    await expect(task.refresh({ force: true })).rejects.toThrow('quota')
    expect(s.records.get('card:weather')).toEqual(cached)
    expect(s.onData).toHaveBeenCalledTimes(1)
    expect([...s.timers.values()][0]!.delay).toBe(200)
    s.setTime(1200)
    s.fire()
    await settle()
    expect(s.load).toHaveBeenCalledTimes(2)
  })

  it('读取失败报告错误并请求，非法缓存按缺失处理', async () => {
    const s = setup(),
      failure = new Error('read failed')
    s.read.mockRejectedValueOnce(failure)
    s.scheduler.register('card:weather', s.options)
    await settle()
    expect(s.onError).toHaveBeenCalledWith(failure)
    expect(s.records.get('card:weather').data).toEqual({ value: 'fresh' })
    const invalid = setup({ ...cached, nextRunAt: 'tomorrow' })
    invalid.scheduler.register('card:weather', invalid.options)
    await settle()
    expect(invalid.onData).toHaveBeenCalledTimes(1)
    expect(invalid.onData.mock.calls[0]![1].fromCache).toBe(false)
  })

  it('回调抛错只报脚本错误，不触发重试也不改变刷新结果', async () => {
    const s = setup(),
      uiFailure = new Error('render failed')
    s.onData.mockImplementation(() => {
      throw uiFailure
    })
    const task = s.scheduler.register('card:weather', s.options)
    await settle()
    await expect(task.refresh()).resolves.toBeUndefined()
    expect(s.errors).toHaveBeenCalledWith(uiFailure, 'card:weather')
    expect(s.onError).not.toHaveBeenCalled()
    expect(s.load).toHaveBeenCalledTimes(1)
    s.onError.mockImplementation(() => {
      throw uiFailure
    })
    s.load.mockRejectedValueOnce(new Error('network'))
    await expect(task.refresh({ force: true })).rejects.toThrow('network')
    expect(s.onError).toHaveBeenCalledTimes(1)
  })

  it('参数无效同步报错，取数结果仅接受 JSON', async () => {
    const s = setup()
    for (const patch of [
      { key: '' },
      { interval: 0 },
      { interval: Infinity },
      { retryInterval: -1 },
      { load: null },
      { onData: null },
      { onError: 3 },
    ])
      expect(() => s.scheduler.register('card:weather', { ...s.options, ...patch })).toThrow()
    s.load.mockResolvedValueOnce(undefined as any)
    const task = s.scheduler.register('card:weather', s.options)
    await expect(task.refresh()).rejects.toThrow()
    expect(s.onData).not.toHaveBeenCalled()
  })

  it('旧保存未结束时新实例先等待，避免迟到保存覆盖新数据', async () => {
    const s = setup(),
      saving = deferred<void>()
    s.write.mockImplementationOnce(async (id, record) => {
      await saving.promise
      s.records.set(id, record)
    })
    const old = s.scheduler.register('card:weather', s.options)
    await settle()
    old.stop()
    const replacementData = vi.fn()
    const replacement = s.scheduler.register('card:weather', {
      ...s.options,
      onData: replacementData,
      load: async () => ({ value: 'replacement' }),
    })
    const refreshed = replacement.refresh({ force: true })
    await settle()
    expect(replacementData).not.toHaveBeenCalled()
    saving.resolve()
    await refreshed
    await settle()
    expect(s.records.get('card:weather').data).toEqual({ value: 'replacement' })
    expect(s.onData).not.toHaveBeenCalled()
    expect(replacementData).toHaveBeenLastCalledWith({ value: 'replacement' }, expect.objectContaining({ fromCache: false }))
  })

  it('异步展示回调拒绝与界面修改数据均不改变持久化结果', async () => {
    const s = setup(),
      uiFailure = new Error('async render')
    s.onData.mockImplementation(async (data) => {
      data.value = 'mutated'
      throw uiFailure
    })
    const task = s.scheduler.register('card:weather', s.options)
    await settle()
    await task.refresh()
    await settle()
    expect(s.errors).toHaveBeenCalledWith(uiFailure, 'card:weather')
    expect(s.records.get('card:weather').data).toEqual({ value: 'fresh' })
    expect(s.onError).not.toHaveBeenCalled()
    expect(s.load).toHaveBeenCalledTimes(1)
  })
})
