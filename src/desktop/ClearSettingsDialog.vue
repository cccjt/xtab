<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { X } from 'lucide-vue-next'
import type { ClearSettingsOptions } from './settings-reset'

const props = withDefaults(defineProps<{ busy?: boolean }>(), { busy: false })
const emit = defineEmits<{ cancel: []; confirm: [options: ClearSettingsOptions] }>()
const session = ref(false)
const drafts = ref(false)
const media = ref(false)
const backup = ref(false)
const dialog = ref<HTMLElement>()
let previous: Element | null = null

/** 关闭弹窗；清理进行中不允许中断，避免与宿主刷新竞争。 */
function cancel() {
  if (!props.busy) emit('cancel')
}

/** 默认桌面缓存固定清除，额外范围按勾选提交给宿主。 */
function confirm() {
  if (props.busy) return
  emit('confirm', {
    session: session.value,
    drafts: drafts.value,
    media: media.value,
    backup: backup.value,
  })
}

/** 弹窗独占 Escape 与 Tab，关闭后恢复原焦点。 */
function keyboard(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopImmediatePropagation()
    cancel()
  }
  if (event.key === 'Tab') {
    const nodes = [...(dialog.value?.querySelectorAll<HTMLElement>('button, input:not([disabled])') ?? [])]
    if (!nodes.length) return
    const index = nodes.indexOf(document.activeElement as HTMLElement)
    event.preventDefault()
    nodes[(index + (event.shiftKey ? nodes.length - 1 : 1)) % nodes.length]?.focus()
  }
}

onMounted(() => {
  previous = document.activeElement
  dialog.value?.focus()
  document.addEventListener('keydown', keyboard, true)
})
onBeforeUnmount(() => {
  document.removeEventListener('keydown', keyboard, true)
  if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
})
</script>

<template>
  <div class="xtab-clear-overlay" @click.self="cancel">
    <div
      ref="dialog"
      class="xtab-clear-dialog"
      role="dialog"
      aria-modal="true"
      aria-label="清空设置"
      tabindex="-1"
      @click.stop
    >
      <header>
        <h3>清空设置</h3>
        <button type="button" class="xtab-clear-close" aria-label="关闭清空设置" :disabled="busy" @click="cancel">
          <X :size="18" />
        </button>
      </header>
      <div class="xtab-clear-body">
        <label class="xtab-clear-option is-fixed">
          <input type="checkbox" checked disabled />
          <span>
            <strong>默认：本机配置缓存</strong>
            <small>清空桌面布局、壁纸与组件实例配置并刷新，恢复默认桌面（始终清除）</small>
          </span>
        </label>
        <label class="xtab-clear-option">
          <input v-model="session" type="checkbox" :disabled="busy" />
          <span>
            <strong>登录会话</strong>
            <small>退出当前浏览器登录状态，仅清理本机会话</small>
          </span>
        </label>
        <label class="xtab-clear-option">
          <input v-model="drafts" type="checkbox" :disabled="busy" />
          <span>
            <strong>组件草稿</strong>
            <small>清理本机组件草稿与资源、商城提交草稿</small>
          </span>
        </label>
        <label class="xtab-clear-option">
          <input v-model="media" type="checkbox" :disabled="busy" />
          <span>
            <strong>壁纸与媒体缓存</strong>
            <small>清理本机壁纸文件、壁纸与媒体资源缓存</small>
          </span>
        </label>
        <label class="xtab-clear-option">
          <input v-model="backup" type="checkbox" :disabled="busy" />
          <span>
            <strong>本地备份</strong>
            <small>清除浏览器保存的备份目录授权与记录，不删除磁盘上的备份文件</small>
          </span>
        </label>
      </div>
      <footer class="xtab-clear-footer">
        <button type="button" class="xtab-clear-btn" :disabled="busy" @click="cancel">取消</button>
        <button type="button" class="xtab-clear-btn is-primary" :disabled="busy" @click="confirm">
          {{ busy ? '清空中…' : '清空' }}
        </button>
      </footer>
    </div>
  </div>
</template>

<style>
/* 清空设置范围弹窗：限制宽高并在内部滚动，适配矮视口与深色主题。 */
.xtab-clear-overlay {
  position: fixed;
  inset: 0;
  z-index: 4002;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  box-sizing: border-box;
  background: rgba(0, 0, 0, 0.42);
}
.xtab-clear-dialog {
  width: min(440px, 100%);
  max-height: min(86dvh, calc(100dvh - 32px));
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  overflow: hidden;
  border-radius: 12px;
  background: var(--bg-card, #fff);
  color: var(--d-main, #1f2329);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.18);
  outline: none;
}
.xtab-clear-dialog header {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 18px 10px;
}
.xtab-clear-dialog h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.5;
}
.xtab-clear-close {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--d-sub, #7a828e);
  cursor: pointer;
}
.xtab-clear-close:hover {
  background: var(--settings-hover, #f7f9fc);
  color: var(--d-main, #1f2329);
}
.xtab-clear-close:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.xtab-clear-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 4px 18px 12px;
}
.xtab-clear-option {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--settings-border, #e6eaf0);
  border-radius: 8px;
  cursor: pointer;
  line-height: 1.5;
}
.xtab-clear-option:hover {
  background: var(--settings-hover, #f7f9fc);
}
.xtab-clear-option.is-fixed {
  background: var(--settings-hover, #f7f9fc);
  cursor: default;
}
.xtab-clear-option input {
  flex: none;
  margin: 3px 0 0;
  accent-color: var(--primary-color, #1890ff);
}
.xtab-clear-option span {
  min-width: 0;
}
.xtab-clear-option strong {
  display: block;
  font-size: 13px;
  font-weight: 500;
}
.xtab-clear-option small {
  display: block;
  margin-top: 2px;
  font-size: 12px;
  color: var(--d-sub, #7a828e);
  overflow-wrap: anywhere;
}
.xtab-clear-footer {
  flex: none;
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 12px 18px 16px;
  border-top: 1px solid var(--settings-divider, #eff2f6);
}
.xtab-clear-btn {
  height: 32px;
  padding: 0 14px;
  border: 1px solid var(--settings-border, #e6eaf0);
  border-radius: 8px;
  background: var(--bg-card, #fff);
  color: var(--d-main, #1f2329);
  font: inherit;
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
}
.xtab-clear-btn:hover {
  background: var(--settings-hover, #f7f9fc);
}
.xtab-clear-btn.is-primary {
  border-color: var(--primary-color, #1890ff);
  background: var(--primary-color, #1890ff);
  color: #fff;
}
.xtab-clear-btn.is-primary:hover {
  filter: brightness(0.95);
  background: var(--primary-color, #1890ff);
}
.xtab-clear-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.own-desktop.dark .xtab-clear-dialog {
  background: #242428;
  color: #e8e8ea;
}
.own-desktop.dark .xtab-clear-option {
  border-color: #3a3a3f;
}
.own-desktop.dark .xtab-clear-option:hover,
.own-desktop.dark .xtab-clear-option.is-fixed {
  background: #2b2b30;
}
.own-desktop.dark .xtab-clear-footer {
  border-top-color: #2e2e33;
}
.own-desktop.dark .xtab-clear-btn {
  border-color: #3a3a3f;
  background: #242428;
  color: #e8e8ea;
}
.own-desktop.dark .xtab-clear-btn.is-primary {
  border-color: var(--primary-color, #1890ff);
  background: var(--primary-color, #1890ff);
  color: #fff;
}
</style>
