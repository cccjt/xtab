/** 官方内置组件的固定标识；尺寸等轻量模块共享这里，避免引入组件源码。 */
export const OFFICIAL_WIDGET_UIDS = {
  clock: 'xtab-open-clock',
  search: 'xtab-open-search',
} as const

/** 官方组件的可缩放下限；普通脚本仍保持两格。搜索框默认 1 行，高度可缩到 1。 */
export const OFFICIAL_WIDGET_LIMITS: Record<string, { rows: number; cols: number }> = {
  [OFFICIAL_WIDGET_UIDS.clock]: { rows: 2, cols: 2 },
  [OFFICIAL_WIDGET_UIDS.search]: { rows: 1, cols: 2 },
}

/** 读取官方组件的最小跨度；其他脚本返回空，继续走两格下限。 */
export function officialWidgetLimit(scriptUid: string): { rows: number; cols: number } | null {
  return OFFICIAL_WIDGET_LIMITS[scriptUid] || null
}
