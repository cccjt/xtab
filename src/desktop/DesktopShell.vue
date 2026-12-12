<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Folder, Search } from 'lucide-vue-next'
import type { Desktop } from '../native-model'
import DesktopItem from './DesktopItem.vue'
import {
  clockConfig,
  clockParts,
  dateText,
  desktopGroups,
  entrySpan,
  groupEntries,
  searchConfig,
  searchUrl,
  wallpaperMask,
  wallpaperSource,
  type DesktopEntry,
  type DesktopGroup,
} from './layout'
import './desktop.css'

const props = defineProps<{ desktop: Desktop }>()

const groups = computed<DesktopGroup[]>(() => desktopGroups(props.desktop))
const activeGroup = ref('')
const now = ref(new Date())
const query = ref('')
const openFolder = ref<DesktopEntry>()
const clock = computed(() => clockConfig(props.desktop))
const parts = computed(() => clockParts(now.value, clock.value.hour24, clock.value.second))
const search = computed(() => searchConfig(props.desktop))
const engines = computed(() => search.value.engines)
const activeEngine = ref('')
const entries = computed(() => groupEntries(props.desktop, activeGroup.value))
const wallpaper = computed(() => wallpaperSource(props.desktop))
const mask = computed(() => wallpaperMask(props.desktop))
const groupTitle = computed(() => groups.value.find((group) => group.id === activeGroup.value)?.name ?? '')
const hasGroups = computed(() => groups.value.length > 1)

let timer: ReturnType<typeof setInterval> | undefined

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

onMounted(() => {
  timer = setInterval(() => (now.value = new Date()), 1000)
})
onBeforeUnmount(() => clearInterval(timer))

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
</script>
<template>
  <section class="own-desktop" :class="{ 'has-sidebar': hasGroups }">
    <img v-if="wallpaper" class="own-wallpaper" :src="wallpaper" alt="" aria-hidden="true" />
    <div class="own-mask" :style="{ background: `rgba(0,0,0,${mask})` }" aria-hidden="true" />
    <aside v-if="hasGroups" class="own-groups" aria-label="桌面分组">
      <button
        v-for="group in groups"
        :key="group.id"
        class="own-group"
        :class="{ active: group.id === activeGroup }"
        :aria-label="group.name"
        @click="activeGroup = group.id"
      >
        <span class="own-group-glyph">{{ group.name.slice(0, 1) }}</span>
      </button>
    </aside>
    <div class="own-stage">
      <header class="own-head">
        <div v-if="clock.show" class="own-clock" :style="{ color: clock.color }">
          <span v-if="parts.meridiem" class="own-meridiem">{{ parts.meridiem }}</span>
          <span class="own-time" :style="{ fontSize: clock.size + 'px' }"
            >{{ parts.hour }}:{{ parts.minute }}<small v-if="parts.second">:{{ parts.second }}</small></span
          >
          <span class="own-date">{{ dateText(now) }}</span>
        </div>
        <form v-if="search.engines.length" class="own-search" @submit.prevent="submitSearch">
          <Search :size="16" aria-hidden="true" />
          <input v-model="query" type="search" aria-label="搜索" placeholder="搜索或输入网址" autocomplete="off" />
          <select v-if="engines.length > 1" v-model="activeEngine" aria-label="搜索引擎">
            <option v-for="engine in engines" :key="engine.key" :value="engine.key">{{ engine.title }}</option>
          </select>
        </form>
      </header>
      <h2 v-if="groupTitle" class="own-group-title">{{ groupTitle }}</h2>
      <div class="own-grid">
        <DesktopItem
          v-for="entry in entries"
          :key="entry.id"
          :entry="entry"
          :style="{ gridColumn: `span ${entrySpan(entry).columns}`, gridRow: `span ${entrySpan(entry).rows}` }"
          @open="openEntry"
        />
        <p v-if="!entries.length" class="own-empty">这个分组还是空的，稍后在这里添加图标。</p>
      </div>
    </div>
    <div v-if="openFolder" class="own-folder-overlay" @click.self="openFolder = undefined">
      <section class="own-folder" role="dialog" aria-modal="true" :aria-label="openFolder.name">
        <header>
          <span><Folder :size="16" aria-hidden="true" />{{ openFolder.name }}</span>
          <button aria-label="关闭文件夹" @click="openFolder = undefined">×</button>
        </header>
        <div class="own-folder-grid-list">
          <DesktopItem v-for="child in openFolder.children" :key="child.id" :entry="child" @open="openChild" />
        </div>
      </section>
    </div>
  </section>
</template>
