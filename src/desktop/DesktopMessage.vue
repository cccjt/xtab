<script setup lang="ts">
import { onBeforeUnmount, watch } from 'vue'

const props = withDefaults(
  defineProps<{
    message: string
    type?: 'success' | 'info' | 'warning' | 'error'
    duration?: number
    showClose?: boolean
    offset?: number
    zIndex?: number
  }>(),
  { type: 'info', duration: 3000, showClose: false, offset: 20, zIndex: 2005 },
)
const emit = defineEmits<{ close: [] }>()
let timer: ReturnType<typeof setTimeout> | undefined
/** 原版消息悬停暂停倒计时，移出后重新计时；duration=0 时由调用方关闭。 */
function pause() {
  clearTimeout(timer)
}
/** 到期只通知宿主关闭，便于各入口管理自己的消息状态。 */
function start() {
  pause()
  if (props.message && props.duration > 0) timer = setTimeout(() => emit('close'), props.duration)
}
watch(() => [props.message, props.duration], start, { immediate: true })
onBeforeUnmount(pause)
</script>

<template>
  <!-- ElMessage 的节点/类名与原版一致，样式由自有提取的原版 CSS 提供。 -->
  <div
    v-if="message"
    class="el-message is-center"
    :class="['el-message--' + type, { 'is-closable': showClose }]"
    role="alert"
    :style="{ top: offset + 'px', zIndex }"
    @mouseenter="pause"
    @mouseleave="start"
  >
    <i class="el-icon el-message__icon" :class="'el-message-icon--' + type">
      <svg viewBox="0 0 1024 1024">
        <path
          v-if="type === 'success'"
          fill="currentColor"
          d="M512 64a448 448 0 1 0 0 896 448 448 0 0 0 0-896m-55.7 644.3L260 512l45.3-45.3 151 151L718.7 355l45.3 45.3z"
        />
        <path
          v-else-if="type === 'error'"
          fill="currentColor"
          d="M512 64a448 448 0 1 0 0 896 448 448 0 0 0 0-896m-128 274.7L512 466.7l128-128 45.3 45.3-128 128 128 128-45.3 45.3-128-128-128 128-45.3-45.3 128-128-128-128z"
        />
        <path v-else fill="currentColor" d="M512 64a448 448 0 1 0 0 896 448 448 0 0 0 0-896m-32 192h64v64h-64zm0 128h64v320h-64z" />
      </svg>
    </i>
    <p class="el-message__content">{{ message }}</p>
    <i
      v-if="showClose"
      class="el-icon el-message__closeBtn"
      role="button"
      tabindex="0"
      aria-label="关闭提示"
      @click="emit('close')"
      @keydown.enter="emit('close')"
      @keydown.space.prevent="emit('close')"
      ><svg viewBox="0 0 1024 1024">
        <path
          fill="currentColor"
          d="M764.3 214.7a32 32 0 0 1 45 45L557.3 512l252 252.3a32 32 0 0 1-45 45L512 557.3l-252.3 252a32 32 0 0 1-45-45L466.7 512l-252-252.3a32 32 0 0 1 45-45L512 466.7z"
        /></svg
    ></i>
  </div>
</template>
