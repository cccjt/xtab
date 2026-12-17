import type { Desktop, Json } from './native-model'
import { applyPluginRuntime } from './desktop/plugin-runtime'

export interface CloudPluginInfo {
  privateDraft?: boolean
  id: string
  version: string
  liveVersion?: string
  source?: string
  hasPackage?: boolean
  openSource?: boolean
  packageSha256?: string
}

export interface InstalledCloudPlugin {
  id: string
  version: string
  openSource: boolean
  count: number
}

export interface CloudPluginUpdateDeps {
  lookup: (id: string) => Promise<CloudPluginInfo | null>
  runtime: (id: string, version: string, openSource: boolean) => Promise<{ source: string; version?: string }>
}

const VERSION = /^\d{1,3}(?:\.\d{1,3}){0,2}$/

/** 比较三段版本号；非法版本号视为缺少，不做升级判断。 */
export function comparePluginVersions(left: string, right: string): number {
  const parse = (value: string) => {
    if (!VERSION.test(value)) return null
    return value.split('.').map(Number).concat([0, 0, 0]).slice(0, 3)
  }
  const a = parse(left),
    b = parse(right)
  if (!a || !b) return 0
  for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return a[index] < b[index] ? -1 : 1
  return 0
}

/** 优先取脚本头部版本，避免实例元数据被旧值写住时误判。 */
export function sourceScriptVersion(source: unknown): string {
  if (typeof source !== 'string') return ''
  const match = /^\/\/[ \t]*@version[ \t]+(\S+)/m.exec(source)
  return match && VERSION.test(match[1]) ? match[1] : ''
}

/** 汇总桌面中已安装的云端脚本组件；本机草稿与官方内置无 pluginId 的脚本不参与。 */
export function collectCloudPlugins(desktop: Desktop): InstalledCloudPlugin[] {
  const plugins = new Map<string, InstalledCloudPlugin>()
  const visit = (items: Json[] | undefined): void => {
    for (const raw of items || []) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
      const item = raw as Record<string, Json>
      if (item.type === 'folder') {
        visit(item.children as Json[] | undefined)
        continue
      }
      if (item.component !== 'xtabScript') continue
      const config =
        item.config && typeof item.config === 'object' && !Array.isArray(item.config) ? (item.config as Record<string, Json>) : null
      if (!config || config.localDraft === true) continue
      const id = typeof config.pluginId === 'string' ? config.pluginId.trim() : ''
      if (!id || id.startsWith('local-')) continue
      const metaVersion = typeof config.pluginVersion === 'string' && VERSION.test(config.pluginVersion) ? config.pluginVersion : ''
      const scriptVersion = sourceScriptVersion(config.sourceScript)
      const version =
        metaVersion && scriptVersion
          ? comparePluginVersions(scriptVersion, metaVersion) > 0
            ? scriptVersion
            : metaVersion
          : metaVersion || scriptVersion
      const openSource = config.pluginOpenSource !== false
      const existing = plugins.get(id)
      if (existing) {
        existing.count++
        existing.openSource = existing.openSource || openSource
        if (version && (!existing.version || comparePluginVersions(version, existing.version) > 0)) existing.version = version
      } else plugins.set(id, { id, version, openSource, count: 1 })
    }
  }
  for (const group of Array.isArray(desktop.navConfig) ? desktop.navConfig : []) {
    if (!group || typeof group !== 'object' || Array.isArray(group)) continue
    visit(group.children as Json[] | undefined)
  }
  return [...plugins.values()]
}

/**
 * 检查已安装云端脚本的新版本并更新全部实例。
 * 只升级到更高的已发布版本；离线、详情失败或缺少源码时保留原实例。
 */
export async function refreshCloudPlugins(desktop: Desktop, deps: CloudPluginUpdateDeps): Promise<{ desktop: Desktop; updated: string[] }> {
  const next = structuredClone(desktop)
  const updated: string[] = []
  for (const installed of collectCloudPlugins(next)) {
    let info: CloudPluginInfo | null = null
    try {
      info = await deps.lookup(installed.id)
    } catch {
      info = null
    }
    // 作者详情用于管理草稿，不能把尚未发布的源码当成正式更新。
    if (!info || info.privateDraft) continue
    const latest = info.liveVersion && VERSION.test(info.liveVersion) ? info.liveVersion : info.version
    if (!latest || !VERSION.test(latest)) continue
    if (!installed.version || comparePluginVersions(latest, installed.version) <= 0) continue
    let source = typeof info.source === 'string' && info.source ? info.source : undefined
    let version = latest
    if (info.hasPackage === true || !source) {
      try {
        const runtime = await deps.runtime(installed.id, latest, info.openSource !== false)
        if (runtime?.source) source = runtime.source
        if (runtime?.version && VERSION.test(runtime.version)) version = runtime.version
      } catch {
        if (!source) continue
      }
    }
    if (!source) continue
    const changed = applyPluginRuntime(next, {
      pluginId: installed.id,
      source,
      version,
      openSource: info.openSource !== false,
      ...(info.hasPackage === true ? { pluginPackage: true } : {}),
    })
    if (changed) updated.push(installed.id)
  }
  return { desktop: next, updated }
}
