// 图标设置沿用原版字段与联动，视觉统一为 AI 连接页的图标标题行布局。
import { h, computed, Fragment } from 'vue'
import { Droplets, Move, MoveHorizontal, Palette, Radius, Ruler, Scaling, Shapes, Type } from 'lucide-vue-next'
import { SettingsSwitch, SettingsSlider, SettingsColor, SettingsRadio, SettingsToggle } from './settings-controls'
import { settingBlock, settingSection } from './settings-blocks.js'

const k = {
  name: 'setting-icon',
  props: { data: {} },
  setup(props) {
    const data = props.data
    const limits = computed(() => {
      const range = { min: 40, max: 100 }
      if (data.unit === 'px') {
        range.min = 900
        range.max = 2000
      }
      return range
    })
    /** 切换单位时同步换到合理的默认宽度。 */
    function changeUnit(unit) {
      data.width = unit === '%' ? 72 : 1350
    }
    /** 预设形状同时更新圆角，与原版默认/圆形比例一致。 */
    function changeShape(shape) {
      if (shape === 'default') data.iconRadius = Math.round(data.iconSize / 3.75)
      else if (shape === 'round') data.iconRadius = Math.round(data.iconSize / 2)
    }
    const preview = (shape) =>
      h('p', { class: 'd-flex-center w-full h-full' }, [
        h(
          'span',
          {
            class: 'w-[30px] h-[30px] overflow-hidden',
            style: [`border-radius:${shape.val}`, { background: 'linear-gradient(135deg, #4d4d4d, #0a0a0a)' }],
          },
          [
            h(
              'svg',
              {
                class: 'w-[30px] h-[30px]',
                xmlns: 'http://www.w3.org/2000/svg',
                viewBox: '0 0 30 30',
                fill: 'none',
                'aria-hidden': 'true',
              },
              [
                h('rect', { x: 8, y: 7, width: 14, height: 16, rx: 4, fill: '#fff' }),
                h('circle', { cx: 18, cy: 12, r: 2, fill: '#3d3d3d' }),
              ],
            ),
          ],
        ),
      ])
    const shapeOptions = [
      { title: '默认', value: 'default', val: '6px' },
      { title: '圆形', value: 'round', val: '50%' },
    ]
    const slider = (title, modelValue, onUpdate, options = {}, extra = {}) =>
      h(SettingsSlider, {
        async: '',
        title,
        modelValue: Number(modelValue),
        'onUpdate:modelValue': onUpdate,
        ...options,
        ...extra,
      })
    return () => {
      if (data.xysync === undefined) data.xysync = true
      const widthSlider = slider(
        '图标最大宽度',
        data.width,
        (value) => {
          data.width = value
        },
        limits.value,
      )
      const shapeControl = h('ul', { class: 'xtab-settings-choice-row' }, [
        ...shapeOptions.map((item) =>
          h(
            SettingsRadio,
            {
              key: item.value,
              modelValue: data.iconLayout,
              value: item.value,
              title: item.title,
              style: { '--height': '60px', '--width': '60px', '--border-width': '1px', '--border-color': 'rgba(var(--alpha-color), 0.1)' },
              onChange: changeShape,
              'onUpdate:modelValue': (value) => {
                data.iconLayout = value
              },
            },
            { default: () => preview(item) },
          ),
        ),
      ])
      const spacingSlider = slider(
        data.xysync ? '图标间距' : 'X间距',
        data.iconX,
        (value) => {
          data.iconX = value
        },
        {},
        {
          onInput: (value) => {
            if (data.xysync) data.iconY = value
          },
        },
      )
      const colorControl = h(SettingsColor, {
        class: 'xtab-color-compact',
        modelValue: data.nameColor,
        'onUpdate:modelValue': (value) => {
          data.nameColor = value
        },
        colors: ['#fff', '#2ecc71', '#33c5c5', '#9b59b6', '#f1c40f', '#e67e22', '#e74c3c'],
      })
      return h(Fragment, null, [
        settingSection(
          '图标尺寸',
          settingBlock(
            Ruler,
            '宽度单位',
            '切换百分比或像素单位，最大宽度范围随之变化。',
            h(SettingsSwitch, {
              title: '宽度单位',
              async: '',
              activeText: '%',
              inactiveText: 'px',
              activeValue: '%',
              inactiveValue: 'px',
              modelValue: data.unit,
              onChange: changeUnit,
              'onUpdate:modelValue': (value) => {
                data.unit = value
              },
            }),
          ),
          settingBlock(MoveHorizontal, '图标最大宽度', '控制桌面图标区域的最大宽度。', widthSlider),
          settingBlock(Shapes, '图标形状', '选择默认方形或圆形图标外观。', shapeControl),
          settingBlock(
            Scaling,
            '图标大小',
            '调整桌面图标的整体大小。',
            slider(
              '图标大小',
              data.iconSize,
              (value) => {
                data.iconSize = value
              },
              { min: 50, max: 100, step: 2 },
              {
                onChange: () => {
                  data.iconLayout = 'custom'
                },
              },
            ),
          ),
          settingBlock(
            Radius,
            '图标圆角',
            '调整图标边角的圆润程度。',
            slider(
              '图标圆角',
              data.iconRadius,
              (value) => {
                data.iconRadius = value
              },
              { max: Math.round(Number(data.iconSize) / 2) },
              {
                onChange: () => {
                  data.iconLayout = 'custom'
                },
              },
            ),
          ),
          settingBlock(
            Droplets,
            '不透明度',
            '调整图标的整体不透明度。',
            slider(
              '不透明度',
              data.opactiy,
              (value) => {
                data.opactiy = value
              },
              { min: 0.2, max: 1, step: 0.01, unit: '%' },
              { value: 100 * Number(data.opactiy) },
            ),
          ),
        ),
        settingSection(
          '间距',
          settingBlock(
            Move,
            '同步横纵间距',
            '同时调整横向和纵向的图标间距。',
            h(SettingsToggle, {
              modelValue: !!data.xysync,
              label: '同步横纵间距',
              'onUpdate:modelValue': (value) => {
                data.xysync = value
              },
            }),
          ),
          settingBlock(MoveHorizontal, data.xysync ? '图标间距' : 'X间距', '调整图标之间的水平间距。', spacingSlider),
          data.xysync
            ? null
            : settingBlock(
                MoveHorizontal,
                'Y间距',
                '调整图标之间的垂直间距。',
                slider('Y间距', data.iconY, (value) => {
                  data.iconY = value
                }),
              ),
        ),
        settingSection(
          '名称',
          settingBlock(
            Type,
            '图标名称',
            '在图标下方显示名称。',
            h(SettingsToggle, {
              modelValue: !!data.name,
              label: '图标名称',
              'onUpdate:modelValue': (value) => {
                data.name = value
              },
            }),
          ),
          settingBlock(
            Type,
            '文字大小',
            '调整图标名称的文字大小。',
            slider(
              '文字大小',
              data.nameSize,
              (value) => {
                data.nameSize = value
              },
              { min: 12, max: 20, disabled: !data.name },
            ),
          ),
          settingBlock(Palette, '名称颜色', '选择图标名称的文字颜色。', colorControl),
        ),
      ])
    }
  },
}
export { k as default }
