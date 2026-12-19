<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, provide, ref } from 'vue'
import { Bot } from 'lucide-vue-next'
import SettingsAi from './settings-ai.js'
import './ai-dialog.css'

const props = defineProps<{
  service?: (name: string, params: Record<string, any>) => Promise<any>
}>()
const emit = defineEmits<{ close: [] }>()

// 与设置页 AI 连接共用同一份视图，只补齐宿主服务上下文。
provide('desktopSettingsContext', { service: props.service })
const dialog = ref<HTMLElement>()
let previousFocus: HTMLElement | null = null

/** Esc 关闭，Tab 焦点限制在弹窗内，避免焦点落到背后的桌面。 */
function keydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.stopPropagation()
    emit('close')
    return
  }
  if (event.key !== 'Tab' || !dialog.value) return
  const focusable = [
    ...dialog.value.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex="0"]',
    ),
  ].filter((element) => element.getClientRects().length)
  const first = focusable[0],
    last = focusable.at(-1)
  if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.value)) {
    event.preventDefault()
    last?.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first?.focus()
  }
}

/** 点击遮罩空白处关闭；按下位置在弹窗内（含拖选文本）时不触发。 */
function backdrop(event: PointerEvent) {
  if (event.button !== 0 || !(event.target instanceof Node)) return
  if (dialog.value?.contains(event.target)) return
  emit('close')
}

onMounted(() => {
  previousFocus = document.activeElement as HTMLElement
  void nextTick(() => dialog.value?.focus())
})
onBeforeUnmount(() => previousFocus?.focus())
</script>

<template>
  <div
    class="xtab-ai-modal-overlay"
    @pointerdown.stop="backdrop"
    @keydown="keydown"
    @contextmenu.stop
    @wheel.stop
  >
    <div ref="dialog" class="xtab-ai-modal" role="dialog" aria-modal="true" aria-label="AI 连接" tabindex="-1">
      <header class="xtab-ai-modal-head">
        <span class="xtab-ai-modal-logo" aria-hidden="true"><Bot :size="20" /></span>
        <h2>AI 连接</h2>
        <button type="button" class="xtab-ai-modal-close" aria-label="关闭 AI 连接" @click="emit('close')">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </header>
      <div class="xtab-ai-modal-body">
        <SettingsAi :show-heading="false" />
      </div>
    </div>
  </div>
</template>
