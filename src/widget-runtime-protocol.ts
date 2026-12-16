/** 组件运行控制只改变当前页面，不写入草稿、桌面配置或组件存储。 */
export const WIDGET_RUNTIME_COMMANDS = [
  'widget.detail.open',
  'widget.detail.close',
  'widget.detail.update',
  'widget.runtime.status',
] as const
export type WidgetRuntimeCommand = (typeof WIDGET_RUNTIME_COMMANDS)[number]
export type WidgetRuntimePort = (method: string, params: Record<string, unknown>) => Promise<unknown>

/** 两端共用参数校验，拒绝拼写错误和隐式类型转换，避免操作错误目标。 */
export function validateWidgetRuntimeCommand(method: string, params: Record<string, unknown>, mode?: 'extension' | 'web') {
  if (!(WIDGET_RUNTIME_COMMANDS as readonly string[]).includes(method)) throw Error('不支持的组件运行命令')
  if (!params || typeof params !== 'object' || Array.isArray(params)) throw Error('参数必须为对象')
  if (typeof params.itemId !== 'string' || !params.itemId.trim() || params.itemId.length > 80) throw Error('需要有效 itemId')
  if (mode === 'extension' && (!Number.isSafeInteger(params.tabId) || Number(params.tabId) < 0))
    throw Error('需要有效 tabId，不能自动选择页面')
  if (mode === 'web' && params.tabId !== undefined) throw Error('网页版仅控制当前页面，不接受 tabId')
  if (method === 'widget.detail.update' && params.options === undefined) throw Error('需要 options')
  const options = params.options
  if (options !== undefined) {
    if (!['widget.detail.open', 'widget.detail.update'].includes(method)) throw Error('此命令不接受 options')
    if (!options || typeof options !== 'object' || Array.isArray(options)) throw Error('options 必须为对象')
    for (const [key, value] of Object.entries(options)) {
      if (['width', 'height'].includes(key) && typeof value === 'string') {
        if (!/^\d+(?:\.\d+)?%$/.test(value) || !(parseFloat(value) > 0 && parseFloat(value) <= 100))
          throw Error(key + ' 百分比必须大于 0 且不超过 100%')
      } else if (['width', 'height', 'radius'].includes(key)) {
        if (typeof value !== 'number' || !Number.isFinite(value)) throw Error(key + ' 必须为有限数字')
      } else if (['fullscreen', 'header', 'frame', 'resizable'].includes(key)) {
        if (typeof value !== 'boolean') throw Error(key + ' 必须为布尔值')
      } else throw Error('不支持的详情选项：' + key)
    }
  }
}
