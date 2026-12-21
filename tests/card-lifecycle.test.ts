import { expect, it } from 'vitest'
import { createCardLifecycle, createCardWakeScheduler } from '../native/card-lifecycle.js'
import { createCardActivationQueue } from '../native/card-activation.js'

it('写入未完成不会采集，旧代次采集不能卸载或提交新配置', async () => {
  let resolveWrite!: () => void, resolveCapture!: (value: any) => void
  let captures = 0, stops = 0, commits = 0
  const life = createCardLifecycle({ key: 'a', queue: createCardActivationQueue(), adapter: {
    startCard: async () => {}, canSleep: () => true,
    waitForIdle: () => new Promise<void>(resolve => { resolveWrite = resolve }),
    capture: () => { captures++; return new Promise(resolve => { resolveCapture = resolve }) },
    commit: () => { commits++; return true }, stopCard: async () => { stops++ },
  } })
  await life.wake('startup')
  const capture = life.requestStatic({ action: { type: 'detail' } })
  await new Promise(resolve => setImmediate(resolve))
  expect(captures).toBe(0)
  resolveWrite(); await new Promise(resolve => setImmediate(resolve))
  expect(captures).toBe(1)
  life.invalidate(); resolveCapture({ text: 'old city' }); await capture
  expect(commits).toBe(0); expect(stops).toBe(0)
  await life.dispose()
})
it('只有成功提交才卸载，采集或保存失败保留运行实例', async () => {
  let saved = false, stopped = 0
  const life = createCardLifecycle({ key: 'b', queue: createCardActivationQueue(), adapter: {
    startCard: async () => {}, canSleep: () => true, waitForIdle: async () => {}, capture: async () => ({ tree: '晴' }),
    commit: () => saved, stopCard: async () => { stopped++ },
  } })
  await life.wake('startup')
  expect(await life.requestStatic({})).toBe(false); expect(stopped).toBe(0)
  saved = true
  expect(await life.requestStatic({})).toBe(true); expect(stopped).toBe(1); expect(life.state).toBe('static')
  await life.dispose()
})
it('到期任务隐藏时推迟、恢复合并，维护更新只同时运行一个', async () => {
  let now = 1000, visible = false, resolve!: () => void
  const starts: string[] = []
  const hub = createCardWakeScheduler({ now: () => now, visible: () => visible, setTimer: () => 1, clearTimer() {} })
  hub.set('a', 500, async () => { starts.push('a'); await new Promise<void>(r => { resolve = r }) })
  hub.set('b', 600, async () => { starts.push('b') })
  hub.wake(); expect(starts).toEqual([])
  visible = true; hub.wake(); hub.wake()
  expect(starts).toEqual(['a'])
  now = 20000; resolve(); await new Promise(r => setImmediate(r))
  expect(starts).toEqual(['a', 'b'])
  hub.dispose()
})
