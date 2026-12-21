import { expect, it } from 'vitest'
import { createCardActivationQueue } from '../native/card-activation.js'

const flush = () => new Promise(resolve => setImmediate(resolve))
it('混合启动最多两项、维护最多一项，详情优先且相同键合并', async () => {
  const queue = createCardActivationQueue({ startupLimit: 2, maintenanceLimit: 1 })
  const starts: string[] = [], finishes: (() => void)[] = []
  const add = (key: string, kind = 'startup', priority = 0) => queue.enqueue({ key, kind, priority, run: () => new Promise<void>(resolve => { starts.push(key); finishes.push(resolve) }) })
  const a = add('a', 'maintenance'), b = add('b', 'maintenance'), c = add('c'), d = add('detail', 'startup', 100)
  expect(add('detail', 'startup', 100)).toBe(d)
  await flush()
  expect(starts).toEqual(['a', 'c'])
  finishes[1]()
  await flush()
  expect(starts).toEqual(['a', 'c', 'detail'])
  finishes[0](); finishes[2]()
  await flush()
  expect(starts).toEqual(['a', 'c', 'detail', 'b'])
  finishes[3]()
  await Promise.all([a, b, c, d])
  queue.dispose()
})
it('排队取消不运行，失败释放名额，销毁拒绝尚未启动任务', async () => {
  const queue = createCardActivationQueue({ startupLimit: 1 })
  let release!: () => void
  const first = queue.enqueue({ key: 'first', run: () => new Promise<void>(resolve => { release = resolve }) })
  const controller = new AbortController()
  let started = false
  const cancelled = queue.enqueue({ key: 'cancelled', signal: controller.signal, run: () => { started = true } })
  const rejected = expect(cancelled).rejects.toMatchObject({ name: 'AbortError' })
  controller.abort(); await rejected
  await flush(); release(); await first
  expect(started).toBe(false)
  await expect(queue.enqueue({ key: 'failed', run: () => { throw Error('fail') } })).rejects.toThrow('fail')
  expect(await queue.enqueue({ key: 'next', run: () => 42 })).toBe(42)
  queue.dispose()
  await expect(queue.enqueue({ key: 'late', run: () => 0 })).rejects.toMatchObject({ name: 'AbortError' })
})
