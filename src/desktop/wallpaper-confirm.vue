<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import './confirm.css'

withDefaults(defineProps<{ title: string; message: string; confirmText?: string; danger?: boolean }>(), {
  confirmText: '确定',
  danger: false,
})
const emit = defineEmits<{ cancel: []; confirm: [] }>()
const dialog = ref<HTMLElement>(),
  button = ref<HTMLButtonElement>()
let previous: Element | null = null
/** 消息框优先处理键盘，避免 Escape 同时关闭后方图库。 */
function keyboard(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopImmediatePropagation()
    emit('cancel')
  }
  if (event.key === 'Tab') {
    const buttons = [...(dialog.value?.querySelectorAll('button') || [])]
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    event.preventDefault()
    buttons[(index + (event.shiftKey ? buttons.length - 1 : 1)) % buttons.length]?.focus()
  }
}
onMounted(() => {
  previous = document.activeElement
  button.value?.focus()
  document.addEventListener('keydown', keyboard, true)
})
onBeforeUnmount(() => {
  document.removeEventListener('keydown', keyboard, true)
  if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
})
</script>
<template>
  <!-- 原版默认非居中 warning 消息框，警告图标位于正文而非标题。 -->
  <div class="own-wallpaper-picker own-wallpaper-confirm el-overlay is-message-box" style="z-index: 4001">
    <div class="el-overlay-message-box" role="dialog" aria-modal="true" :aria-label="title" @click.self="emit('cancel')">
      <div ref="dialog" class="el-message-box" tabindex="-1">
        <div class="el-message-box__header show-close">
          <div class="el-message-box__title"
            ><span>{{ title }}</span></div
          >
          <button type="button" class="el-message-box__headerbtn" aria-label="Close this dialog" @click="emit('cancel')">
            <i class="el-icon el-message-box__close"
              ><svg viewBox="0 0 1024 1024">
                <path
                  fill="currentColor"
                  d="M764.288 214.592 512 466.88 259.712 214.592a31.936 31.936 0 0 0-45.12 45.12L466.752 512 214.528 764.224a31.936 31.936 0 1 0 45.12 45.184L512 557.184l252.288 252.288a31.936 31.936 0 0 0 45.12-45.12L557.12 512.064l252.288-252.352a31.936 31.936 0 1 0-45.12-45.184z"
                /></svg
            ></i>
          </button>
        </div>
        <div class="el-message-box__content"
          ><div class="el-message-box__container">
            <i class="el-icon el-message-box__status el-message-box-icon--warning"
              ><svg viewBox="0 0 1024 1024">
                <path
                  fill="currentColor"
                  d="M512 64a448 448 0 1 1 0 896 448 448 0 0 1 0-896m0 192a58.43 58.43 0 0 0-58.24 63.744l23.36 256.384a35.072 35.072 0 0 0 69.76 0l23.296-256.384A58.43 58.43 0 0 0 512 256m0 512a51.2 51.2 0 1 0 0-102.4 51.2 51.2 0 0 0 0 102.4"
                /></svg
            ></i>
            <div class="el-message-box__message"
              ><p>{{ message }}</p></div
            >
          </div></div
        >
        <div class="el-message-box__btns">
          <button type="button" class="el-button" @click="emit('cancel')"><span>取消</span></button>
          <button
            ref="button"
            type="button"
            class="el-button el-button--primary"
            :class="{ 'el-button--danger': danger }"
            @click="emit('confirm')"
            ><span>{{ confirmText }}</span></button
          >
        </div>
      </div>
    </div>
  </div>
</template>
<style scoped>
/* 保持桌面主题继承，避免其他确认框的局部浅色变量覆盖图库消息框。 */
.own-wallpaper-confirm {
  position: fixed;
  inset: 0;
  background: var(--el-overlay-color-lighter);
  --el-text-color-primary: inherit;
  --el-text-color-regular: inherit;
  --el-bg-color: inherit;
  --el-fill-color-blank: inherit;
  --el-border-color: inherit;
  --el-color-primary: inherit;
  --el-color-primary-light-3: inherit;
  --el-color-primary-light-5: inherit;
  --el-color-primary-light-7: inherit;
  --el-color-primary-light-9: inherit;
  --el-color-primary-dark-2: inherit;
  --el-box-shadow: inherit;
}
.el-message-box__message p {
  margin: 0;
}
</style>
