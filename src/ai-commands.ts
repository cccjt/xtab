import type { AiBrowserInfo } from './ai-protocol'
import { WIDGET_RUNTIME_COMMANDS, validateWidgetRuntimeCommand, type WidgetRuntimePort } from './widget-runtime-protocol'
import { AI_BROWSER_COMMANDS, type AiBrowserTools } from './ai-browser'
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
  sourceOf,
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
  deleteLocalDraft?(id: string): Promise<boolean>
}
export interface AiCommandDeps {
  mode: 'extension' | 'web'
  browser: AiBrowserInfo
  desktop: AiDesktopPort
  plugin: AiPluginPort
  screenshot?: (params: { itemId?: string; groupId?: string }) => Promise<unknown>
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

/** 外部图标先在宿主转成 data URL，避免桌面 iframe 的 CSP 拦截远程图片。 */
async function inlineIconSource(value: unknown): Promise<string | undefined> {
  const text = cleanRaw(value, 1_200_000)
  if (!text) return undefined
  if (!/^https?:\/\//i.test(text)) return text
  if (typeof fetch !== 'function') throw Error('当前环境不能下载外部图标，请改传 data URL')
  const response = await fetch(text, {
    credentials: 'omit',
    redirect: 'follow',
    signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(5000) : undefined,
  })
  if (!response.ok) throw Error('图标下载失败：HTTP ' + response.status)
  const type = String(response.headers.get('content-type') || '')
    .split(';')[0]
    .trim()
    .toLowerCase()
  const subtype = { 'image/png': 'png', 'image/jpeg': 'jpeg', 'image/webp': 'webp', 'image/gif': 'gif' }[type]
  if (!subtype) throw Error('图标必须是 PNG、JPEG、WebP 或 GIF')
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.length > 512 * 1024) throw Error('图标不能超过 512 KB')
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  if (typeof btoa !== 'function') throw Error('当前环境不能编码图标，请改传 data URL')
  return 'data:image/' + subtype + ';base64,' + btoa(binary)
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
    return {
      plugins: plugins.slice(0, 100).map((item: any) => ({
        id: String(item.id || ''),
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
      source = sourceOf(found.item)
    }
    let plugin: any = null
    if (pluginId) {
      const detail = await deps.plugin.call({ action: 'detail', id: pluginId })
      plugin = pluginOf(detail)
      if (!source) source = String(plugin?.source || '')
    }
    return { item, plugin, source }
  }

  if (method === 'widget.create') {
    const source = requireString(params.source, 'source', 200_000)
    const meta = readScriptMeta(source, {
      name: params.name,
      description: params.description,
      category: params.category,
      size: params.size,
    })
    const saved = await deps.plugin.call({ action: 'save', ...scriptPluginPayload(meta, source) })
    const plugin = pluginOf(saved)
    if (!plugin?.id) throw Error('插件保存失败：没有返回插件标识')
    if (params.addToDesktop === false) return { plugin, item: null }
    const item = createScriptItem({
      name: meta.name,
      description: meta.description,
      source,
      size: scriptItemSize(meta.size),
      pluginId: plugin.id,
      pluginVersion: plugin.version,
      scriptUid: cleanText(params.scriptUid, 64) || undefined,
      aiManaged: true,
    })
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
    if (!source && found) source = sourceOf(found.item)
    const effectivePluginId = pluginId || (found?.item.config?.pluginId ? String(found.item.config.pluginId) : '')
    const nameOverride = cleanText(params.name, 60)
    const descriptionOverride = cleanText(params.description, 500)
    let meta: ReturnType<typeof readScriptMeta> | null = null
    let plugin: any = null
    let nextSize = ''
    if (effectivePluginId) {
      // 社区插件只读；本机草稿和「我创建的」才允许改源码并同步桌面。
      if (!effectivePluginId.startsWith('local-')) {
        try {
          const mine = await deps.plugin.call({ action: 'mine' })
          const owned = Array.isArray(mine?.list) && mine.list.some((item: any) => String(item.id) === effectivePluginId)
          if (!owned) throw Error('只能修改自己创建的组件；社区插件只读')
        } catch (error) {
          if (String((error as Error)?.message || error).includes('只能修改')) throw error
          /* 网络或未登录时继续走保存流程，由插件服务决定是否落本机副本。 */
        }
      }
      const detail = await deps.plugin.call({ action: 'detail', id: effectivePluginId })
      const known = pluginOf(detail)
      if (!source) source = String(known?.source || '')
      if (!source) throw Error('没有找到可修改的源码')
      meta = readScriptMeta(source, {
        name: nameOverride || known?.name,
        description: descriptionOverride || known?.description,
        category: params.category || known?.category,
        size: params.size || known?.size,
      })
      const saved = await deps.plugin.call({
        action: 'save',
        id: known?.id,
        version: known?.version,
        ...scriptPluginPayload(meta, source),
      })
      plugin = pluginOf(saved)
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
    if (params.syncDesktop !== false) {
      const mutation = await mutate(deps, (snapshot) => {
        if (itemId) {
          updateItem(snapshot, itemId, {
            name: meta!.name,
            description: meta!.description,
            size: nextSize || undefined,
            source,
            pluginId: plugin?.id,
            pluginVersion: plugin?.version,
            aiManaged: true,
          })
          return 1
        }
        const updated = updatePluginItems(snapshot, plugin?.id || effectivePluginId, {
          source,
          name: meta!.name,
          description: meta!.description,
          size: nextSize || undefined,
          pluginVersion: plugin?.version,
          aiManaged: true,
        })
        return updated.items.length
      })
      updatedItems = mutation.result
    }
    return { plugin, source, updatedItems }
  }

  if (method === 'widget.publish') {
    requireConfirm(params)
    const pluginId = requireString(params.pluginId || params.id, 'pluginId', 40)
    const detail = await deps.plugin.call({ action: 'detail', id: pluginId })
    const known = pluginOf(detail)
    const source = typeof params.source === 'string' ? params.source : String(known?.source || '')
    if (!source) throw Error('没有找到可提交的源码')
    const meta = readScriptMeta(source, {
      name: params.name || known?.name,
      description: params.description || known?.description,
      category: params.category || known?.category,
      size: params.size || known?.size,
    })
    const saved = await deps.plugin.call({
      action: 'publish',
      id: known?.id,
      version: known?.version,
      ...scriptPluginPayload(meta, source),
    })
    const published = pluginOf(saved)
    if (published?.local) throw Error('未登录或网络不可用：已保存为本机草稿，但未提交审核')
    const oldIds = [known?.id, saved?.previousLocalId].filter((id) => typeof id === 'string' && id && id !== published?.id) as string[]
    let migrated = 0
    // 同一 ID 的已发布插件也要同步新版本和源码；本机草稿发布后额外迁移旧 local-* 关联。
    for (const sourceId of [String(published?.id || pluginId), ...new Set(oldIds)]) {
      const mutation = await mutate(deps, (snapshot) => {
        const updated = updatePluginItems(
          snapshot,
          String(published?.id || pluginId),
          {
            source,
            name: meta.name,
            description: meta.description,
            size: scriptItemSize(meta.size),
            pluginVersion: String(published?.version || ''),
          },
          sourceId === String(published?.id || pluginId) ? '' : sourceId,
        )
        return updated.items.length
      })
      migrated += mutation.result
    }
    return { plugin: published, migratedItems: migrated }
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
      if (!source) source = String(plugin?.source || '')
    }
    source = requireString(source, 'source 或 pluginId', 200_000)
    const meta = readScriptMeta(source, {
      name: params.name || plugin?.name,
      description: params.description || plugin?.description,
      category: params.category || plugin?.category,
      size: params.size || plugin?.size,
    })
    const item = createScriptItem({
      name: meta.name,
      description: meta.description,
      source,
      size: scriptItemSize(meta.size),
      pluginId: plugin?.id || pluginId || undefined,
      pluginVersion: plugin?.version,
      // 已有插件只是添加到桌面；直接带源码新建的本机卡片属于 AI 创建。
      aiManaged: !pluginId,
    })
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
      iconSrc: await inlineIconSource(params.iconSrc),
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
