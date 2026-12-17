import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getConfigLocation, normalizeConfigLocation } from '../src/config-location'
import { normalizeRuntimeConfig, persistInitConfig, normalizeInitConfig } from '../src/init-config'
import defaults from '../src/default-desktop.json'

const storage = vi.hoisted(() => ({ value: undefined as any, notify: undefined as undefined | ((key: string) => void), stop: vi.fn() }))
vi.mock('../src/storage', () => ({
  readStore: vi.fn(async () => storage.value),
  writeStore: vi.fn(async (_key, value) => {
    storage.value = value
  }),
  removeStore: vi.fn(async () => {}),
  watchStore: (notify: (key: string) => void) => {
    storage.notify = notify
    return storage.stop
  },
}))
const location = {
  status: 'ok',
  source: 'ip',
  city: { id: 1, name: '深圳', admin1: '广东', country: '中国', latitude: 22.5, longitude: 114 },
}
beforeEach(() => {
  storage.value = undefined
  vi.clearAllMocks()
})
afterEach(() => vi.useRealTimers())

it('定位只保留白名单字段，不能泄漏 IP 或混入用户默认桌面', async () => {
  const config = normalizeInitConfig({ version: '1', desktop: defaults, location: { ...location, ip: '1.2.3.4' } })
  expect(config).toHaveProperty('location', location)
  expect(config.desktop).not.toHaveProperty('location')
  await persistInitConfig(config)
  expect(await getConfigLocation()).toEqual(location)
  const result = await getConfigLocation()
  result.city!.name = '修改副本'
  expect((await getConfigLocation()).city!.name).toBe('深圳')
})

it('异常定位和非法坐标不影响整体配置，未知定位明确返回不可用', () => {
  for (const value of [null, {}, { ...location, city: null }, { ...location, city: { ...location.city, latitude: 100 } }]) {
    expect(normalizeConfigLocation(value)).toMatchObject({ status: 'unavailable', city: null })
    expect(normalizeRuntimeConfig({ version: '1', location: value })).toHaveProperty('version', '1')
  }
})

it('首次配置晚到只等待本地通知，不触发独立请求，完成后取消监听', async () => {
  storage.value = { version: '1' }
  const result = getConfigLocation()
  await vi.waitFor(() => expect(storage.notify).toBeTypeOf('function'))
  storage.value = { location }
  storage.notify?.('initConfig')
  expect(await result).toEqual(location)
  expect(storage.stop).toHaveBeenCalled()
})

it('未收到配置时有界超时；明确 unavailable 不等待或回填旧城市', async () => {
  vi.useFakeTimers()
  const result = getConfigLocation()
  await vi.advanceTimersByTimeAsync(10001)
  expect(await result).toMatchObject({ status: 'unavailable', city: null })
  storage.value = { location: { status: 'unavailable', city: null } }
  expect(await getConfigLocation()).toMatchObject({ status: 'unavailable', city: null })
})
