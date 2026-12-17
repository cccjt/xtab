<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { DesktopEntry } from './layout'
import { builtinWidgetKind } from '../../native/builtin-widget-kind.js'
import { registerCardMenu, unregisterCardMenu } from '../../native/script-card-menu.js'
import { createNativeWidgetStorage } from './native-widget-storage'
import { watchStore } from '../storage'
import NativeClock from './NativeClock.vue'
import NativeSearch from './NativeSearch.vue'

const props = defineProps<{ entry: DesktopEntry }>()
const kind = computed(() => builtinWidgetKind(props.entry))
const settingsOpen = ref(false),
  error = ref('')
const component = props.entry.scriptStorageId || props.entry.id
const initial = props.entry.config?.scriptStorage
// 仍走宿主本地服务，纳入配置同步和导入清理；绝不执行配置里的 sourceScript。
const storage = createNativeWidgetStorage(
  component,
  initial && typeof initial === 'object' && !Array.isArray(initial) ? initial : {},
  (name, params) =>
    (window as unknown as { __XTAB_SERVICE: (name: string, params: Record<string, any>) => Promise<any> }).__XTAB_SERVICE(name, params),
  (reason) => {
    error.value = String(reason instanceof Error ? reason.message : reason)
  },
)
const values = storage.values
const data = computed(() => {
  const value = props.entry.config?.scriptData
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
})
const stopWatch = watchStore((key) => {
  if (key === 'script-storage:' + component) void storage.refresh()
})
const menuId = 'native-settings-' + crypto.randomUUID()
const enabled = computed(() => props.entry.config?.scriptEnabled !== false)
// 设置入口与桌面现有右键菜单共用，禁用/删除时移除回调和监听。
watch(
  enabled,
  (value) => {
    unregisterCardMenu(props.entry.id, menuId)
    if (value)
      registerCardMenu(props.entry.id, { id: menuId, label: '设置', divider: true }, () => {
        settingsOpen.value = true
      })
    else settingsOpen.value = false
  },
  { immediate: true },
)
onBeforeUnmount(() => {
  storage.dispose()
  stopWatch()
  unregisterCardMenu(props.entry.id, menuId)
})
/** 子组件只保存本地 JSON；失败保留当前编辑并给出提示。 */
function save(key: string, value: unknown) {
  error.value = ''
  void storage.setItem(key, value).catch(() => {})
}
</script>
<template>
  <div class="native-official-widget" :data-native-widget="kind" @click.stop @pointerdown.stop @keydown.stop>
    <component
      :is="kind === 'clock' ? NativeClock : NativeSearch"
      v-if="enabled"
      :data="data"
      :values="values"
      :settings-open="settingsOpen"
      @save="save"
      @close="settingsOpen = false"
    />
    <span v-else class="native-widget-disabled">组件已暂停</span>
    <div v-if="error" class="native-widget-error" role="alert" @click="error = ''">{{ error }}</div>
  </div>
</template>
<style scoped>
.native-official-widget {
  position: relative;
  width: 100%;
  height: 100%;
}
.native-widget-disabled {
  display: grid;
  height: 100%;
  place-items: center;
  font-size: 12px;
}
.native-widget-error {
  position: absolute;
  bottom: 0;
  padding: 4px;
  background: #fff1f0;
  color: #b42318;
  font-size: 12px;
}
</style>
