import { expect, it, vi } from 'vitest'
import { createNativeWidgetStorage } from '../src/desktop/native-widget-storage'

it('引擎设置和历史并发保存时均回显，同一键旧回执不覆盖新值', async () => {
  const pending: (() => void)[] = []
  const service = vi.fn(async (_name, params) =>
    params.action === 'set' ? new Promise<void>((resolve) => pending.push(resolve)) : undefined,
  )
  const storage = createNativeWidgetStorage('search-b', {}, service, vi.fn())
  const first = storage.setItem('engines', { active: 'baidu' })
  const second = storage.setItem('history', ['记录'])
  const third = storage.setItem('engines', { active: 'bing' })
  pending[2]()
  await third
  pending[1]()
  await second
  pending[0]()
  await first
  expect(storage.values.value).toEqual({ engines: { active: 'bing' }, history: ['记录'] })
  storage.dispose()
})

/** 可控服务模拟本地读取，验证初始化和销毁之间的竞态。 */
it('首帧保留现有设置，仅调用本地服务且迟到读取不能覆盖用户修改', async () => {
  let finish: (value: unknown) => void = () => {}
  const service = vi.fn(async (_name, params) => {
    if (params.action === 'poll')
      return new Promise((resolve) => {
        finish = resolve
      })
  })
  const changed = vi.fn()
  const storage = createNativeWidgetStorage('clock-a', { settings: { sec: false } }, service, changed)
  expect(storage.values.value.settings).toEqual({ sec: false })
  await Promise.resolve()
  await storage.setItem('settings', { sec: true })
  finish({ values: { settings: { sec: false } } })
  await Promise.resolve()
  expect(storage.values.value.settings).toEqual({ sec: true })
  expect(service.mock.calls.every(([, params]) => params.kind === 'local' && params.component === 'clock-a')).toBe(true)
  storage.dispose()
  await expect(storage.setItem('settings', {})).rejects.toThrow('已停止')
})

it('销毁后忽略读取结果，不再通知组件或创建新写入', async () => {
  let finish: (value: unknown) => void = () => {}
  const service = vi.fn(async (_name, params) =>
    params.action === 'poll'
      ? new Promise((resolve) => {
          finish = resolve
        })
      : undefined,
  )
  const changed = vi.fn()
  const storage = createNativeWidgetStorage('search-a', {}, service, changed)
  await Promise.resolve()
  storage.dispose()
  finish({ values: { history: ['private'] } })
  await Promise.resolve()
  expect(storage.values.value).toEqual({})
  expect(changed).not.toHaveBeenCalled()
})
