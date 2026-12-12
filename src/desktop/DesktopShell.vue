<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Folder, Search } from 'lucide-vue-next'
import type { Desktop } from '../native-model'
import DesktopItem from './DesktopItem.vue'
import {
  clockConfig,
  clockParts,
  desktopGroups,
  entrySpan,
  gridMetrics,
  groupEntries,
  searchConfig,
  searchUrl,
  wallpaperMask,
  wallpaperSource,
  type DesktopEntry,
  type DesktopGroup,
} from './layout'
import './desktop.css'

const props = defineProps<{ desktop: Desktop; profile?: { nickname?: string; avatar?: string } | null }>()

const groups = computed<DesktopGroup[]>(() => desktopGroups(props.desktop))
const activeGroup = ref('')
const now = ref(new Date())
const query = ref('')
const openFolder = ref<DesktopEntry>()
const viewportWidth = ref(typeof window === 'undefined' ? 1440 : window.innerWidth)

/** 视口变化时重新计算列数与格子尺寸，与参考实现同一套 resize 逻辑。 */
function measure() {
  viewportWidth.value = window.innerWidth
}

let timer: ReturnType<typeof setInterval> | undefined, fontLink: HTMLLinkElement | undefined

onMounted(() => {
  timer = setInterval(() => (now.value = new Date()), 1000)
  window.addEventListener('resize', measure)
  // 原版时钟与标题使用包内 HarmonyOS_Sans，样式表随桌面一起注入，保证字体度量一致。
  if (!document.querySelector('link[data-own-fonts]')) {
    fontLink = document.createElement('link')
    fontLink.rel = 'stylesheet'
    fontLink.href = '/xtab/webfont/index.css'
    fontLink.dataset.ownFonts = '1'
    document.head.appendChild(fontLink)
  }
})
onBeforeUnmount(() => {
  clearInterval(timer)
  window.removeEventListener('resize', measure)
  fontLink?.remove()
})

const clock = computed(() => clockConfig(props.desktop))
const parts = computed(() => clockParts(now.value, clock.value.hour24, clock.value.second))
const search = computed(() => searchConfig(props.desktop))
const engines = computed(() => search.value.engines)
const activeEngine = ref('')
const wallpaper = computed(() => wallpaperSource(props.desktop))
const mask = computed(() => wallpaperMask(props.desktop))
const metrics = computed(() => gridMetrics(props.desktop, viewportWidth.value))
const entries = computed(() => groupEntries(props.desktop, activeGroup.value))
const iconConfig = computed(() => {
  const icon = (props.desktop.baseConfig.icon ?? {}) as Record<string, unknown>
  return {
    nameSize: typeof icon.nameSize === 'number' && icon.nameSize > 0 ? icon.nameSize : 12,
    nameColor: typeof icon.nameColor === 'string' && icon.nameColor ? icon.nameColor : '#fff',
  }
})

/** 首屏选第一个分组，之后切换分组只影响当前视图。 */
function syncGroup() {
  if (!groups.value.some((group) => group.id === activeGroup.value)) activeGroup.value = groups.value[0]?.id ?? ''
}
/** 引擎跟随桌面配置，配置变化时回退到第一个可用项。 */
function syncEngine() {
  activeEngine.value = search.value.active
}
watch(groups, syncGroup, { immediate: true })
watch(engines, syncEngine, { immediate: true })

/** 提交搜索：按配置决定新标签页还是当前页打开。 */
function submitSearch() {
  const url = searchUrl(engines.value, activeEngine.value, query.value)
  if (!url) return
  if (search.value.blank) window.open(url, '_blank', 'noopener')
  else location.href = url
}
/** 图标打开目标网址；文件夹展开浮层，组件卡片暂不响应。 */
function openEntry(entry: DesktopEntry) {
  if (entry.type === 'folder') {
    openFolder.value = entry
    return
  }
  if (entry.type !== 'icon' || !entry.url) return
  if (props.desktop.baseConfig.open && (props.desktop.baseConfig.open as Record<string, unknown>).iconBlank === false)
    location.href = entry.url
  else window.open(entry.url, '_blank', 'noopener')
}
/** 文件夹里的子项按普通图标处理，点击后关闭浮层。 */
function openChild(entry: DesktopEntry) {
  openFolder.value = undefined
  openEntry(entry)
}
/** 时间日期拆分：日期行由「月日」与「星期」两段组成，留出与原版一致的行内间距。 */
const dateLine = computed(() => {
  const date = now.value
  return {
    monthDay: `${date.getMonth() + 1} 月 ${date.getDate()} 日`,
    week: `星期${['日', '一', '二', '三', '四', '五', '六'][date.getDay()]}`,
  }
})
</script>
<template>
  <section class="own-desktop">
    <img v-if="wallpaper" class="own-wallpaper" :src="wallpaper" alt="" aria-hidden="true" />
    <div class="own-mask" :style="{ background: `rgba(0,0,0,${mask})` }" aria-hidden="true" />
    <aside class="own-sidebar" :style="{ width: metrics.sidebar + 'px' }" aria-label="桌面分组">
      <div class="own-avatar" :style="{ width: metrics.sidebar + 'px', height: metrics.sidebar + 'px' }">
        <img v-if="profile?.avatar" :src="profile.avatar" alt="" aria-hidden="true" />
        <span v-else>{{ (profile?.nickname || '').slice(0, 1) || '·' }}</span>
      </div>
      <ul class="own-groups">
        <li v-for="group in groups" :key="group.id" :style="{ width: metrics.sidebar + 'px' }">
          <button class="own-group" :class="{ active: group.id === activeGroup }" :aria-label="group.name" @click="activeGroup = group.id">
            <span class="own-group-glyph">{{ group.name.slice(0, 1) }}</span>
          </button>
        </li>
      </ul>
    </aside>
    <div class="own-main">
      <div class="own-header" aria-hidden="true" />
      <div class="own-date-box">
        <div v-if="clock.show" class="own-time" :style="{ fontSize: clock.size + 'px', color: clock.color }">
          <time class="own-hh">{{ parts.hour }}</time><span class="own-colon">:</span><time class="own-mm">{{ parts.minute }}</time
          ><template v-if="parts.second"
            ><span class="own-colon">:</span><span class="own-sec">{{ parts.second }}</span></template
          >
        </div>
        <div class="own-date" :style="{ color: clock.color }">
          <span class="own-month">{{ dateLine.monthDay }}</span><span class="own-week">{{ dateLine.week }}</span>
        </div>
      </div>
      <div class="own-search-wrap">
        <form
          v-if="search.engines.length"
          class="own-search"
          :style="{ background: `rgba(255,255,255,${search.alpha})` }"
          @submit.prevent="submitSearch"
        >
          <select v-if="engines.length > 1" v-model="activeEngine" class="own-engine" aria-label="搜索引擎">
            <option v-for="engine in engines" :key="engine.key" :value="engine.key">{{ engine.title.slice(0, 1) }}</option>
          </select>
          <input v-model="query" type="search" aria-label="搜索" placeholder="搜索" autocomplete="off" />
          <button class="own-submit" type="submit" aria-label="搜索"><Search :size="16" /></button>
        </form>
      </div>
      <div class="own-grid-wrap" :style="{ width: `min(100vw, ${metrics.maxWidth}px)`, padding: `0 ${metrics.sidebar}px` }">
        <div
          class="own-grid"
          :style="{
            width: metrics.width + 'px',
            gridTemplateColumns: `repeat(${metrics.columns}, ${metrics.cell}px)`,
            gridAutoRows: `${metrics.cell}px`,
            gap: `${metrics.gap}px`,
          }"
        >
          <DesktopItem
            v-for="entry in entries"
            :key="entry.id"
            :entry="entry"
            :cell="metrics.cell"
            :gap="metrics.gap"
            :radius="metrics.radius"
            :name-size="iconConfig.nameSize"
            :name-color="iconConfig.nameColor"
            :style="{ gridColumn: `span ${entrySpan(entry).cols}`, gridRow: `span ${entrySpan(entry).rows}` }"
            @open="openEntry"
          />
          <p v-if="!entries.length" class="own-empty">这个分组还是空的。</p>
        </div>
      </div>
    </div>
    <div v-if="openFolder" class="own-folder-overlay" @click.self="openFolder = undefined">
      <section class="own-folder" role="dialog" aria-modal="true" :aria-label="openFolder.name">
        <header>
          <span><Folder :size="16" aria-hidden="true" />{{ openFolder.name }}</span>
          <button aria-label="关闭文件夹" @click="openFolder = undefined">×</button>
        </header>
        <div class="own-folder-list">
          <DesktopItem
            v-for="child in openFolder.children"
            :key="child.id"
            :entry="child"
            :cell="metrics.cell"
            :gap="metrics.gap"
            :radius="metrics.radius"
            :name-size="iconConfig.nameSize"
            :name-color="iconConfig.nameColor"
            @open="openChild"
          />
        </div>
      </section>
    </div>
  </section>
</template>
