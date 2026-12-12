<script setup lang="ts">
import { onBeforeUnmount, onMounted, watch } from 'vue'
import type { Desktop, Json } from '../native-model'
import type { WallpaperPickerService } from './wallpaper-picker'
import { createWallpaperRotation } from './wallpaper-rotation'

const props = defineProps<{ desktop: Desktop; namespace: string; service?: WallpaperPickerService }>()
const emit = defineEmits<{ change: [snapshot: Desktop]; error: [message: string] }>()
let rotation: ReturnType<typeof createWallpaperRotation> | undefined
/** 原版仅页面初始化时检查更新，不额外增加分钟轮询或后台计时器。 */
function check() {
  void rotation?.tick()
}
function connect() {
  rotation?.dispose()
  rotation = createWallpaperRotation({
    desktop: () => props.desktop,
    namespace: props.namespace,
    service: props.service,
    change: (snapshot) => emit('change', snapshot),
    error: (message) => emit('error', message),
  })
  check()
}
watch(() => props.namespace, connect)
watch(
  () => (props.desktop.baseConfig.wallpaper as Record<string, Json>)?.time,
  () => rotation?.configured(),
)
onMounted(connect)
onBeforeUnmount(() => rotation?.dispose())
</script>
<template><template v-if="false" /></template>
