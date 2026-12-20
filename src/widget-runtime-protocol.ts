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
    const numeric = ['width', 'height', 'radius', 'padding', 'minWidth', 'minHeight', 'maxWidth', 'maxHeight', 'offset']
    const boolean = [
      'fullscreen',
      'header',
      'frame',
      'resizable',
      'closeOnBackdrop',
      'closeOnEsc',
      'showClose',
      'showOpenPage',
      'showFullscreen',
      'mask',
      'maskBlur',
      'draggable',
      'border',
      'shadow',
      'animation',
      'lockScroll',
      'restoreFocus',
    ]
    const colors = ['background', 'color', 'maskColor']
    const colorPattern = /^(?:#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|(?:rgb|rgba|hsl|hsla)\(\s*[0-9.%\s,/]+\)|[a-zA-Z]{3,20})$/
    for (const [key, value] of Object.entries(options)) {
      if (['width', 'height'].includes(key) && typeof value === 'string') {
        if (!/^\d+(?:\.\d+)?%$/.test(value) || !(parseFloat(value) > 0 && parseFloat(value) <= 100))
          throw Error(key + ' 百分比必须大于 0 且不超过 100%')
      } else if (numeric.includes(key)) {
        if (typeof value !== 'number' || !Number.isFinite(value)) throw Error(key + ' 必须为有限数字')
      } else if (boolean.includes(key)) {
        if (typeof value !== 'boolean') throw Error(key + ' 必须为布尔值')
      } else if (colors.includes(key)) {
        if (typeof value !== 'string' || !value.trim() || value.trim().length > 60 || !colorPattern.test(value.trim()))
          throw Error(key + ' 颜色格式无效')
      } else if (key === 'align') {
        if (!['center', 'top', 'bottom'].includes(String(value))) throw Error('align 只支持 center、top 或 bottom')
      } else if (key === 'title') {
        if (typeof value !== 'string' || value.trim().length > 80 || /[\u0000-\u001f\u007f]/.test(value))
          throw Error('title 最多 80 个字符且不能包含控制字符')
      } else if (key === 'dragRegion' || key === 'dragRegions') {
        const checkRegion = (item: unknown, label: string) => {
          if (!item || typeof item !== 'object' || Array.isArray(item)) throw Error(label + ' 必须为对象')
          const region = item as Record<string, unknown>
          for (const field of ['x', 'y', 'width', 'height']) {
            const number = region[field]
            if (typeof number !== 'number' || !Number.isFinite(number) || number < 0 || number > 4000)
              throw Error(label + '.' + field + ' 必须为 0-4000 的有限数字')
          }
          if ((region.width as number) <= 0 || (region.height as number) <= 0) throw Error(label + ' 宽高必须大于 0')
        }
        if (key === 'dragRegion') {
          if (value !== null) checkRegion(value, 'dragRegion')
        } else {
          if (!Array.isArray(value) || value.length > 8) throw Error('dragRegions 必须是至多 8 个矩形的数组')
          value.forEach((item) => checkRegion(item, 'dragRegions'))
        }
      } else throw Error('不支持的详情选项：' + key)
    }
  }
}
