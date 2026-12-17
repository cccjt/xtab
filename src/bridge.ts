import { dispatch, type Message, type ViewState } from './coordinator'
import { widgetService, type WidgetRequest } from './widget-service'
import type { UpdateResult } from './component-updates/types'
export const isExtension = !!globalThis.chrome?.runtime?.id
/** 沙箱能力只能经可信宿主进入已核实的内部路由、云端存储与网络代理。 */
export async function requestWidget(message: WidgetRequest): Promise<unknown> {
  // Chromium 后台消息按 JSON 序列化，会丢失 Blob；带包的审核提交在可信宿主直接执行，仍沿用同一会话和业务校验。
  if (message.service === 'plugin' && message.params?.action === 'publish' && message.params.packageFile instanceof Blob)
    return widgetService(message)
  if (!isExtension) return widgetService(message)
  const result = await chrome.runtime.sendMessage(message)
  if (!result?.ok) throw Error(result?.error || '组件服务暂不可用')
  return result.data
}
/** 页面只调用明确业务消息，不自行持有会话令牌。 */
export async function request(message: Message): Promise<ViewState> {
  if (!isExtension) return dispatch(message)
  const result = await chrome.runtime.sendMessage(message)
  if (!result?.ok) throw Error(result?.error || '后台暂不可用')
  return result.data as ViewState
}
/** 更新状态与手动检查走独立通道，失败返回可保留旧内容的状态。 */
export async function requestComponentUpdates(action: 'status' | 'check'): Promise<UpdateResult> {
  try {
    if (!isExtension) return (await import('./component-updates/scheduler')).handleUpdateRequest(action)
    const result = await chrome.runtime.sendMessage({ type: 'componentUpdates', action })
    if (result?.ok) return result.data as UpdateResult
  } catch {
    /* 后台暂不可用不影响当前已安装组件。 */
  }
  return { status: 'unavailable', nextCheckAt: 0, candidates: [] }
}
/** 扩展页面只通知恢复联网；后台统一决定是否到期。 */
export function watchComponentUpdateNetwork(): () => void {
  const online = () => {
    void chrome.runtime.sendMessage({ type: 'componentUpdatesOnline' }).catch(() => undefined)
  }
  window.addEventListener('online', online)
  return () => window.removeEventListener('online', online)
}
