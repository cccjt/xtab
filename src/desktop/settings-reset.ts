import type { Desktop, Json } from '../native-model'
import { setActiveGroup } from './model'
import { removeStore } from '../storage'
import { clearCardSnapshots } from '../../native/card-snapshot.js'
import { clearIconPreviews } from './icon-preview'
import { wallpaperStartup } from './wallpaper-startup'

/** 明确确认后才加载默认值；失败不改现有对象，成功仅重置用户选择的分区。 */
export async function resetSettingsSnapshot(
  desktop: Desktop,
  kind: 'base' | 'icon',
  defaults?: Desktop,
  service?: (name: string, params: Record<string, unknown>) => Promise<unknown>,
): Promise<Desktop> {
  const value = defaults || ((await service?.('defaults', {})) as Desktop | undefined)
  if (!value?.baseConfig || !Array.isArray(value.navConfig)) throw Error('默认桌面暂时无法加载，请稍后重试')
  const snapshot = JSON.parse(JSON.stringify(desktop)) as Desktop
  const initial = JSON.parse(JSON.stringify(value)) as Desktop
  if (kind === 'base') snapshot.baseConfig = initial.baseConfig
  else {
    snapshot.navConfig = initial.navConfig
    setActiveGroup(snapshot, String((initial.navConfig[0] as Record<string, Json>)?.id || 'home'))
  }
  return snapshot
}

/**
 * 重置设置只清本机桌面缓存，保留会话、默认配置缓存与已安装组件；
 * 由宿主在清完后刷新页面，启动流程会用缓存的默认桌面重建当前桌面。
 */
export async function clearDesktopCache(userId?: string, remove: (key: string) => Promise<void> = removeStore): Promise<void> {
  const keys = ['guest']
  if (userId) keys.push(`user:${userId}`, `browserRecovery:${userId}`)
  await Promise.all(keys.map((key) => remove(key)))
  clearCardSnapshots()
  clearIconPreviews()
  wallpaperStartup()?.clear()
  try {
    localStorage.removeItem('sidebarColor')
  } catch {
    /* 隐私模式下存储不可写，忽略即可，不影响桌面缓存清理。 */
  }
}

/**
 * 两种重置的统一入口：基础重置交给宿主清缓存并刷新，不再写回默认快照；
 * 图标重置仍沿用按需加载默认值、只替换导航分区的原有语义。
 */
export async function requestDesktopReset(
  kind: 'base' | 'icon',
  desktop: Desktop,
  defaults: Desktop | undefined,
  service?: (name: string, params: Record<string, unknown>) => Promise<unknown>,
): Promise<Desktop | undefined> {
  if (kind === 'base') {
    if (!service) throw Error('当前环境不支持清空本机缓存，请重新加载页面后重试')
    await service('resetCache', {})
    return undefined
  }
  return await resetSettingsSnapshot(desktop, 'icon', defaults, service)
}
