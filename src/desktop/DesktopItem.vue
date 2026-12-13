<script setup lang="ts">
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
