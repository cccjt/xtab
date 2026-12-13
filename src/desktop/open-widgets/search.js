// ==UserScript==
// @name 搜索框
// @description 自带搜索引擎与历史的开源搜索组件，设置由组件自己保存
// @category 效率
// @size 1x7
// @version 1.0.0
// @author xTab 官方
// @require vue3
// ==/UserScript==
/* eslint-disable no-undef -- 沙箱运行时注入 Vue、root 与 GM_* 方法 */

// 开源搜索组件：默认引擎取自桌面迁移数据，之后由组件自己保存。
const { createApp, ref, computed, onBeforeUnmount } = Vue
const defaults = [
  { key: 'baidu', title: '百度', href: 'https://www.baidu.com/s?wd=' },
  { key: 'bing', title: '必应', href: 'https://www.bing.com/search?q=' },
  { key: '360', title: '360搜索', href: 'https://www.so.com/s?q=' },
]
const data = GM_info.data || {}
let hostSearch = {}
try { hostSearch = JSON.parse(data.searchJson || '{}') || {} } catch {}
const engines = ref(Array.isArray(hostSearch.searchEngine) && hostSearch.searchEngine.length ? hostSearch.searchEngine : defaults)
const active = ref(typeof hostSearch.useSearch === 'string' && hostSearch.useSearch ? hostSearch.useSearch : 'baidu')
const query = ref('')
const history = ref([])
const historyOpen = ref(false)
const error = ref('')
const view = ref(GM_info.view)
const plain = (value) => JSON.parse(JSON.stringify(value))
const current = computed(() => engines.value.find((engine) => engine.key === active.value) || engines.value[0])

// 沙箱外卡片外壳：取消桌面悬停阴影与按下缩放。
const card = GM_getCard()
card.style.setProperty('box-shadow', 'none')
card.style.setProperty('transform', 'none')

GM_addStyle(`
  :root{font-family:Arial,"Microsoft YaHei",sans-serif;color:#182b45}
  #root{width:100%;height:100%;box-sizing:border-box;overflow:hidden}
  .search{position:relative;width:100%;height:100%;display:flex;align-items:center;gap:6px;box-sizing:border-box;border-radius:22px;background:rgba(255,255,255,.86);padding:0 8px;box-shadow:0 1px 6px #0002}
  .search input[type=text]{flex:1;min-width:0;border:0;outline:0;background:transparent;color:inherit;font-size:14px}
  .search button{border:0;border-radius:14px;background:transparent;color:inherit;font:inherit;cursor:pointer;padding:5px 9px}
  .search .go,.search .gear{background:rgba(24,144,255,.14)}
  .search .history{position:absolute;top:calc(100% + 4px);left:0;right:0;z-index:3;max-height:220px;overflow:auto;border-radius:10px;background:#fff;color:#182b45;box-shadow:0 8px 24px #0003;padding:4px}
  .search .history button{display:block;width:100%;text-align:left;border-radius:6px;padding:7px 9px}
  .search .history button:hover{background:#1890ff14}
  .settings{width:100%;height:100%;overflow:auto;padding:16px 20px 28px;box-sizing:border-box}
  .settings h2{margin:0 0 4px;font-size:18px}
  .settings .hint{margin:0 0 14px;font-size:12px;opacity:.6}
  .settings .row{display:flex;gap:8px;align-items:center;margin-bottom:8px}
  .settings input,.settings select{flex:1;min-width:0;padding:6px;border:1px solid #8885;border-radius:6px;background:transparent;color:inherit;font:inherit}
  .settings button{border:0;border-radius:7px;padding:6px 10px;background:#1890ff22;color:inherit;cursor:pointer}
  .settings .error{color:#c0392b;font-size:12px}
`)

const loadSettings = async () => {
  try {
    const saved = await GM_cloudStorage.getItem('engines')
    if (saved && Array.isArray(saved.engines) && saved.engines.length) {
      engines.value = saved.engines
      active.value = typeof saved.active === 'string' ? saved.active : engines.value[0].key
    } else void GM_cloudStorage.setItem('engines', { engines: plain(engines.value), active: active.value }).catch(() => {})
  } catch {}
}
const saveSettings = () => void GM_cloudStorage.setItem('engines', { engines: plain(engines.value), active: active.value }).catch(() => {})
void loadSettings()
GM_storage.getItem('history').then((value) => { if (Array.isArray(value)) history.value = value.slice(0, 20) }).catch(() => {})

const app = createApp({
  setup() {
    const offView = GM_onViewChange((next) => { view.value = next })
    const submit = () => {
      error.value = ''
      const keyword = query.value.trim()
      if (!keyword || !current.value) return
      try {
        GM_openURL(String(current.value.href) + encodeURIComponent(keyword))
        history.value = [keyword, ...history.value.filter((item) => item !== keyword)].slice(0, 20)
        void GM_storage.setItem('history', plain(history.value)).catch(() => {})
        query.value = ''
        historyOpen.value = false
      } catch (reason) {
        error.value = reason instanceof Error ? reason.message : String(reason)
      }
    }
    const fill = (item) => { query.value = item; historyOpen.value = false }
    const hideHistory = () => setTimeout(() => { historyOpen.value = false }, 150)
    const setActive = (event) => { active.value = event.target.value; saveSettings() }
    const openSettings = () => void GM_openDetail({ width: 560, height: 520 })
    const addEngine = () => { engines.value.push({ key: 'e' + Date.now(), title: '新引擎', href: 'https://example.com/?q=' }); saveSettings() }
    const removeEngine = (index) => { engines.value.splice(index, 1); if (!current.value && engines.value.length) active.value = engines.value[0].key; saveSettings() }
    const clearHistory = () => { history.value = []; void GM_storage.setItem('history', []).catch(() => {}) }
    onBeforeUnmount(offView)
    return {
      engines, active, query, history, historyOpen, error, view, current,
      submit, fill, hideHistory, setActive, openSettings, addEngine, removeEngine, clearHistory, saveSettings,
    }
  },
  template: `
    <div v-if="view==='card'" class="search">
      <select :value="active" aria-label="搜索引擎" @change="setActive"><option v-for="engine in engines" :key="engine.key" :value="engine.key">{{ engine.title }}</option></select>
      <input type="text" v-model="query" placeholder="搜索…" aria-label="搜索内容" @focus="historyOpen=history.length>0" @blur="hideHistory" @keydown.enter.prevent="submit">
      <button type="button" class="go" aria-label="搜索" @click="submit">搜索</button>
      <button type="button" class="gear" aria-label="设置" title="设置" @click="openSettings">设置</button>
      <div v-if="historyOpen && history.length" class="history"><button v-for="item in history" :key="item" type="button" @mousedown.prevent="fill(item)">{{ item }}</button></div>
      <span v-if="error" class="error" role="alert">{{ error }}</span>
    </div>
    <section v-else class="settings">
      <h2>搜索设置</h2>
      <p class="hint">引擎列表保存在当前组件，历史记录保存在本机。</p>
      <div class="row" v-for="(engine,index) in engines" :key="engine.key">
        <input v-model="engine.title" :aria-label="'引擎名称'+index" @change="saveSettings">
        <input v-model="engine.href" :aria-label="'引擎地址'+index" @change="saveSettings">
        <button type="button" :aria-label="'删除'+engine.title" @click="removeEngine(index)">删除</button>
      </div>
      <label class="row">默认引擎 <select v-model="active" @change="saveSettings"><option v-for="engine in engines" :key="engine.key" :value="engine.key">{{ engine.title }}</option></select></label>
      <div class="row"><button type="button" @click="addEngine">添加引擎</button><button type="button" @click="clearHistory">清空历史</button></div>
    </section>
  `,
})
app.config.errorHandler = (error) => { setTimeout(() => { throw error }, 0) }
app.mount(root)
GM_onDispose(() => app.unmount())
