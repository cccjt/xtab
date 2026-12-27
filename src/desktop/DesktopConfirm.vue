<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import './confirm.css'

const emit = defineEmits<{ cancel: []; confirm: [] }>()
withDefaults(defineProps<{ title?: string; message?: string; confirmText?: string; danger?: boolean; zIndex?: number }>(), {
  title: '删除文件夹',
  message: '删除文件夹后文件夹内的图标也会一并删除, 如不想删除请先释放图标，是否删除?',
  confirmText: '确认删除',
  danger: false,
  zIndex: 4001,
})
const confirm = ref<HTMLButtonElement>()
let previous: Element | null = null
/** 确认框独占 Escape 和 Tab，关闭后回到原焦点。 */
function keyboard(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopImmediatePropagation()
    emit('cancel')
  }
  if (event.key === 'Tab') {
    const buttons = [...(confirm.value?.closest('.el-message-box')?.querySelectorAll('button') ?? [])]
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    event.preventDefault()
    buttons[(index + (event.shiftKey ? buttons.length - 1 : 1)) % buttons.length]?.focus()
  }
}
onMounted(() => {
  previous = document.activeElement
  confirm.value?.focus()
  document.addEventListener('keydown', keyboard, true)
})
onBeforeUnmount(() => {
  document.removeEventListener('keydown', keyboard, true)
  if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
})
</script>
<template>
  <div class="el-overlay is-message-box" :style="{ zIndex }">
    <div class="el-overlay-message-box" role="dialog" aria-modal="true" :aria-label="title" @click.self="emit('cancel')">
      <div class="el-message-box el-message-box--center" tabindex="-1">
        <div class="el-message-box__header show-close">
          <div class="el-message-box__title">
            <i class="el-icon el-message-box__status el-message-box-icon--warning"
              ><svg viewBox="0 0 1024 1024">
                <path
                  fill="currentColor"
                  d="M512 64a448 448 0 1 1 0 896 448 448 0 0 1 0-896m0 192a58.43 58.43 0 0 0-58.24 63.744l23.36 256.384a35.072 35.072 0 0 0 69.76 0l23.296-256.384A58.43 58.43 0 0 0 512 256m0 512a51.2 51.2 0 1 0 0-102.4 51.2 51.2 0 0 0 0 102.4"
                /></svg
            ></i>
            <span>{{ title }}</span>
          </div>
          <button type="button" class="el-message-box__headerbtn" aria-label="Close this dialog" @click="emit('cancel')"
            ><i class="el-icon el-message-box__close"
              ><svg viewBox="0 0 1024 1024">
                <path
                  fill="currentColor"
                  d="M764.288 214.592 512 466.88 259.712 214.592a31.936 31.936 0 0 0-45.12 45.12L466.752 512 214.528 764.224a31.936 31.936 0 1 0 45.12 45.184L512 557.184l252.288 252.288a31.936 31.936 0 0 0 45.12-45.12L557.12 512.064l252.288-252.352a31.936 31.936 0 1 0-45.12-45.184z"
                /></svg></i
          ></button>
        </div>
        <div class="el-message-box__content">
          <div class="el-message-box__container"
            ><div class="el-message-box__message"
              ><p>{{ message }}</p></div
            ></div
          >
        </div>
        <div class="el-message-box__btns">
          <button type="button" class="el-button" @click="emit('cancel')"><span>取消</span></button>
          <button ref="confirm" type="button" class="el-button" :class="danger ? 'el-button--danger' : 'el-button--primary'" @click="emit('confirm')"
            ><span>{{ confirmText }}</span></button
          >
        </div>
      </div>
    </div>
  </div>
</template>
<style>
/* 原版全局 Element 变量在宿主样式中缺失，仅在确认框内补齐。 */
.own-desktop .is-message-box {
  --el-text-color-primary: #303133;
  --el-text-color-regular: #606266;
  --el-bg-color: #fff;
  --el-fill-color-blank: #fff;
  --el-border-color: #dcdfe6;
  --el-border: 1px solid var(--el-border-color);
  --el-border-radius-base: 4px;
  --el-font-weight-primary: 500;
  --el-font-size-base: 14px;
  --el-font-size-large: 18px;
  --el-font-line-height-primary: 24px;
  --el-color-white: #fff;
  --el-color-info: #909399;
  --el-color-warning: #e6a23c;
  --el-color-primary: #1890ff;
  --el-color-primary-light-3: #5dafff;
  --el-color-primary-light-5: #8cc8ff;
  --el-color-primary-light-7: #badfff;
  --el-color-primary-light-9: #e8f4ff;
  --el-color-primary-dark-2: #1373cc;
  --el-box-shadow: 0px 12px 32px 4px #0000000a, 0px 8px 20px #00000014;
}
.own-desktop .el-overlay-message-box {
  position: fixed;
  inset: 0;
  overflow: auto;
  text-align: center;
}
.own-desktop .el-overlay-message-box::after {
  display: inline-block;
  width: 0;
  height: 100%;
  vertical-align: middle;
  content: '';
}
.own-desktop .el-icon {
  height: 1em;
  width: 1em;
  line-height: 1em;
  display: inline-flex;
  justify-content: center;
  align-items: center;
  position: relative;
  fill: currentColor;
}
.own-desktop .el-icon svg {
  height: 1em;
  width: 1em;
}
</style>
