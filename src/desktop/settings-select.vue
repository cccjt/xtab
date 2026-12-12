<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId } from 'vue'
defineOptions({ inheritAttrs: false })
const props = defineProps<{
  modelValue: string | number
  options: { value: string | number; label: string; font?: string }[]
  label?: string
}>()
const emit = defineEmits<{ 'update:modelValue': [value: string | number]; change: [value: string | number] }>()
const opened = ref(false),
  trigger = ref<HTMLElement>(),
  popup = ref<HTMLElement>(),
  input = ref<HTMLInputElement>(),
  target = ref<HTMLElement>()
const position = ref({ left: '0px', top: '0px' }),
  width = ref(0),
  hovering = ref(0),
  placement = ref('bottom-start')
const id = useId(),
  time = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
const selected = computed(() => props.options.find((option) => option.value === props.modelValue))
/** 下拉浮层挂在设置遮罩内，避免内容滚动容器裁切，并保留原版定位。 */
async function show() {
  if (opened.value) {
    close()
    return
  }
  target.value = trigger.value?.closest<HTMLElement>('.xtab-settings-modal, .own-wallpaper-picker') || undefined
  if (!target.value || !trigger.value) return
  const bounds = trigger.value.getBoundingClientRect()
  width.value = bounds.width - 2
  const popupHeight = Math.min(props.options.length * 34 + 12, 274)
  placement.value = window.innerHeight - bounds.bottom >= popupHeight + 12 ? 'bottom-start' : 'top-start'
  position.value = {
    left: `${Math.round(Math.min(bounds.left, window.innerWidth - bounds.width - 8) * window.devicePixelRatio) / window.devicePixelRatio}px`,
    top: `${placement.value === 'bottom-start' ? bounds.bottom + 12 : bounds.top - popupHeight - 12}px`,
  }
  hovering.value = Math.max(
    0,
    props.options.findIndex((option) => option.value === props.modelValue),
  )
  opened.value = true
  document.addEventListener('pointerdown', outside)
  await nextTick()
  popup.value?.querySelector('.is-selected')?.scrollIntoView({ block: 'nearest' })
}
/** 关闭时恢复触发器焦点，不关闭外层设置。 */
function close() {
  opened.value = false
  document.removeEventListener('pointerdown', outside)
}
function outside(event: PointerEvent) {
  if (!trigger.value?.contains(event.target as Node) && !popup.value?.contains(event.target as Node)) close()
}
function select(value: string | number) {
  emit('update:modelValue', value)
  emit('change', value)
  close()
  input.value?.focus()
}
/** 原版选择器的方向键、回车和 Esc 交互。 */
function key(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.stopPropagation()
    close()
    return
  }
  if (event.key === 'Tab') {
    close()
    return
  }
  if (!['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) return
  event.preventDefault()
  if (!opened.value) {
    void show()
    return
  }
  if (event.key === 'Enter' || event.key === ' ') {
    select(props.options[hovering.value].value)
    return
  }
  hovering.value = (hovering.value + (event.key === 'ArrowDown' ? 1 : -1) + props.options.length) % props.options.length
  nextTick(() => popup.value?.querySelector('.is-hovering')?.scrollIntoView({ block: 'nearest' }))
}
onBeforeUnmount(close)
</script>
<template>
  <div ref="trigger" class="el-select el-select--small" v-bind="$attrs" @keydown="key">
    <div
      class="el-select__wrapper el-tooltip__trigger el-tooltip__trigger"
      :class="{ 'is-focused': opened, 'is-hovering': opened }"
      tabindex="-1"
      @click="show"
    >
      <div class="el-select__selection"
        ><div class="el-select__selected-item el-select__input-wrapper is-hidden"
          ><input
            :id="`${id}-input`"
            ref="input"
            type="text"
            class="el-select__input is-small"
            autocomplete="off"
            tabindex="0"
            role="combobox"
            readonly
            spellcheck="false"
            :aria-label="label"
            :aria-activedescendant="`${id}-${hovering}`"
            :aria-controls="`${id}-list`"
            :aria-expanded="opened"
            aria-autocomplete="none"
            aria-haspopup="listbox"
            value=""
            style="min-width: 11px" /></div
        ><div class="el-select__selected-item el-select__placeholder is-transparent"
          ><span>{{ selected?.label || '' }}</span></div
        ></div
      >
      <div class="el-select__suffix"
        ><i class="el-icon el-select__caret el-select__icon" :class="{ 'is-reverse': opened }"
          ><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
            <path
              fill="currentColor"
              d="M831.872 340.864 512 652.672 192.128 340.864a30.59 30.59 0 0 0-42.752 0 29.12 29.12 0 0 0 0 41.6L489.664 714.24a32 32 0 0 0 44.672 0l340.288-331.712a29.12 29.12 0 0 0 0-41.728 30.59 30.59 0 0 0-42.752 0z"
            /></svg></i
      ></div>
    </div>
  </div>
  <Teleport v-if="opened && target" :to="target">
    <div
      ref="popup"
      class="el-popper is-pure is-light el-tooltip el-select__popper"
      tabindex="-1"
      aria-hidden="false"
      role="tooltip"
      :data-popper-placement="placement"
      :style="{ zIndex: 2012, position: 'fixed', ...position }"
      @keydown="key"
    >
      <div class="el-select-dropdown" :style="{ minWidth: `${width}px` }"
        ><div class="el-scrollbar"
          ><div class="el-select-dropdown__wrap el-scrollbar__wrap el-scrollbar__wrap--hidden-default"
            ><ul :id="`${id}-list`" class="el-scrollbar__view el-select-dropdown__list" role="listbox" aria-orientation="vertical"
              ><li
                v-for="(option, index) in options"
                :id="`${id}-${index}`"
                :key="option.value"
                class="el-select-dropdown__item"
                :class="{ 'is-selected': option.value === modelValue, 'is-hovering': hovering === index }"
                role="option"
                :aria-selected="option.value === modelValue"
                @pointerenter="hovering = index"
                @click="select(option.value)"
                ><div v-if="option.font" class="d-flex-between"
                  ><span class="f18 b" :style="{ fontFamily: option.font }">{{ time }}</span
                  ><span>{{ option.label }}</span></div
                ><span v-else>{{ option.label }}</span></li
              ></ul
            ></div
          ><div class="el-scrollbar__bar is-horizontal" style="display: none"
            ><div class="el-scrollbar__thumb" style="transform: translateX(0%)"></div></div
          ><div class="el-scrollbar__bar is-vertical" style="display: none"><div class="el-scrollbar__thumb"></div></div></div></div
      ><span class="el-popper__arrow" data-popper-arrow :style="{ position: 'absolute', left: `${width / 2 - 5}px` }"></span>
    </div>
  </Teleport>
</template>
