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
  open: [entry: DesktopEntry]
  menu: [event: MouseEvent, entry: DesktopEntry]
  dragstart: [event: DragEvent, entry: DesktopEntry]
  dragend: []
  drop: [event: DragEvent, entry: DesktopEntry]
}>()
/** 原版条目为 section / 图标 div / 标题 p，事件留在条目上，不引入 button 默认样式。 */
function onDragStart(event: DragEvent) {
  event.dataTransfer?.setData('text/plain', props.entry.id)
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
  emit('dragstart', event, props.entry)
}
/** 图标右键交给桌面菜单，防止再次冒泡为桌面空白菜单。 */
function onContextMenu(event: MouseEvent) {
  event.preventDefault()
  event.stopPropagation()
  emit('menu', event, props.entry)
}
/** 保留现有移动数据链路，接收目标阻止空白网格重复处理。 */
function onDrop(event: DragEvent) {
  event.preventDefault()
  event.stopPropagation()
  emit('drop', event, props.entry)
}
</script>
<template>
  <component
    :is="tag || 'section'"
    class="app-item app-item-duration"
    :data-dragid="entry.id"
    :data-v-d4b44ddd="tag === 'li' ? '' : undefined"
    :aria-label="entry.name"
    draggable="true"
    @click="emit('open', entry)"
    @contextmenu="onContextMenu"
    @dragstart="onDragStart"
    @dragend="emit('dragend')"
    @dragover.prevent
    @drop="onDrop"
  >
    <div class="app-item-icon w-full h-full"><DesktopIcon class="w-full" :entry="entry" :cell="cell" @open="emit('open', $event)" /></div>
    <p class="app-item-title d-elip" :data-v-d4b44ddd="tag === 'li' ? '' : undefined">{{ entry.name }}</p>
  </component>
</template>
