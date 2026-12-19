<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue'
import { isExtension, requestWidget } from '../bridge'
import { readStore, watchStore } from '../storage'
import { PREPARATION_KEY, prepareInstalledComponents, type PreparationStatus } from '../component-preparation'
import { PERMISSION_REASON } from '../page-plugins/register'

const status = ref<PreparationStatus>(),
  busy = ref(false),
  dismissed = ref(''),
  message = ref('')
let disposed = false,
  unwatch: (() => void) | undefined
/** 未授权用户脚本时重试不会改变结果，只能由用户到扩展详情页手动开启。 */
const permissionBlocked = computed(() => status.value?.reason === PERMISSION_REASON)
/** 提示可见时才自动检测，用户关闭后不再打扰当前页面。 */
const visible = computed(
  () => !!status.value && (!!status.value.errors.length || !!status.value.reason) && dismissed.value !== JSON.stringify(status.value),
)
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
/** 浏览器设置只能由用户手动授权，这里只打开当前扩展的详情入口。 */
async function openSettings() {
  message.value = ''
  if (!isExtension) return
  try {
    const scheme = /Edg\//.test(navigator.userAgent) ? 'edge' : 'chrome'
    await globalThis.chrome.tabs.create({
      url: /Firefox\//.test(navigator.userAgent) ? 'about:addons' : `${scheme}://extensions/?id=${encodeURIComponent(globalThis.chrome.runtime.id)}`,
    })
  } catch {
    message.value = '请手动打开浏览器的扩展管理，找到 xTab 后进入详情。'
  }
}
function online() {
  void retry()
}
/** 从扩展详情页返回时自动检测，权限开启后不需要用户再点一次。 */
function onFocus() {
  if (visible.value && permissionBlocked.value) void retry()
}
onMounted(() => {
  unwatch = watchStore((key) => {
    if (key === PREPARATION_KEY) void refresh()
  })
  window.addEventListener('online', online)
  window.addEventListener('focus', onFocus)
  void refresh()
})
onBeforeUnmount(() => {
  disposed = true
  unwatch?.()
  window.removeEventListener('online', online)
  window.removeEventListener('focus', onFocus)
})
</script>

<template>
  <aside v-if="visible" class="component-preparation-notice" role="status">
    <strong>部分组件尚未准备好</strong>
    <p v-for="error in status?.errors || []" :key="error.id">{{ error.name }}：{{ error.message }}</p>
    <p v-if="status?.reason">{{ status.reason }}</p>
    <p v-if="message" class="component-preparation-message">{{ message }}</p>
    <button v-if="permissionBlocked" type="button" @click="openSettings">去打开</button>
    <button v-if="!permissionBlocked || status?.errors.length" type="button" :disabled="busy" @click="retry">{{
      busy ? '正在重试…' : '重试'
    }}</button>
    <button type="button" @click="dismissed = JSON.stringify(status)">暂时关闭</button>
  </aside>
</template>

<style scoped>
.component-preparation-notice {
  position: fixed;
  left: 24px;
  bottom: 24px;
  /* 组件准备提示需要盖住「等待 AI 申请连接」状态条（9000），仍低于全局弹层与菜单。 */
  z-index: 9100;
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
.component-preparation-notice .component-preparation-message {
  color: #a85516;
}
:global(.dark) .component-preparation-notice {
  background: #1b2433;
  color: #e5edf8;
}
</style>
