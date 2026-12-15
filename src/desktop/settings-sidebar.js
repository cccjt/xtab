// 从原版设置叶子迁移；渲染结构和字段联动保留，数据仅修改弹层草稿。
import { h } from 'vue'
import { Droplets, EyeOff, Mouse, MoveHorizontal, PanelLeft, Pin } from 'lucide-vue-next'
import { SettingsSlider as e, SettingsRadio as o, SettingsToggle, withOptions as s } from './settings-controls'
import { settingBlock } from './settings-blocks.js'

const x = s(
  {
    __name: 'sidebar',
    props: { data: {} },
    setup(settings) {
      const data = settings.data
      if (null == data.mouseGroup) data.mouseGroup = true
      return () => {
        const placement = h('ul', { class: 'sidebar-main sidebar-placement-options' }, [
          ...['left', 'right'].map((value) =>
            h(
              o,
              {
                key: value,
                action: '侧边栏位置',
                title: value === 'left' ? '左侧' : '右侧',
                value,
                modelValue: data.placement,
                'onUpdate:modelValue': (next) => {
                  data.placement = next
                },
                style: { '--height': '70px', width: '84px' },
              },
              {
                default: () => h('div', { class: ['sidebar-item w-full h-full', value] }, [h('span')]),
              },
            ),
          ),
        ])
        const toggle = (label, title, desc, icon) =>
          settingBlock(
            icon,
            title,
            desc,
            h(SettingsToggle, {
              modelValue: !!data[label],
              label: title,
              'onUpdate:modelValue': (value) => {
                data[label] = value
              },
            }),
          )
        const slider = (label, title, desc, icon, props) =>
          settingBlock(
            icon,
            title,
            desc,
            h(e, {
              async: '',
              title,
              modelValue: Number(data[label]),
              'onUpdate:modelValue': (value) => {
                data[label] = value
              },
              ...props,
            }),
          )
        return h('div', { class: 'setting-panel xtab-settings-panel' }, [
          settingBlock(PanelLeft, '侧边栏位置', '选择侧边栏显示在桌面左侧还是右侧。', placement),
          toggle('autoHide', '自动隐藏', '鼠标移开后自动收起侧边栏。', EyeOff),
          toggle('lastGroup', '记住上次分组', '重新打开后停留在上次使用的分组。', Pin),
          toggle('mouseGroup', '鼠标滚轮滚动分组', '在侧边栏上滚动滚轮切换分组。', Mouse),
          slider('opacity', '透明度', '调整侧边栏的整体透明度。', Droplets, {
            min: 0.1,
            max: 1,
            step: 0.01,
            unit: '',
          }),
          slider('width', '宽度', '调整侧边栏的显示宽度。', MoveHorizontal, {
            min: 42,
            max: 120,
            unit: 'px',
          }),
        ])
      }
    },
  },
  [['__scopeId', 'data-xtab-sidebar-settings']],
)
export { x as default }
