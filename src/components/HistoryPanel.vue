<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { History as HistoryIcon, X, Search, RefreshCw, Trash2 } from 'lucide-vue-next'
import {
  loadHistory,
  removeHistoryUrl,
  clearHistory,
  groupHistory,
  historySupported,
  displayHost,
  isOpenable,
  entryInitial,
  entryColor,
  type HistoryEntry,
  type HistoryGroup,
} from '../history-service'
import { friendlyError } from '../friendly-error'
const emit = defineEmits<{ close: [] }>()
const supported = historySupported()
const items = ref<HistoryEntry[]>([]),
  groups = ref<HistoryGroup[]>([]),
  query = ref(''),
  loading = ref(false),
  error = ref(''),
  busy = ref(false),
  confirming = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined,
  confirmTimer: ReturnType<typeof setTimeout> | undefined,
  alive = true
/** 读取当前搜索词对应的历史；失败保留上一次结果，只提示原因。 */
async function reload() {
  if (!supported || loading.value) return
  loading.value = true
  error.value = ''
  try {
    const value = await loadHistory(query.value.trim())
    if (!alive) return
    items.value = value
    groups.value = groupHistory(value)
  } catch (e) {
    if (alive) error.value = friendlyError(e, '历史记录读取失败')
  } finally {
    if (alive) loading.value = false
  }
}
/** 输入停顿后再查询，避免逐字触发扩展 API。 */
watch(query, () => {
  clearTimeout(timer)
  timer = setTimeout(() => void reload(), 250)
})
onMounted(() => void reload())
onBeforeUnmount(() => {
  alive = false
  clearTimeout(timer)
  clearTimeout(confirmTimer)
})
/** 扩展里用标签页打开；普通网页退化为新窗口打开。 */
function open(entry: HistoryEntry) {
  if (!isOpenable(entry.url)) return
  const tabs = (globalThis as { chrome?: { tabs?: { create?: (options: { url: string }) => void } } }).chrome?.tabs
  if (tabs?.create) {
    tabs.create({ url: entry.url })
    return
  }
  window.open(entry.url, '_blank', 'noopener')
}
/** 删除单条记录并就地更新分组，不重新请求整份历史。 */
async function remove(entry: HistoryEntry) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await removeHistoryUrl(entry.url)
    items.value = items.value.filter((item) => item.url !== entry.url)
    groups.value = groupHistory(items.value)
  } catch (e) {
    error.value = friendlyError(e, '删除失败')
  } finally {
    busy.value = false
  }
}
/** 清空是破坏性操作：首次点击进入待确认状态，三秒后自动取消。 */
async function clearAll() {
  if (busy.value || !items.value.length) return
  if (!confirming.value) {
    confirming.value = true
    clearTimeout(confirmTimer)
    confirmTimer = setTimeout(() => {
      confirming.value = false
    }, 3000)
    return
  }
  confirming.value = false
  clearTimeout(confirmTimer)
  busy.value = true
  error.value = ''
  try {
    await clearHistory()
    items.value = []
    groups.value = []
  } catch (e) {
    error.value = friendlyError(e, '清空失败')
  } finally {
    busy.value = false
  }
}
/** 列表只显示到分钟，日期已在分组标题里给出。 */
function clock(time: number) {
  const date = new Date(time)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}
</script>
<template>
  <div class="history-overlay" @click.self="emit('close')">
    <section class="native-history" role="dialog" aria-modal="true" aria-label="历史记录">
      <header>
        <div class="history-heading"><HistoryIcon :size="20" /><h2>历史记录</h2><small>本机浏览器访问历史</small></div>
        <button class="history-close" aria-label="关闭历史记录" @click="emit('close')"><X :size="20" /></button>
      </header>
      <template v-if="supported">
        <div class="history-toolbar">
          <label class="history-search"
            ><Search :size="15" /><input v-model="query" placeholder="搜索标题或网址" aria-label="搜索历史记录" spellcheck="false"
          /></label>
          <button class="history-tool" title="刷新" aria-label="刷新历史记录" :disabled="loading" @click="reload"
            ><RefreshCw :size="15" :class="{ spin: loading }"
          /></button>
          <button
            class="history-tool danger"
            :class="{ confirm: confirming }"
            :disabled="busy || !items.length"
            :title="confirming ? '再次点击清空全部历史' : '清空全部历史'"
            @click="clearAll"
            ><Trash2 :size="15" /><span>{{ confirming ? '确认清空' : '清空' }}</span></button
          >
        </div>
        <p v-if="error" class="history-error" role="alert">{{ error }}</p>
        <div class="history-scroll">
          <p v-if="loading && !items.length" class="history-empty">正在读取浏览历史…</p>
          <p v-else-if="!groups.length" class="history-empty">{{ query ? '没有匹配的历史记录' : '还没有可显示的历史记录' }}</p>
          <section v-for="group in groups" :key="group.label" class="history-group">
            <h3>{{ group.label }}</h3>
            <ul>
              <li v-for="entry in group.items" :key="entry.url">
                <button class="history-row" :title="entry.url" @click="open(entry)">
                  <span class="history-badge" :style="{ background: entryColor(entry.url) }">{{ entryInitial(entry) }}</span>
                  <span class="history-meta"
                    ><strong>{{ entry.title || displayHost(entry.url) }}</strong
                    ><small>{{ displayHost(entry.url) }}</small></span
                  >
                  <time>{{ clock(entry.lastVisitTime) }}</time>
                </button>
                <button
                  class="history-delete"
                  title="从历史记录中删除"
                  aria-label="从历史记录中删除"
                  :disabled="busy"
                  @click="remove(entry)"
                  ><X :size="14"
                /></button>
              </li>
            </ul>
          </section>
        </div>
        <footer>共 {{ items.length }} 条 · 仅读取本机数据，不上传服务器</footer>
      </template>
      <div v-else class="history-fallback">
        <HistoryIcon :size="34" />
        <p>当前环境无法读取浏览器历史</p>
        <p class="muted"
          >网页版受浏览器安全限制，只有安装 xTab 扩展后才能读取本机访问记录。<br />在扩展中点击桌面上的「历史记录」图标即可查看。</p
        >
        <button class="primary" @click="emit('close')">知道了</button>
      </div>
    </section>
  </div>
</template>
