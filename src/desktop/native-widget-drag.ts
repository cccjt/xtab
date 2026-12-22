/** 官方内置组件（时钟/搜索）内需要独占指针的交互控件。 */
export const NATIVE_WIDGET_DRAG_IGNORE =
  'input, textarea, select, button, a, label, [contenteditable="true"], [role="button"], [role="checkbox"], [role="tab"], [role="dialog"], .se-clear, .se-dropdown'

/**
 * 判读原生组件上的 pointerdown 是否从交互控件发出。
 * 控件上的按下不冒泡到桌面拖拽监听，其余区域（卡片空白与表盘）交给网格拖拽移动卡片。
 */
export function isNativeWidgetDragControl(target: EventTarget | null): boolean {
  const element = target as Element | null
  return !!element?.closest?.(NATIVE_WIDGET_DRAG_IGNORE)
}
