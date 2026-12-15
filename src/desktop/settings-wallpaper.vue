<script setup lang="ts">
/* eslint-disable vue/no-mutating-props -- data 是主壳隔离草稿，仅由主壳发送变更快照。 */
import { computed, inject, onBeforeUnmount, ref, watch } from 'vue'
import { Clock, Contrast, Image, Tags, Waves } from 'lucide-vue-next'
import { officialPreviewId, resolveWallpaperPreview } from './wallpaper-preview'
import SettingsSelect from './settings-select.vue'
import { SettingsSlider } from './settings-controls'
import type { Json } from '../native-model'
const props = defineProps<{ data: Record<string, Json>; categories?: { id: string; name: string }[] }>()
const emit = defineEmits<{ wallpaper: [] }>()
const mediaOwner = inject('xtab-media-owner', ref('guest'))
const preview = ref('')
const mediaSource = ref('')
const mediaType = ref(Number(props.data.type) || 1)
const previewError = ref('')
let previewSequence = 0
let renewedAfterFailure = false
const isLocal = computed(
  () => ['local-image', 'local-video'].includes(String(props.data.source || '')) && String(props.data.src || '').startsWith('opfs:'),
)
/** 媒体类型与显示地址独立保存，迟到的解析结果不能覆盖新选择。 */
async function loadPreview(forceRenew = false) {
  const sequence = ++previewSequence
  preview.value = ''
  mediaSource.value = ''
  previewError.value = ''
  mediaType.value = Number(props.data.type) || 1
  try {
    const media = await resolveWallpaperPreview(props.data, forceRenew, undefined, mediaOwner.value)
    if (sequence === previewSequence) {
      mediaSource.value = media.src
      preview.value = media.thumb
      mediaType.value = media.type
    }
  } catch (error) {
    if (sequence === previewSequence) previewError.value = String((error as Error).message || error)
  }
}
/** 图片缩略图失败只回退一次原图；官方主媒体失败最多续期一次。 */
function previewFailed(event: Event) {
  const element = event.currentTarget as HTMLImageElement | HTMLVideoElement
  if (element.getAttribute('src') !== (mediaType.value === 2 ? mediaSource.value : preview.value)) return
  if (mediaType.value !== 2 && preview.value !== mediaSource.value) {
    preview.value = mediaSource.value
  } else if (!renewedAfterFailure && officialPreviewId(String(props.data.src || ''))) {
    renewedAfterFailure = true
    void loadPreview(true)
  } else previewError.value = '当前壁纸加载失败，请重新选择壁纸'
}
watch(
  () => [props.data.src, props.data.thumb, props.data.type],
  () => {
    renewedAfterFailure = false
    void loadPreview()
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
async function download() {
  const sequence = previewSequence
  try {
    const media = await resolveWallpaperPreview(props.data, !!officialPreviewId(String(props.data.src || '')), undefined, mediaOwner.value)
    if (sequence !== previewSequence || !media.src) return
    const link = document.createElement('a')
    link.href = media.src
    link.download = String(props.data.name || 'wallpaper')
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    link.click()
  } catch (error) {
    if (sequence === previewSequence) previewError.value = String((error as Error).message || error)
  }
}
</script>
<template>
  <!-- 壁纸预览、遮罩和轮换沿用原版数据绑定，布局统一为 AI 连接页的图标标题行。 -->
  <div data-xtab-theme class="xtab-appearance-settings">
    <section data-xtab-theme class="xtab-account-section">
      <h3 data-xtab-theme>壁纸</h3>
      <div data-xtab-theme class="setting-panel xtab-settings-panel">
        <div data-xtab-theme class="xtab-settings-block is-stacked is-visual">
          <span data-xtab-theme class="xtab-settings-block-icon" aria-hidden="true"><Image :size="20" /></span>
          <div data-xtab-theme class="xtab-settings-block-text">
            <p data-xtab-theme class="xtab-settings-block-title">当前壁纸</p>
            <p data-xtab-theme class="xtab-settings-block-desc">更换或下载当前桌面壁纸。</p>
          </div>
          <div data-xtab-theme class="xtab-settings-block-control">
            <div data-xtab-theme class="paper-img">
              <div v-if="mediaType === 3" data-xtab-theme class="el-image h-full" :style="{ background: String(data.src || '') }"></div>
              <!-- 视频无需封面也能显示首帧，避免把 MP4 放进图片节点。 -->
              <div v-else data-xtab-theme class="el-image">
                <span v-if="previewError" role="status">{{ previewError }}</span>
                <video
                  v-else-if="mediaType === 2"
                  :key="mediaSource"
                  data-xtab-theme
                  class="el-image__inner"
                  :src="mediaSource || undefined"
                  :poster="preview || undefined"
                  muted
                  playsinline
                  preload="auto"
                  @error="previewFailed"
                />
                <img
                  v-else-if="preview"
                  :key="preview"
                  data-xtab-theme
                  class="el-image__inner"
                  :src="preview"
                  alt="当前壁纸"
                  @error="previewFailed"
                />
                <span v-else role="status">正在加载壁纸…</span>
              </div>
              <div data-xtab-theme class="wall-change d-flex-center"
                ><button data-xtab-theme type="button" @click="emit('wallpaper')">更换壁纸</button
                ><button v-if="!isLocal && mediaType !== 3" data-xtab-theme type="button" @click="download">下载壁纸</button></div
              >
            </div>
          </div>
        </div>
        <div data-xtab-theme class="xtab-settings-block">
          <span data-xtab-theme class="xtab-settings-block-icon" aria-hidden="true"><Contrast :size="20" /></span>
          <div data-xtab-theme class="xtab-settings-block-text">
            <p data-xtab-theme class="xtab-settings-block-title">遮罩浓度</p>
            <p data-xtab-theme class="xtab-settings-block-desc">调整壁纸遮罩的深浅，让桌面文字更清晰。</p>
          </div>
          <div data-xtab-theme class="xtab-settings-block-control">
            <SettingsSlider v-model="mask" title="遮罩浓度" :min="0" :max="90" unit="%" />
          </div>
        </div>
        <div data-xtab-theme class="xtab-settings-block">
          <span data-xtab-theme class="xtab-settings-block-icon" aria-hidden="true"><Waves :size="20" /></span>
          <div data-xtab-theme class="xtab-settings-block-text">
            <p data-xtab-theme class="xtab-settings-block-title">模糊度</p>
            <p data-xtab-theme class="xtab-settings-block-desc">调整壁纸的模糊程度。</p>
          </div>
          <div data-xtab-theme class="xtab-settings-block-control">
            <SettingsSlider
              :model-value="Number(data.blur || 0)"
              title="模糊度"
              :min="0"
              :max="40"
              unit="%"
              @update:model-value="data.blur = $event"
            />
          </div>
        </div>
      </div>
    </section>
    <section data-xtab-theme class="xtab-account-section">
      <h3 data-xtab-theme>自动轮换</h3>
      <div data-xtab-theme class="setting-panel xtab-settings-panel">
        <div data-xtab-theme class="xtab-settings-block">
          <span data-xtab-theme class="xtab-settings-block-icon" aria-hidden="true"><Clock :size="20" /></span>
          <div data-xtab-theme class="xtab-settings-block-text">
            <p data-xtab-theme class="xtab-settings-block-title">自动壁纸</p>
            <p data-xtab-theme class="xtab-settings-block-desc">按间隔自动更换桌面壁纸。</p>
          </div>
          <div data-xtab-theme class="xtab-settings-block-control">
            <SettingsSelect
              :model-value="Number(data.time || 0)"
              label="自动壁纸"
              style="width: 170px"
              :options="[0, 1, 2, 6, 12, 24].map((time) => ({ value: time, label: time ? `间隔${time}小时更换` : '不自动切换' }))"
              @update:model-value="setTime"
            />
          </div>
        </div>
        <div data-xtab-theme class="xtab-settings-block">
          <span data-xtab-theme class="xtab-settings-block-icon" aria-hidden="true"><Tags :size="20" /></span>
          <div data-xtab-theme class="xtab-settings-block-text">
            <p data-xtab-theme class="xtab-settings-block-title">随机壁纸类型</p>
            <p data-xtab-theme class="xtab-settings-block-desc">选择自动轮换时使用的壁纸分类。</p>
          </div>
          <div data-xtab-theme class="xtab-settings-block-control">
            <ul data-xtab-theme class="category-tags"
              ><li
                v-for="item in categories"
                :key="item.id"
                data-xtab-theme
                :class="{ active: item.id ? selected.includes(item.id) : !selected.length }"
                tabindex="0"
                @click="category(item.id)"
                @keydown.enter="category(item.id)"
                >{{ item.name }}</li
              ></ul
            >
          </div>
        </div>
      </div>
    </section>
  </div>
</template>
