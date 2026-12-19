import { isNativeMonitorPath, nativeMonitorService } from './native-monitor-service'
import { nativeWidgetService } from './native-widget-service'
import { pluginService } from './plugin-service'
import { pagePluginService } from './page-plugins/service'
import { wallpaperService } from './wallpaper-service'
import { scriptStorageService } from './script-storage'
import { scriptScheduleStore } from './script-schedule-store'
import { getConfigLocation } from './config-location'

// 脚本网络由页面直连；这里保留原生业务服务、统一脚本存储与插件商城代理。
const services = new Set(['native', 'wallpaper', 'scriptStorage', 'scriptSchedule', 'plugin', 'pagePlugin', 'location'])
export interface WidgetRequest {
  type: 'widgetService'
  key: string
  service: string
  params?: Record<string, unknown>
}

/** 固定内部服务名单；脚本无法借此请求任意后端路径。 */
export async function widgetService(message: WidgetRequest): Promise<unknown> {
  if (!message || !services.has(message.service)) throw Error('不支持此组件服务')
  if (message.service === 'location') return getConfigLocation()
  if (message.service === 'scriptStorage') return scriptStorageService(message)
  if (message.service === 'scriptSchedule') return scriptScheduleStore(message.params || {})
  if (message.service === 'plugin') return pluginService(message)
  // 商城弹窗通过同一入口管理网页插件，不经过标签页上下文。
  if (message.service === 'pagePlugin')
    return pagePluginService({ type: 'pagePlugin', action: String(message.params?.action || ''), params: message.params }, {})
  if (message.service === 'wallpaper') return wallpaperService(message.params)
  if (isNativeMonitorPath(message.params?.path)) return nativeMonitorService(message.params?.path, message.key)
  return nativeWidgetService(message.params?.path)
}
