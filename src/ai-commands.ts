import { scriptCopyName } from './script-copy-name'
import { componentIdentity } from './component-identity'
import type { AiBrowserInfo } from './ai-protocol'
import { scriptHeaderFields, updateScriptHeader } from '../native/script-model.js'
import { WIDGET_RUNTIME_COMMANDS, validateWidgetRuntimeCommand, type WidgetRuntimePort } from './widget-runtime-protocol'
import { AI_BROWSER_COMMANDS, type AiBrowserTools } from './ai-browser'
import { listScriptDrafts, readScriptDraft, saveScriptDraft } from './script-draft-store'
import { uploadDesktopIcon } from './icon-service'
import { COMPONENT_PACKAGE_MAX_BYTES, assertComponentPackageSize } from './component-package-limit'
import type { AiDesktopItem, AiDesktopSnapshot } from './ai-desktop'
import {
  cloneDesktop,
  createScriptItem,
  createUrlItem,
  describeItem,
  findItem,
  insertItem,
  listDesktop,
  normalizeCategory,
  readScriptMeta,
  removeItem,
  scriptItemSize,
  updateItem,
  updatePluginItems,
  cleanText,
  cleanRaw,
} from './ai-desktop'

/** 命令层只依赖这组端口，后台、网页版和测试可以复用同一套实现。 */
export interface AiDesktopPort {
  load(): Promise<{ key: string; version: number; snapshot: AiDesktopSnapshot }>
  save(snapshot: AiDesktopSnapshot, key: string, version: number): Promise<void>
}
export interface AiPluginPort {
  call(params: Record<string, unknown>): Promise<any>
  /** 编辑器和 AI 共享最新工作内容，保留原作品身份与资源来源。 */
  latestDraft?(plugin: any): Promise<any>
  prepareResources?(original: any, owned: boolean): Promise<Map<string, Uint8Array>>
  /** 独立复制组件包，副本只继承源码资源，不继承实例业务数据或原作品身份。 */
  copyResources?(original: any, copy: any, owned: boolean, files?: Map<string, Uint8Array>): Promise<void>
  submissionPackage?(plugin: any, source: string): Promise<Blob>
  deleteLocalDraft?(id: string): Promise<boolean>
  /** 把工作副本资源包同步到沿用旧 scriptUid 的桌面实例包键，保留实例存储身份。 */
  copyPackage?(fromId: string, toId: string): Promise<void>
}
export interface AiCommandDeps {
  mode: 'extension' | 'web'
  browser: AiBrowserInfo
  desktop: AiDesktopPort
  plugin: AiPluginPort
  screenshot?: (params: { itemId?: string; groupId?: string }) => Promise<unknown>
  uploadIcon?: (source: string) => Promise<string>
  browserTools?: AiBrowserTools
  widgetRuntime?: WidgetRuntimePort
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const versionConflict = (error: unknown) => /另一标签页更新|已在另一标签页|请刷新后重试/.test(String((error as Error)?.message || error))

/** 读取最新版本后应用一次变更；跨标签页保存冲突时重新读取，避免覆盖用户编辑。 */
async function mutate<T>(
  deps: AiCommandDeps,
  change: (snapshot: AiDesktopSnapshot) => T,
): Promise<{ result: T; snapshot: AiDesktopSnapshot }> {
  let last: unknown
  for (let attempt = 0; attempt < 4; attempt++) {
    const current = await deps.desktop.load()
    const snapshot = cloneDesktop(current.snapshot)
    const result = change(snapshot)
    try {
      await deps.desktop.save(snapshot, current.key, current.version)
      return { result, snapshot }
    } catch (error) {
      last = error
      if (!versionConflict(error) || attempt === 3) throw error
      await sleep(80 + attempt * 80)
    }
  }
  throw last
}

function pluginOf(value: any): any {
  return value?.plugin || value
}

/** 先准备完整资源再保存；下载失败不能留下缺包且被后续编辑优先使用的草稿。 */
async function saveWorkingDraft(deps: AiCommandDeps, known: any, payload: Record<string, unknown>, copied = false): Promise<any> {
  const needsResources = known?.hasPackage && (!known.local || known.resourceOwner)
  if (needsResources && (!deps.plugin.prepareResources || !deps.plugin.copyResources)) throw Error('当前环境不支持完整复制组件资源包')
  const files = needsResources ? await deps.plugin.prepareResources!(known, !copied) : undefined
  const sourceText = typeof payload.source === 'string' ? payload.source : ''
  if (sourceText) {
    let resourceBytes = 0
    if (files) for (const bytes of files.values()) resourceBytes += bytes.length
    assertComponentPackageSize(sourceText, resourceBytes)
  }
  const saved = pluginOf(await deps.plugin.call({ action: 'save', ...payload }))
  if (needsResources) await deps.plugin.copyResources!(known, saved, !copied, files)
  return saved
}

function walkScripts(snapshot: AiDesktopSnapshot): Array<Record<string, unknown>> {
  const rows: Array<Record<string, unknown>> = []
  const visit = (group: any, groupIndex: number, parent: AiDesktopItem[], path: string) => {
    for (let index = 0; index < parent.length; index++) {
      const item = parent[index]
      if (!item || typeof item !== 'object') continue
      if (Array.isArray(item.children)) visit(group, groupIndex, item.children, path + ' / ' + String(item.name || ''))
      if (item.type !== 'component' || item.component !== 'xtabScript') continue
      const config = item.config || {}
      rows.push({
        itemId: String(item.id || ''),
        name: String(item.name || ''),
        groupId: String(group.id || ''),
        groupName: String(group.name || ''),
        groupIndex,
        index,
        path: path || String(group.name || ''),
        size: String(item.size || ''),
        pluginId: config.pluginId ? String(config.pluginId) : '',
        pluginVersion: config.pluginVersion ? String(config.pluginVersion) : '',
        description: item.description ? String(item.description) : '',
      })
    }
  }
  ;(snapshot.navConfig || []).forEach((group: any, index: number) => visit(group, index, group.children || [], ''))
  return rows
}

function placementOf(params: Record<string, unknown>) {
  return { groupId: params.groupId, groupName: params.groupName, index: params.index, beforeId: params.beforeId }
}

function requireString(value: unknown, field: string, max: number): string {
  const text = typeof value === 'string' ? value : ''
  if (!text.trim()) throw Error('缺少 ' + field)
  if (text.length > max) throw Error(field + ' 超过长度限制')
  return text
}

function requireConfirm(params: Record<string, unknown>) {
  // AI 必须先在对话中征得用户同意；这里只做协议层硬性拦截。
  if (params.confirm !== true) throw Error('需要用户确认：请先在对话中征得同意，再传 confirm:true')
}

/** AI 图标只保存远程地址：data URL 先上传到图标服务，避免内联图片写入桌面配置。 */
async function resolveIconSource(deps: AiCommandDeps, value: unknown): Promise<string | undefined> {
  const text = cleanRaw(value, 1_200_000)
  if (!text) return undefined
  if (/^https?:\/\//i.test(text)) return text
  if (!/^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(text))
    throw Error('图标只支持 http(s) 地址或 PNG/JPEG/WebP/GIF 的 data URL')
  return (deps.uploadIcon || uploadDesktopIcon)(text)
}

/** 读取组件当前源码：本机草稿库优先，其次从插件服务读取本机草稿或公开源码。 */
async function readItemSource(deps: AiCommandDeps, item: AiDesktopItem): Promise<string> {
  const config = item?.config && typeof item.config === 'object' ? item.config : {}
  const uid = typeof config.scriptUid === 'string' ? config.scriptUid : ''
  if (uid) {
    const draft = await readScriptDraft(uid).catch(() => null)
    if (draft?.source) return draft.source
  }
  const pluginId = typeof config.pluginId === 'string' ? config.pluginId : ''
  if (pluginId) {
    try {
      const detail = pluginOf(await deps.plugin.call({ action: 'detail', id: pluginId }))
      if (typeof detail?.source === 'string' && detail.source) return detail.source
    } catch {
      /* 源码不可用时由调用方提示缺失 */
    }
  }
  return ''
}

/**
 * 本机插件草稿（local-*）对应的脚本草稿键：已有脚本草稿沿用其 id，
 * 没有时直接用插件标识，避免同一组件在草稿库生成第二个键。
 */
async function localDraftUid(plugin: any): Promise<string | undefined> {
  if (plugin?.local !== true || !plugin.id) return undefined
  const drafts = await listScriptDrafts().catch(() => [])
  const existing = drafts.find((draft) => draft.pluginId === plugin.id)
  return existing?.id || plugin.id
}

/** 本机/草稿组件源码写入本地草稿库；云组件源码不进入配置。 */
async function persistAiDraft(
  item: AiDesktopItem,
  source: string,
  meta: ReturnType<typeof readScriptMeta> | null,
  plugin: any = null,
  submitted = false,
): Promise<void> {
  const config = item?.config && typeof item.config === 'object' ? item.config : {}
  const pluginId = typeof config.pluginId === 'string' ? config.pluginId : ''
  const local = config.localDraft === true || config.scriptShared === true || !pluginId || pluginId.startsWith('local-')
  if (!local || !config.scriptUid || !source) return
  await saveScriptDraft({
    id: String(config.scriptUid),
    name: meta?.name || String(item.name || '未命名组件'),
    description: meta?.description || String(item.description || ''),
    category: normalizeCategory(meta?.category),
    size: meta?.size || String(item.size || '1x2'),
    sizes: Array.isArray(meta?.sizes) ? meta.sizes : [],
    source,
    version: String(plugin?.version || meta?.version || '1.0.0'),
    openSource: plugin?.openSource !== false && config.pluginOpenSource !== false,
    pluginId,
    // 送审成功后的草稿备份不算草稿；再次编辑保存（submitted=false）恢复草稿状态。
    submitted: submitted === true,
    ...(config.aiManaged === true ? { aiManaged: true } : {}),
  })
}

function scriptPluginPayload(meta: ReturnType<typeof readScriptMeta>, source: string) {
  return {
    name: meta.name,
    description: meta.description,
    category: normalizeCategory(meta.category),
    size: meta.size,
    source,
    // AI 桥接写入的草稿由 AI 自行保留源码，编辑器保存时不再要求本机备份目录。
    aiManaged: true,
  }
}

/** 所有 AI 命令的唯一入口；返回 JSON 可序列化结果。 */
export async function handleAiCommand(deps: AiCommandDeps, method: string, params: Record<string, unknown> = {}): Promise<any> {
  if ((WIDGET_RUNTIME_COMMANDS as readonly string[]).includes(method)) {
    validateWidgetRuntimeCommand(method, params, deps.mode)
    if (!deps.widgetRuntime) throw Error('组件运行接口不可用，请更新 xTab 并打开桌面页面')
    return deps.widgetRuntime(method, params)
  }
  // 能力发现同时列出语义化组件命令；网页版也可控制自身页面的组件。
  if (method === 'browser.capabilities') {
    const capabilities = deps.browserTools
      ? await deps.browserTools.execute(method, params)
      : { mode: deps.mode, debugger: false, methods: [], events: [], commands: [] }
    return {
      ...capabilities,
      commands: [...new Set([...(capabilities.commands || []), ...(deps.widgetRuntime ? WIDGET_RUNTIME_COMMANDS : [])])],
    }
  }
  if ((AI_BROWSER_COMMANDS as readonly string[]).includes(method)) {
    if (!deps.browserTools) {
      if (method === 'browser.capabilities') return { mode: deps.mode, debugger: false, methods: [], events: [], commands: [] }
      throw Error('浏览器开发工具需要使用 xTab 扩展，网页版不支持')
    }
    return deps.browserTools.execute(method, params)
  }
  if (method === 'status') {
    const current = await deps.desktop.load()
    const groups = current.snapshot.navConfig || []
    const count = groups.reduce((total: number, group: any) => total + (Array.isArray(group.children) ? group.children.length : 0), 0)
    return { mode: deps.mode, browser: deps.browser, desktop: { groups: groups.length, items: count }, protocol: 'xtab-ai/1' }
  }

  if (method === 'desktop.list') {
    return listDesktop((await deps.desktop.load()).snapshot)
  }

  if (method === 'desktop.groups') {
    const current = await deps.desktop.load()
    return {
      groups: (current.snapshot.navConfig || []).map((group: any, index: number) => ({
        id: String(group.id || ''),
        name: String(group.name || ''),
        index,
        count: Array.isArray(group.children) ? group.children.length : 0,
      })),
    }
  }

  if (method === 'widget.list') {
    let plugins: any[] = []
    try {
      const mine = await deps.plugin.call({ action: 'mine' })
      plugins = Array.isArray(mine?.list) ? mine.list : []
    } catch {
      /* 未登录或离线时仍返回桌面脚本摘要。 */
    }
    const identity = componentIdentity(plugins)
    return {
      plugins: plugins.slice(0, 100).map((item: any) => ({
        id: String(item.id || ''),
        // 列表保留可更新的本机标识与云端关联，AI 不必把工作稿误判为另一组件。
        pluginId: String(item.pluginId || ''),
        componentId: identity(String(item.id || '')),
        workingCopyId: String(plugins.find((entry) => entry.local && identity(entry.id) === identity(item.id))?.id || ''),
        ...(typeof item.submitted === 'boolean' ? { submitted: item.submitted } : {}),
        name: String(item.name || ''),
        description: String(item.description || ''),
        category: String(item.category || ''),
        size: String(item.size || ''),
        version: String(item.version || ''),
        status: item.status,
        published: !!item.published,
        local: !!item.local,
        updatedAt: String(item.updatedAt || ''),
      })),
      desktop: walkScripts((await deps.desktop.load()).snapshot),
    }
  }

  if (method === 'widget.get') {
    const itemId = cleanText(params.itemId, 80)
    const pluginId = cleanText(params.pluginId, 40)
    if (!itemId && !pluginId) throw Error('需要 itemId 或 pluginId')
    let item: any = null
    let source = ''
    if (itemId) {
      const current = await deps.desktop.load()
      const found = findItem(current.snapshot, itemId)
      if (!found) throw Error('没有找到该桌面组件')
      item = describeItem(found.item, found.index)
      source = await readItemSource(deps, found.item)
    }
    let plugin: any = null
    if (pluginId) {
      // 作者再次读取自己的云作品时返回当前本机工作副本，便于连续修改。
      const mine = pluginId.startsWith('local-') ? null : await deps.plugin.call({ action: 'mine' })
      const working = mine?.list?.find((entry: any) => entry.local === true && entry.pluginId === pluginId)
      const detail = await deps.plugin.call({ action: 'detail', id: working?.id || pluginId })
      plugin = pluginOf(detail)
      if ((plugin?.local || mine?.list?.some((entry: any) => entry.id === pluginId)) && deps.plugin.latestDraft)
        plugin = await deps.plugin.latestDraft(plugin)
      if (!source || working || plugin?.resourceOwner) source = String(plugin?.source || source)
    }
    return { item, plugin, source }
  }

  if (method === 'widget.create') {
    // 已有目标必须走更新，避免忽略调用方传来的身份后悄悄新建组件。
    if (params.pluginId || params.itemId || params.id) throw Error('修改已有组件请使用 widget.update，不能通过 widget.create 新建')
    const source = requireString(params.source, 'source', COMPONENT_PACKAGE_MAX_BYTES)
    const meta = readScriptMeta(source, {
      name: params.name,
      description: params.description,
      category: params.category,
      size: params.size,
    })
    // 默认闭源：仅当用户明确要求开源（openSource:true）时才开放源码。
    const openSource = params.openSource === true
    const saved = await deps.plugin.call({ action: 'save', ...scriptPluginPayload(meta, source), openSource })
    const plugin = pluginOf(saved)
    if (!plugin?.id) throw Error('插件保存失败：没有返回插件标识')
    if (params.addToDesktop === false) return { plugin, item: null }
    const item = createScriptItem({
      name: meta.name,
      description: meta.description,
      size: scriptItemSize(meta.size),
      pluginId: plugin.id,
      pluginVersion: plugin.version,
      // 本机草稿的脚本草稿键与插件标识一致，不再生成第二个草稿键。
      scriptUid: cleanText(params.scriptUid, 64) || (await localDraftUid(plugin)),
      aiManaged: true,
      localDraft: plugin.local === true,
      pluginOpenSource: plugin.openSource === true,
    })
    await persistAiDraft(item, source, meta, plugin)
    const mutation = await mutate(deps, (snapshot) => insertItem(snapshot, placementOf(params), item))
    return {
      plugin,
      item: describeItem(item, mutation.result.index),
      group: { id: mutation.result.group.id, name: mutation.result.group.name },
      desktop: listDesktop(mutation.snapshot),
    }
  }

  if (method === 'widget.update') {
    const itemId = cleanText(params.itemId, 80)
    const pluginId = cleanText(params.pluginId, 40)
    if (!itemId && !pluginId) throw Error('需要 itemId 或 pluginId')
    const current = await deps.desktop.load()
    const found = itemId ? findItem(current.snapshot, itemId) : undefined
    if (itemId && !found) throw Error('没有找到要修改的桌面组件')
    let source = typeof params.source === 'string' ? params.source : ''
    if (!source && found) source = await readItemSource(deps, found.item)
    const effectivePluginId = pluginId || (found?.item.config?.pluginId ? String(found.item.config.pluginId) : '')
    const nameOverride = cleanText(params.name, 60)
    const descriptionOverride = cleanText(params.description, 500)
    let meta: ReturnType<typeof readScriptMeta> | null = null
    let plugin: any = null
    let nextSize = ''
    let copied = false
    if (effectivePluginId) {
      let localWorkingCopy: any
      // 身份不明时停止，不能把网络失败当作作者授权；他人开源作品必须独立复制。
      if (!effectivePluginId.startsWith('local-')) {
        const mine = await deps.plugin.call({ action: 'mine' })
        if (!Array.isArray(mine?.list)) throw Error('无法确认组件归属，请重试')
        localWorkingCopy = mine.list.find((item: any) => item.local === true && item.pluginId === effectivePluginId)
        const owned = mine.list.some((item: any) => String(item.id) === effectivePluginId) || !!localWorkingCopy
        copied = !owned
      }
      const detail = await deps.plugin.call({ action: 'detail', id: localWorkingCopy?.id || effectivePluginId })
      let known = pluginOf(detail)
      if (!copied && deps.plugin.latestDraft) known = await deps.plugin.latestDraft(known)
      if (copied && known?.openSource === false) throw Error('闭源组件不能复制或修改源码')
      if (known?.hasPackage && !known.local && !deps.plugin.copyResources) throw Error('当前环境不支持完整复制组件资源包')
      // 没有显式源码时沿用最新作者工作副本，而非旧桌面或公开版本。
      if (typeof params.source !== 'string') source = String(known?.source || source)
      if (!source) source = String(known?.source || '')
      if (!source) throw Error('没有找到可修改的源码')
      if (copied) source = updateScriptHeader(source, { name: scriptCopyName(nameOverride || String(known?.name || '组件')) })
      meta = readScriptMeta(source, {
        name: copied ? undefined : nameOverride || known?.name,
        description: descriptionOverride || known?.description,
        category: params.category || known?.category,
        // 未显式传入 size 时以源码头部 @size 为准，避免历史记录中的旧尺寸覆盖新版源码尺寸。
        size: params.size || (scriptHeaderFields(source)?.size ? undefined : known?.size),
      })
      // 复制新建默认闭源；原地更新沿用原有开源状态，仅显式 openSource 可改变。
      const openSource = params.openSource === true || (!copied && known?.openSource !== false)
      plugin = await saveWorkingDraft(
        deps,
        known,
        {
          ...(copied ? {} : { id: known?.id }),
          version: known?.version,
          ...scriptPluginPayload(meta, source),
          openSource,
          ...(known?.introduction !== undefined ? { introduction: known.introduction } : {}),
        },
        copied,
      )
      // 更新源码不覆盖用户为各实例设置的宽高；只有明确传入尺寸才同步改动。
      nextSize = params.size ? scriptItemSize(meta.size) : ''
    } else {
      if (!source) throw Error('本机脚本需要提供 source')
      meta = readScriptMeta(source, {
        name: nameOverride || found?.item.name,
        description: descriptionOverride || found?.item.description,
        category: params.category,
        size: params.size,
      })
      nextSize = params.size ? scriptItemSize(meta.size) : ''
    }
    let updatedItems = 0
    let copiedItem: any = null
    const updatedTargets: AiDesktopItem[] = []
    const copiedTargets: AiDesktopItem[] = []
    if (params.syncDesktop !== false) {
      const mutation = await mutate(deps, (snapshot) => {
        if (copied) {
          // 新实例使用独立存储身份，绝不覆盖原实例或复制其授权/业务数据。
          const item = createScriptItem({
            name: meta!.name,
            description: meta!.description,
            size: nextSize || found?.item.size || scriptItemSize(meta!.size),
            pluginId: plugin.id,
            pluginVersion: plugin.version,
            scriptUid: plugin.local === true ? plugin.id : undefined,
            aiManaged: true,
            localDraft: true,
            pluginOpenSource: plugin.openSource === true,
          })
          const placed = insertItem(snapshot, { ...placementOf(params), ...(found ? { groupId: found.group.id } : {}) }, item)
          copiedItem = describeItem(item, placed.index)
          copiedTargets.push(item)
          return 1
        }
        if (itemId) {
          const updated = updateItem(snapshot, itemId, {
            name: meta!.name,
            description: meta!.description,
            size: nextSize || undefined,
            pluginId: plugin?.id,
            pluginVersion: plugin?.version,
            aiManaged: true,
            localDraft: plugin?.local === true ? true : undefined,
            ...(params.openSource === undefined ? {} : { pluginOpenSource: params.openSource === true }),
          })
          updatedTargets.push(updated.item)
          return 1
        }
        // 云作品另存本机草稿时同时匹配原 ID，不能只找到新草稿已绑定的实例。
        const updated = updatePluginItems(
          snapshot,
          plugin?.id || effectivePluginId,
          {
            name: meta!.name,
            description: meta!.description,
            size: nextSize || undefined,
            pluginVersion: plugin?.version,
            aiManaged: true,
            localDraft: plugin?.local === true ? true : undefined,
            ...(params.openSource === undefined ? {} : { pluginOpenSource: params.openSource === true }),
          },
          plugin?.pluginId || effectivePluginId,
        )
        updatedTargets.push(...updated.items)
        return updated.items.length
      })
      updatedItems = mutation.result
    }
    for (const target of [...updatedTargets, ...copiedTargets]) await persistAiDraft(target, source, meta, plugin)
    if (!copied && plugin?.local === true && plugin.hasPackage && deps.plugin.copyPackage) {
      // 已打包的云实例保留原 scriptUid 作为包键与存储身份，需要把工作副本资源包同步过去。
      const keys = new Set<string>()
      for (const target of updatedTargets) {
        const config = target.config || {}
        if (config.pluginPackage !== false && typeof config.scriptUid === 'string' && config.scriptUid && config.scriptUid !== plugin.id)
          keys.add(config.scriptUid)
      }
      for (const key of keys) await deps.plugin.copyPackage(plugin.id, key)
    }
    return { plugin, source, updatedItems, ...(copied ? { copied: true, item: copiedItem, originalPluginId: effectivePluginId } : {}) }
  }

  if (method === 'widget.publish') {
    requireConfirm(params)
    const pluginId = requireString(params.pluginId || params.id, 'pluginId', 40)
    const mine = pluginId.startsWith('local-') ? null : await deps.plugin.call({ action: 'mine' })
    if (mine && !mine.list?.some((entry: any) => entry.id === pluginId || (entry.local && entry.pluginId === pluginId)))
      throw Error('不能提交他人的作品，请先修改并创建自己的副本')
    const working = mine?.list?.find((entry: any) => entry.local === true && entry.pluginId === pluginId)
    const detail = await deps.plugin.call({ action: 'detail', id: working?.id || pluginId })
    let known = pluginOf(detail)
    if (deps.plugin.latestDraft) known = await deps.plugin.latestDraft(known)
    const source = typeof params.source === 'string' ? params.source : String(known?.source || '')
    if (!source) throw Error('没有找到可提交的源码')
    const meta = readScriptMeta(source, {
      name: params.name || known?.name,
      description: params.description || known?.description,
      category: params.category || known?.category,
      size: params.size || (scriptHeaderFields(source)?.size ? undefined : known?.size),
    })
    // 提交的实际源码先落本机，继续编辑和离线重试均使用同一工作副本；开源状态沿用当前组件，仅显式要求可改变。
    const openSource = params.openSource === true || known?.openSource !== false
    known = await saveWorkingDraft(deps, known, {
      id: known?.id,
      version: known?.version,
      ...scriptPluginPayload(meta, source),
      openSource,
      ...(known?.introduction !== undefined ? { introduction: known.introduction } : {}),
    })
    const beforeSubmit = (await deps.desktop.load()).snapshot
    const originals = new Map(
      walkScripts(beforeSubmit).map((row) => [String(row.itemId), findItem(beforeSubmit, String(row.itemId))!.item]),
    )
    const saved = await deps.plugin.call({
      action: 'publish',
      id: known?.id,
      expectedDraft: { source: known.source, updatedAt: known.updatedAt },
      version: known?.version,
      ...scriptPluginPayload(meta, source),
      openSource,
      ...(known?.introduction !== undefined ? { introduction: known.introduction } : {}),
      ...(known?.hasPackage
        ? {
            packageFile: await (deps.plugin.submissionPackage
              ? deps.plugin.submissionPackage(known, source)
              : Promise.reject(Error('当前环境不支持完整提交组件资源包'))),
          }
        : {}),
    })
    const published = pluginOf(saved)
    if (published?.local) throw Error('未登录或网络不可用：已保存为本机草稿，但未提交审核')
    const ids = new Set([pluginId, known.id, published?.id, saved?.previousLocalId].filter(Boolean))
    const publishedTargets: AiDesktopItem[] = []
    const mutation = await mutate(deps, (snapshot) => {
      let count = 0
      for (const row of walkScripts(snapshot)) {
        if (!ids.has(row.pluginId)) continue
        const item = findItem(snapshot, String(row.itemId))!.item
        const original = originals.get(String(row.itemId))
        // 新实例、在途改动和调整过的布局均保留，迟到回执不能回写旧内容。
        if (!original || JSON.stringify(item) !== JSON.stringify(original)) continue
        const updated = updateItem(snapshot, String(row.itemId), {
          name: meta.name,
          description: meta.description,
          size: params.size ? scriptItemSize(meta.size) : undefined,
          pluginId: known.id,
          pluginVersion: String(published?.version || ''),
          localDraft: true,
          pluginOpenSource: published?.openSource !== false,
        })
        publishedTargets.push(updated.item)
        count++
      }
      return count
    })
    for (const target of publishedTargets) await persistAiDraft(target, source, meta, { ...known, ...published }, true)
    return { plugin: published, workingCopyId: known.id, migratedItems: mutation.result }
  }

  if (method === 'widget.delete') {
    requireConfirm(params)
    const itemId = cleanText(params.itemId, 80)
    const pluginId = cleanText(params.pluginId, 40)
    if (!itemId && !pluginId) throw Error('需要 itemId 或 pluginId')
    let removedItems = 0
    if (itemId || pluginId) {
      const mutation = await mutate(deps, (snapshot) => {
        if (itemId) {
          removeItem(snapshot, itemId)
          return 1
        }
        const targets: string[] = []
        const visit = (list: AiDesktopItem[]) => {
          for (const item of list) {
            if (!item || typeof item !== 'object') continue
            if (Array.isArray(item.children)) visit(item.children)
            if (item.type === 'component' && item.component === 'xtabScript' && String(item.config?.pluginId || '') === pluginId)
              targets.push(String(item.id))
          }
        }
        for (const group of snapshot.navConfig || []) visit(group.children || [])
        for (const id of targets) removeItem(snapshot, id)
        return targets.length
      })
      removedItems = mutation.result
    }
    let draftDeleted = false
    if (params.deleteDraft === true && pluginId && pluginId.startsWith('local-') && deps.plugin.deleteLocalDraft)
      draftDeleted = await deps.plugin.deleteLocalDraft(pluginId)
    return {
      removedItems,
      draftDeleted,
      note: pluginId && !pluginId.startsWith('local-') ? '已发布插件不能删除服务端记录，本次只移除桌面实例' : '',
    }
  }

  if (method === 'desktop.add') {
    const pluginId = cleanText(params.pluginId, 40)
    let source = typeof params.source === 'string' ? params.source : ''
    let plugin: any = null
    if (pluginId) {
      const detail = await deps.plugin.call({ action: 'detail', id: pluginId })
      plugin = pluginOf(detail)
      // 带修改源码添加现有作品也必须走归属检查和本机草稿流程，不能绕过 widget.update。
      if (source && source !== plugin?.source) {
        const saved = await handleAiCommand(deps, 'widget.update', { ...params, pluginId, source, syncDesktop: false })
        return handleAiCommand(deps, 'desktop.add', { ...params, pluginId: saved.plugin.id, source: undefined })
      }
      if (!source) source = String(plugin?.source || '')
    }
    source = requireString(source, 'source 或 pluginId', COMPONENT_PACKAGE_MAX_BYTES)
    assertComponentPackageSize(source)
    const meta = readScriptMeta(source, {
      name: params.name || plugin?.name,
      description: params.description || plugin?.description,
      category: params.category || plugin?.category,
      size: params.size || plugin?.size,
    })
    const item = createScriptItem({
      name: meta.name,
      description: meta.description,
      size: scriptItemSize(meta.size),
      pluginId: plugin?.id || pluginId || undefined,
      pluginVersion: plugin?.version,
      // 本机草稿插件已有脚本草稿时沿用同一草稿键，继续修改同一草稿。
      scriptUid: await localDraftUid(plugin),
      // 已有插件只是添加到桌面；直接带源码新建的本机卡片属于 AI 创建。
      aiManaged: !pluginId,
      localDraft: plugin?.local === true,
    })
    await persistAiDraft(item, source, meta, plugin)
    const mutation = await mutate(deps, (snapshot) => insertItem(snapshot, placementOf(params), item))
    if (plugin?.id && !String(plugin.id).startsWith('local-'))
      void deps.plugin.call({ action: 'install', id: plugin.id }).catch(() => undefined)
    return {
      plugin,
      item: describeItem(item, mutation.result.index),
      group: { id: mutation.result.group.id, name: mutation.result.group.name },
      desktop: listDesktop(mutation.snapshot),
    }
  }

  if (method === 'desktop.remove') {
    requireConfirm(params)
    const itemId = requireString(params.itemId || params.id, 'itemId', 80)
    const mutation = await mutate(deps, (snapshot) => removeItem(snapshot, itemId))
    return { removed: describeItem(mutation.result.removed, 0), group: { id: mutation.result.group.id, name: mutation.result.group.name } }
  }

  if (method === 'url.create') {
    const item = createUrlItem({
      url: requireString(params.url, 'url', 2048),
      name: requireString(params.name, 'name', 40),
      size: params.size as string | undefined,
      iconText: params.iconText as string | undefined,
      iconSrc: await resolveIconSource(deps, params.iconSrc),
      backgroundColor: params.backgroundColor as string | undefined,
    })
    const mutation = await mutate(deps, (snapshot) => insertItem(snapshot, placementOf(params), item))
    return {
      item: describeItem(item, mutation.result.index),
      group: { id: mutation.result.group.id, name: mutation.result.group.name },
      desktop: listDesktop(mutation.snapshot),
    }
  }

  if (method === 'screenshot') {
    if (!deps.screenshot) throw Error('网页版暂不支持组件截图，请在扩展中使用')
    return deps.screenshot({ itemId: cleanText(params.itemId, 80) || undefined, groupId: cleanText(params.groupId, 80) || undefined })
  }

  throw Error('不支持的 AI 命令：' + method)
}

export const AI_COMMANDS = new Set([
  ...AI_BROWSER_COMMANDS,
  ...WIDGET_RUNTIME_COMMANDS,
  'status',
  'desktop.list',
  'desktop.groups',
  'widget.list',
  'widget.get',
  'widget.create',
  'widget.update',
  'widget.publish',
  'widget.delete',
  'desktop.add',
  'desktop.remove',
  'url.create',
  'screenshot',
])
