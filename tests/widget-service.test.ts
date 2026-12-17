import { afterEach, expect, it, vi } from 'vitest'
import { widgetService } from '../src/widget-service'
import { scriptStorageService } from '../src/script-storage'
import { nativeWidgetService } from '../src/native-widget-service'
import { nativeMonitorService } from '../src/native-monitor-service'
import { wallpaperService } from '../src/wallpaper-service'
import { getConfigLocation } from '../src/config-location'
vi.mock('../src/config-location', () => ({ getConfigLocation: vi.fn() }))
vi.mock('../src/script-storage', () => ({ scriptStorageService: vi.fn() }))
vi.mock('../src/native-widget-service', () => ({ nativeWidgetService: vi.fn() }))
vi.mock('../src/native-monitor-service', () => ({
  nativeMonitorService: vi.fn(),
  isNativeMonitorPath: (path: unknown) => path === '/monitor',
}))
vi.mock('../src/wallpaper-service', () => ({ wallpaperService: vi.fn() }))
afterEach(() => vi.resetAllMocks())

it('只读定位入口复用本地统一配置，不转发原生网络路径或任意 IP', async () => {
  const location = { status: 'unavailable' as const, source: 'ip' as const, city: null }
  vi.mocked(getConfigLocation).mockResolvedValue(location)
  expect(await widgetService({ type: 'widgetService', key: 'guest', service: 'location', params: { ip: '1.2.3.4' } })).toEqual(location)
  expect(getConfigLocation).toHaveBeenCalledWith()
  expect(nativeWidgetService).not.toHaveBeenCalled()
})

it('旧代理接口和未知服务均拒绝，不再通过服务端请求脚本网络', async () => {
  for (const service of ['fetch', 'cloud', 'scriptFetch', 'weather', 'https://evil.example'])
    await expect(widgetService({ type: 'widgetService', key: 'guest', service })).rejects.toThrow('不支持此组件服务')
})
it('统一脚本存储完整转发宿主确定的组件信息', async () => {
  const message = {
    type: 'widgetService' as const,
    key: 'guest',
    service: 'scriptStorage',
    params: { component: 'c1', kind: 'cloud', action: 'keys' },
  }
  vi.mocked(scriptStorageService).mockResolvedValue(['city'])
  expect(await widgetService(message)).toEqual(['city'])
  expect(scriptStorageService).toHaveBeenCalledWith(message)
})
it('保留壁纸和原生组件路由以及监控账号归属', async () => {
  await widgetService({ type: 'widgetService', key: 'guest', service: 'wallpaper', params: { action: 'list' } })
  expect(wallpaperService).toHaveBeenCalledWith({ action: 'list' })
  await widgetService({ type: 'widgetService', key: 'guest', service: 'native', params: { path: '/weather' } })
  expect(nativeWidgetService).toHaveBeenCalledWith('/weather')
  await widgetService({ type: 'widgetService', key: 'user:1', service: 'native', params: { path: '/monitor' } })
  expect(nativeMonitorService).toHaveBeenCalledWith('/monitor', 'user:1')
})
