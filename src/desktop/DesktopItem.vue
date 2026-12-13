<script setup lang="ts">
import type { DesktopEntry } from './layout'
import type { ResizeEdge } from './resize-model'
import { computed } from 'vue'
import { isNativeWidget } from './native-widgets'
import DesktopIcon from './DesktopIcon.vue'

const props = defineProps<{
  entry: DesktopEntry
  cell: number
  gap: number
  radius: number
  nameSize: number
  nameColor: string
  tag?: 'section' | 'li'
  /** 右键「修改尺寸」激活后显示四边拖拽框。 */
  resizing?: boolean
  /** 正在拖动边框：加亮边框并按当前格数显示提示。 */
  dragging?: boolean
  badge?: string
}>()
const emit = defineEmits<{
  open: [entry: DesktopEntry, event?: MouseEvent]
  menu: [event: MouseEvent, entry: DesktopEntry]
  resizeEdge: [event: PointerEvent, entry: DesktopEntry, edge: ResizeEdge]
}>()
/** 原生组件卡片不需要标题与悬浮拖动角，交互由组件自身负责。 */
const nativeWidget = computed(() => props.entry.type === 'component' && isNativeWidget(props.entry.template))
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

/** 四条边的拖拽热区，左右改宽度、上下改高度。 */
const edges: ResizeEdge[] = ['top', 'right', 'bottom', 'left']
const edgeLabels: Record<ResizeEdge, string> = {
  top: '上边',
  right: '右边',
  bottom: '下边',
  left: '左边',
}
/** 按下边框即开始尺寸会话，阻止桌面拖动与图标打开。 */
function onResizeDown(event: PointerEvent, edge: ResizeEdge) {
  if (event.button !== 0 || event.isPrimary === false) return
  event.preventDefault()
  event.stopPropagation()
  emit('resizeEdge', event, props.entry, edge)
}
</script>
<template>
  <component
    :is="tag || 'section'"
    class="app-item app-item-duration"
    :class="{ 'is-resize-target': resizing, 'is-resizing': dragging, 'is-native-widget': nativeWidget }"
    :data-dragid="entry.id"
    :data-pinned-id="entry.pinnedId"
    :data-draggable="entry.pinnedId || resizing ? 'false' : undefined"
    :data-xtab-folder="tag === 'li' ? '' : undefined"
    :aria-label="entry.name"
  >
    <!-- 原版点击与右键绑定在图标区域；标题不触发网址打开。 -->
    <div class="app-item-icon w-full h-full" @click="emit('open', entry, $event)" @contextmenu="onContextMenu" @mouseup.middle="middleOpen">
      <DesktopIcon class="w-full" :entry="entry" :cell="cell" @open="(child, event) => emit('open', child, event)" />
    </div>
    <p v-if="!nativeWidget" class="app-item-title d-elip" :data-xtab-folder="tag === 'li' ? '' : undefined">{{ entry.name }}</p>
    <!-- 菜单激活后的四边拖拽框：只有边框接收指针，图标内部仍保持原交互。 -->
    <template v-if="resizing && !entry.url.includes('xtab://add')">
      <span
        v-for="edge in edges"
        :key="edge"
        class="app-item-resize-edge"
        :data-edge="edge"
        :aria-label="`拖动${edgeLabels[edge]}调整尺寸`"
        @pointerdown="onResizeDown($event, edge)"
        @click.stop.prevent
      />
      <!-- 拖动时显示实时宽高格数，不接收指针事件。 -->
      <span v-if="dragging" class="app-item-resize-badge">{{ badge }}</span>
    </template>
  </component>
</template>
