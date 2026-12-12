<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { entrySpan, type DesktopEntry } from './layout'
import DesktopTextIcon from './DesktopTextIcon.vue'

const props = defineProps<{ entry: DesktopEntry; cell: number }>()
const emit = defineEmits<{ open: [entry: DesktopEntry, event?: MouseEvent] }>()
const failed = ref(false)
watch(
  () => props.entry.src,
  () => (failed.value = false),
)
const compact = computed(() => props.entry.size === '1x1' || !props.entry.size)
/** 文件夹预览与原版一致：单格缩略，多格按固定图标单元排布，保留子项跨度。 */
const folderStyle = computed(() => {
  const span = entrySpan(props.entry)
  return {
    '--xtab-folder-cell': (compact.value ? props.cell * 0.32 : props.cell) + 'px',
    '--xtab-folder-gap': (compact.value ? props.cell * 0.06 : 6) + 'px',
    '--xtab-folder-padding': (compact.value ? props.cell * 0.1 : span.cols === 1 || span.rows === 1 ? 0 : 8) + 'px',
  }
})
/** 原版只有工具图标及用户图标带背景时 contain，其余图片按 cover 裁切。 */
const imageStyle = computed(() => ({
  pointerEvents: 'none' as const,
  '--icon-bg-color': props.entry.background,
  '--icon-fit': /\/icons\/|\/tools-icon\/|user-website-icon-v2/.test(props.entry.src) && props.entry.background ? 'contain' : 'cover',
}))
/** 小文件夹整体打开；大文件夹允许直接点击子图标，组件仍由外层处理。 */
function openChild(event: MouseEvent, entry: DesktopEntry) {
  if (compact.value || entry.type === 'component') return
  event.stopPropagation()
  emit('open', entry, event)
}
</script>
<template>
  <!-- 组件内部本轮暂不迁移，保留已有占位；外层 DOM、尺寸与标题使用原版规则。 -->
  <span v-if="entry.type === 'component'" class="own-card" :class="'own-card-' + (entry.template || 'other')">
    <template v-if="entry.template === 'notes'"
      ><span class="own-card-head">{{ entry.name }}</span
      ><span class="own-card-body"
    /></template>
  </span>
  <div
    v-else-if="entry.type === 'folder'"
    class="app-item-folder xtab-folder-preview"
    :class="compact ? 'is-compact' : 'hover'"
    :style="folderStyle"
  >
    <li
      v-for="child in entry.children"
      :key="child.id"
      :style="{ gridColumn: `span ${entrySpan(child).cols}`, gridRow: `span ${entrySpan(child).rows}` }"
    >
      <section class="app-item-folder-section" :title="child.name" @click="openChild($event, child)">
        <DesktopTextIcon v-if="child.component" :text="child.name.slice(0, 2) || '组件'" background="#496780" />
        <DesktopIcon v-else :entry="child" :cell="cell" @open="(child, event) => emit('open', child, event)" />
      </section>
    </li>
  </div>
  <img
    v-else-if="entry.type === 'icon' && entry.src && !failed"
    class="app-item-img"
    :src="entry.src"
    :style="imageStyle"
    draggable="false"
    @error="failed = true"
  />
  <DesktopTextIcon
    v-else
    :text="entry.iconText || entry.name.slice(0, 2)"
    :background="entry.background || (failed ? '#fff' : undefined)"
  />
</template>
