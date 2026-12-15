import { h } from 'vue'

/** 设置行沿用 AI 连接页结构：图标 + 标题/说明 + 右侧控件。 */
export function settingBlock(icon, title, desc, control, options = {}) {
  const children = [
    h('span', { class: 'xtab-settings-block-icon', 'aria-hidden': 'true' }, [h(icon, { size: 20 })]),
    h('div', { class: 'xtab-settings-block-text' }, [
      h('p', { class: 'xtab-settings-block-title' }, title),
      desc ? h('p', { class: 'xtab-settings-block-desc' }, desc) : null,
    ]),
  ]
  if (control) {
    const classes = ['xtab-settings-block-control']
    if (options.wide) classes.push('is-wide')
    if (options.grow) classes.push('is-grow')
    children.push(h('div', { class: classes.join(' ') }, Array.isArray(control) ? control : [control]))
  }
  return h('div', { class: ['xtab-settings-block', options.stacked ? 'is-stacked' : '', options.visual ? 'is-visual' : ''] }, children)
}

/** 分类标题与单张白色面板组合，保持各设置页间距一致。 */
export function settingSection(title, ...blocks) {
  return h('section', { class: 'xtab-account-section' }, [
    h('h3', null, title),
    h('div', { class: 'setting-panel xtab-settings-panel' }, blocks.flat()),
  ])
}
