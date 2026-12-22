import type { Desktop, Json } from '../native-model'

/**
 * 桌面布局锁定：开关保存在桌面快照的 baseConfig.icon.lockLayout，
 * 锁定期间禁止手工拖动图标、调整尺寸与把图标合并成文件夹。
 */
export function isLayoutLocked(desktop: Desktop): boolean {
  const icon = desktop?.baseConfig?.icon as Record<string, Json> | undefined
  return icon?.lockLayout === true
}

/** 写入布局锁定开关；只改动 lockLayout，不影响其他图标配置。 */
export function setLayoutLocked(desktop: Desktop, locked: boolean): void {
  const icon = (desktop.baseConfig.icon ||= {}) as Record<string, Json>
  icon.lockLayout = locked
}
