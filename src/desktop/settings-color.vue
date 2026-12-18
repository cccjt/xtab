<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { SettingsColorParser } from './settings-color-parser.js'
defineOptions({ inheritAttrs: false })
const props = defineProps<{ modelValue: string; colors?: string[]; title?: string; async?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: string]; change: [value: string] }>()
const opened = ref(false),
  trigger = ref<HTMLElement>(),
  popup = ref<HTMLElement>(),
  target = ref<HTMLElement>(),
  textInput = ref<HTMLInputElement>()
const hue = ref(0),
  saturation = ref(0),
  brightness = ref(100),
  text = ref(''),
  position = ref({ left: '0px', top: '0px' }),
  placement = ref('bottom')
const presets = ['#ff4500', '#ff8c00', '#ffd700', '#90ee90', '#00ced1', '#1e90ff', '#c71585', '#ffffff']
const colors = computed(() =>
  props.colors?.length
    ? props.colors
    : [
        '#1681ff',
        '#fbbe23',
        '#fc4548',
        '#4b3c36',
        '#7dac68',
        '#023373',
        '#c8ac70',
        '#372128',
        '#c82c34',
        '#054092',
        '#a3ddb9',
        'transparent',
      ],
)
let cleanup = () => {}
/** HSV 转换与原版面板一致，拖动只更新临时色，确认后写快照。 */
const color = computed(() => {
  const chroma = ((brightness.value / 100) * saturation.value) / 100
  const x = chroma * (1 - Math.abs(((hue.value / 60) % 2) - 1)),
    m = brightness.value / 100 - chroma
  const section = Math.floor(hue.value / 60) % 6
  const rgb = [
    [chroma, x, 0],
    [x, chroma, 0],
    [0, chroma, x],
    [0, x, chroma],
    [x, 0, chroma],
    [chroma, 0, x],
  ][section]
  return (
    '#' +
    rgb
      .map((value) =>
        Math.round((value + m) * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  )
})
/** 复用原版解析器，支持命名色、RGB/HSL和透明色，避免沿用上一次色盘值。 */
function load(value: string) {
  const parsed = new SettingsColorParser(value)
  const hsv = parsed.toHsv()
  hue.value = parsed.isValid ? hsv.h : 0
  saturation.value = parsed.isValid ? hsv.s * 100 : 100
  brightness.value = parsed.isValid ? hsv.v * 100 : 100
  text.value = parsed.isValid ? color.value : ''
  return parsed.isValid
}
function change(value: string) {
  emit('update:modelValue', value || '#ffffff')
  emit('change', value || '#ffffff')
}
async function show() {
  if (opened.value) {
    close()
    return
  }
  target.value = trigger.value?.closest<HTMLElement>('.xtab-settings-modal, .own-wallpaper-picker') || undefined
  if (!target.value || !trigger.value) return
  load(props.modelValue || '#ffffff')
  opened.value = true
  document.addEventListener('pointerdown', outside)
  window.addEventListener('resize', positionPopup)
  await nextTick()
  positionPopup()
  textInput.value?.focus()
}
/** 色盘按实际外框限制位置，矮窗口和缩窗时不把确认按钮挤出屏幕。 */
function positionPopup() {
  if (!trigger.value || !popup.value) return
  const bounds = trigger.value.getBoundingClientRect(),
    { width, height } = popup.value.getBoundingClientRect()
  placement.value = window.innerHeight - bounds.bottom >= height ? 'bottom' : 'top'
  position.value = {
    left: `${Math.max(8, Math.min(bounds.left + bounds.width / 2 - width / 2, window.innerWidth - width - 8))}px`,
    top: `${Math.max(8, Math.min(placement.value === 'bottom' ? bounds.bottom : bounds.top - height, window.innerHeight - height - 8))}px`,
  }
}
/** 外点和 Esc 取消临时色，保持原版“OK 后更新”语义。 */
function close() {
  opened.value = false
  cleanup()
  document.removeEventListener('pointerdown', outside)
  window.removeEventListener('resize', positionPopup)
}
function outside(event: PointerEvent) {
  if (!trigger.value?.contains(event.target as Node) && !popup.value?.contains(event.target as Node)) close()
}
function confirm() {
  // 原版无效输入会清空颜色值，再由DColor的空值回退为白色。
  change(load(text.value) ? color.value : '#ffffff')
  close()
  trigger.value?.focus()
}
function clear() {
  change('#ffffff')
  close()
  trigger.value?.focus()
}
/** 色相和饱和度/亮度区域共用指针生命周期，卸载时移除所有监听。 */
function drag(event: PointerEvent, kind: 'hue' | 'sv') {
  event.preventDefault()
  cleanup()
  const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const move = (next: PointerEvent) => {
    const x = Math.max(0, Math.min(1, (next.clientX - bounds.left) / bounds.width)),
      y = Math.max(0, Math.min(1, (next.clientY - bounds.top) / bounds.height))
    if (kind === 'hue') hue.value = Math.min(359.999, y * 360)
    else {
      saturation.value = x * 100
      brightness.value = (1 - y) * 100
    }
    text.value = color.value
  }
  const end = () => cleanup()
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
/** 方向键允许不使用鼠标编辑色盘。 */
function key(event: KeyboardEvent, kind: 'hue' | 'sv') {
  if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const step = event.shiftKey ? 10 : 1,
    delta = ['ArrowUp', 'ArrowRight'].includes(event.key) ? step : -step
  if (kind === 'hue')
    hue.value = event.key === 'Home' ? 0 : event.key === 'End' ? 359.999 : Math.max(0, Math.min(359.999, hue.value + delta))
  else if (['ArrowLeft', 'ArrowRight'].includes(event.key)) saturation.value = Math.max(0, Math.min(100, saturation.value + delta))
  else brightness.value = Math.max(0, Math.min(100, brightness.value + delta))
  text.value = color.value
}
onBeforeUnmount(close)
</script>
<template>
  <div data-xtab-color-control class="d-color flex items-center justify-between w-full" v-bind="$attrs">
    <p v-if="title" data-xtab-color-control class="mr20 title whitespace-nowrap">{{ title }}</p>
    <span
      v-for="value in colors"
      :key="value"
      data-xtab-color-control
      class="d-color-item"
      :class="{ isWhite: value === '#fff' || value === '#ffffff', active: value === modelValue, colorTransparent: value === 'transparent' }"
      :style="{ '--item-color': value }"
      tabindex="0"
      role="button"
      :aria-label="value"
      @click="change(value)"
      @keydown.enter="change(value)"
      ><i data-xtab-color-control class="d-color-dot" :style="{ display: value === modelValue ? undefined : 'none' }"></i
    ></span>
    <span data-xtab-color-control class="inline-flex relative d-color-item items-center justify-center"
      ><div
        ref="trigger"
        class="el-color-picker el-color-picker--small el-tooltip__trigger el-tooltip__trigger"
        role="button"
        aria-label="color picker"
        :aria-description="`current color is ${modelValue}. press enter to select a new color.`"
        aria-disabled="false"
        tabindex="0"
        :aria-expanded="opened"
        aria-haspopup="dialog"
        @click="show"
        @keydown.enter="show"
        ><div class="el-color-picker__trigger"
          ><span class="el-color-picker__color"
            ><span class="el-color-picker__color-inner" :style="{ backgroundColor: modelValue }"
              ><i class="el-icon el-color-picker__icon is-icon-arrow-down"
                ><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
                  <path
                    fill="currentColor"
                    d="M831.872 340.864 512 652.672 192.128 340.864a30.59 30.59 0 0 0-42.752 0 29.12 29.12 0 0 0 0 41.6L489.664 714.24a32 32 0 0 0 44.672 0l340.288-331.712a29.12 29.12 0 0 0 0-41.728 30.59 30.59 0 0 0-42.752 0z"
                  /></svg></i
              ><i class="el-icon el-color-picker__empty is-icon-close" style="display: none"></i></span></span></div></div
      ><i
        data-xtab-color-control
        class="d-color-dot absolute top-0 right-0 bottom-0 left-0 m-auto"
        :style="{ display: colors.includes(modelValue) ? 'none' : undefined }"
      ></i
    ></span>
  </div>
  <Teleport v-if="opened && target" :to="target"
    ><div
      ref="popup"
      class="el-popper is-pure is-light el-tooltip el-color-picker__panel"
      tabindex="-1"
      aria-hidden="false"
      role="dialog"
      aria-modal="false"
      :data-popper-placement="placement"
      :style="{
        zIndex: 2013,
        position: 'fixed',
        maxWidth: 'calc(100vw - 16px)',
        maxHeight: 'calc(100dvh - 16px)',
        overflow: 'auto',
        ...position,
      }"
      @keydown.esc.stop="close"
    >
      <div class="el-color-picker-panel"
        ><div class="el-color-picker-panel__wrapper"
          ><div class="el-color-hue-slider is-vertical hue-slider" @pointerdown="drag($event, 'hue')"
            ><div class="el-color-hue-slider__bar"></div
            ><div
              class="el-color-hue-slider__thumb"
              aria-label="pick hue value"
              :aria-valuenow="Math.round(hue)"
              :aria-valuetext="`hue ${Math.round(hue)}, current color is ${color}`"
              aria-orientation="vertical"
              aria-valuemin="0"
              aria-valuemax="360"
              role="slider"
              tabindex="0"
              aria-disabled="false"
              :style="{ left: '0px', top: `${(hue / 360) * 176}px` }"
              @keydown="key($event, 'hue')"
            ></div></div
          ><div class="el-color-svpanel" :style="{ backgroundColor: `hsl(${hue},100%,50%)` }" @pointerdown="drag($event, 'sv')"
            ><div
              class="el-color-svpanel__cursor"
              tabindex="0"
              aria-disabled="false"
              role="slider"
              aria-valuemin="0,0"
              aria-valuemax="100,100"
              aria-label="pick saturation and brightness value"
              :aria-valuenow="`${saturation},${brightness}`"
              :aria-valuetext="`saturation ${saturation}, brightness ${brightness}, current color is ${color}`"
              :style="{ top: `${(100 - brightness) * 1.8}px`, left: `${saturation * 2.8}px` }"
              @keydown="key($event, 'sv')"
            ></div></div
        ></div>
        <div class="el-color-predefine"
          ><div class="el-color-predefine__colors"
            ><button
              v-for="value in presets"
              :key="value"
              type="button"
              :aria-label="`select ${value} as the color`"
              class="el-color-predefine__color-selector"
              :class="{ selected: color === value }"
              @click="load(value)"
              ><div :style="{ backgroundColor: value }"></div></button></div
        ></div>
        <div class="el-color-picker-panel__footer"
          ><div class="el-input el-input--small"
            ><div class="el-input__wrapper is-focus" tabindex="-1"
              ><input
                ref="textInput"
                v-model="text"
                class="el-input__inner"
                type="text"
                autocomplete="off"
                tabindex="0"
                aria-label="颜色值"
                @change="load(text)"
                @keydown.enter="confirm" /></div></div
          ><div
            ><button aria-disabled="false" type="button" class="el-button el-button--small is-text el-color-footer__link-btn" @click="clear"
              ><span>Clear</span></button
            ><button aria-disabled="false" type="button" class="el-button el-button--small is-plain el-color-footer__btn" @click="confirm"
              ><span>OK</span></button
            ></div
          ></div
        >
      </div>
    </div></Teleport
  >
</template>
