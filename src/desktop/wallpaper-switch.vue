<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import type { Desktop, Json } from '../native-model'
import { friendlyError } from '../friendly-error'
import { preloadPickerWallpaper, switchDesktopWallpaper, type WallpaperPickerService } from './wallpaper-picker'

const props = defineProps<{ desktop: Desktop; service?: WallpaperPickerService; settingsVisible?: boolean }>()
const emit = defineEmits<{ change: [desktop: Desktop]; error: [message: string] }>()
const spin = ref(0),
  busy = ref(false),
  message = ref('')
const right = computed(() =>
  props.settingsVisible
    ? '474px'
    : ((props.desktop.baseConfig.sidebar || {}) as Record<string, Json>).placement === 'right'
      ? 'calc(24px + var(--sidebar-width))'
      : '24px',
)
let mounted = true
/** 原版风车旋转和真实随机图库请求合并；下载失败保留上一张壁纸。 */
async function next() {
  if (busy.value) return
  spin.value++
  busy.value = true
  message.value = ''
  try {
    const snapshot = await switchDesktopWallpaper(props.desktop, props.service)
    if (snapshot === props.desktop) return
    const wall = snapshot.baseConfig.wallpaper as Record<string, Json>
    const item = {
      id: String(wall.src),
      src: String(wall.src),
      thumb: String(wall.thumb),
      name: String(wall.name),
      type: Number(wall.type),
      source: String(wall.source),
    }
    await preloadPickerWallpaper(item)
    // 下载期间其他桌面操作可能已保存，落图只合并最新快照的壁纸字段。
    if (mounted) {
      const latest = JSON.parse(JSON.stringify(props.desktop)) as Desktop
      latest.baseConfig.wallpaper = {
        ...(latest.baseConfig.wallpaper as Record<string, Json>),
        src: wall.src!,
        thumb: wall.thumb!,
        type: 1,
      }
      emit('change', latest)
    }
  } catch (error) {
    if (mounted) {
      message.value = friendlyError(error, '壁纸切换失败')
      emit('error', message.value)
    }
  } finally {
    busy.value = false
  }
}
onBeforeUnmount(() => {
  mounted = false
})
</script>
<template>
  <!-- 原版 HomeSwitchWallpaper 的节点、路径及旋转样式。 -->
  <div class="switch-wallpaper fixed z-10 right-6 bottom-0 flex flex-col items-center" data-xtab-wallpaper-switch :style="{ right }">
    <i
      :key="spin"
      class="switch-wallpaper cursor-pointer z-10 relative"
      :class="{ spinning: spin > 0 }"
      data-xtab-wallpaper-switch
      role="button"
      tabindex="0"
      title="切换壁纸"
      :aria-busy="busy"
      @click="next"
      @keydown.enter="next"
    >
      <i class="d-icon" style="font-size: 42px; width: 42px; height: 42px"
        ><svg class="icon" viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg" width="42" height="42">
          <path
            d="M256 232.618667c141.312 0 256 114.688 256 256V512H23.424A23.466667 23.466667 0 0 1 0 488.618667c0-141.312 114.688-256 256-256z"
            fill="#FBBB05"
          />
          <path
            d="M791.424 256c0 141.312-114.688 256-256 256H512V23.424A23.466667 23.466667 0 0 1 535.424 0c141.312 0 256 114.688 256 256z"
            fill="#E94335"
          />
          <path
            d="M768 791.424c-141.312 0-256-114.688-256-256V512h488.576a23.466667 23.466667 0 0 1 23.424 23.424c0 141.312-114.688 256-256 256z"
            fill="#4285F4"
          />
          <path
            d="M232.618667 768c0-141.312 114.688-256 256-256H512v488.576a23.466667 23.466667 0 0 1-23.381333 23.424c-141.312 0-256-114.688-256-256z"
            fill="#0F9D58"
          /></svg
      ></i>
    </i>
    <span class="w-1 bg-slate-100 h-[50px] z-0 relative mt-[-21px]" data-xtab-wallpaper-switch />
    <p v-if="message" role="alert" class="wallpaper-switch-error" @click="message = ''">{{ message }}</p>
  </div>
</template>
<style scoped>
/* 原版静态副本及局部工具类，避免依赖全量 tailwind。 */
.switch-wallpaper[data-xtab-wallpaper-switch] {
  animation: xtab-wallpaper-switch-enter 0.3s ease-in-out;
}
i.switch-wallpaper[data-xtab-wallpaper-switch] {
  transform: rotate(45deg);
  transform-origin: center;
  animation: none;
}
i.switch-wallpaper.spinning[data-xtab-wallpaper-switch] {
  animation: xtab-wallpaper-switch-spin 2.2s cubic-bezier(0.12, 0.7, 0.1, 1) forwards;
}
@keyframes xtab-wallpaper-switch-enter {
  0% {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}
@keyframes xtab-wallpaper-switch-spin {
  0% {
    transform: rotate(45deg);
  }
  to {
    transform: rotate(-315deg);
  }
}
div.switch-wallpaper {
  position: fixed;
  z-index: 10;
  bottom: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
}
i.switch-wallpaper {
  position: relative;
  z-index: 10;
  cursor: pointer;
  display: block;
  line-height: 0;
}
.d-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
div.switch-wallpaper > span {
  position: relative;
  z-index: 0;
  width: 4px;
  height: 50px;
  margin-top: -21px;
  background: #f1f5f9;
}
.wallpaper-switch-error {
  position: absolute;
  right: 0;
  bottom: 85px;
  background: #292929dc;
  color: #fff;
  border-radius: 8px;
  padding: 8px 12px;
  width: max-content;
  max-width: 280px;
  font-size: 13px;
  cursor: pointer;
}
</style>
