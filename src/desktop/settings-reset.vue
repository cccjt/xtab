<script setup lang="ts">
import { inject, ref } from 'vue'
import { RotateCcw, RefreshCcw } from 'lucide-vue-next'
import DesktopConfirm from './DesktopConfirm.vue'
import DesktopMessage from './DesktopMessage.vue'
const context = inject<{ reset: (kind: 'base' | 'icon') => Promise<void>; canReset: boolean }>('desktopSettingsContext')!
const pending = ref<'base' | 'icon'>()
const busy = ref(false),
  error = ref('')
/** 只有用户明确确认后才把重置快照交给宿主。 */
async function confirm() {
  const kind = pending.value
  pending.value = undefined
  if (!kind || busy.value) return
  busy.value = true
  error.value = ''
  try {
    await context.reset(kind)
  } catch (cause) {
    error.value = String((cause as Error).message || cause)
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <div class="setting-panel xtab-settings-panel">
    <div class="xtab-settings-block">
      <span class="xtab-settings-block-icon" aria-hidden="true"><RotateCcw :size="20" /></span>
      <div class="xtab-settings-block-text">
        <p class="xtab-settings-block-title">重置设置</p>
        <p class="xtab-settings-block-desc">清空本机配置缓存并刷新，恢复默认壁纸、布局，但不会重置图标</p>
      </div>
      <div class="xtab-settings-block-control"
        ><button type="button" class="xtab-settings-action" :disabled="busy || !context.canReset" @click="pending = 'base'"
          >重置</button
        ></div
      >
    </div>
    <div class="xtab-settings-block">
      <span class="xtab-settings-block-icon" aria-hidden="true"><RefreshCcw :size="20" /></span>
      <div class="xtab-settings-block-text">
        <p class="xtab-settings-block-title">重置图标</p>
        <p class="xtab-settings-block-desc">重置您的图标成默认</p>
      </div>
      <div class="xtab-settings-block-control"
        ><button type="button" class="xtab-settings-action" :disabled="busy || !context.canReset" @click="pending = 'icon'"
          >重置</button
        ></div
      >
    </div>
  </div>
  <p v-if="!context.canReset" class="d-sub f12">默认桌面尚未加载，暂时无法重置。</p>
  <!-- 与图标删除共用原版确认框，重置仍由隔离草稿通知宿主。 -->
  <DesktopConfirm
    v-if="pending"
    title="Tips"
    :message="
      (pending === 'icon'
        ? '此操作会重置您的图标成默认，'
        : '此操作会清空本机配置缓存并刷新，恢复默认壁纸、布局，但不会重置图标，') + '请谨慎操作'
    "
    confirm-text="确认"
    @cancel="pending = undefined"
    @confirm="confirm"
  />
  <DesktopMessage v-if="error" :message="error" type="error" @close="error = ''" />
</template>
