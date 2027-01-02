import { rulesApply } from './match'
import { readPagePlugins, siteDisabled } from './store'
import { userScriptCapability } from './register'

/** 工具栏图标徽标：有脚本注入的标签页显示红色数量，无注入时清除。 */
export interface PageBadgeChrome {
  action?: {
    setBadgeText?: (details: { tabId?: number; text: string }) => Promise<void> | void
    setBadgeBackgroundColor?: (details: { tabId?: number; color: string }) => Promise<void> | void
  }
  tabs?: {
    query?: (queryInfo: Record<string, unknown>) => Promise<Array<{ id?: number; url?: string }>>
    get?: (tabId: number) => Promise<{ id?: number; url?: string } | undefined>
    onUpdated?: {
      addListener(callback: (tabId: number, change: { url?: string; status?: string }, tab?: { url?: string }) => void): void
    }
    onActivated?: { addListener(callback: (info: { tabId: number }) => void): void }
  }
  storage?: {
    onChanged?: { addListener(callback: (changes: Record<string, unknown>, area: string) => void): void }
  }
  userScripts?: unknown
}

export const PAGE_PLUGIN_BADGE_COLOR = '#d93025'

function currentChrome(): PageBadgeChrome {
  return ((globalThis as { chrome?: PageBadgeChrome }).chrome || {}) as PageBadgeChrome
}

/** 统计当前网址实际注入的网页插件：已启用、命中规则且未在本站停用；权限不可用时视为未注入。 */
export async function activePagePluginCount(url: string, target: PageBadgeChrome = currentChrome()): Promise<number> {
  if (!/^https?:\/\//i.test(url)) return 0
  let host = ''
  try {
    host = new URL(url).hostname.toLowerCase()
  } catch {
    return 0
  }
  if (!(await userScriptCapability(target)).available) return 0
  const plugins = await readPagePlugins()
  return plugins.filter((plugin) => plugin.enabled && rulesApply(plugin, url) && !siteDisabled(plugin, host)).length
}

/** 写入单个标签页徽标；提醒失败不影响页面与插件运行。 */
export async function applyTabBadge(tabId: number, url: string, target: PageBadgeChrome = currentChrome()): Promise<number> {
  const count = await activePagePluginCount(url, target)
  try {
    await target.action?.setBadgeText?.({ tabId, text: count > 0 ? String(count) : '' })
  } catch {
    /* 浏览器未提供 action 或标签页已关闭时忽略。 */
  }
  if (count > 0) {
    try {
      await target.action?.setBadgeBackgroundColor?.({ tabId, color: PAGE_PLUGIN_BADGE_COLOR })
    } catch {
      /* 配色失败仍保留数量提醒。 */
    }
  }
  return count
}

/** 按标签 ID 读取当前地址并刷新徽标。 */
export async function refreshTabBadge(tabId: number, url?: string, target: PageBadgeChrome = currentChrome()): Promise<void> {
  let address = url
  if (!address) {
    try {
      address = (await target.tabs?.get?.(tabId))?.url || ''
    } catch {
      return
    }
  }
  await applyTabBadge(tabId, address || '', target)
}

/** 插件注册或启停变化后刷新所有标签页徽标。 */
export async function refreshPagePluginBadges(target: PageBadgeChrome = currentChrome()): Promise<void> {
  let tabs: Array<{ id?: number; url?: string }> = []
  try {
    tabs = (await target.tabs?.query?.({})) || []
  } catch {
    return
  }
  await Promise.all(tabs.filter((tab) => typeof tab.id === 'number').map((tab) => applyTabBadge(tab.id!, tab.url || '', target)))
}

/** 后台启动时挂载标签页与插件变化监听，保持图标提醒与真实注入状态一致。 */
export function startPagePluginBadgeSync(target: PageBadgeChrome = currentChrome()): void {
  target.tabs?.onUpdated?.addListener((tabId, change, tab) => {
    if (!change?.url && change?.status !== 'complete') return
    void refreshTabBadge(tabId, change.url || tab?.url, target)
  })
  target.tabs?.onActivated?.addListener(({ tabId }) => void refreshTabBadge(tabId, undefined, target))
  target.storage?.onChanged?.addListener((changes, area) => {
    if (area === 'local' && Object.hasOwn(changes || {}, 'pagePlugins')) void refreshPagePluginBadges(target)
  })
  void refreshPagePluginBadges(target)
}
