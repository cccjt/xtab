<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue'
import { isExtension, requestWidget } from '../bridge'
import { readStore, watchStore } from '../storage'
import { PREPARATION_KEY, prepareInstalledComponents, type PreparationStatus } from '../component-preparation'

const status = ref<PreparationStatus>(),
  busy = ref(false),
  dismissed = ref('')
let disposed = false,
  unwatch: (() => void) | undefined
/** 运行准备状态与组件配置分离，只有错误变更后才重新提示。 */
async function refresh() {
  try {
    const next = await readStore<PreparationStatus>(PREPARATION_KEY)
    if (!disposed) status.value = next
  } catch {
    /* 存储故障由桌面保存提示处理，不把旧状态当成功。 */
  }
}
/** 用户重试以及恢复联网只修复缺失资源，不更改组件或用户的启停选择。 */
async function retry() {
  if (busy.value) return
  busy.value = true
  try {
    if (isExtension)
      await requestWidget({ type: 'widgetService', key: 'guest', service: 'pagePlugin', params: { action: 'retryRegistration' } })
    else await prepareInstalledComponents({ web: true, retry: true })
    await refresh()
  } catch (error) {
    if (!disposed)
      status.value = {
        errors: [{ id: '', name: '组件准备', message: error instanceof Error ? error.message : '重试失败，请稍后再试' }],
        reason: '',
      }
  } finally {
    busy.value = false
  }
}
function online() {
  void retry()
}
onMounted(() => {
  unwatch = watchStore((key) => {
    if (key === PREPARATION_KEY) void refresh()
  })
  window.addEventListener('online', online)
  void refresh()
})
onBeforeUnmount(() => {
  disposed = true
  unwatch?.()
  window.removeEventListener('online', online)
})
</script>

<template>
  <aside
    v-if="status && (status.errors.length || status.reason) && dismissed !== JSON.stringify(status)"
    class="component-preparation-notice"
    role="status"
  >
    <strong>部分组件尚未准备好</strong>
    <p v-for="error in status.errors" :key="error.id">{{ error.name }}：{{ error.message }}</p>
    <p v-if="status.reason">{{ status.reason }}</p>
    <button type="button" :disabled="busy" @click="retry">{{ busy ? '正在重试…' : '重试' }}</button>
    <button type="button" @click="dismissed = JSON.stringify(status)">暂时关闭</button>
  </aside>
</template>

<style scoped>
.component-preparation-notice {
  position: fixed;
  left: 24px;
  bottom: 24px;
  z-index: 1500;
  max-width: min(380px, calc(100vw - 48px));
  max-height: 45vh;
  overflow: auto;
  padding: 18px;
  border-radius: 12px;
  background: #fff;
  color: #26364a;
  box-shadow: 0 8px 32px #172a4630;
  font-size: 13px;
}
.component-preparation-notice p {
  margin: 8px 0;
  overflow-wrap: anywhere;
}
.component-preparation-notice button {
  margin: 6px 8px 0 0;
  padding: 6px 12px;
  border: 1px solid #dce5ef;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
:global(.dark) .component-preparation-notice {
  background: #1b2433;
  color: #e5edf8;
}
</style>
