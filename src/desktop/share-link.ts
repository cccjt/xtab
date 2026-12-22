import { shareablePluginId } from '../../native/script-share.js'

/** 桌面脚本实例可直接分享的公开组件标识：仅已关联组件商城的组件，本机草稿与分享导入副本需另行解析。 */
export function entrySharePluginId(config: Record<string, unknown> | null | undefined): string {
  if (!config || typeof config !== 'object') return ''
  if (config.scriptShared === true || config.localDraft === true) return ''
  return shareablePluginId(config.pluginId)
}

/** 解析桌面组件对应的可分享商城标识；本机草稿先读草稿库，再确认公开详情已发布。 */
export async function resolveEntrySharePluginId(
  entry: { config?: Record<string, unknown> | null } | null | undefined,
  deps: {
    readDraft?: (id: string) => Promise<{ pluginId?: unknown } | null>
    verifyPublished?: (pluginId: string) => Promise<boolean>
  } = {},
): Promise<string> {
  const config = entry?.config
  const direct = entrySharePluginId(config)
  if (direct) return direct
  const draftId = typeof config?.scriptUid === 'string' ? config.scriptUid.trim() : ''
  if (!draftId || !deps.readDraft) return ''
  let draft: { pluginId?: unknown } | null = null
  try {
    draft = await deps.readDraft(draftId)
  } catch {
    return ''
  }
  const candidate = shareablePluginId(draft?.pluginId)
  if (!candidate) return ''
  if (!deps.verifyPublished) return candidate
  try {
    return (await deps.verifyPublished(candidate)) ? candidate : ''
  } catch {
    return ''
  }
}
