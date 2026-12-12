<script setup lang="ts">
/* eslint-disable vue/no-mutating-props -- data 是主壳隔离草稿，仅由主壳发送变更快照。 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { resolvePickerWallpaper } from './wallpaper-local'
import SettingsSelect from './settings-select.vue'
import { SettingsSlider } from './settings-controls'
import { assetPath } from './layout'
import type { Json } from '../native-model'
const props = defineProps<{ data: Record<string, Json>; categories?: { id: string; name: string }[] }>()
const emit = defineEmits<{ wallpaper: [] }>()
const preview = ref('')
const previewError = ref('')
let previewSequence = 0
const isLocal = computed(
  () => ['local-image', 'local-video'].includes(String(props.data.source || '')) && String(props.data.src || '').startsWith('opfs:'),
)
/** 同原版复用本机壁纸解析，预览只读 OPFS，不把 blob 地址写回快照。 */
watch(
  () => [props.data.src, props.data.thumb],
  async () => {
    const sequence = ++previewSequence
    previewError.value = ''
    try {
      const media = await resolvePickerWallpaper(props.data)
      if (sequence === previewSequence) preview.value = assetPath(media.thumb || media.src)
    } catch (error) {
      if (sequence === previewSequence) {
        preview.value = ''
        previewError.value = String((error as Error).message || error)
      }
    }
  },
  { immediate: true },
)
onBeforeUnmount(() => {
  previewSequence++
})
const mask = computed({
  get: () => Number(props.data.mask || 0) * 100,
  set: (value) => {
    props.data.mask = Number((value / 100).toFixed(2))
  },
})
const selected = computed(() => (Array.isArray(props.data.autoCategory) ? props.data.autoCategory.filter(Boolean) : []))
const categories = computed(() =>
  props.categories?.length
    ? props.categories
    : [
        { id: '', name: '精选' },
        { id: 'bing', name: '必应' },
        { id: 'nature', name: '自然' },
        { id: 'city', name: '城市' },
        { id: 'space', name: '太空' },
        { id: 'animal', name: '动物' },
        { id: 'minimal', name: '极简' },
      ],
)
/** 分类选择只更新快照，由宿主现有轮换服务消费。 */
function category(id: string) {
  props.data.autoCategory = !id
    ? []
    : selected.value.includes(id)
      ? selected.value.filter((value) => value !== id)
      : [...selected.value, id]
}
/** 关闭自动壁纸时同步清空分类，与原版联动保持一致。 */
function setTime(value: string | number) {
  props.data.time = value
  if (!value) props.data.autoCategory = []
}
/** 使用浏览器下载当前图片，不参与桌面配置写入。 */
function download() {
  const link = document.createElement('a')
  link.href = assetPath(String(props.data.src || ''))
  link.download = String(props.data.name || 'wallpaper')
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  link.click()
}
</script>
<template>
  <!-- 壁纸预览、遮罩和轮换保留原版节点及字段。 -->
  <div data-v-067b0de8 class="setting-panel mt10">
    <h2 data-v-067b0de8>壁纸</h2>
    <div data-v-067b0de8 class="paper-img">
      <div v-if="data.type === 3" data-v-067b0de8 class="el-image h-full" :style="{ background: String(data.src || '') }"></div>
      <div v-else data-v-067b0de8 class="el-image"><img class="el-image__inner" :src="preview || undefined" alt="" /></div>
      <div data-v-067b0de8 class="wall-change d-flex-center"
        ><button data-v-067b0de8 @click="emit('wallpaper')">更换壁纸</button
        ><button v-if="!isLocal" data-v-067b0de8 @click="download">下载壁纸</button></div
      >
    </div>
    <SettingsSlider v-model="mask" title="遮罩浓度" :min="0" :max="90" unit="%" />
    <SettingsSlider
      :model-value="Number(data.blur || 0)"
      title="模糊度"
      :min="0"
      :max="40"
      unit="%"
      @update:model-value="data.blur = $event"
    />
  </div>
  <div data-v-067b0de8 class="setting-panel mt10">
    <div data-v-067b0de8 class="setting-li d-flex-between"
      >自动壁纸
      <SettingsSelect
        :model-value="Number(data.time || 0)"
        label="自动壁纸"
        style="width: 160px"
        :options="[0, 1, 2, 6, 12, 24].map((time) => ({ value: time, label: time ? `间隔${time}小时更换` : '不自动切换' }))"
        @update:model-value="setTime"
    /></div>
    <div data-v-067b0de8 class="mt10"
      ><div data-v-067b0de8 class="mb-2">随机壁纸类型</div
      ><ul data-v-067b0de8 class="category-tags"
        ><li
          v-for="item in categories"
          :key="item.id"
          data-v-067b0de8
          :class="{ active: item.id ? selected.includes(item.id) : !selected.length }"
          tabindex="0"
          @click="category(item.id)"
          @keydown.enter="category(item.id)"
          >{{ item.name }}</li
        ></ul
      ></div
    >
  </div>
</template>
