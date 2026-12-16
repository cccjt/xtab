import type { Desktop } from './native-model'
import { applyPluginRuntime } from './desktop/plugin-runtime'
import { collectCloudPlugins } from './cloud-plugin-updates'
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
 * 按 init 清单比对当前桌面已安装的云端组件。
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
    let cached: CachedComponentRuntime | null = null
    try {
      cached = await deps.cached(installed.id)
    } catch {
      cached = null
    }
    const sameDigest = !!entry.sha256 && cached?.digest === entry.sha256
    const sameVersion = !entry.version || cached?.version === entry.version
    if (cached && (entry.sha256 ? sameDigest : sameVersion)) {
      // 包内容已一致但版本元数据落后时只补版本，不重复下载同一份资源。
      if (entry.sha256 && entry.version && cached.version !== entry.version) {
        if (
          applyPluginRuntime(next, {
            pluginId: installed.id,
            version: entry.version,
            source: cached.source,
            openSource: entry.openSource,
            pluginPackage: true,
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
          pluginPackage: true,
        })
      )
        updated.push(installed.id)
    } catch {
      /* 离线、摘要不一致或组件不可用时保留本地版本，下次打开页面再重试。 */
    }
  }
  return { desktop: next, updated }
}
