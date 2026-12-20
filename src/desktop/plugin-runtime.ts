import type { Desktop, Json } from '../native-model'

export interface PluginRuntimePatch {
  pluginId: string
  /** 本机草稿提交为账号组件后，把旧 pluginId 的实例一并迁移。 */
  fromPluginId?: string
  source?: string
  version?: string
  openSource?: boolean
  pluginPackage?: boolean
}

/** 递归更新桌面中同一云端组件的全部实例，保留各自存储、尺寸与启停状态。 */
function patchItems(items: Json[] | undefined, patch: PluginRuntimePatch): boolean {
  let changed = false
  for (const raw of items || []) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const item = raw as Record<string, Json>
    if (item.type === 'folder') {
      if (patchItems(item.children as Json[] | undefined, patch)) changed = true
      continue
    }
    if (item.component !== 'xtabScript') continue
    const config =
      item.config && typeof item.config === 'object' && !Array.isArray(item.config)
        ? (item.config as Record<string, Json>)
        : null
    if (!config) continue
    // 原作者的本机编辑/送审预览不能被同作品普通实例的公开更新覆盖。
    if (config.localDraft === true) continue
    const id = typeof config.pluginId === 'string' ? config.pluginId : ''
    if (id !== patch.pluginId && (!patch.fromPluginId || id !== patch.fromPluginId)) continue
    if (config.pluginId !== patch.pluginId) {
      config.pluginId = patch.pluginId
      changed = true
    }
    if (typeof patch.version === 'string' && patch.version && config.pluginVersion !== patch.version) {
      config.pluginVersion = patch.version
      changed = true
    }
    if (typeof patch.source === 'string' && config.sourceScript !== patch.source) {
      config.sourceScript = patch.source
      changed = true
    }
    if (typeof patch.openSource === 'boolean' && config.pluginOpenSource !== patch.openSource) {
      config.pluginOpenSource = patch.openSource
      changed = true
    }
    if (typeof patch.pluginPackage === 'boolean' && config.pluginPackage !== patch.pluginPackage) {
      config.pluginPackage = patch.pluginPackage
      changed = true
    }
  }
  return changed
}

/** 在完整桌面快照上应用云端组件运行包更新，返回是否有变化。 */
export function applyPluginRuntime(desktop: Desktop, patch: PluginRuntimePatch): boolean {
  let changed = false
  for (const group of Array.isArray(desktop.navConfig) ? desktop.navConfig : []) {
    if (!group || typeof group !== 'object' || Array.isArray(group)) continue
    if (patchItems(group.children as Json[] | undefined, patch)) changed = true
  }
  return changed
}
