// ==UserScript==
// @name 百度热搜
// @description 通过隐藏框架在后台渲染百度热搜页并显示在桌面卡片，不打开标签页或弹窗
// @category 资讯
// @size 2x4
// @version 1.1.0
// @author 云创未来
// @require vue3
// ==/UserScript==

const SOURCE_URL = 'https://top.baidu.com/board?tab=realtime&sa=pc_index_homepage_all&source=hotsearch_card_searcha'
const EXTRACT = {
  items: {
    selector: '[data-rank-list] > div',
    limit: 30,
    fields: {
      title: { selector: '[data-rank-title-text]' },
      url: { selector: '[data-rank-body]', mode: 'attr', attr: 'href' },
      desc: { selector: '[data-rank-desc]' },
      hot: { selector: '[data-rank-count] > div:first-child' },
    },
  },
}

GM_addStyle(`
#root{width:100%;height:100%;container-type:size}
.bh{height:100%;width:100%;display:flex;flex-direction:column;box-sizing:border-box;overflow:hidden;border-radius:inherit;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft YaHei',sans-serif;background:#fff;color:#1a1f2e;border:1px solid rgba(15,35,70,.1)}
.bh.dark{background:#161a22;color:#e8edf7;border-color:rgba(255,255,255,.12)}
.bh-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:clamp(8px,2.4cqh,14px) clamp(10px,3cqw,16px);border-bottom:1px solid rgba(15,35,70,.08);flex:0 0 auto}
.bh.dark .bh-head{border-color:rgba(255,255,255,.1)}
.bh-brand{display:flex;align-items:center;gap:6px;min-width:0;font-size:clamp(12px,3.2cqw,15px)}
.bh-dot{width:8px;height:8px;border-radius:50%;background:#e5242a;flex:0 0 auto;box-shadow:0 0 0 3px rgba(229,36,42,.16)}
.bh-badge{font-size:10px;line-height:1.2;padding:2px 6px;border-radius:999px;background:rgba(47,111,237,.1);color:#2f6fed;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:96px}
.bh.dark .bh-badge{background:rgba(47,111,237,.22);color:#8db4ff}
.bh-btn{font:inherit;font-size:clamp(10px,2.6cqw,12px);padding:4px 8px;border-radius:7px;border:1px solid rgba(15,35,70,.14);background:transparent;color:inherit;cursor:pointer;white-space:nowrap;flex:0 0 auto}
.bh-btn:hover:not(:disabled){background:rgba(15,35,70,.06)}
.bh.dark .bh-btn{border-color:rgba(255,255,255,.18)}
.bh.dark .bh-btn:hover:not(:disabled){background:rgba(255,255,255,.08)}
.bh-btn:disabled{opacity:.5;cursor:default}
.bh-btn:focus-visible{outline:2px solid #2f6fed;outline-offset:1px}
.bh-error{margin:8px 10px 0;padding:6px 9px;border-radius:8px;background:rgba(229,36,42,.08);color:#c81e24;font-size:clamp(10px,2.4cqw,12px);line-height:1.4;word-break:break-word;flex:0 0 auto}
.bh.dark .bh-error{background:rgba(229,36,42,.18);color:#ff9b9e}
.bh-empty{flex:1;display:grid;place-items:center;font-size:clamp(11px,2.8cqw,13px);color:#7a8499;padding:16px}
.bh-list{flex:1;min-height:0;margin:0;padding:6px 10px 4px;list-style:none;overflow:auto;display:flex;flex-direction:column;gap:4px}
.bh-item{display:flex;gap:7px;align-items:flex-start;padding:5px 4px;border-radius:8px;cursor:pointer}
.bh-item:hover{background:rgba(15,35,70,.05)}
.bh.dark .bh-item:hover{background:rgba(255,255,255,.07)}
.bh-rank{flex:0 0 auto;min-width:18px;height:18px;border-radius:6px;display:grid;place-items:center;font-size:10px;font-weight:700;background:rgba(15,35,70,.08);color:#6b7487}
.bh.dark .bh-rank{background:rgba(255,255,255,.1);color:#9aa5ba}
.bh-rank.top{background:#e5242a;color:#fff}
.bh-main{min-width:0;flex:1;display:flex;flex-direction:column;gap:3px}
.bh-title{font-size:clamp(11px,2.9cqw,14px);line-height:1.35;font-weight:600;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;word-break:break-word}
.bh-desc{font-size:clamp(10px,2.5cqw,12px);line-height:1.45;color:#687185;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;word-break:break-word}
.bh.dark .bh-desc{color:#98a3b8}
.bh-hot{font-size:10px;color:#b06a00;line-height:1.2}
.bh.dark .bh-hot{color:#e4b156}
.bh-foot{display:flex;align-items:center;gap:6px;padding:6px 10px;border-top:1px solid rgba(15,35,70,.08);font-size:10px;color:#7a8499;flex:0 0 auto}
.bh.dark .bh-foot{border-color:rgba(255,255,255,.1)}
.bh-time{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
`)

const { createApp, ref, computed, onMounted, onBeforeUnmount } = Vue
const isDetail = GM_info.view === 'detail'
const app = createApp({
  setup() {
    const theme = ref(GM_info.theme === 'dark' ? 'dark' : 'light')
    const items = ref([])
    const loading = ref(true)
    const error = ref('')
    const updatedAt = ref(0)
    const fromCache = ref(false)
    let task = null
    let menuHandle = null
    let disposed = false

    const displayItems = computed(() => (isDetail ? items.value : items.value.slice(0, 8)))

    // 时间只展示时分，避免窄卡片中过长。
    function formatTime(timestamp) {
      const date = new Date(timestamp)
      if (Number.isNaN(date.getTime())) return ''
      return String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0')
    }

    function startPoll() {
      loading.value = true
      error.value = ''
      task = GM_poll({
        key: 'baidu-hot-render:hidden:v1',
        interval: 5 * 60 * 1000,
        retryInterval: 60 * 1000,
        load: async ({ signal }) => {
          const result = await GM_renderPage(SOURCE_URL, {
            mode: 'hidden',
            waitFor: '[data-rank-list] [data-rank-title-text]',
            timeout: 20000,
            delay: 150,
            signal,
            extract: EXTRACT,
          })
          const list = Array.isArray(result?.data?.items) ? result.data.items : []
          const normalized = list
            .filter((item) => item && typeof item.title === 'string' && item.title.trim())
            .map((item) => ({
              title: item.title.trim(),
              url: typeof item.url === 'string' ? item.url : '',
              desc: typeof item.desc === 'string' ? item.desc.trim() : '',
              hot: typeof item.hot === 'string' ? item.hot.trim() : '',
            }))
            .slice(0, 30)
          if (!normalized.length) throw Error('未提取到百度热搜条目，请稍后重试')
          return {
            items: normalized,
            fetchedAt: Date.now(),
            sourceUrl: typeof result.url === 'string' ? result.url : SOURCE_URL,
          }
        },
        onData(data, info) {
          if (disposed) return
          items.value = Array.isArray(data?.items) ? data.items : []
          updatedAt.value = Number(data?.fetchedAt) || Date.now()
          fromCache.value = !!info?.fromCache
          loading.value = false
          error.value = ''
        },
        onError(reason) {
          if (disposed) return
          loading.value = false
          error.value = String(reason?.message || reason || '加载失败')
        },
      })
    }

    async function refresh() {
      if (!task || loading.value) return
      loading.value = true
      error.value = ''
      try {
        await task.refresh({ force: true })
      } catch (reason) {
        if (!disposed) error.value = String(reason?.message || reason || '刷新失败')
      } finally {
        if (!disposed) loading.value = false
      }
    }

    function openDetail() {
      if (isDetail) return
      try {
        void GM_openDetail({ width: '90%', height: '82%', resizable: true, radius: 16 })
      } catch (reason) {
        error.value = String(reason?.message || reason)
      }
    }

    function openItem(url) {
      if (!url) return
      try {
        GM_openURL(url)
      } catch (reason) {
        error.value = String(reason?.message || reason)
      }
    }

    onMounted(() => {
      const offLayout = GM_onLayoutChange((layout) => {
        theme.value = layout?.theme === 'dark' ? 'dark' : 'light'
      })
      const offDispose = GM_onDispose(() => {
        disposed = true
        offLayout?.()
        task?.stop()
        menuHandle?.remove()
        app.unmount()
      })
      void offDispose
      startPoll()
      if (!isDetail) {
        try {
          menuHandle = GM_getCard().menu.add({ label: '刷新百度热搜', divider: true }, () => {
            void refresh()
          })
        } catch {
          menuHandle = null
        }
      }
    })

    onBeforeUnmount(() => {
      disposed = true
      task?.stop()
      menuHandle?.remove()
    })

    return { theme, items, loading, error, updatedAt, fromCache, isDetail, displayItems, formatTime, refresh, openDetail, openItem }
  },
  template: `
    <div class="bh" :class="theme" @click="openDetail">
      <header class="bh-head">
        <div class="bh-brand">
          <span class="bh-dot"></span>
          <strong>百度热搜</strong>
          <span class="bh-badge" title="在隐藏框架中加载，不打开页面">无感加载</span>
        </div>
        <button class="bh-btn" type="button" :disabled="loading" @click.stop="refresh" title="重新获取热搜">刷新</button>
      </header>
      <div v-if="error" class="bh-error" role="status">{{ error }}{{ items.length ? '（显示上次数据）' : '' }}</div>
      <div v-if="loading && !items.length" class="bh-empty">正在获取热搜…</div>
      <div v-else-if="!items.length && !error" class="bh-empty">暂无热搜数据</div>
      <ol v-else class="bh-list">
        <li v-for="(item, index) in displayItems" :key="(item.url || '') + index" class="bh-item" @click.stop="openItem(item.url)">
          <span class="bh-rank" :class="{ top: index < 3 }">{{ index + 1 }}</span>
          <div class="bh-main">
            <div class="bh-title">{{ item.title }}</div>
            <div v-if="isDetail && item.desc" class="bh-desc">{{ item.desc }}</div>
            <div v-if="isDetail && item.hot" class="bh-hot">热度 {{ item.hot }}</div>
          </div>
        </li>
      </ol>
      <footer class="bh-foot">
        <span class="bh-time">{{ updatedAt ? '更新于 ' + formatTime(updatedAt) + (fromCache ? ' · 缓存' : '') : '' }}</span>
      </footer>
    </div>
  `,
})
app.mount(root)
