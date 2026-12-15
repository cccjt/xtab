// 从原版设置叶子迁移；渲染结构和字段联动保留，数据仅修改弹层草稿。
import { h } from 'vue'
import { AppWindow, Search } from 'lucide-vue-next'
import { SettingsToggle } from './settings-controls'
import { settingBlock } from './settings-blocks.js'

const j = {
  __name: 'open',
  props: { data: {} },
  setup(settings) {
    const data = settings.data
    const toggle = (key, title, desc, icon) =>
      settingBlock(
        icon,
        title,
        desc,
        h(SettingsToggle, {
          modelValue: !!data[key],
          label: title,
          'onUpdate:modelValue': (value) => {
            data[key] = value
          },
        }),
      )
    return () =>
      h('div', { class: 'setting-panel xtab-settings-panel' }, [
        toggle('searchBlank', '新标签页打开搜索结果', '搜索后在新标签页中展示结果。', Search),
        toggle('iconBlank', '新标签页打开图标', '点击桌面图标时在新标签页中打开。', AppWindow),
      ])
  },
}
export { j as default }
