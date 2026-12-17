import type { Desktop, Json } from './native-model'
import { applyPluginRuntime } from './desktop/plugin-runtime'
import { collectCloudPlugins, comparePluginVersions } from './cloud-plugin-updates'
import type { ComponentManifestEntry } from './media-manifest'
import { retiredOfficialCloudPluginKind } from './desktop/official-cloud-plugin-ids'

export interface CachedComponentRuntime {
  version: string
  digest: string
  source: string
}
export interface ComponentSyncDeps {
  cached: (id: string) => Promise<CachedComponentRuntime | null>
  download: (id: string, version: string, openSource: boolean, sha256: string) => Promise<CachedComponentRuntime>
  deleted?: (id: string) => Promise<boolean>
}
export interface ComponentSyncResult {
  desktop: Desktop
  updated: string[]
  removed: string[]
}

/** 删除确认只移除正式云卡片，递归覆盖隐藏组和文件夹，保留本机草稿及其他条目。 */
function removeDeletedCards(desktop: Desktop, id: string): void {
  const filter = (items: Json[]): Json[] =>
    items.filter((raw) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return true
      const config = raw.config
      if (
        raw.component === 'xtabScript' &&
        config &&
        typeof config === 'object' &&
        !Array.isArray(config) &&
        config.pluginId === id &&
        config.localDraft !== true
      )
        return false
      if (Array.isArray(raw.children)) raw.children = filter(raw.children)
      return true
    })
  for (const group of desktop.navConfig) if (Array.isArray(group.children)) group.children = filter(group.children)
}

/**
 * 按公开版本列表比对当前桌面已安装的云端组件。
 * 版本或包摘要不一致才下载；清单缺失需额外确认删除，绝不按网络失败移除卡片。
 */
export async function syncComponentsFromInit(
  desktop: Desktop,
  entries: ComponentManifestEntry[],
  deps: ComponentSyncDeps,
): Promise<ComponentSyncResult> {
  const next = structuredClone(desktop)
  const manifest = new Map(entries.map((entry) => [entry.id, entry]))
  const updated: string[] = []
  const removed: string[] = []
  for (const installed of collectCloudPlugins(next)) {
    const entry = manifest.get(installed.id)
    if (!entry) {
      // 已知退役编号仍等待迁移至新官方组件，迁移失败不丢失原实例配置。
      if (deps.deleted && !retiredOfficialCloudPluginKind(installed.id)) {
        try {
          if (await deps.deleted(installed.id)) {
            removeDeletedCards(next, installed.id)
            removed.push(installed.id)
          }
        } catch {
          /* 无法确认删除时保留本机卡片。 */
        }
      }
      continue
    }
    // 清单不降级本机版本；无额外资源的同版源码已经是完整缓存。
    if (entry.version && installed.version && comparePluginVersions(entry.version, installed.version) < 0) continue
    if (!entry.hasPackage && !entry.sha256 && installed.version && installed.version === entry.version) continue
    let cached: CachedComponentRuntime | null = null
    try {
      cached = await deps.cached(installed.id)
    } catch {
      cached = null
    }
    const sameDigest = !!entry.sha256 && cached?.digest === entry.sha256
    const sameVersion = !entry.version || cached?.version === entry.version
    if (cached && (entry.sha256 ? sameDigest : sameVersion)) {
      // 其它页面已缓存新版时直接应用，不能因为缓存已最新而遗漏旧实例。
      if (entry.sha256 || (entry.version && installed.version !== entry.version)) {
        if (
          applyPluginRuntime(next, {
            pluginId: installed.id,
            version: entry.version,
            source: cached.source,
            openSource: entry.openSource,
            pluginPackage: entry.hasPackage,
          })
        )
          updated.push(installed.id)
      }
      continue
    }
    try {
      const runtime = await deps.download(installed.id, entry.version, entry.openSource, entry.sha256)
      if (!runtime.source) continue
      if (
        applyPluginRuntime(next, {
          pluginId: installed.id,
          version: runtime.version || entry.version,
          source: runtime.source,
          openSource: entry.openSource,
          pluginPackage: entry.hasPackage,
        })
      )
        updated.push(installed.id)
    } catch {
      /* 离线、摘要不一致或组件不可用时保留本地版本，下次打开页面再重试。 */
    }
  }
  return { desktop: next, updated, removed }
}
