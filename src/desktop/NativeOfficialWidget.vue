<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import type { DesktopEntry } from './layout'
import { builtinWidgetKind } from '../../native/builtin-widget-kind.js'
import { registerCardMenu, unregisterCardMenu } from '../../native/script-card-menu.js'
import { createNativeWidgetStorage } from './native-widget-storage'
import { watchStore } from '../storage'
import NativeClock from './NativeClock.vue'
import NativeSearch from './NativeSearch.vue'
import { friendlyError } from '../friendly-error'
import { isNativeWidgetDragControl } from './native-widget-drag'

const props = defineProps<{ entry: DesktopEntry }>()
const kind = computed(() => builtinWidgetKind(props.entry))
const settingsOpen = ref(false),
  error = ref('')
const component = props.entry.scriptStorageId || props.entry.id
// 初始设置来自统一组件配置，运行期偏好保存在独立本地存储；配置文档不携带业务数据。
const componentConfig = inject<Ref<Record<string, any>> | undefined>('xtab-component-config', undefined)
const initial = {}
const storage = createNativeWidgetStorage(
  component,
  initial,
  (name, params) =>
    (window as unknown as { __XTAB_SERVICE: (name: string, params: Record<string, any>) => Promise<any> }).__XTAB_SERVICE(name, params),
  (reason) => {
    error.value = friendlyError(reason, '组件加载失败')
  },
)
const values = storage.values
const data = computed(() => {
  const config = componentConfig?.value || {}
  if (kind.value === 'clock') return { timeJson: JSON.stringify(config.clock || {}) }
  if (kind.value === 'search') return { searchJson: JSON.stringify(config.search || {}) }
  return {}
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
/** 输入框、按钮与下拉浮层独占按下事件，其余空白区域允许桌面拖拽移动卡片。 */
function onPointerDown(event: PointerEvent) {
  if (isNativeWidgetDragControl(event.target)) event.stopPropagation()
}
</script>
<template>
  <div class="native-official-widget" :data-native-widget="kind" @click.stop @pointerdown="onPointerDown" @keydown.stop>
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
