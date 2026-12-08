import { it, expect, vi } from 'vitest'
import { bindUpdatePageLifecycle } from '../src/component-updates/page-lifecycle'

it('BFCache 往返恢复调度，重复 pageshow 不重复注册，清理移除所有监听', async () => {
  const events = new EventTarget()
  const stop = vi.fn(async () => {})
  const start = vi.fn(async () => stop)
  const dispose = bindUpdatePageLifecycle(events, start)
  await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  events.dispatchEvent(new Event('pagehide'))
  await vi.waitFor(() => expect(stop).toHaveBeenCalledTimes(1))
  events.dispatchEvent(new Event('pageshow'))
  await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(2))
  events.dispatchEvent(new Event('pageshow'))
  await Promise.resolve()
  expect(start).toHaveBeenCalledTimes(2)
  await dispose()
  events.dispatchEvent(new Event('pageshow'))
  await Promise.resolve()
  expect(start).toHaveBeenCalledTimes(2)
  expect(stop).toHaveBeenCalledTimes(2)
})
it('异步 import/start 尚未完成时离开，不会在清理后偷偷恢复调度', async () => {
  const events = new EventTarget()
  const stop = vi.fn(async () => {})
  let resolve!: (stop: () => Promise<void>) => void
  const start = vi.fn(
    () =>
      new Promise<() => Promise<void>>((done) => {
        resolve = done
      }),
  )
  const dispose = bindUpdatePageLifecycle(events, start)
  await vi.waitFor(() => expect(start).toHaveBeenCalledOnce())
  events.dispatchEvent(new Event('pagehide'))
  resolve(stop)
  await vi.waitFor(() => expect(stop).toHaveBeenCalledOnce())
  await dispose()
  expect(stop).toHaveBeenCalledOnce()
})
