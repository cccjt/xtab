import { describe, it, expect, vi, afterEach } from 'vitest'
import { createUpdateScheduler, isTrustedUpdateSender } from '../src/component-updates/scheduler'
import { readInstalledComponents } from '../src/component-updates/registry'
import { createUpdateManager } from '../src/component-updates/manager'
import { createUpdateStore } from '../src/component-updates/store'
import { memoryTransactions } from './helpers/component-update-store'
import { index, signingFixture } from './helpers/component-update-fixture'

/** 用真实管理器和签名 fixture 验证事件流，alarm 仅作为可观察调度出口。 */
async function fixture(nextCheckAt = 0) {
  let now = 1000000
  let online = true
  const signer = await signingFixture()
  const store = createUpdateStore(memoryTransactions({ nextCheckAt }), () => now)
  const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify(await signer.sign(index()))))
  const manager = createUpdateManager({
    store,
    keys: [signer.key],
    url: 'https://xtab.ycwlsoft.com/component-updates/v1/stable/index.json',
    hostSdk: 1,
    fetch: fetcher,
    now: () => now,
    random: () => 0.5,
    online: () => online,
  })
  const options = {
    store,
    manager,
    readInstalled: async () => [{ id: 'weather', version: '1.0.0' }],
    now: () => now,
    random: () => 0.5,
    online: () => online,
    arm: vi.fn(async (_when: number) => {}),
    cancel: vi.fn(async () => {}),
  }
  return {
    store,
    manager,
    fetcher,
    options,
    scheduler: createUpdateScheduler(options),
    advance: (ms: number) => {
      now += ms
    },
    setOnline: (value: boolean) => {
      online = value
    },
  }
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})
describe('统一更新事件调度', () => {
  it('启动未到期只恢复一次性 alarm，重启不重置期限', async () => {
    const s = await fixture(5000000)
    await s.scheduler.restore()
    expect(s.options.arm).toHaveBeenLastCalledWith(5000000)
    expect(s.fetcher).not.toHaveBeenCalled()
    await createUpdateScheduler(s.options).restore()
    expect((await s.store.readUpdateState()).nextCheckAt).toBe(5000000)
  })
  it('首次启动持久化一次错峰，多页面和重复在线事件不延长它', async () => {
    const s = await fixture()
    await s.scheduler.restore()
    await Promise.all(Array.from({ length: 10 }, () => createUpdateScheduler(s.options).restore()))
    expect((await s.store.readUpdateState()).nextCheckAt).toBe(1150000)
    expect(s.fetcher).not.toHaveBeenCalled()
    s.advance(150000)
    await Promise.all([s.scheduler.fire(), s.scheduler.check(), createUpdateScheduler(s.options).fire()])
    expect(s.fetcher).toHaveBeenCalledTimes(1)
    expect((await s.store.readUpdateState()).nextCheckAt).toBe(22750000)
  })
  it('已错峰的过期 alarm 在 worker 重建后能够运行，不再次无限延后', async () => {
    const s = await fixture()
    await s.scheduler.restore()
    s.advance(160000)
    const restarted = createUpdateScheduler(s.options)
    await restarted.restore()
    await restarted.fire()
    expect(s.fetcher).toHaveBeenCalledTimes(1)
  })
  it('离线不请求，恢复联网共用同一检查期限', async () => {
    const s = await fixture()
    s.setOnline(false)
    await s.scheduler.restore()
    await s.scheduler.fire()
    expect(s.fetcher).not.toHaveBeenCalled()
    s.setOnline(true)
    await s.scheduler.restore()
    s.advance(150000)
    await s.scheduler.fire()
    expect(s.fetcher).toHaveBeenCalledTimes(1)
  })
  it('检查返回前已有恢复 alarm，新 worker 能在旧租约失效后继续', async () => {
    const s = await fixture(1000000)
    let release!: (response: Response) => void
    s.fetcher.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve
        }),
    )
    const pending = s.scheduler.fire()
    await vi.waitFor(() => expect(s.fetcher).toHaveBeenCalledTimes(1))
    const state = await s.store.readUpdateState()
    expect(state.lease).toBeDefined()
    // 模拟已消费到期 alarm 后旧 worker 尚在请求中，恢复唤醒必须先落地。
    expect(s.options.arm).toHaveBeenCalledWith(1060000)
    s.advance(60000)
    await createUpdateScheduler(s.options).restore()
    expect((await s.store.readUpdateState()).lease).toBeUndefined()
    release(new Response(null, { status: 500 }))
    await pending
    s.advance(240000)
    await createUpdateScheduler(s.options).fire()
    expect(s.fetcher).toHaveBeenCalledTimes(2)
  })
  it('离线错过原错峰后联网重新随机分散，重复 online 不延长期限', async () => {
    const s = await fixture()
    await s.scheduler.restore()
    s.setOnline(false)
    s.advance(180000)
    await s.scheduler.restore()
    s.setOnline(true)
    await s.scheduler.restore('online')
    expect((await s.store.readUpdateState()).nextCheckAt).toBe(1330000)
    await Promise.all(Array.from({ length: 10 }, () => createUpdateScheduler(s.options).restore('online')))
    expect((await s.store.readUpdateState()).nextCheckAt).toBe(1330000)
    expect(s.fetcher).not.toHaveBeenCalled()
  })
  it('没有打开页面发送 online 通知时，后台恢复 alarm 也重新错峰', async () => {
    const s = await fixture()
    await s.scheduler.restore()
    s.setOnline(false)
    s.advance(180000)
    await s.scheduler.fire()
    s.setOnline(true)
    s.advance(300000)
    await createUpdateScheduler(s.options).fire()
    expect(s.fetcher).not.toHaveBeenCalled()
    expect((await s.store.readUpdateState()).nextCheckAt).toBe(1630000)
  })
  it('无已安装组件或配置禁用，不建立空转 alarm', async () => {
    const s = await fixture()
    await createUpdateScheduler({ ...s.options, readInstalled: async () => [] }).restore()
    expect(s.options.arm).not.toHaveBeenCalled()
    expect(s.options.cancel).toHaveBeenCalled()
    await createUpdateScheduler({ ...s.options, manager: { ...s.manager, enabled: false } }).restore()
    expect(s.fetcher).not.toHaveBeenCalled()
  })
  it('安装登记不冒充内置目录，拒绝无效条目和重复 id', async () => {
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: async () => ({
            'component-installed-v1': {
              schema: 1,
              components: [
                { id: 'weather', version: '1.0.0' },
                { id: 'weather', version: '9.0.0' },
                { id: 'bad', version: 'latest' },
              ],
            },
          }),
        },
      },
    })
    expect(await readInstalledComponents()).toEqual([{ id: 'weather', version: '1.0.0' }])
  })
  it('只有本扩展的可信页面可调用，拒绝沙箱、内容脚本和外部 sender', () => {
    const runtime = { id: 'extension', getURL: (path: string) => 'chrome-extension://extension/' + path }
    expect(isTrustedUpdateSender({ id: 'extension', url: 'chrome-extension://extension/newtab.html' }, runtime)).toBe(true)
    expect(isTrustedUpdateSender({ id: 'other', url: 'chrome-extension://extension/newtab.html' }, runtime)).toBe(false)
    expect(isTrustedUpdateSender({ id: 'extension', url: 'https://example.com' }, runtime)).toBe(false)
    expect(isTrustedUpdateSender({ id: 'extension', url: 'chrome-extension://extension/script-runner.html' }, runtime)).toBe(false)
    expect(isTrustedUpdateSender({ id: 'extension', url: 'chrome-extension://extension/newtab.html', origin: 'null' }, runtime)).toBe(false)
  })
  it('worker 先清除旧周期同步 alarm 再恢复待提交任务，各类 alarm 独立分发', async () => {
    const dispatch = vi.fn(async () => ({}))
    vi.doMock('../src/coordinator', () => ({ dispatch }))
    const cleanup = vi.fn(async () => undefined)
    vi.doMock('../src/plugin-cache-cleanup', () => ({ CACHE_CLEANUP_ALARM: 'xtab-cache-cleanup', reconcilePluginCaches: cleanup }))
    const listeners: ((alarm: { name: string }) => void)[] = []
    let releaseSyncAlarm!: (cleared: boolean) => void
    const clearSyncAlarm = new Promise<boolean>((resolve) => {
      releaseSyncAlarm = resolve
    })
    vi.stubGlobal('chrome', {
      runtime: {
        id: 'test',
        getURL: (path: string) => 'chrome-extension://test/' + path,
        onMessage: { addListener: vi.fn() },
        onStartup: { addListener: vi.fn() },
      },
      storage: { local: {}, onChanged: { addListener: vi.fn() } },
      alarms: {
        create: vi.fn(),
        onAlarm: { addListener: (fn: (typeof listeners)[number]) => listeners.push(fn) },
        clear: vi.fn((name: string) => (name === 'xtab-sync' ? clearSyncAlarm : Promise.resolve(true))),
      },
    })
    await import('../src/background')
    expect(chrome.alarms.clear).toHaveBeenCalledWith('xtab-sync')
    expect(chrome.alarms.create).not.toHaveBeenCalledWith('xtab-sync', expect.anything())
    expect(chrome.alarms.create).toHaveBeenCalledWith('xtab-cache-cleanup', { periodInMinutes: 1 })
    // 旧闹钟清理完成后才恢复单次待提交任务，不能清掉刚恢复的新闹钟。
    expect(dispatch).not.toHaveBeenCalled()
    // 清理尚未完成时已到达的启动、页面消息和旧 alarm 均须等待，不能抢先重建单次任务。
    vi.mocked(chrome.runtime.onStartup.addListener).mock.calls[0][0]()
    const respond = vi.fn()
    vi.mocked(chrome.runtime.onMessage.addListener).mock.calls[0][0](
      { type: 'sync', automatic: true, silent: true },
      { id: 'test' },
      respond,
    )
    for (const listener of listeners) listener({ name: 'xtab-sync' })
    expect(dispatch).not.toHaveBeenCalled()
    releaseSyncAlarm(true)
    await new Promise((resolve) => setImmediate(resolve))
    expect(dispatch).toHaveBeenNthCalledWith(1, { type: 'resumeSync' })
    expect(dispatch).toHaveBeenCalledWith({ type: 'load', startup: true })
    expect(dispatch).toHaveBeenCalledTimes(4)
    expect(respond).toHaveBeenCalledWith({ ok: true, data: {} })
    dispatch.mockClear()
    for (const listener of listeners) listener({ name: 'unrelated' })
    expect(dispatch).not.toHaveBeenCalled()
    expect(cleanup).not.toHaveBeenCalled()
    // 无页面时清理闹钟独立续跑，失败被捕获且下次闹钟可重试，不触发云同步。
    cleanup.mockRejectedValueOnce(Error('cache unavailable'))
    for (const listener of listeners) listener({ name: 'xtab-cache-cleanup' })
    await new Promise((resolve) => setImmediate(resolve))
    for (const listener of listeners) listener({ name: 'xtab-cache-cleanup' })
    expect(cleanup).toHaveBeenCalledTimes(2)
    expect(dispatch).not.toHaveBeenCalled()
    for (const listener of listeners) listener({ name: 'xtab-sync' })
    await new Promise((resolve) => setImmediate(resolve))
    expect(dispatch).toHaveBeenCalledWith({ type: 'sync', automatic: true, silent: true })
    vi.doUnmock('../src/coordinator')
    vi.doUnmock('../src/plugin-cache-cleanup')
  })
})
