import type { Desktop } from './native-model'
import { applyPluginRuntime } from './desktop/plugin-runtime'
import { collectCloudPlugins, comparePluginVersions } from './cloud-plugin-updates'
import type { ComponentManifestEntry } from './media-manifest'

export interface CachedComponentRuntime {
  version: string
  digest: string
  source: string
}
export interface ComponentSyncDeps {
  cached: (id: string) => Promise<CachedComponentRuntime | null>
  download: (id: string, version: string, openSource: boolean, sha256: string) => Promise<CachedComponentRuntime>
}
export interface ComponentSyncResult {
  desktop: Desktop
  updated: string[]
}

/**
 * 按公开版本列表比对当前桌面已安装的云端组件。
 * 版本或包摘要不一致才下载并更新全部实例；清单里没有的组件保持本机版本。
 */
export async function syncComponentsFromInit(
  desktop: Desktop,
  entries: ComponentManifestEntry[],
  deps: ComponentSyncDeps,
): Promise<ComponentSyncResult> {
  const next = structuredClone(desktop)
  const manifest = new Map(entries.map((entry) => [entry.id, entry]))
  const updated: string[] = []
  for (const installed of collectCloudPlugins(next)) {
    const entry = manifest.get(installed.id)
    if (!entry) continue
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
  return { desktop: next, updated }
}
