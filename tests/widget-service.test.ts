import { afterEach, expect, it, vi } from 'vitest'
import { widgetService } from '../src/widget-service'
import { api } from '../src/auth'
import { readStore } from '../src/storage'
vi.mock('../src/auth', () => ({ api: vi.fn() }))
vi.mock('../src/storage', () => ({ readStore: vi.fn() }))
afterEach(() => vi.resetAllMocks())
it('未接入服务不发网络请求且拒绝任意地址', async () => {
  expect(await widgetService({ type: 'widgetService', key: 'guest', service: 'weather' })).toMatchObject({ status: 'unavailable' })
  await expect(widgetService({ type: 'widgetService', key: 'guest', service: 'https://evil.example' })).rejects.toThrow()
  expect(api).not.toHaveBeenCalled()
})
it('监控只调用已存在的自有只读接口并过滤敏感字段', async () => {
  vi.mocked(readStore).mockResolvedValue({ token: 'session', profile: { userId: '1' } })
  vi.mocked(api).mockResolvedValue([
    { name: '节点', online: true, lastCpu: 10, lastMem: 200, lastDisk: -3, host: 'private', password: 'secret' },
  ])
  const result = await widgetService({ type: 'widgetService', key: 'user:1', service: 'monitor' })
  expect(api).toHaveBeenCalledWith('/app/server/nodes', 'session')
  expect(result).toMatchObject({ status: 'ok', data: { items: [{ name: '节点', cpu: 10, memory: 100, disk: 0 }] } })
  expect(JSON.stringify(result)).not.toMatch(/private|secret|session/)
})
it('切换账号前后都拒绝旧页面读取监控', async () => {
  vi.mocked(readStore).mockResolvedValue({ token: 'session', profile: { userId: '1' } })
  await expect(widgetService({ type: 'widgetService', key: 'user:2', service: 'monitor' })).rejects.toThrow('账号已切换')
  expect(api).not.toHaveBeenCalled()
  vi.mocked(readStore)
    .mockResolvedValueOnce({ token: 'session', profile: { userId: '1' } })
    .mockResolvedValueOnce(null)
  vi.mocked(api).mockResolvedValue([])
  await expect(widgetService({ type: 'widgetService', key: 'user:1', service: 'monitor' })).rejects.toThrow('账号已切换')
})
