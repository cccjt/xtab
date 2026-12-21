import { comparePluginVersions, sourceScriptVersion } from './cloud-plugin-updates'
import { readScriptDraft } from './script-draft-store'
import { OFFICIAL_WIDGETS } from './desktop/official-widgets'

export interface InstalledComponent {
  id: string
  name: string
  version: string
  source: string
  enabled: boolean
  packaged: boolean
  local: boolean
  openSource: boolean
  instanceIds: string[]
}

/**
 * 遍历当前配置中的真实实例；隐藏分组和文件夹同样需要准备，恢复快照不执行。
 * 云端组件只返回配置元数据，源码由运行包按需下载；本机组件与官方内置组件从草稿库/内置源码补齐。
 */
export async function collectInstalledComponents(
  snapshot: unknown,
  failed: (id: string, name: string, message: string) => void = () => {},
): Promise<InstalledComponent[]> {
  if (!snapshot || typeof snapshot !== 'object' || !Array.isArray((snapshot as any).navConfig)) throw Error('桌面配置尚未就绪')
  const raw: Array<{ item: any; config: any; id: string; local: boolean; name: string }> = []
  const visit = (items: any[]) => {
    for (const item of items) {
      if (!item || typeof item !== 'object') continue
      if (Array.isArray(item.children)) visit(item.children)
      if (item.component !== 'xtabScript' || !item.config) continue
      const config = item.config
      const local =
        config.localDraft === true || config.scriptShared === true || !config.pluginId || String(config.pluginId).startsWith('local-')
      const id = String((local ? config.scriptUid : config.pluginId) || config.pluginId || item.id || '')
      const name = String(item.name || '未命名组件')
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) {
        failed(id, name, '组件身份无效，请检查组件来源')
        continue
      }
      raw.push({ item, config, id, local, name })
    }
  }
  visit((snapshot as any).navConfig)

  const drafts = new Map<string, Promise<{ source: string; version: string } | null>>()
  const localSource = (id: string, config: any): Promise<{ source: string; version: string } | null> => {
    const cached = drafts.get(id)
    if (cached) return cached
    const task = (async () => {
      const official = OFFICIAL_WIDGETS.find((widget) => widget.scriptUid === config.scriptUid)
      if (official) return { source: official.source, version: official.version }
      try {
        const draft = await readScriptDraft(id)
        if (!draft?.source) return null
        return { source: draft.source, version: draft.version || sourceScriptVersion(draft.source) }
      } catch {
        return null
      }
    })()
    drafts.set(id, task)
    return task
  }

  const found = new Map<string, InstalledComponent>()
  for (const entry of raw) {
    const { config, id, local, name } = entry
    let source = ''
    let version = ''
    if (local) {
      const resolved = await localSource(id, config)
      if (!resolved?.source) {
        failed(id, name, '本地组件草稿缺失，请重新保存组件')
        continue
      }
      source = resolved.source
      version = resolved.version || String(config.pluginVersion || '')
    } else version = String(config.pluginVersion || '')
    const next: InstalledComponent = {
      id,
      name,
      version,
      source,
      enabled: config.scriptEnabled !== false,
      packaged: config.pluginPackage === true,
      local,
      openSource: config.pluginOpenSource !== false,
      instanceIds: [String(entry.item.id || '')],
    }
    const previous = found.get(id)
    if (!previous) found.set(id, next)
    else {
      // 相同身份只准备一次，任一实例启用即可运行；旧实例不能回滚新版源码。
      const newer = comparePluginVersions(next.version, previous.version) > 0 || (!previous.source && !!next.source)
      found.set(id, {
        ...(newer ? next : previous),
        // 本地源码优先保留非空值；云端组件始终由运行包解析。
        source: previous.source || next.source,
        enabled: previous.enabled || next.enabled,
        packaged: previous.packaged || next.packaged,
        instanceIds: [...new Set([...previous.instanceIds, ...next.instanceIds])].sort(),
      })
    }
  }
  return [...found.values()].sort((a, b) => a.id.localeCompare(b.id))
}
