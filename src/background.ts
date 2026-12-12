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

const renderWebsiteIcon = createWebsiteIconRenderer(chrome)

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
// 不向网页提供外部消息通道，所有消息必须来自本扩展页面。
chrome.runtime.onMessage.addListener(
  (
    message: Message | WidgetRequest | UpdateRequest | UpdateWakeRequest | WebsiteIconRequest | { type: 'assetPrefetch' },
    sender,
    respond,
  ) => {
    if (sender.id !== chrome.runtime.id) return false
    // 更新消息不经过账号同步队列，且不能由沙箱或内容脚本直接调用。
    let operation: Promise<unknown>
    if (message.type === 'websiteIconRender') {
      operation = renderWebsiteIcon(message.params, sender)
    } else if (message.type === 'assetPrefetch') {
      operation = runAssetPrefetch()
    } else if (message.type === 'componentUpdates' || message.type === 'componentUpdatesOnline') {
      if (!isTrustedUpdateSender(sender, chrome.runtime)) return false
      operation = message.type === 'componentUpdatesOnline' ? startUpdateScheduler('online') : handleUpdateRequest(message.action)
    } else operation = message.type === 'widgetService' ? widgetService(message) : dispatch(message)
    operation.then(
      (data) => respond({ ok: true, data }),
      (error) => respond({ ok: false, error: error instanceof Error ? error.message : '操作失败' }),
    )
    return true
  },
)
// 定时重试遵守当前编辑防抖，避免在用户持续修改时提前上传。
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'xtab-sync') void dispatch({ type: 'sync', automatic: true, silent: true })
  if (alarm.name === UPDATE_ALARM) void handleUpdateAlarm().catch(() => undefined)
  if (alarm.name === ASSET_ALARM) void runAssetPrefetch().catch(() => undefined)
})
// 限制存储区域只对受信扩展上下文可见；Firefox 没有该 API，缺失时跳过而不是让后台脚本启动失败。
if (typeof chrome.storage.local.setAccessLevel === 'function') void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })

// 首次安装（含更新）立即预取外置资源；离线时由 alarm 退避重试。
chrome.runtime.onInstalled?.addListener(() => {
  void runAssetPrefetch().catch(() => undefined)
})
// 每次浏览器启动都检查账号云端版本，并恢复未提交修改；访客不会联网。
chrome.runtime.onStartup.addListener(() => {
  void dispatch({ type: 'load', startup: true }).catch(() => undefined)
  void startUpdateScheduler().catch(() => undefined)
  void runAssetPrefetch().catch(() => undefined)
})
// worker 每次重建都恢复期限；不依赖新版本 Chrome 的 alarm 持久化属性。
void startUpdateScheduler().catch(() => undefined)
// 即使本端尚未登录也按分钟接续同浏览器会话；不要求网页或扩展页面保持打开。
void chrome.alarms.create('xtab-sync', { periodInMinutes: 1 })
