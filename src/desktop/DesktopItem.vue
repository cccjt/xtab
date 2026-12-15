<script setup lang="ts">
import type { DesktopEntry } from './layout'
import { computed } from 'vue'
import { isOfficialWidgetTemplate } from './official-widgets'
import DesktopIcon from './DesktopIcon.vue'

const props = defineProps<{
  entry: DesktopEntry
  cell: number
  gap: number
  radius: number
  nameSize: number
  nameColor: string
  tag?: 'section' | 'li'
  /** 尺寸预览中：保留宽高过渡，边框与手柄交给框选层。 */
  dragging?: boolean
}>()
const emit = defineEmits<{
  open: [entry: DesktopEntry, event?: MouseEvent]
  menu: [event: MouseEvent, entry: DesktopEntry]
}>()
/** 旧快照的官方内置卡片不需要标题与悬浮拖动角，交互由组件自身负责。 */
const legacyOfficialCard = computed(() => props.entry.type === 'component' && isOfficialWidgetTemplate(props.entry.template))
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
    :class="{ 'is-resizing': dragging, 'is-legacy-official': legacyOfficialCard }"
    :data-dragid="entry.id"
    :data-xtab-folder="tag === 'li' ? '' : undefined"
    :aria-label="entry.name"
  >
    <!-- 原版点击与右键绑定在图标区域；标题不触发网址打开。 -->
    <div class="app-item-icon w-full h-full" @click="emit('open', entry, $event)" @contextmenu="onContextMenu" @mouseup.middle="middleOpen">
      <DesktopIcon class="w-full" :entry="entry" :cell="cell" @open="(child, event) => emit('open', child, event)" />
    </div>
    <p v-if="!legacyOfficialCard" class="app-item-title d-elip" :data-xtab-folder="tag === 'li' ? '' : undefined">{{ entry.name }}</p>
  </component>
</template>
