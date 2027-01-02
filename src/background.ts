import { dispatch, type Message } from './coordinator'
import { widgetService, type WidgetRequest } from './widget-service'
import {
  handleUpdateAlarm,
  handleUpdateRequest,
  isTrustedUpdateSender,
  startUpdateScheduler,
  UPDATE_ALARM,
  type UpdateRequest,
  type UpdateWakeRequest,
} from './component-updates/scheduler'
import { prefetchAssets } from '../native/asset-store.js'
import { createWebsiteIconRenderer, type WebsiteIconRequest } from './website-icon-renderer'
import { createScriptPageRenderer, type ScriptRenderRequest } from './script-page-render'
import { clearTabSession, handlePagePluginPort, pagePluginService, type PagePluginMessage } from './page-plugins/service'
import { startPagePluginBadgeSync } from './page-plugins/badge'
import { prepareInstalledComponents, startComponentPreparation } from './component-preparation'
import { searchEnhanceService, type SearchEnhanceRequest } from './search-enhance/service'
import { searchInstanceIds } from './search-enhance/settings'
import { scriptStorageKey } from './script-storage'
import { ensureAiBridgeStarted, handleAiBridgeMessage, isAiBridgeMessage } from './ai-bridge'
import { CACHE_CLEANUP_ALARM, reconcilePluginCaches } from './plugin-cache-cleanup'
import { readStore, writeStore } from './storage'
import { createBackgroundRuntime, type RuntimePortLike } from './background-runtime'
import { startTabGroupMenu } from './tab-group-menu'
import { extensionDetailTarget } from './share-takeover'
import { BACKGROUND_CLIENT_PREFIX, BACKGROUND_HOST_PORT, BACKGROUND_RUNTIME_MESSAGE } from './background-runtime-shared'

const renderWebsiteIcon = createWebsiteIconRenderer(chrome)
const renderScriptPage = createScriptPageRenderer(chrome)
// 隐藏后台运行协调者：注册表与路由在 Service Worker，沙箱运行在共享 offscreen 文档。
const backgroundRuntime = createBackgroundRuntime({
  chromeApi: chrome as unknown as Parameters<typeof createBackgroundRuntime>[0]['chromeApi'],
  loadDesktop: async () => (await dispatch({ type: 'load', localOnly: true })).document.snapshot,
  storage: { read: readStore, write: writeStore },
})
backgroundRuntime.attachStorageListener()

// 先移除旧周期闹钟，再仅恢复待提交修改的单次任务，避免清掉刚恢复的闹钟。
const syncReady = chrome.alarms
  .clear('xtab-sync')
  .then(() => dispatch({ type: 'resumeSync' }))
  .catch(() => undefined)

/** worker 启动恢复结束前暂缓账号任务，避免并发事件抢先重建同步闹钟。 */
async function dispatchWhenSyncReady(message: Message) {
  await syncReady
  return dispatch(message)
}

const ASSET_ALARM = 'xtab-asset-prefetch'
// 安装时网络不可用就按分钟级退避重试，避免离线时每分钟发一次请求。
const ASSET_RETRY_MINUTES = [1, 5, 15, 60, 360]
let assetAttempt = 0

/** 首次安装或浏览器启动时补齐可外置资源；成功或无需预取时停止重试。 */
async function runAssetPrefetch() {
  const result = await prefetchAssets().catch(() => null)
  if (!result || result.skipped) return
  if (result.failed > 0 || result.stored < result.total) {
    const delay = ASSET_RETRY_MINUTES[Math.min(assetAttempt, ASSET_RETRY_MINUTES.length - 1)]
    assetAttempt++
    chrome.alarms.create(ASSET_ALARM, { delayInMinutes: delay })
    return
  }
  assetAttempt = 0
  void chrome.alarms.clear(ASSET_ALARM)
}
/** 官网详情分享链接在已安装扩展的浏览器中自动切到扩展内详情页，仅接受固定官网 plugin.html 详情地址。 */
async function redirectShareDetail(href: unknown, sender: chrome.runtime.MessageSender) {
  const tabId = sender.tab?.id
  if (typeof tabId !== 'number' || typeof href !== 'string') return { redirected: false }
  const target = extensionDetailTarget(href, chrome.runtime.getURL('plugin.html'))
  if (!target) return { redirected: false }
  await chrome.tabs.update(tabId, { url: target })
  return { redirected: true }
}

// 不向网页提供外部消息通道，所有消息必须来自本扩展页面。
chrome.runtime.onMessage.addListener(
  (
    message:
      | Message
      | WidgetRequest
      | UpdateRequest
      | UpdateWakeRequest
      | WebsiteIconRequest
      | ScriptRenderRequest
      | PagePluginMessage
      | SearchEnhanceRequest
      | { type: typeof BACKGROUND_RUNTIME_MESSAGE; action?: string; itemId?: string; start?: boolean; enabled?: boolean }
      | { type: 'assetPrefetch' }
      | { type: 'shareTakeover'; href?: unknown },
    sender,
    respond,
  ) => {
    if (sender.id !== chrome.runtime.id) return false
    // 更新消息不经过账号同步队列，且不能由沙箱或内容脚本直接调用。
    let operation: Promise<unknown>
    if (isAiBridgeMessage((message as { type?: string }).type)) {
      operation = handleAiBridgeMessage(message as Record<string, unknown>)
    } else if (message.type === 'shareTakeover') {
      operation = redirectShareDetail(message.href, sender)
    } else if (message.type === BACKGROUND_RUNTIME_MESSAGE) {
      operation = backgroundRuntime.handleMessage(message as unknown as Record<string, unknown>, sender)
    } else if (message.type === 'pagePlugin') {
      operation = pagePluginService(message, sender)
    } else if (message.type === 'searchEnhance') {
      // 内容脚本只在主框架运行，读取当前账号快照与内置搜索框本地存储中的最新增强设置。
      operation = searchEnhanceService(message, async () => {
        const snapshot = (await dispatch({ type: 'load', localOnly: true })).document.snapshot
        const localStores: Record<string, unknown> = {}
        for (const id of searchInstanceIds(snapshot)) {
          try {
            const saved = await readStore<unknown>(scriptStorageKey(id))
            if (saved !== undefined) localStores[id] = saved
          } catch {}
        }
        return { snapshot, localStores }
      })
    } else if (message.type === 'websiteIconRender') {
      operation = renderWebsiteIcon(message.params, sender)
    } else if (message.type === 'scriptRender') {
      operation = renderScriptPage(message.params, sender)
    } else if (message.type === 'assetPrefetch') {
      operation = runAssetPrefetch()
    } else if (message.type === 'componentUpdates' || message.type === 'componentUpdatesOnline') {
      if (!isTrustedUpdateSender(sender, chrome.runtime)) return false
      operation = message.type === 'componentUpdatesOnline' ? startUpdateScheduler('online') : handleUpdateRequest(message.action)
    } else operation = message.type === 'widgetService' ? widgetService(message) : dispatchWhenSyncReady(message)
    operation.then(
      (data) => respond({ ok: true, data }),
      (error) => respond({ ok: false, error: error instanceof Error ? error.message : '操作失败' }),
    )
    return true
  },
)
// 定时重试遵守当前编辑防抖，避免在用户持续修改时提前上传。
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'xtab-sync') {
    void dispatchWhenSyncReady({ type: 'sync', automatic: true, silent: true })
    // 待提交任务唤醒后台时同时恢复被回收的 AI 常连。
    void ensureAiBridgeStarted().catch(() => undefined)
  }
  if (alarm.name === UPDATE_ALARM) void handleUpdateAlarm().catch(() => undefined)
  if (alarm.name === ASSET_ALARM) void runAssetPrefetch().catch(() => undefined)
  // 全部新标签页关闭后仍接续持久清理队列；只读本地数据，不发请求。
  if (alarm.name === CACHE_CLEANUP_ALARM) void reconcilePluginCaches().catch(() => undefined)
})
// 限制存储区域只对受信扩展上下文可见；Firefox 没有该 API，缺失时跳过而不是让后台脚本启动失败。
if (typeof chrome.storage.local.setAccessLevel === 'function') void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })

// 首次安装（含更新）立即预取外置资源；离线时由 alarm 退避重试。
chrome.runtime.onInstalled?.addListener(() => {
  void runAssetPrefetch().catch(() => undefined)
  void prepareInstalledComponents().catch(() => undefined)
  void ensureAiBridgeStarted().catch(() => undefined)
  // 扩展安装/更新后按用户开关恢复仍在桌面的自动启动后台组件。
  void backgroundRuntime.scheduleReconcile({ autoStart: true })
})
// 每次浏览器启动读取一次配置并恢复未提交修改；访客不会联网。
chrome.runtime.onStartup.addListener(() => {
  void dispatchWhenSyncReady({ type: 'load', startup: true }).catch(() => undefined)
  void startUpdateScheduler().catch(() => undefined)
  void runAssetPrefetch().catch(() => undefined)
  void prepareInstalledComponents().catch(() => undefined)
  void ensureAiBridgeStarted().catch(() => undefined)
  void syncReady.then(() => backgroundRuntime.scheduleReconcile({ autoStart: true })).catch(() => undefined)
})
// worker 每次重建都恢复期限；不依赖新版本 Chrome 的 alarm 持久化属性。
void startUpdateScheduler().catch(() => undefined)
// 后台被回收后重新拉起时恢复 AI 常连；未开启时只读一次设置。
void ensureAiBridgeStarted().catch(() => undefined)
// 网页插件的注册随 worker 重建恢复，避免浏览器回收后台后脚本失效；同时同步工具栏图标提醒。
startComponentPreparation()
startPagePluginBadgeSync(chrome as unknown as Parameters<typeof startPagePluginBadgeSync>[0])
// 浏览器标签栏右键“添加到”分组菜单：点击后直接写入桌面配置并沿用现有同步。
startTabGroupMenu(chrome, {
  loadDesktop: async () => (await dispatch({ type: 'load', localOnly: true })).document.snapshot,
  addWebsite: async (groupId, site) => {
    await dispatch({
      type: 'addGroupEntry',
      groupEntry: { groupId, url: site.url, name: site.name, iconSrc: site.iconSrc },
    })
  },
})
// USER_SCRIPT 世界只能通过长连接与宿主通信；连接名与页面地址在服务层再次校验。
chrome.runtime.onConnect?.addListener((port) => {
  if (port.name === BACKGROUND_HOST_PORT) {
    backgroundRuntime.handleHostPort(port as unknown as RuntimePortLike)
    return
  }
  if (typeof port.name === 'string' && port.name.startsWith(BACKGROUND_CLIENT_PREFIX)) {
    backgroundRuntime.handleClientPort(port as unknown as RuntimePortLike)
    return
  }
  handlePagePluginPort(port)
})
// Firefox 把用户脚本连接送到专用事件，Chrome 与 Firefox 各挂一次互不影响。
;(
  chrome.runtime as unknown as { onUserScriptConnect?: { addListener(callback: (port: unknown) => void): void } }
).onUserScriptConnect?.addListener((port) => handlePagePluginPort(port))
// 关闭标签页或跳转后清理菜单与错误缓存，避免会话存储无限增长。
chrome.tabs?.onRemoved?.addListener((tabId) => void clearTabSession(tabId))
chrome.tabs?.onUpdated?.addListener((tabId, change) => {
  if (change.url) void clearTabSession(tabId)
})
// worker 重建时恢复闹钟，异常或中断由下一分钟继续，页面渲染不等待巡检。
void chrome.alarms.create(CACHE_CLEANUP_ALARM, { periodInMinutes: 1 })
