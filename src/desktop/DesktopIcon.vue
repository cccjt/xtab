<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { entrySpan, type DesktopEntry } from './layout'
import { folderPreviewMetrics } from './folder-preview'
import DesktopTextIcon from './DesktopTextIcon.vue'
import DesktopClockCard from './DesktopClockCard.vue'
import DesktopSearchCard from './DesktopSearchCard.vue'
import ScriptWidget from '../../native/script-widget.js'
import './script-widget.css'
import { useMediaImages } from './media-images'

const props = defineProps<{ entry: DesktopEntry; cell: number }>()
const emit = defineEmits<{ open: [entry: DesktopEntry, event?: MouseEvent] }>()
const failed = ref(false)
const images = useMediaImages(() => [props.entry.src])
watch(
  () => images.value[props.entry.src],
  () => (failed.value = false),
)
const folderMetrics = computed(() => folderPreviewMetrics(props.entry, props.cell))
const compact = computed(() => folderMetrics.value.compact)
/** 多格文件夹使用缩略单元，子项跨度和直接点击行为保持不变。 */
const folderStyle = computed(() => {
  const metrics = folderMetrics.value
  return {
    '--xtab-folder-cell': metrics.cell + 'px',
    '--xtab-folder-gap': metrics.gap + 'px',
    '--xtab-folder-padding': metrics.padding + 'px',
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
  <!-- 外置组件交给正式沙箱执行器，沿用实例标识和本机 ZIP 缓存。 -->
  <ScriptWidget v-if="entry.type === 'component' && entry.component === 'xtabScript'" :data="entry" />
  <!-- 时钟与搜索框由 Vue 原生渲染，不进入脚本沙箱。 -->
  <DesktopClockCard v-else-if="entry.type === 'component' && entry.template === 'native-clock'" />
  <DesktopSearchCard v-else-if="entry.type === 'component' && entry.template === 'native-search'" />
  <span v-else-if="entry.type === 'component'" class="own-card" :class="'own-card-' + (entry.template || 'other')">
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
    v-else-if="entry.type === 'icon' && images[entry.src] && !failed"
    class="app-item-img"
    :src="images[entry.src]"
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
