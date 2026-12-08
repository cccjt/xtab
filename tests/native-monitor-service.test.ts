import { afterEach, expect, it, vi } from 'vitest'
import { api } from '../src/auth'
import { readStore } from '../src/storage'
import { isNativeMonitorPath, nativeMonitorService } from '../src/native-monitor-service'
vi.mock('../src/auth', () => ({ api: vi.fn() }))
vi.mock('../src/storage', () => ({ readStore: vi.fn() }))
afterEach(() => vi.resetAllMocks())
const session = { token: 'private-token', profile: { userId: '1' } }
it('监控状态使用应用登录，拒绝任意路由及参考站会话写入', async () => {
  vi.mocked(readStore).mockResolvedValue(null)
  expect(await nativeMonitorService('/api/monitor/status', 'guest')).toEqual({
    enabled: true,
    authenticated: false,
    grafanaAvailable: false,
  })
  await expect(nativeMonitorService('/api/monitor/summary', 'guest')).rejects.toThrow('登录')
  for (const path of [
    '/api/monitor/session',
    'https://evil.example/api/monitor/status',
    '/api/monitor/summary?target=secret',
    '/api/monitor/status?url=https://evil.example',
    '/api/monitor/summary?target=node-8',
  ])
    expect(isNativeMonitorPath(path)).toBe(false)
  expect(api).not.toHaveBeenCalled()
})
it('参考摘要 DTO 只来自自有只读接口，缺少指标不伪造且节点可切换', async () => {
  vi.mocked(readStore).mockResolvedValue(session)
  vi.mocked(api).mockResolvedValue([
    {
      name: '甲',
      online: true,
      lastCpu: 10,
      lastMem: 200,
      lastDisk: -2,
      lastReportAt: '2026-12-05 02:00:00',
      host: 'private-host',
      password: 'private-password',
    },
    { name: '乙', online: false, lastCpu: NaN },
  ])
  const result: any = await nativeMonitorService('/api/monitor/summary', 'user:1')
  expect(api).toHaveBeenCalledWith('/app/server/nodes', 'private-token')
  expect(result).toMatchObject({
    status: 'partial',
    target: { id: 'node-0', name: '甲', online: true },
    cpu: { usage: 10, cores: null },
    memory: { usage: 100, usedBytes: null },
    disk: { usage: 0 },
    updatedAt: '2026-12-04T18:00:00.000Z',
    history: [],
    grafanaUrl: null,
  })
  expect(JSON.stringify(result)).not.toMatch(/private-host|private-password|private-token/)
  const second: any = await nativeMonitorService('/api/monitor/summary?target=node-1', 'user:1')
  expect(second).toMatchObject({ status: 'stale', target: { name: '乙' }, cpu: { usage: null } })
})
it('请求前后核对账号归属，旧结果不返回新会话', async () => {
  vi.mocked(readStore).mockResolvedValue(session)
  await expect(nativeMonitorService('/api/monitor/status', 'user:2')).rejects.toThrow('账号已切换')
  expect(api).not.toHaveBeenCalled()
  vi.mocked(readStore)
    .mockResolvedValueOnce(session)
    .mockResolvedValueOnce({ token: 'other', profile: { userId: '2' } })
  vi.mocked(api).mockResolvedValue([])
  await expect(nativeMonitorService('/api/monitor/summary', 'user:1')).rejects.toThrow('账号已切换')
})
it('无节点返回有效 unavailable 摘要，未知选择及无效响应明确拒绝', async () => {
  vi.mocked(readStore).mockResolvedValue(session)
  vi.mocked(api).mockResolvedValue([])
  expect(await nativeMonitorService('/api/monitor/summary', 'user:1')).toMatchObject({
    status: 'unavailable',
    target: { id: 'no-target', online: false },
    targets: [{ id: 'no-target' }],
  })
  await expect(nativeMonitorService('/api/monitor/summary?target=node-0', 'user:1')).rejects.toThrow('节点已更新')
  vi.mocked(api).mockResolvedValue({ token: 'bad' })
  await expect(nativeMonitorService('/api/monitor/summary', 'user:1')).rejects.toThrow('格式')
})
