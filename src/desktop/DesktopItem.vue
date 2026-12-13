<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import type { DesktopEntry } from './layout'
import DesktopIcon from './DesktopIcon.vue'

const props = defineProps<{
  entry: DesktopEntry
  cell: number
  gap: number
  radius: number
  nameSize: number
  nameColor: string
  tag?: 'section' | 'li'
}>()
const emit = defineEmits<{
  open: [entry: DesktopEntry, event?: MouseEvent]
  menu: [event: MouseEvent, entry: DesktopEntry]
  resizeStart: [event: PointerEvent, entry: DesktopEntry]
}>()
/** 图标右键交给桌面菜单，防止再次冒泡为桌面空白菜单。 */
function onContextMenu(event: MouseEvent) {
  event.preventDefault()
  event.stopPropagation()
  emit('menu', event, props.entry)
}
/** 中键沿用原版新标签页行为。 */
function middleOpen(event: MouseEvent) {
  event.preventDefault()
  emit('open', props.entry, event)
}

/** 右下角手柄停留满 1 秒才允许拖拽，避免悬停或普通点击误触改尺寸。 */
const RESIZE_ARM_DELAY = 1000
const resizeArmed = ref(false)
let resizeTimer: ReturnType<typeof setTimeout> | undefined
function clearResizeTimer() {
  clearTimeout(resizeTimer)
  resizeTimer = undefined
}
function onResizeEnter() {
  clearResizeTimer()
  resizeTimer = setTimeout(() => {
    resizeArmed.value = true
    resizeTimer = undefined
  }, RESIZE_ARM_DELAY)
}
function onResizeLeave() {
  clearResizeTimer()
  resizeArmed.value = false
}
/** 按下时未停留满 1 秒不启动缩放，同时阻止桌面拖动与图标打开。 */
function onResizeDown(event: PointerEvent) {
  event.preventDefault()
  event.stopPropagation()
  if (!resizeArmed.value || event.button !== 0 || event.isPrimary === false) return
  emit('resizeStart', event, props.entry)
}
/** 添加图标占位不提供改尺寸手柄。 */
function resizeable() {
  return !props.entry.url.includes('xtab://add')
}
watch(
  () => props.entry.id,
  () => {
    clearResizeTimer()
    resizeArmed.value = false
  },
)
onBeforeUnmount(clearResizeTimer)
</script>
<template>
  <component
    :is="tag || 'section'"
    class="app-item app-item-duration"
    :data-dragid="entry.id"
    :data-pinned-id="entry.pinnedId"
    :data-draggable="entry.pinnedId ? 'false' : undefined"
    :data-xtab-folder="tag === 'li' ? '' : undefined"
    :aria-label="entry.name"
  >
    <!-- 原版点击与右键绑定在图标区域；标题不触发网址打开。 -->
    <div class="app-item-icon w-full h-full" @click="emit('open', entry, $event)" @contextmenu="onContextMenu" @mouseup.middle="middleOpen">
      <DesktopIcon class="w-full" :entry="entry" :cell="cell" @open="(child, event) => emit('open', child, event)" />
    </div>
    <p class="app-item-title d-elip" :data-xtab-folder="tag === 'li' ? '' : undefined">{{ entry.name }}</p>
    <!-- 右下角热区：停留 1 秒后高亮，按住拖动按格子改变尺寸。 -->
    <span
      v-if="resizeable()"
      class="desktop-resize-handle"
      :class="{ 'is-armed': resizeArmed }"
      title="停留 1 秒后拖动可调整尺寸"
      aria-label="调整尺寸，停留 1 秒后可拖动"
      @pointerenter="onResizeEnter"
      @pointerleave="onResizeLeave"
      @pointerdown="onResizeDown"
      @click.stop.prevent
    />
    <!-- iframe 内部保留组件交互，顶层移动手柄提供两种布局共同的拖动入口。 -->
    <span
      v-if="entry.type === 'component' && !entry.pinnedId && tag !== 'li'"
      class="desktop-move-handle"
      title="拖动组件"
      aria-label="拖动组件"
      >✥</span
    >
  </component>
</template>
