<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Desktop } from '../native-model'
import { createPinyinQuery, flattenSearchEntries } from './search-pinyin'
import { classifySearch, globalSearchUrl, recommendationCatalog } from './search-query'
import { searchConfig } from './layout'
import DesktopSearchList from './DesktopSearchList.vue'
import DesktopMessage from './DesktopMessage.vue'
const props = defineProps<{ desktop: Desktop }>()
const emit = defineEmits<{ close: []; open: [entry: Record<string, any>, event: MouseEvent | KeyboardEvent] }>()
const input = ref<HTMLInputElement>(),
  dialog = ref<HTMLElement>(),
  query = ref(''),
  bookmarks = ref<Record<string, any>[]>([])
const hasBookmarks = !!globalThis.chrome?.bookmarks
const all = computed(() => flattenSearchEntries(props.desktop.navConfig))
const index = computed(() => createPinyinQuery(all.value))
const results = computed(() => index.value(query.value))
// 原版 content-api 的离线图标目录仅含图片网址，推荐顺序不受 view 排序影响。
const catalog = recommendationCatalog(props.desktop)
const recommendations = ref(catalog.slice(0, 8))
const kind = computed(() => classifySearch(query.value))
const search = computed(() => searchConfig(props.desktop))
const engineIcon = computed(
  () => '/media/search/' + (['baidu', 'bing', '360'].includes(search.value.active) ? search.value.active : 'custom') + '.svg',
)
const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
const notice = ref(''),
  noticeError = ref(false),
  noticeId = ref(0)
let bookmarkSequence = 0,
  recommendationTimer: ReturnType<typeof setTimeout> | undefined,
  active = true
/** 推荐查询沿用原版 500ms 防抖；清空关键词直接还原打开弹窗时的推荐。 */
watch(query, (value) => {
  clearTimeout(recommendationTimer)
  if (!value) recommendations.value = catalog.slice(0, 8)
  else
    recommendationTimer = setTimeout(() => {
      recommendations.value = catalog.filter((item) => String(item.name).includes(value)).slice(0, 8)
    }, 500)
  const generation = ++bookmarkSequence
  if (!value || !globalThis.chrome?.bookmarks) {
    bookmarks.value = []
    return
  }
  globalThis.chrome.bookmarks.search(value, (items) => {
    if (!active || generation !== bookmarkSequence) return
    bookmarks.value = (items || [])
      .slice(0, 16)
      .map((item) => ({ id: item.id, name: item.title, url: item.url, type: 'icon', src: `chrome://favicon/size/32@2x/${item.url}` }))
  })
})
/** Enter 与原版一样打开首个本地匹配；搜索/链接推荐行单独提交。 */
function enter(event: KeyboardEvent) {
  if (!event.isComposing && event.keyCode !== 229 && results.value[0]) emit('open', results.value[0], event)
}
/** 列表传递原始鼠标事件，保留 Ctrl/⌘ 点击和条目的 target 偏好。 */
function open(entry: Record<string, any>, event: MouseEvent) {
  emit('open', entry, event)
}
/** 推荐搜索行只打开地址，不关闭全局搜索，与原版一致。 */
function submit() {
  const value = query.value
  const url =
    kind.value === 'link'
      ? /^https?:\/\//i.test(value)
        ? value
        : 'https://' + value
      : globalSearchUrl(search.value.engines, search.value.active, value, document.body.clientWidth, location.protocol)
  if (url) window.open(url, kind.value === 'link' || search.value.blank ? '_blank' : '_self', 'noopener')
}
function key(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    emit('close')
    return
  }
  // 原版 ElDialog 锁住焦点，但不锁滚动；当前搜索表单只包含一个可聚焦输入框。
  if (event.key === 'Tab' && dialog.value) {
    const nodes = [
      ...dialog.value.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),a[href],[tabindex="0"]'),
    ].filter((node) => node.getClientRects().length)
    const first = nodes[0],
      last = nodes.at(-1)
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.value)) {
      event.preventDefault()
      last?.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first?.focus()
    }
  }
}
onMounted(() => {
  void nextTick(() => input.value?.focus())
  dialog.value?.addEventListener('keydown', key)
})
onBeforeUnmount(() => {
  active = false
  bookmarkSequence++
  clearTimeout(recommendationTimer)
  dialog.value?.removeEventListener('keydown', key)
  if (previousFocus?.isConnected) previousFocus.focus()
})
/** 成功复制后恢复原版消息反馈，剪贴板失败则保留可见错误，不谎报成功。 */
async function copy() {
  try {
    await navigator.clipboard.writeText(kind.value)
    if (!active) return
    notice.value = '已复制到剪切板'
    noticeError.value = false
  } catch {
    if (!active) return
    notice.value = '复制失败，请手动选择等式复制'
    noticeError.value = true
  }
  noticeId.value++
}
</script>
<template>
  <div class="el-overlay global-search-model el-modal-dialog" style="z-index: 2004"
    ><div
      role="dialog"
      aria-modal="true"
      aria-label="全局搜索"
      aria-describedby="own-global-search-body"
      class="el-overlay-dialog"
      @click.self="emit('close')"
      ><div
        ref="dialog"
        class="el-dialog"
        tabindex="-1"
        style="
          --el-dialog-margin-top: 10vh;
          --el-dialog-width: 708px;
          --el-dialog-padding-primary: 0;
          border: 1px solid rgba(255, 255, 255, 0.12);
        "
      >
        <header class="el-dialog__header"
          ><div class="global-search-input" data-xtab-global-search
            ><i class="d-icon text-xl mr-2" style="color: #bbb" data-xtab-global-search
              ><svg
                xmlns="http://www.w3.org/2000/svg"
                class="tabler-icon tabler-icon-search"
                data-xtab-global-search
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M3 10a7 7 0 1 0 14 0a7 7 0 1 0 -14 0" />
                <path d="M21 21l-6 -6" /></svg></i
            ><input
              ref="input"
              id="keywordInput"
              v-model.trim="query"
              autocomplete="off"
              class="input"
              type="text"
              placeholder="搜索，支持拼音搜索、数学运算符"
              autofocus
              data-xtab-global-search
              @keydown.enter.prevent="enter" /><i v-show="query" class="d-icon f16 icon-clear" data-xtab-global-search @click="query = ''"
              ><svg
                xmlns="http://www.w3.org/2000/svg"
                class="tabler-icon tabler-icon-x"
                data-xtab-global-search
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M18 6l-12 12" />
                <path d="M6 6l12 12" /></svg></i></div
        ></header>
        <div id="own-global-search-body" class="el-dialog__body"
          ><div class="global-search-body d-scrollbar-hide" data-xtab-global-search>
            <div v-if="query" class="global-search-top mb-2" data-xtab-global-search>
              <div v-show="!['text', 'link'].includes(kind)" class="px-4 py-3 flex items-center" data-xtab-global-search
                ><i class="mr10 d-icon f16" style="vertical-align: -3px" data-xtab-global-search
                  ><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 32 32" data-xtab-global-search>
                    <path d="M14 8h-4V4H8v4H4v2h4v4h2v-4h4V8z" fill="currentColor"></path>
                    <path d="M4 19h10v2H4z" fill="currentColor"></path>
                    <path d="M4 24h10v2H4z" fill="currentColor"></path>
                    <path d="M18 8h10v2H18z" fill="currentColor"></path>
                    <path
                      d="M24.41 22L28 18.41L26.59 17L23 20.59L19.41 17L18 18.41L21.59 22L18 25.59L19.41 27L23 23.41L26.59 27L28 25.59L24.41 22z"
                      fill="currentColor"
                    ></path></svg></i
                ><span class="flex-1 flex justify-between items-center" data-xtab-global-search
                  >{{ kind }}
                  <i
                    data-xtab-global-search
                    title="复制等式"
                    class="d-icon f13 bg-[rgba(255,255,255,.1)] p-1 box-content rounded-full hover:bg-[rgba(255,255,255,.2)]"
                    @click="copy"
                    ><svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 24 24"
                      width="24"
                      height="24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      class="tabler-icon tabler-icon-copy"
                      data-xtab-global-search
                    >
                      <path
                        d="M7 9.667a2.667 2.667 0 0 1 2.667 -2.667h8.666a2.667 2.667 0 0 1 2.667 2.667v8.666a2.667 2.667 0 0 1 -2.667 2.667h-8.666a2.667 2.667 0 0 1 -2.667 -2.667l0 -8.666"
                      />
                      <path
                        d="M4.012 16.737a2.005 2.005 0 0 1 -1.012 -1.737v-10c0 -1.1 .9 -2 2 -2h10c.75 0 1.158 .385 1.5 1"
                      /></svg></i></span
              ></div>
              <div v-show="kind === 'link'" class="px-4 py-3" data-xtab-global-search @click="submit"
                ><i class="mr-3 d-icon f16" style="vertical-align: -3px" data-xtab-global-search
                  ><svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    width="24"
                    height="24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    class="tabler-icon tabler-icon-link"
                    data-xtab-global-search
                  >
                    <path d="M9 15l6 -6" />
                    <path d="M11 6l.463 -.536a5 5 0 0 1 7.071 7.072l-.534 .464" />
                    <path d="M13 18l-.397 .534a5.068 5.068 0 0 1 -7.127 0a4.972 4.972 0 0 1 0 -7.071l.524 -.463" /></svg></i
                ><span data-xtab-global-search>{{ query }}</span></div
              >
              <div v-show="kind === 'text'" class="px-4 py-3" data-xtab-global-search @click="submit"
                ><i class="mr-3 d-icon f16" style="vertical-align: -3px" data-xtab-global-search
                  ><img class="search-icon" data-xtab-global-search :src="engineIcon" style="width: 16px; height: 16px" /></i
                ><span data-xtab-global-search>{{ query }}</span></div
              >
            </div>
            <DesktopSearchList v-show="results.length" :entries="results" data-xtab-global-search @open="open" />
            <h2 v-if="recommendations.length" class="mt10" data-xtab-global-search>{{ query ? '图标库' : '优秀应用' }}</h2>
            <DesktopSearchList :entries="recommendations" data-xtab-global-search @open="open" />
            <span v-if="query && hasBookmarks" data-xtab-global-search
              ><h2 class="mt10" data-xtab-global-search>书签栏</h2><DesktopSearchList :entries="bookmarks" list data-xtab-global-search @open="open"
            /></span> </div
        ></div> </div></div
  ></div>
  <DesktopMessage :key="noticeId" :message="notice" :type="noticeError ? 'error' : 'success'" @close="notice = ''" />
</template>
