import { afterEach, expect, it, vi } from 'vitest'
import { widgetService } from '../src/widget-service'
import { api } from '../src/auth'
import { readStore } from '../src/storage'
vi.mock('../src/auth', () => ({ api: vi.fn() }))
vi.mock('../src/storage', () => ({ readStore: vi.fn() }))
afterEach(() => vi.resetAllMocks())
it('未接入服务不发网络请求且拒绝任意地址', async () => {
  await expect(widgetService({ type: 'widgetService', key: 'guest', service: 'weather' })).rejects.toThrow('不支持此组件服务')
  await expect(widgetService({ type: 'widgetService', key: 'guest', service: 'https://evil.example' })).rejects.toThrow()
  expect(api).not.toHaveBeenCalled()
})
it('网络与云存储必须登录且绑定当前账号', async () => {
  await expect(
    widgetService({ type: 'widgetService', key: 'guest', service: 'fetch', params: { url: 'https://example.com' } }),
  ).rejects.toThrow('请先登录')
  await expect(
    widgetService({ type: 'widgetService', key: 'guest', service: 'cloud', params: { component: 'c1', action: 'keys' } }),
  ).rejects.toThrow('请先登录')
  vi.mocked(readStore).mockResolvedValue({ token: 'session', profile: { userId: '1' } })
  await expect(
    widgetService({ type: 'widgetService', key: 'user:2', service: 'cloud', params: { component: 'c1', action: 'keys' } }),
  ).rejects.toThrow('账号已切换')
  expect(api).not.toHaveBeenCalled()
})
it('云存储按组件调用固定接口', async () => {
  vi.mocked(readStore).mockResolvedValue({ token: 'session', profile: { userId: '1' } })
  vi.mocked(api).mockResolvedValueOnce({ keys: ['a'] }).mockResolvedValueOnce({ value: { b: 1 } }).mockResolvedValueOnce({ ok: true })
  expect(
    await widgetService({ type: 'widgetService', key: 'user:1', service: 'cloud', params: { component: 'c1', action: 'keys' } }),
  ).toEqual({ keys: ['a'] })
  expect(api).toHaveBeenNthCalledWith(1, '/xtab/script-storage/keys', 'session', undefined, { component: 'c1' }, { timeout: 30000 })
  expect(
    await widgetService({
      type: 'widgetService',
      key: 'user:1',
      service: 'cloud',
      params: { component: 'c1', action: 'get', key: 'a' },
    }),
  ).toEqual({ value: { b: 1 } })
  expect(api).toHaveBeenNthCalledWith(
    2,
    '/xtab/script-storage/item',
    'session',
    undefined,
    { component: 'c1', key: 'a' },
    { timeout: 60000 },
  )
  expect(
    await widgetService({
      type: 'widgetService',
      key: 'user:1',
      service: 'cloud',
      params: { component: 'c1', action: 'set', key: 'a', value: { b: 1 } },
    }),
  ).toEqual({ ok: true })
  expect(api).toHaveBeenNthCalledWith(
    3,
    '/xtab/script-storage/item',
    'session',
    { component: 'c1', key: 'a', value: { b: 1 } },
    undefined,
    { timeout: 120000 },
  )
})
it('GM_fetch 只走自有代理并保留受限请求头', async () => {
  vi.mocked(readStore).mockResolvedValue({ token: 'session', profile: { userId: '1' } })
  vi.mocked(api).mockResolvedValue({ status: 200, ok: true, headers: {}, encoding: 'text', body: 'ok' })
  await widgetService({
    type: 'widgetService',
    key: 'user:1',
    service: 'fetch',
    params: { url: 'https://example.com/a', method: 'post', headers: { Accept: 'application/json' }, body: '{}' },
  })
  expect(api).toHaveBeenCalledWith(
    '/xtab/script-fetch',
    'session',
    { url: 'https://example.com/a', method: 'POST', headers: { accept: 'application/json' }, body: '{}' },
    undefined,
    { timeout: 30000 },
  )
})
it('拒绝 http、认证请求头、GET 正文与超长请求头', async () => {
  vi.mocked(readStore).mockResolvedValue({ token: 'session', profile: { userId: '1' } })
  for (const params of [
    { url: 'http://example.com' },
    { url: 'https://u:p@example.com' },
    { url: 'https://example.com', headers: { Authorization: 'x' } },
    { url: 'https://example.com', method: 'GET', body: 'x' },
    { url: 'https://example.com', headers: { Accept: 'x'.repeat(501) } },
  ])
    await expect(widgetService({ type: 'widgetService', key: 'user:1', service: 'fetch', params })).rejects.toThrow()
  expect(api).not.toHaveBeenCalled()
})
