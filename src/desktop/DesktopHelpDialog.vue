<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useId } from 'vue'
import './help-dialog.css'

const props = withDefaults(
  defineProps<{
    label: string
    dialogClass?: string
    width?: string
    height?: string
    center?: boolean
    dismissible?: boolean
    closeDelay?: number
    dialogStyle?: Record<string, string>
  }>(),
  { dismissible: true, closeDelay: 300 },
)
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLElement>()
const closing = ref(false)
const entering = ref(true)
const titleId = `el-id-${useId()}-title`
const bodyId = `el-id-${useId()}-body`
let timer: ReturnType<typeof setTimeout> | undefined
let enterTimer: ReturnType<typeof setTimeout> | undefined
let previous: HTMLElement | null = null
let overflow = ''
const downOnMask = ref(false)
const upOnMask = ref(false)

/** 保留原版退出动画时长，避免重复点击重复派发关闭。 */
function close() {
  if (closing.value) return
  closing.value = true
  timer = setTimeout(() => emit('close'), props.closeDelay)
}
/** 与原版一样，仅完整落在遮罩上的一次点击可以关闭。 */
function maskClick(event: MouseEvent) {
  if (props.dismissible && downOnMask.value && upOnMask.value && event.target === event.currentTarget) close()
}
/** 弹层独占键盘并循环焦点，关闭后恢复入口焦点。 */
function keyboard(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopImmediatePropagation()
    if (props.dismissible) close()
  } else if (event.key === 'Tab') {
    const targets = [...(dialog.value?.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],video[controls],[tabindex="0"]') ?? [])]
    const index = targets.indexOf(document.activeElement as HTMLElement)
    event.preventDefault()
    targets[(index + (event.shiftKey ? targets.length - 1 : 1)) % targets.length]?.focus()
  }
}
onMounted(() => {
  // 与 Vue Transition 一样，进入动画完成后移除临时动画类。
  enterTimer = setTimeout(() => {
    entering.value = false
  }, 300)
  previous = document.activeElement as HTMLElement | null
  overflow = document.body.style.overflow
  document.body.style.overflow = 'hidden'
  dialog.value?.focus()
  document.addEventListener('keydown', keyboard, true)
})
onBeforeUnmount(() => {
  clearTimeout(timer)
  clearTimeout(enterTimer)
  document.body.style.overflow = overflow
  document.removeEventListener('keydown', keyboard, true)
  if (previous?.isConnected) previous.focus()
})
defineExpose({ close })
</script>
<template>
  <!-- 原版 Element Dialog 节点结构；继承桌面主题变量，不加载参考分块。 -->
  <div
    class="el-overlay el-modal-dialog desktop-help-overlay"
    :class="{ 'dialog-fade-leave-active': closing, 'dialog-fade-enter-active': entering && !closing }"
    style="z-index: 4000"
  >
    <div
      class="el-overlay-dialog"
      :class="{ 'is-closing': closing }"
      role="dialog"
      aria-modal="true"
      :aria-label="label"
      :aria-labelledby="titleId"
      :aria-describedby="bodyId"
      @mousedown="downOnMask = $event.target === $event.currentTarget"
      @mouseup="upOnMask = $event.target === $event.currentTarget"
      @click="maskClick"
    >
      <div
        ref="dialog"
        class="el-dialog"
        :class="[dialogClass, { 'el-dialog--center': center }]"
        :style="{ '--el-dialog-width': width, ...dialogStyle }"
        tabindex="-1"
        :height="height"
      >
        <header class="el-dialog__header show-close">
          <span :id="titleId" role="heading" aria-level="2" class="el-dialog__title" :aria-label="label" />
          <button type="button" class="el-dialog__headerbtn" aria-label="Close this dialog" @click="close"
            ><i class="el-icon el-dialog__close"
              ><svg viewBox="0 0 1024 1024">
                <path
                  fill="currentColor"
                  d="M764.288 214.592 512 466.88 259.712 214.592a31.936 31.936 0 0 0-45.12 45.12L466.752 512 214.528 764.224a31.936 31.936 0 1 0 45.12 45.184L512 557.184l252.288 252.288a31.936 31.936 0 0 0 45.12-45.12L557.12 512.064l252.288-252.352a31.936 31.936 0 1 0-45.12-45.184z"
                /></svg></i
          ></button>
        </header>
        <div :id="bodyId" class="el-dialog__body"><slot /></div>
        <footer v-if="$slots.footer" class="el-dialog__footer"><slot name="footer" :close="close" /></footer>
      </div>
    </div>
  </div>
</template>
