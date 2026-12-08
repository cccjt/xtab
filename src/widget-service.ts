import { api, type Session } from './auth'
import { readStore } from './storage'
import { isNativeMonitorPath, nativeMonitorService } from './native-monitor-service'
import { nativeWidgetService } from './native-widget-service'
import { wallpaperService } from './wallpaper-service'

const services = new Set(['weather', 'hot', 'sports', 'monitor', 'stocks', 'rates', 'scenery', 'painting', 'native', 'wallpaper'])
export interface WidgetRequest {
  type: 'widgetService'
  key: string
  service: string
  params?: Record<string, unknown>
}
const unavailable = (message: string) => ({ status: 'unavailable', message })
/** 只开放已核实的只读业务，不接受地址、令牌或任意接口路径。 */
export async function widgetService(message: WidgetRequest): Promise<unknown> {
  if (!message || !services.has(message.service)) throw Error('不支持此组件服务')
  if (JSON.stringify(message.params ?? {}).length > 2048) throw Error('组件参数过长')
  if (message.service === 'wallpaper') return wallpaperService(message.params)
  if (message.service === 'native') {
    if (isNativeMonitorPath(message.params?.path)) return nativeMonitorService(message.params?.path, message.key)
    return nativeWidgetService(message.params?.path)
  }
  if (message.service !== 'monitor') return unavailable('此数据服务尚未接入 ycwlsoft-java')
  const session = await readStore<Session | null>('session')
  if (!session) return unavailable('登录账号后查看服务器监控')
  if (message.key !== 'user:' + session.profile.userId) throw Error('账号已切换，请重新打开组件')
  const rows = await api<unknown>('/app/server/nodes', session.token)
  const current = await readStore<Session | null>('session')
  if (current?.token !== session.token) throw Error('账号已切换，已丢弃旧监控结果')
  if (!Array.isArray(rows)) throw Error('监控服务返回格式无效')
  const percent = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : null)
  // 不传主机地址、密钥等运维字段，脚本只获得画卡片需要的摘要。
  return {
    status: 'ok',
    data: {
      items: rows.slice(0, 50).map((row, index) => ({
        id: String(index),
        name: String(row?.name ?? '服务器').slice(0, 80),
        status: row?.online === true ? 'online' : 'offline',
        cpu: percent(row?.lastCpu),
        memory: percent(row?.lastMem),
        disk: percent(row?.lastDisk),
        updatedAt: String(row?.lastReportAt ?? '').slice(0, 40),
      })),
    },
  }
}
