import { shareablePluginId } from '../../native/script-share.js'

/** 桌面组件可分享的公开组件标识：已通过审核的云端组件（含待上架仅分享状态），本机草稿与分享导入副本不显示分享入口。 */
export function entrySharePluginId(config: Record<string, unknown> | null | undefined): string {
  if (!config || typeof config !== 'object') return ''
  if (config.scriptShared === true || config.localDraft === true) return ''
  return shareablePluginId(config.pluginId)
}
