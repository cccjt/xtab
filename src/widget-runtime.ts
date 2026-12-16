import { listDesktopCards } from '../native/script-desktop-debug.js'
import { validateWidgetRuntimeCommand, type WidgetRuntimePort } from './widget-runtime-protocol'

/** 精确调用当前页面已挂载的实例；不按插件 ID 批量匹配，不替换源码。 */
export const executeWidgetRuntime: WidgetRuntimePort = async (method, params) => {
  validateWidgetRuntimeCommand(method, params)
  const card = listDesktopCards().find((item) => item.id === params.itemId)
  if (!card) throw Error('目标组件未挂载，请打开所在桌面分组或文件夹后重试')
  if (method === 'widget.detail.open') await card.changeView('detail', { options: params.options ?? {} })
  if (method === 'widget.detail.close') await card.changeView('card')
  if (method === 'widget.detail.update') await card.updateDetail(params.options as Record<string, unknown>)
  return { ...card.status(), itemId: card.id, name: card.name() }
}
