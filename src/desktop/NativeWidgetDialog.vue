<script setup lang="ts">
import { computed, inject, onMounted, onBeforeUnmount, ref, type Ref } from 'vue'
import { THEME_VARIABLES } from './theme-variables'
defineProps<{ title: string; width: number; height: number }>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement>()
const theme = inject<Ref<string>>('xtab-widget-theme', ref('light'))
const variables = computed(() => THEME_VARIABLES[theme.value === 'dark' ? 'dark' : 'light'])
let previousOverflow = ''
// 原生模态框提供焦点约束与 Escape；卸载即释放顶层，不另建沙箱。
onMounted(() => {
  previousOverflow = document.documentElement.style.overflow
  document.documentElement.style.overflow = 'hidden'
  dialog.value?.showModal()
  // 打开模态框时聚焦容器本身，避免浏览器自动把焦点落到设置面板的第一个标签按钮上出现焦点环。
  dialog.value?.focus({ preventScroll: true })
})
onBeforeUnmount(() => {
  dialog.value?.close()
  document.documentElement.style.overflow = previousOverflow
})
/** 点击遮罩关闭，框内操作不传播给桌面拖拽和快捷键。 */
function outside(event: MouseEvent) {
  const bounds = dialog.value?.getBoundingClientRect()
  if (
    bounds &&
    (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom)
  )
    emit('close')
}
</script>
<template>
  <Teleport to="body">
    <dialog
      ref="dialog"
      class="native-widget-dialog"
      tabindex="-1"
      :aria-label="title"
      :style="{ ...variables, width: width + 'px', height: height + 'px' }"
      @cancel.prevent="emit('close')"
      @click.stop="outside"
      @pointerdown.stop
      @keydown.stop
      @contextmenu.prevent.stop
    >
      <slot />
      <button class="native-dialog-close" type="button" aria-label="关闭设置" @click="emit('close')">×</button>
    </dialog>
  </Teleport>
</template>
<style scoped>
.native-widget-dialog {
  padding: 0;
  border: 0;
  border-radius: 12px;
  max-width: calc(100vw - 32px);
  max-height: calc(100vh - 32px);
  overflow: hidden;
  background: var(--d-bg-page, #fff);
  color: var(--d-main, #183153);
  box-shadow: 0 12px 60px #0005;
}
.native-widget-dialog:focus {
  outline: none;
}
.native-widget-dialog::backdrop {
  background: #0005;
  backdrop-filter: blur(4px);
}
.native-dialog-close {
  position: absolute;
  top: 8px;
  right: 8px;
  width: 36px;
  height: 36px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font-size: 26px;
  cursor: pointer;
}
</style>
