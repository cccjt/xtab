<script setup lang="ts">
import { computed, ref, watch } from 'vue'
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

/** 图片图标：原版在有条目图片时直接用图片；没有图片才退回文字图标（加载失败时也会退文字）。 */
const imageIcon = computed(() => props.entry.type === 'icon' && !!props.entry.src)
/** 图片加载失败时退回文字图标，避免出现空白方块。 */
const imageFailed = ref(false)
watch(
  () => props.entry.src,
  () => (imageFailed.value = false),
)
/** 实际按图片渲染：有地址且没有加载失败。 */
const showImage = computed(() => imageIcon.value && !imageFailed.value)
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
</script>
<template>
  <button
    class="own-entry"
    :class="['own-entry-' + entry.type, { 'own-entry-image': showImage, 'own-entry-text': !showImage }]"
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
      <!-- 组件卡片：只还原原版外壳（圆角、底色、备忘录标题条），卡片内容按需求暂不实现。 -->
      <span v-if="entry.type === 'component'" class="own-card" :class="'own-card-' + (entry.template || 'other')">
        <template v-if="entry.template === 'notes'">
          <span class="own-card-head">{{ entry.name }}</span>
          <span class="own-card-body" />
        </template>
      </span>
      <img v-else-if="showImage" :src="entry.src" :alt="entry.name" draggable="false" @error="imageFailed = true" />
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
