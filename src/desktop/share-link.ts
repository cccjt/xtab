import { shareablePluginId } from '../../native/script-share.js'

/** 桌面组件可分享的公开组件标识：仅已发布到商城的组件，本机草稿与分享导入副本不显示分享入口。 */
export function entrySharePluginId(config: Record<string, unknown> | null | undefined): string {
  if (!config || typeof config !== 'object') return ''
  if (config.scriptShared === true || config.localDraft === true) return ''
  return shareablePluginId(config.pluginId)
}
