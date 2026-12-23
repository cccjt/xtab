import type { Desktop, Json } from './native-model'
import { createUrlItem, insertItem, type AiDesktopItem, type AiDesktopSnapshot } from './ai-desktop'
import { websiteUrl } from '../native/script-model.js'

/** 标签栏右键「添加到」菜单根节点与分组子项标识前缀。 */
export const TAB_GROUP_MENU_ROOT_ID = 'xtab-add-to-group'
export const TAB_GROUP_MENU_ITEM_PREFIX = TAB_GROUP_MENU_ROOT_ID + ':'

/** 菜单只需分组标识、名称与侧栏顺序。 */
export interface TabGroupMenuGroup {
  id: string
  name: string
}

/** 从当前浏览器标签读取并规范化的网站信息。 */
export interface TabWebsite {
  url: string
  name: string
  iconSrc: string
}

export interface TabGroupMenuSource {
  loadDesktop: () => Promise<Desktop>
  addWebsite: (groupId: string, site: TabWebsite) => Promise<unknown>
}

/** 菜单子项标识附带分组 id；URL 编码避免特殊字符影响菜单键解析。 */
export function tabGroupMenuItemId(groupId: string): string {
  return TAB_GROUP_MENU_ITEM_PREFIX + encodeURIComponent(groupId)
}

/** 从点击的菜单标识还原分组 id，根节点或其他菜单返回空串。 */
export function tabGroupIdFromMenuItem(menuItemId: unknown): string {
  const id = String(menuItemId ?? '')
  if (!id.startsWith(TAB_GROUP_MENU_ITEM_PREFIX)) return ''
  try {
    return decodeURIComponent(id.slice(TAB_GROUP_MENU_ITEM_PREFIX.length))
  } catch {
    return ''
  }
}

/** 按桌面侧栏顺序列出可用分组；脏数据跳过，名称缺失时给占位文案。 */
export function tabGroupMenuGroups(desktop: Desktop | undefined): TabGroupMenuGroup[] {
  if (!Array.isArray(desktop?.navConfig)) return []
  const groups: TabGroupMenuGroup[] = []
  for (const value of desktop.navConfig) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue
    const node = value as Record<string, Json>
    const id = typeof node.id === 'string' ? node.id : ''
    if (!id) continue
    const name = typeof node.name === 'string' && node.name.trim() ? node.name.trim() : '未命名分组'
    groups.push({ id, name })
  }
  return groups
}

/** 清理名称控制字符并限制长度，空白时退回域名。 */
function siteName(value: unknown, hostname: string): string {
  const text =
    typeof value === 'string'
      ? value
          .replace(/[\u0000-\u001f\u007f]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
      : ''
  return (text || hostname).slice(0, 40)
}

/** 只接受可公开引用的 http(s) 图片地址，拒绝内联与带凭据地址。 */
function safeIconUrl(value: unknown): string {
  if (typeof value !== 'string') return ''
  const raw = value.trim()
  if (!raw || raw.length > 8192) return ''
  try {
    const url = new URL(raw)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return ''
    return url.href
  } catch {
    return ''
  }
}

/** 规范化并校验网站输入；标签页图标缺失时尝试站点根目录 favicon。 */
export function normalizeTabWebsite(input: { url?: unknown; name?: unknown; iconSrc?: unknown }): TabWebsite {
  const url = websiteUrl(input?.url)
  const hostname = new URL(url).hostname
  const name = siteName(input?.name, hostname)
  const icon = safeIconUrl(input?.iconSrc)
  const iconSrc = icon || new URL(url).origin + '/favicon.ico'
  return { url, name, iconSrc }
}

/** 从右键标签及点击上下文提取可添加的网站；内部页或非 HTTP(S) 返回 null。 */
export function tabWebsiteFromTab(
  tab: { url?: string; title?: string; favIconUrl?: string } | undefined,
  pageUrl?: string,
): TabWebsite | null {
  const raw = typeof tab?.url === 'string' && tab.url ? tab.url : typeof pageUrl === 'string' ? pageUrl : ''
  if (!raw) return null
  try {
    return normalizeTabWebsite({ url: raw, name: tab?.title, iconSrc: tab?.favIconUrl })
  } catch {
    return null
  }
}

/** 规范化比较已有条目网址，兼容旧数据中未补尾斜杠的写法。 */
function sameWebsiteUrl(existing: unknown, wanted: string): boolean {
  if (typeof existing !== 'string' || !existing.trim()) return false
  if (existing.trim() === wanted) return true
  try {
    return websiteUrl(existing) === wanted
  } catch {
    return false
  }
}

/** 在分组及其一级文件夹中查找相同网址，避免重复添加入口。 */
function groupHasWebsite(desktop: Desktop, groupId: string, wanted: string): boolean {
  const groups = Array.isArray(desktop?.navConfig) ? desktop.navConfig : []
  const group = groups.find((item) => item && typeof item === 'object' && !Array.isArray(item) && item.id === groupId)
  if (!group || !Array.isArray(group.children)) return false
  const visit = (items: Json[]): boolean => {
    for (const value of items) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue
      const node = value as Record<string, Json>
      if (sameWebsiteUrl(node.url, wanted)) return true
      if (Array.isArray(node.children) && visit(node.children)) return true
    }
    return false
  }
  return visit(group.children)
}

/**
 * 向指定分组追加一个网站图标；全部修改就地写入传入桌面。
 * 同一分组（含文件夹内）已有相同网址时不新增，由调用方决定是否提示。
 */
export function addWebsiteToTabGroup(
  desktop: Desktop,
  groupId: string,
  input: { url?: unknown; name?: unknown; iconSrc?: unknown },
): { added: boolean; duplicate: boolean; entryId: string } {
  const website = normalizeTabWebsite(input)
  const groups = Array.isArray(desktop?.navConfig) ? desktop.navConfig : []
  const group = groups.find((item) => item && typeof item === 'object' && !Array.isArray(item) && item.id === groupId)
  if (!group) throw Error('目标分组不存在或已被删除')
  if (groupHasWebsite(desktop, groupId, website.url)) return { added: false, duplicate: true, entryId: '' }
  const entry = createUrlItem({
    url: website.url,
    name: website.name,
    iconSrc: website.iconSrc,
  }) as AiDesktopItem
  insertItem(desktop as unknown as AiDesktopSnapshot, { groupId }, entry)
  return { added: true, duplicate: false, entryId: String(entry.id) }
}

type ContextMenusApi = typeof chrome.contextMenus
type StorageApi = typeof chrome.storage
type RuntimeApi = typeof chrome.runtime

/** 右键菜单与浏览器 API 最小子集，便于测试替换。 */
export interface TabGroupMenuApi {
  contextMenus?: ContextMenusApi
  storage?: StorageApi
  runtime?: RuntimeApi
}

interface MenuProperties {
  id: string
  title: string
  contexts: ('tab' | 'page')[]
  parentId?: string
}

/** 读取最近一次扩展 API 错误，创建菜单失败时不抛未处理异常。 */
function lastErrorMessage(api: TabGroupMenuApi): string {
  try {
    return api.runtime?.lastError?.message || ''
  } catch {
    return ''
  }
}

/** 兼容回调与 Promise 两种浏览器实现，等待菜单清理完成。 */
function removeAllMenus(api: TabGroupMenuApi): Promise<void> {
  const contextMenus = api.contextMenus
  if (!contextMenus) return Promise.resolve()
  return new Promise((resolve) => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      resolve()
    }
    try {
      const result: unknown = contextMenus.removeAll(() => {
        lastErrorMessage(api)
        finish()
      })
      if (result && typeof (result as Promise<void>).then === 'function') (result as Promise<void>).then(finish, finish)
    } catch {
      finish()
    }
  })
}

/** 创建单个菜单项，返回是否成功；上下文不支持 tab 时由调用方中止本次重建。 */
function createMenuItem(api: TabGroupMenuApi, properties: MenuProperties): Promise<boolean> {
  const contextMenus = api.contextMenus
  if (!contextMenus) return Promise.resolve(false)
  return new Promise((resolve) => {
    let settled = false
    const finish = (created: boolean) => {
      if (settled) return
      settled = true
      resolve(created)
    }
    try {
      const result: unknown = contextMenus.create(properties as chrome.contextMenus.CreateProperties, () => finish(!lastErrorMessage(api)))
      if (result && typeof (result as Promise<unknown>).then === 'function') {
        ;(result as Promise<unknown>).then(
          () => finish(true),
          () => finish(false),
        )
      }
    } catch {
      finish(false)
    }
  })
}

/**
 * 注册浏览器标签栏右键菜单：根菜单「添加到」，子项按分组侧栏顺序列出。
 * 桌面配置变更时自动重建；点击子项把当前标签网址追加到对应分组。
 */
export function startTabGroupMenu(api: TabGroupMenuApi, source: TabGroupMenuSource) {
  const contextMenus = api.contextMenus
  if (!contextMenus) return { refresh: () => Promise.resolve(), dispose: () => undefined }

  let disposed = false
  let signature = ''
  let queue: Promise<void> = Promise.resolve()

  const rebuild = async (groups: TabGroupMenuGroup[]) => {
    await removeAllMenus(api)
    if (disposed) return false
    const created = await createMenuItem(api, {
      id: TAB_GROUP_MENU_ROOT_ID,
      title: '添加到',
      contexts: ['tab'],
    })
    if (!created) return false
    for (const group of groups) {
      if (disposed) return false
      const ok = await createMenuItem(api, {
        id: tabGroupMenuItemId(group.id),
        title: group.name,
        parentId: TAB_GROUP_MENU_ROOT_ID,
        contexts: ['tab'],
      })
      if (!ok) return false
    }
    return true
  }

  /** 串行重建菜单，分组未变化时跳过，避免无意义闪烁。 */
  const refresh = () => {
    queue = queue
      .then(async () => {
        if (disposed) return
        let desktop: Desktop
        try {
          desktop = await source.loadDesktop()
        } catch {
          return
        }
        const groups = tabGroupMenuGroups(desktop)
        const next = JSON.stringify(groups)
        if (next === signature) return
        if (await rebuild(groups)) signature = next
      })
      .catch(() => undefined)
    return queue
  }

  /** 点击分组子项时取标签页地址，非 http(s) 页面直接忽略。 */
  const onClicked = (info: chrome.contextMenus.OnClickData, tab?: chrome.tabs.Tab) => {
    if (disposed) return
    const groupId = tabGroupIdFromMenuItem(info.menuItemId)
    if (!groupId) return
    const site = tabWebsiteFromTab(tab, info.pageUrl)
    if (!site) return
    void Promise.resolve(source.addWebsite(groupId, site)).catch(() => undefined)
  }

  /** 桌面配置落盘后刷新分组子项；登录、切号与导入最终都写回 guest。 */
  const onStorageChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (disposed || area !== 'local') return
    if (Object.prototype.hasOwnProperty.call(changes, 'guest')) void refresh()
  }

  const onInstalled = () => void refresh()
  const onStartup = () => void refresh()

  contextMenus.onClicked.addListener(onClicked)
  api.storage?.onChanged?.addListener(onStorageChanged)
  api.runtime?.onInstalled?.addListener(onInstalled)
  api.runtime?.onStartup?.addListener(onStartup)
  void refresh()

  return {
    refresh,
    dispose: () => {
      disposed = true
      contextMenus.onClicked.removeListener(onClicked)
      api.storage?.onChanged?.removeListener(onStorageChanged)
      api.runtime?.onInstalled?.removeListener(onInstalled)
      api.runtime?.onStartup?.removeListener(onStartup)
    },
  }
}
