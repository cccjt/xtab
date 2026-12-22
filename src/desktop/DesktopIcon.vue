<script setup lang="ts">
import { computed, inject, onScopeDispose, ref, watch, type Ref } from 'vue'
import { entrySpan, type DesktopEntry } from './layout'
import { folderPreviewMetrics } from './folder-preview'
import DesktopTextIcon from './DesktopTextIcon.vue'
import ScriptWidget from '../../native/script-widget.js'
import NativeOfficialWidget from './NativeOfficialWidget.vue'
import { builtinWidgetKind } from '../../native/builtin-widget-kind.js'
import './script-widget.css'
import { useMediaImages } from './media-images'
import { createIconPreviewSession } from './icon-preview'
import { isWebAppEntry } from '../webapp-entry'

const props = defineProps<{ entry: DesktopEntry; cell: number; visible?: boolean }>()
const webApp = computed(() => isWebAppEntry(props.entry))
const emit = defineEmits<{ open: [entry: DesktopEntry, event?: MouseEvent] }>()
const failed = ref(false)
const images = useMediaImages(() => (props.entry.type === 'icon' ? [props.entry.src] : []))
const owner = inject<Ref<string>>('xtab-media-owner', ref('guest'))
const imageSource = ref('')
// 普通网站图标同步显示小图，完整文件异步校验/解码期间保持原图不闪换。
const preview = createIconPreviewSession((value) => {
  imageSource.value = value
})
watch(
  () => [owner.value, props.entry.id, props.entry.type, props.entry.src, images.value[props.entry.src]],
  () => {
    const icon = props.entry.type === 'icon'
    preview.update(owner.value, icon ? props.entry.id : '', icon ? props.entry.src : '', icon ? images.value[props.entry.src] || '' : '')
  },
  { immediate: true, flush: 'sync' },
)
onScopeDispose(() => preview.dispose())
watch(imageSource, () => (failed.value = false))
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
  <!-- 时间和搜索随扩展编译，首帧直接渲染；其他云组件仍交给沙箱。 -->
  <NativeOfficialWidget
    v-if="builtinWidgetKind(entry)"
    :key="owner + ':' + entry.id + ':' + (entry.scriptStorageId || '') + ':' + entry.config?.scriptUid"
    :entry="entry"
  />
  <!-- 静态 Web 应用只显示图标入口，点击由外层打开整页应用，不创建桌面卡片沙箱。 -->
  <DesktopTextIcon v-else-if="webApp" :text="(entry.name || '').slice(0, 2)" background="#0f766e" />
  <ScriptWidget v-else-if="entry.type === 'component' && entry.component === 'xtabScript'" :data="entry" :visible="visible !== false" />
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
        <DesktopTextIcon v-if="child.component" :text="(child.name || '').slice(0, 2)" background="#496780" />
        <DesktopIcon v-else :entry="child" :cell="cell" :visible="visible" @open="(child, event) => emit('open', child, event)" />
      </section>
    </li>
  </div>
  <img
    v-else-if="entry.type === 'icon' && imageSource && !failed"
    class="app-item-img"
    :src="imageSource"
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
