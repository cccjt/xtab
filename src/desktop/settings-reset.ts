import type { Desktop, Json } from '../native-model'
import { setActiveGroup } from './model'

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
