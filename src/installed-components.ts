import { comparePluginVersions, sourceScriptVersion } from './cloud-plugin-updates'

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

/** 只遍历当前配置中的真实实例；隐藏分组和文件夹同样需要准备，恢复快照不执行。 */
export function collectInstalledComponents(
  snapshot: unknown,
  failed: (id: string, name: string, message: string) => void = () => {},
): InstalledComponent[] {
  if (!snapshot || typeof snapshot !== 'object' || !Array.isArray((snapshot as any).navConfig)) throw Error('桌面配置尚未就绪')
  const found = new Map<string, InstalledComponent>()
  const visit = (items: any[]) => {
    for (const item of items) {
      if (!item || typeof item !== 'object') continue
      if (Array.isArray(item.children)) visit(item.children)
      if (item.component !== 'xtabScript' || !item.config) continue
      const config = item.config
      const local =
        config.localDraft === true || config.scriptShared === true || !config.pluginId || String(config.pluginId).startsWith('local-')
      const id = String((local ? config.scriptUid : config.pluginId) || config.pluginId || item.id || '')
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) {
        failed(id, String(item.name || '未命名组件'), '组件身份无效，请检查组件来源')
        continue
      }
      const source = typeof config.sourceScript === 'string' ? config.sourceScript : ''
      const version = sourceScriptVersion(source) || String(config.pluginVersion || '')
      const next: InstalledComponent = {
        id,
        name: String(item.name || '未命名组件'),
        version,
        source,
        enabled: config.scriptEnabled !== false,
        packaged: config.pluginPackage === true,
        local,
        openSource: config.pluginOpenSource !== false,
        instanceIds: [String(item.id || '')],
      }
      const previous = found.get(id)
      if (!previous) found.set(id, next)
      else {
        // 相同身份只准备一次，任一实例启用即可运行；旧实例不能回滚新版源码。
        const newer = comparePluginVersions(next.version, previous.version) > 0 || (!previous.source && !!next.source)
        found.set(id, {
          ...(newer ? next : previous),
          enabled: previous.enabled || next.enabled,
          packaged: previous.packaged || next.packaged,
          instanceIds: [...new Set([...previous.instanceIds, ...next.instanceIds])].sort(),
        })
      }
    }
  }
  visit((snapshot as any).navConfig)
  return [...found.values()].sort((a, b) => a.id.localeCompare(b.id))
}
