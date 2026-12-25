import { dispatch } from './coordinator'
import { pluginService } from './plugin-service'
import { readStore, writeStore, withStoreLock } from './storage'
import type { AiCommandDeps, AiDesktopPort, AiPluginPort } from './ai-commands'
import type { AiDesktopSnapshot } from './ai-desktop'
import type { AiBrowserInfo } from './ai-protocol'
import { collectIntroductionFiles, introductionPackageEntries, fetchAuthorIntroductionPackage } from './plugin-introduction-assets'
import { fetchPluginRuntime } from './plugin-package-service'
import { readPluginPackageRecord, savePluginPackage } from '../native/plugin-package-store.js'
import { sha256Hex } from '../native/plugin-package.js'
import { buildPluginPackageZip } from './desktop/plugin-package-export'
import { listScriptDrafts } from './script-draft-store'
import { listScriptResources } from './script-resource-store'

/** 桌面端口走宿主统一队列，保存仍由 coordinator 做版本校验和云同步调度。 */
const desktopPort: AiDesktopPort = {
  async load() {
    const state = await dispatch({ type: 'load', localOnly: true })
    return {
      key: state.key,
      version: state.document.version,
      snapshot: state.document.snapshot as AiDesktopSnapshot,
    }
  },
  async save(snapshot, key, version) {
    await dispatch({ type: 'save', key, version, desktop: snapshot })
  },
}

const pluginPort: AiPluginPort = {
  call: (params) => pluginService({ params }),
  async latestDraft(plugin) {
    const linked = new Set([plugin.id, plugin.pluginId].filter(Boolean))
    const draft = (await listScriptDrafts(true)).find((item) => linked.has(item.id) || linked.has(item.pluginId))
    if (!draft || (plugin.local && (Date.parse(plugin.updatedAt) || 0) >= draft.updatedAt)) return plugin
    return {
      ...plugin,
      name: draft.name,
      description: draft.description,
      introduction: draft.introduction ?? plugin.introduction,
      category: draft.category,
      size: draft.size,
      sizes: draft.sizes,
      source: draft.source,
      version: draft.version,
      openSource: draft.openSource,
      updatedAt: new Date(draft.updatedAt).toISOString(),
      resourceOwner: draft.id,
      resourceNeedsPackage: draft.hasPackage === true || plugin.hasPackage === true,
      hasPackage: draft.hasPackage === true || plugin.hasPackage === true || (await listScriptResources(draft.id)).length > 0,
    }
  },
  async prepareResources(original, owned) {
    const cloudId = original.local ? original.pluginId : original.id
    const needsPackage = !original.resourceOwner || original.resourceNeedsPackage
    return collectIntroductionFiles(
      original.resourceOwner || original.id,
      original.introduction,
      needsPackage
        ? {
            sha256: original.resourceOwner ? undefined : original.packageSha256,
            download: async () => {
              if (owned && cloudId) return fetchAuthorIntroductionPackage(cloudId)
              if (!original.local) await fetchPluginRuntime(original.id, original.version, true)
              const record = await readPluginPackageRecord(original.id)
              if (!record?.blob) throw Error('组件资源包尚未下载，无法完整复制')
              return record.blob.arrayBuffer()
            },
          }
        : undefined,
    )
  },
  /** 公开资源复制到副本自己的包键；原包和原实例的业务数据不参与修改。 */
  async copyResources(original, copy, owned, preparedFiles) {
    const files = preparedFiles || (await pluginPort.prepareResources!(original, owned))
    const buffer = buildPluginPackageZip([
      { path: 'main.js', content: copy.source },
      ...introductionPackageEntries(original.introduction),
      ...[...files].map(([path, content]) => ({ path, content })),
    ])
    const digest = await sha256Hex(buffer)
    await savePluginPackage(copy.id, buffer, { version: copy.version, entry: 'main.js', openSource: copy.openSource !== false, digest })
    await withStoreLock(async () => {
      const drafts = await readStore<any[]>('pluginDrafts')
      if (!Array.isArray(drafts) || !drafts.some((item) => item.id === copy.id)) throw Error('副本草稿已变化，请重试')
      const metadata = { hasPackage: true, packageSha256: digest, packageSize: buffer.byteLength, introduction: original.introduction }
      await writeStore(
        'pluginDrafts',
        drafts.map((item) => (item.id === copy.id ? { ...item, ...metadata } : item)),
      )
      Object.assign(copy, metadata)
    })
  },
  /** 送审包含最新源码与本机完整资源，不能只上传源码丢掉副本的 assets。 */
  async submissionPackage(plugin, source) {
    const files = await collectIntroductionFiles(plugin.id, plugin.introduction, {
      download: async () => {
        if (plugin.local) throw Error('本机组件资源包缺失，已保留草稿，请先恢复资源')
        return fetchAuthorIntroductionPackage(plugin.id)
      },
    })
    const buffer = buildPluginPackageZip([
      { path: 'main.js', content: source },
      ...introductionPackageEntries(plugin.introduction),
      ...[...files].map(([path, content]) => ({ path, content })),
    ])
    return new Blob([buffer], { type: 'application/zip' })
  },
  async copyPackage(fromId, toId) {
    if (!fromId || !toId || fromId === toId) return
    const record = await readPluginPackageRecord(fromId)
    if (!record?.blob) throw Error('工作副本资源包缺失，无法同步到桌面实例')
    const buffer = await record.blob.arrayBuffer()
    const digest = record.digest || (await sha256Hex(buffer))
    await savePluginPackage(toId, buffer, {
      version: record.version || '',
      entry: record.entry || 'main.js',
      openSource: record.openSource !== false,
      digest,
    })
  },
  /** 只允许删除本机草稿；已发布插件的服务端记录不会在这里被删除。 */
  async deleteLocalDraft(id) {
    return withStoreLock(async () => {
      const list = await readStore<unknown>('pluginDrafts')
      if (!Array.isArray(list)) return false
      const next = list.filter((item) => !(item && typeof item === 'object' && (item as { id?: string }).id === id))
      if (next.length === list.length) return false
      await writeStore('pluginDrafts', next)
      return true
    })
  },
}

export function createDefaultDeps(options: {
  mode: 'extension' | 'web'
  browser: AiBrowserInfo
  screenshot?: AiCommandDeps['screenshot']
  browserTools?: AiCommandDeps['browserTools']
  widgetRuntime?: AiCommandDeps['widgetRuntime']
}): AiCommandDeps {
  return {
    mode: options.mode,
    browser: options.browser,
    desktop: desktopPort,
    plugin: pluginPort,
    screenshot: options.screenshot,
    browserTools: options.browserTools,
    widgetRuntime: options.widgetRuntime,
  }
}
