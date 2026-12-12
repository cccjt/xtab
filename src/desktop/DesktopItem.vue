<script setup lang="ts">
import { computed } from 'vue'
import { Folder } from 'lucide-vue-next'
import type { DesktopEntry } from './layout'

const props = defineProps<{ entry: DesktopEntry }>()
const emit = defineEmits<{ open: [entry: DesktopEntry] }>()

/** 文件夹用子项首字母拼出四宫格，取不到时退回文件夹图标。 */
const folderGlyphs = computed(() => props.entry.children.slice(0, 4).map((child) => ({ id: child.id, glyph: child.name.slice(0, 1) })))
/** 组件卡片显示模板名，替换掉内部标识，便于自研阶段核对映射。 */
const templateLabel = computed(() => {
  const labels: Record<string, string> = {
    weather: '天气',
    calendar: '日历',
    topsearch: '热搜榜',
    notes: '备忘录',
    todo: '待办',
    countdown: '倒数日',
  }
  return labels[props.entry.template] || props.entry.name
})
/** 有自定义图标就渲染图片，否则用名称首字兜底，避免空白方块。 */
const showImage = computed(() => !!props.entry.src && props.entry.type === 'icon')
</script>
<template>
  <button class="own-entry" :class="['own-entry-' + entry.type]" :aria-label="entry.name" @click="emit('open', entry)">
    <span v-if="entry.type === 'component'" class="own-card">
      <span class="own-card-name">{{ templateLabel }}</span>
      <span class="own-card-hint">自研运行时 · 组件接入中</span>
    </span>
    <template v-else>
      <span class="own-icon" :style="{ background: entry.background || 'rgba(255,255,255,.14)' }">
        <img v-if="showImage" :src="entry.src" :alt="entry.name" draggable="false" />
        <template v-else-if="entry.type === 'folder'">
          <span v-if="folderGlyphs.length" class="own-folder-grid"
            ><span v-for="child in folderGlyphs" :key="child.id">{{ child.glyph }}</span></span
          >
          <Folder v-else :size="24" />
        </template>
        <template v-else>{{ entry.name.slice(0, 1) }}</template>
      </span>
      <span class="own-name">{{ entry.name }}</span>
    </template>
  </button>
</template>
