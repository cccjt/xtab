/** 仅这两个随扩展编译的可信组件走主页面渲染，云包永远进入沙箱。 */
export function builtinWidgetKind(entry) {
  if (entry?.type !== 'component' || entry.component !== 'xtabScript' || entry.config?.pluginId) return null
  if (entry.config?.scriptUid === 'xtab-open-clock') return 'clock'
  if (entry.config?.scriptUid === 'xtab-open-search') return 'search'
  return null
}
