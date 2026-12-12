<script setup lang="ts">
import { computed } from 'vue'
import { Folder } from 'lucide-vue-next'
import type { DesktopEntry } from './layout'

const props = defineProps<{
  entry: DesktopEntry
  cell: number
  gap: number
  radius: number
  nameSize: number
  nameColor: string
}>()
const emit = defineEmits<{
  open: [entry: DesktopEntry]
  menu: [event: MouseEvent, entry: DesktopEntry]
  dragstart: [event: DragEvent, entry: DesktopEntry]
  dragend: []
  drop: [event: DragEvent, entry: DesktopEntry]
}>()

/** 组件卡片与图标都可拖动排序；拖动数据由外层统一处理。 */
function onDragStart(event: DragEvent) {
  event.dataTransfer?.setData('text/plain', props.entry.id)
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
  emit('dragstart', event, props.entry)
}
/** 右键交给外层判断菜单内容（图标、文件夹、组件各不相同）。 */
function onContextMenu(event: MouseEvent) {
  event.preventDefault()
  emit('menu', event, props.entry)
}
/** 图标之间互相接收拖动，用于排序、合并文件夹与移入文件夹。 */
function onDrop(event: DragEvent) {
  event.preventDefault()
  event.stopPropagation()
  emit('drop', event, props.entry)
}

/** 图片图标：原版 view=1 使用自定义图片，其余按文字图标绘制。 */
const imageIcon = computed(() => props.entry.view === 1 && !!props.entry.src)
/** 文件夹取前四个子项首字，取不到时退回文件夹图标。 */
const folderGlyphs = computed(() => props.entry.children.slice(0, 4).map((child) => ({ id: child.id, glyph: child.name.slice(0, 1) })))
/** 文字图标按格子高度等比缩放字号，保持与原版 60px 格子下的 22px 观感一致。 */
const textFontSize = computed(() => (22 * props.cell) / 60)
/**
 * 文字图标的缩放：原版从 0.94 起，文字超出格子 80% 宽时按 0.9 递减，
 * 这里按字数近似还原（2 字 0.94、3 字约 0.85，更多继续缩小）。
 */
const textScale = computed(() => {
  const length = [...(props.entry.iconText || props.entry.name)].length
  return length <= 2 ? 0.94 : length === 3 ? 0.849 : length === 4 ? 0.62 : 0.55
})
/** 组件卡片字号随卡片宽度缩放，原版 330px 宽时为 24px。 */
const cardFontSize = computed(() => (24 * (props.cell * 4 + props.gap * 3)) / 330)
</script>
<template>
  <button
    class="own-entry"
    :class="['own-entry-' + entry.type, { 'own-entry-image': imageIcon, 'own-entry-text': !imageIcon }]"
    :aria-label="entry.name"
    draggable="true"
    @click="emit('open', entry)"
    @contextmenu="onContextMenu"
    @dragstart="onDragStart"
    @dragend="emit('dragend')"
    @dragover.prevent
    @drop="onDrop"
  >
    <span class="own-box" :style="{ borderRadius: radius + 'px', background: entry.background || 'rgba(255,255,255,.14)' }">
      <!-- 组件卡片：自研运行时尚未接入组件内部，先保持与原版一致的卡片尺寸与圆角。 -->
      <span v-if="entry.type === 'component'" class="own-card" :style="{ fontSize: cardFontSize + 'px' }">
        <span class="own-card-name">{{ entry.name }}</span>
        <span class="own-card-hint">组件接入中</span>
      </span>
      <img v-else-if="imageIcon" :src="entry.src" :alt="entry.name" draggable="false" />
      <template v-else-if="entry.type === 'folder'">
        <span v-if="folderGlyphs.length" class="own-folder-grid"
          ><span v-for="child in folderGlyphs" :key="child.id">{{ child.glyph }}</span></span
        >
        <Folder v-else :size="Math.round(cell / 2.4)" />
      </template>
      <span
        v-else
        class="own-text"
        :style="{ fontSize: textFontSize + 'px', top: (19 * cell) / 60 + 'px', transform: `translateX(-50%) scale(${textScale})` }"
        >{{ entry.iconText || entry.name }}</span
      >
    </span>
    <!-- 图标名与原版一致：绝对定位到图标下方，宽度为格子加一个间距并居中。 -->
    <span
      v-if="entry.type !== 'component'"
      class="own-name"
      :style="{
        top: cell + 'px',
        width: `calc(100% + ${gap}px)`,
        marginLeft: -(gap / 2) + 'px',
        fontSize: nameSize + 'px',
        color: nameColor,
      }"
      >{{ entry.name }}</span
    >
  </button>
</template>
