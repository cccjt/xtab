import './settings.css'
import SettingsColorComponent from './settings-color.vue'
import SettingsSelect from './settings-select.vue'
import { computed, defineComponent, getCurrentInstance, h, onBeforeUnmount, ref, type Component } from 'vue'

/** 设置组件使用语义作用域隔离样式，运行时由项目 Vue 管理。 */
export function withOptions(component: Component, options: [string, unknown][]): Component {
  return Object.assign(component, Object.fromEntries(options))
}

/** 开关保留原版 DOM 与 true/false 值语义，事件不写入全局存储。 */
export const SettingsSwitch = defineComponent({
  name: 'SettingsSwitch',
  inheritAttrs: false,
  props: ['modelValue', 'title', 'async', 'activeValue', 'inactiveValue', 'activeText', 'inactiveText'],
  emits: ['update:modelValue', 'change'],
  setup(props, { attrs, emit }) {
    const active = computed(() => props.modelValue === (props.activeValue ?? true))
    function change() {
      const value = active.value ? (props.inactiveValue ?? false) : (props.activeValue ?? true)
      emit('update:modelValue', value)
      emit('change', value)
    }
    const scope = { 'data-xtab-switch': '' }
    return () =>
      h('div', { ...attrs, ...scope, class: ['d-switch d-flex-between', attrs.class] }, [
        h('span', scope, props.title),
        h('div', { ...scope, class: ['el-switch el-switch--small', { 'is-checked': active.value }] }, [
          h('input', {
            class: 'el-switch__input',
            type: 'checkbox',
            role: 'switch',
            checked: active.value,
            'aria-checked': active.value,
            'aria-disabled': false,
            'aria-label': props.title,
            'true-value': props.activeValue ?? true,
            'false-value': props.inactiveValue ?? false,
            onChange: change,
          }),
          props.inactiveText
            ? h('span', { class: ['el-switch__label el-switch__label--left', { 'is-active': !active.value }], onClick: change }, [
                h('span', props.inactiveText),
              ])
            : null,
          h('span', { class: 'el-switch__core', onClick: change }, [h('div', { class: 'el-switch__action' })]),
          props.activeText
            ? h('span', { class: ['el-switch__label el-switch__label--right', { 'is-active': active.value }], onClick: change }, [
                h('span', props.activeText),
              ])
            : null,
        ]),
      ])
  },
})

/** 开关统一成 AI 连接页的样式：开/关文案 + 主题色轨道，供其他设置行复用。 */
export const SettingsToggle = defineComponent({
  name: 'SettingsToggle',
  props: {
    modelValue: Boolean,
    label: String,
    disabled: Boolean,
  },
  emits: ['update:modelValue', 'change'],
  setup(props, { emit }) {
    function change() {
      const value = !props.modelValue
      emit('update:modelValue', value)
      emit('change', value)
    }
    return () =>
      h('label', { class: 'xtab-ai-switch' }, [
        h('span', { class: 'xtab-ai-switch-text' }, props.modelValue ? '开' : '关'),
        h('input', {
          type: 'checkbox',
          'aria-label': props.label,
          checked: props.modelValue,
          disabled: props.disabled,
          onChange: change,
        }),
        h('span', { class: 'xtab-ai-switch-track', 'aria-hidden': 'true' }, [h('span', { class: 'xtab-ai-switch-thumb' })]),
      ])
  },
})

/** 滑块使用原版轨道和数字框节点，支持拖动、键盘及步进按钮。 */
export const SettingsSlider = defineComponent({
  name: 'SettingsSlider',
  props: {
    modelValue: { type: Number, default: 0 },
    title: String,
    unit: { default: 'px' },
    async: Boolean,
    value: [Number, String],
    min: { default: 0 },
    max: { default: 100 },
    step: { default: 1 },
    disabled: Boolean,
  },
  emits: ['update:modelValue', 'input', 'change'],
  setup(props, { emit }) {
    const instance = getCurrentInstance()
    const runway = ref<HTMLElement>()
    // Element数字输入以step的小数位显示，例如不透明度1显示为1.00。
    const precision = computed(() => String(props.step).split('.')[1]?.length || 0)
    const displayValue = computed(() => props.modelValue.toFixed(precision.value))
    const percent = computed(() => `${Math.max(0, Math.min(100, ((props.modelValue - props.min) / (props.max - props.min)) * 100))}%`)
    let cleanup = () => {}
    function update(value: number, commit = false) {
      if (props.disabled || !Number.isFinite(value)) return
      const normalized = Number(
        Math.max(props.min, Math.min(props.max, props.min + Math.round((value - props.min) / props.step) * props.step)).toFixed(5),
      )
      emit('update:modelValue', normalized)
      emit('input', normalized)
      if (commit) emit('change', normalized)
      return normalized
    }
    function start(event: PointerEvent) {
      if (props.disabled || !runway.value) return
      event.preventDefault()
      cleanup()
      const bounds = runway.value.getBoundingClientRect()
      const move = (next: PointerEvent) => update(props.min + ((next.clientX - bounds.left) / bounds.width) * (props.max - props.min))
      const end = (next: PointerEvent) => {
        const value = move(next)
        if (value !== undefined) emit('change', value)
        cleanup()
      }
      cleanup = () => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', end)
        window.removeEventListener('pointercancel', end)
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', end)
      window.addEventListener('pointercancel', end)
      move(event)
    }
    function key(event: KeyboardEvent) {
      const values: Record<string, number> = {
        ArrowLeft: props.modelValue - props.step,
        ArrowDown: props.modelValue - props.step,
        ArrowRight: props.modelValue + props.step,
        ArrowUp: props.modelValue + props.step,
        Home: props.min,
        End: props.max,
        PageDown: props.modelValue - props.step * 4,
        PageUp: props.modelValue + props.step * 4,
      }
      if (event.key in values) {
        event.preventDefault()
        update(values[event.key], true)
      }
    }
    onBeforeUnmount(() => cleanup())
    function stepButton(direction: number) {
      const disabled = props.disabled || (direction < 0 ? props.modelValue <= props.min : props.modelValue >= props.max)
      return h(
        'span',
        {
          role: 'button',
          'aria-label': direction < 0 ? 'decrease number' : 'increase number',
          class: [`el-input-number__${direction < 0 ? 'decrease' : 'increase'}`, { 'is-disabled': disabled }],
          onClick: () => !disabled && update(props.modelValue + direction * props.step, true),
        },
        [
          h('i', { class: 'el-icon' }, [
            h('svg', { viewBox: '0 0 1024 1024' }, [
              h('path', {
                fill: 'currentColor',
                d:
                  direction < 0
                    ? 'M128 544h768a32 32 0 1 0 0-64H128a32 32 0 1 0 0 64'
                    : 'M480 480V128a32 32 0 0 1 64 0v352h352a32 32 0 1 1 0 64H544v352a32 32 0 1 1-64 0V544H128a32 32 0 0 1 0-64z',
              }),
            ]),
          ]),
        ],
      )
    }
    return () =>
      h(
        'div',
        {
          class: 'd-flex-between d-slider',
          ...Object.fromEntries(
            ['min', 'max', 'step', 'disabled']
              .filter((key) => Object.hasOwn(instance?.vnode.props || {}, key))
              .map((key) => [key, String(props[key as 'min' | 'max' | 'step' | 'disabled'])]),
          ),
        },
        [
          props.title ? h('span', { class: 'd-slider-title' }, props.title) : null,
          h('div', { class: 'el-slider el-slider--small el-slider--with-input d-cell', 'data-content': '12' }, [
            h('div', { ref: runway, class: ['el-slider__runway show-input', { 'is-disabled': props.disabled }], onPointerdown: start }, [
              h('div', { class: 'el-slider__bar', style: { width: percent.value, left: 0 } }),
              h(
                'div',
                {
                  class: 'el-slider__button-wrapper',
                  tabindex: props.disabled ? -1 : 0,
                  role: 'slider',
                  'aria-label': props.title || `slider between ${props.min} and ${props.max}`,
                  'aria-valuemin': props.min,
                  'aria-valuemax': props.max,
                  'aria-valuenow': props.modelValue,
                  'aria-valuetext': props.modelValue,
                  'aria-orientation': 'horizontal',
                  'aria-disabled': props.disabled,
                  style: { left: percent.value },
                  onKeydown: key,
                },
                [h('div', { class: 'el-slider__button el-tooltip__trigger el-tooltip__trigger' })],
              ),
            ]),
            h('div', { class: ['el-input-number el-input-number--small is-center el-slider__input', { 'is-disabled': props.disabled }] }, [
              stepButton(-1),
              stepButton(1),
              h('div', { class: 'el-input el-input--small' }, [
                h('div', { class: 'el-input__wrapper', tabindex: -1 }, [
                  h('input', {
                    class: 'el-input__inner',
                    step: props.step,
                    max: props.max,
                    min: props.min,
                    type: 'number',
                    autocomplete: 'off',
                    role: 'spinbutton',
                    'aria-label': props.title,
                    'aria-valuemax': props.max,
                    'aria-valuemin': props.min,
                    'aria-valuenow': props.modelValue,
                    'aria-disabled': props.disabled,
                    disabled: props.disabled,
                    value: displayValue.value,
                    onChange: (event: Event) => update(Number((event.target as HTMLInputElement).value), true),
                  }),
                ]),
              ]),
            ]),
          ]),
          h('span', { class: 'd-slider-value' }, props.unit),
        ],
      )
  },
})

/** 选项保留圆角预览和标题 DOM；选择事件同步草稿。 */
export const SettingsRadio = defineComponent({
  name: 'SettingsRadio',
  props: ['modelValue', 'value', 'title'],
  emits: ['update:modelValue', 'change'],
  setup(props, { emit, slots }) {
    const scope = { 'data-xtab-radio': '' }
    function change() {
      emit('update:modelValue', props.value)
      emit('change', props.value)
    }
    return () =>
      h('div', { ...scope, class: ['d-radio ac', { 'is-checked': props.modelValue === props.value }] }, [
        h('input', {
          ...scope,
          class: 'd-radio__input',
          type: 'radio',
          value: props.value,
          name: props.modelValue,
          checked: props.modelValue === props.value,
          'aria-label': props.title,
          onInput: change,
        }),
        h('div', { ...scope, class: 'd-radio__core' }, slots.default?.()),
        h('div', { ...scope, class: 'mt10', style: { height: '24px', lineHeight: '24px' } }, [
          h('span', { ...scope, class: 'd-radio__title', onClick: change }, props.title),
        ]),
      ])
  },
})

/** 颜色面板保留原版色相、明度、预设与确认按钮。 */
export const SettingsColor = SettingsColorComponent

/** 字体下拉使用同一字体列表，并显示实际字形预览。 */
export const SettingsFont = defineComponent({
  name: 'SettingsFont',
  props: ['modelValue', 'title'],
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    const fonts = [
      'auto',
      'dsdigi',
      'MiSans',
      'SFUI',
      'HarmonyOS_Sans',
      'Arial',
      'Bebas',
      'Silkscreen',
      'JetBrains',
      'Aldrich',
      'TrainOne',
      'AbrilFatface',
      'Expansiva',
      'Nabla',
      'Orbitron',
      'Merriweather',
      'BungeeHairline',
    ]
    return () =>
      h('div', { class: 'd-font-family d-flex-between' }, [
        h('p', { style: { whiteSpace: 'nowrap' } }, props.title),
        h(SettingsSelect, {
          class: 'ml-2',
          modelValue: props.modelValue,
          label: props.title,
          options: fonts.map((font) => ({
            value: font,
            label: font === 'auto' ? '默认' : font === 'HarmonyOS_Sans' ? 'HarmonyOS' : font,
            font,
          })),
          'onUpdate:modelValue': (value: string | number) => emit('update:modelValue', value),
        }),
      ])
  },
})
