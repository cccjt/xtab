<script setup lang="ts">
import { inject, ref } from 'vue'
import { Eraser, ShieldAlert } from 'lucide-vue-next'
import DesktopConfirm from './DesktopConfirm.vue'
import DesktopMessage from './DesktopMessage.vue'
import ClearSettingsDialog from './ClearSettingsDialog.vue'
import type { ClearSettingsOptions } from './settings-reset'
import { friendlyError } from '../friendly-error'

const context = inject<{
  clearSettings: (options: ClearSettingsOptions) => Promise<void>
  resetAccount: () => Promise<void>
  canReset: boolean
}>('desktopSettingsContext')!
const clearOpen = ref(false)
const accountOpen = ref(false)
const busy = ref(false),
  error = ref('')

/** 执行清空设置：默认清桌面缓存，附加勾选的浏览器端范围；成功后由宿主刷新页面。 */
async function confirmClear(options: ClearSettingsOptions) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await context.clearSettings(options)
  } catch (cause) {
    error.value = friendlyError(cause)
  } finally {
    clearOpen.value = false
    busy.value = false
  }
}

/** 执行重置账号：云端与本地全部清理只保留登录会话；成功后由宿主刷新页面。 */
async function confirmAccount() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await context.resetAccount()
  } catch (cause) {
    error.value = friendlyError(cause)
  } finally {
    accountOpen.value = false
    busy.value = false
  }
}
</script>

<template>
  <div class="setting-panel xtab-settings-panel">
    <div class="xtab-settings-block">
      <span class="xtab-settings-block-icon" aria-hidden="true"><Eraser :size="20" /></span>
      <div class="xtab-settings-block-text">
        <p class="xtab-settings-block-title">清空设置</p>
        <p class="xtab-settings-block-desc">清空本机配置缓存并刷新，恢复默认壁纸和布局，可按需勾选清理其他浏览器端数据</p>
      </div>
      <div class="xtab-settings-block-control"
        ><button type="button" class="xtab-settings-action" :disabled="busy || !context.canReset" @click="clearOpen = true"
          >清空</button
        ></div
      >
    </div>
    <div class="xtab-settings-block">
      <span class="xtab-settings-block-icon" aria-hidden="true"><ShieldAlert :size="20" /></span>
      <div class="xtab-settings-block-text">
        <p class="xtab-settings-block-title">重置账号</p>
        <p class="xtab-settings-block-desc">清空本地所有缓存和云端所有数据（包括组件数据），仅保留登录会话并恢复默认配置</p>
      </div>
      <div class="xtab-settings-block-control"
        ><button
          type="button"
          class="xtab-settings-action is-danger"
          :disabled="busy || !context.canReset"
          @click="accountOpen = true"
          >重置</button
        ></div
      >
    </div>
  </div>
  <p v-if="!context.canReset" class="d-sub f12">默认桌面尚未加载，暂时无法重置。</p>
  <ClearSettingsDialog
    v-if="clearOpen"
    :busy="busy"
    @cancel="clearOpen = false"
    @confirm="confirmClear"
  />
  <DesktopConfirm
    v-if="accountOpen"
    danger
    title="危险操作"
    message="此操作会清空本地所有缓存和云端所有数据（包括组件数据），仅保留登录会话，并将用户配置恢复为默认配置。操作不可恢复，确定继续吗？"
    confirm-text="确认重置"
    @cancel="accountOpen = false"
    @confirm="confirmAccount"
  />
  <DesktopMessage v-if="error" :message="error" type="error" @close="error = ''" />
</template>
