// ==UserScript==
// @name 新闻
// @description 热搜榜：聚合新闻热点，支持榜单订阅、搜索、排序和定时更新。
// @version 1.1.0
// @author 云创未来
// @category 资讯
// @size 2x4
// @require vue3
// ==/UserScript==

/* global GM_addStyle, GM_fetch, GM_info, GM_onDispose, GM_onViewChange, GM_onLayoutChange, GM_closeDetail, GM_setDetailFullscreen, GM_openDetail, GM_openURL, GM_poll, GM_readFile, GM_storage, Vue, root */

/* 从原热搜卡片与详情迁移展示结构，宿主依赖改为公开插件 SDK。 */
;(async () => {
  let disposed = false, app, observer, gridObserver, saveVersion = 0, initVersion = 0
  const tasks = new Map(), stops = []
  let saveQueue = Promise.resolve(), updateNavigation = () => {}
  GM_onDispose(() => {
    disposed = true
    for (const task of tasks.values()) task.stop()
    for (const stop of stops) stop()
    observer?.disconnect()
    gridObserver?.disconnect()
    app?.unmount()
  })
  try {
    GM_addStyle(await GM_readFile(['assets', 'style.css'].join('/'), { mode: 'text' }))
    if (disposed) return
    const { reactive, computed, ref } = Vue
    const state = reactive({ view: GM_info.view, active: 'Jb0vmloB1G', boards: [], subscriptions: ['Jb0vmloB1G'], lists: {}, messages: {}, updated: {}, busy: {}, category: '我的订阅', search: '', searchOpen: false, navLeft: false, navRight: false, manage: false, layout: 'list', size: GM_info.size || '2x4', theme: GM_info.theme || 'light', fullscreen: false, manageSearch: '', visibleCount: 8, error: '', retryAction: 'load', ready: false })
    const icons = {}
    const logo = await GM_readFile(['assets', 'logo.svg'].join('/'))
    // 平台图标来自原资源，使用包内 data 地址，避免依赖旧站点路径。
    const iconNames = { Jb0vmloB1G: 'Jb0vmloB1G', KqndgxeLl9: 'KqndgxeLl9', zhihu: 'mproPpoq6O', '74KvxwokxM': '74KvxwokxM', toutiao: 'toutiao', Y2KeDGQdNP: 'Y2KeDGQdNP', DpQvNABoNE: 'DpQvNABoNE', Om4ejxvxEN: 'Om4ejxvxEN' }
    await Promise.all(Object.entries(iconNames).map(async ([id, file]) => {
      icons[id] = await GM_readFile(['assets', file + '.png'].join('/'))
    }))
    if (disposed) return
    // 限制榜单并发；等待期间取消的任务不会发起请求。
    let running = 0
    const queue = []
    async function limitedList(path, signal) {
      await new Promise((resolve, reject) => {
        if (disposed || signal?.aborted) { reject(Error('请求已取消')); return }
        const cancel = () => { const index = queue.indexOf(entry); if (index >= 0) queue.splice(index, 1); reject(Error('请求已取消')) }
        const entry = () => { signal?.removeEventListener('abort', cancel); if (disposed || signal?.aborted) { reject(Error('请求已取消')); return }; running++; resolve() }
        if (running < 6) entry(); else { queue.push(entry); signal?.addEventListener('abort', cancel, { once: true }) }
      })
      try { return await api(path, signal) }
      finally { running--; while (running < 6 && queue.length) queue.shift()() }
    }
    // 请求仅走现有公开热榜服务；失败不生成示例新闻。
    async function api(path, signal) {
      const response = await GM_fetch('https://api.ycwlsoft.com/xtab/widgets/hot/' + path, { headers: { 'X-XTab-Client': 'web' }, signal, timeout: 15000 })
      if (!response.ok) throw Error('热搜请求失败（' + response.status + '）')
      const envelope = await response.json()
      if (envelope.code !== 200) throw Error(envelope.msg || envelope.message || '热搜服务暂不可用')
      const data = envelope.data
      if (!data || !Array.isArray(data.data)) throw Error('热搜数据格式无效')
      return data
    }
    // 任务以榜单为键缓存；切换视图不重建任务，不让迟到响应写入其他榜单。
    function load(id) {
      if (!id || disposed || tasks.has(id)) return
      state.messages[id] = '正在加载热搜…'
      const task = GM_poll({ key: 'news:' + id + ':v1', interval: 300000, retryInterval: 60000,
        async load({ signal }) {
          const result = await limitedList('list?id=' + encodeURIComponent(id) + '&size=50', signal)
          if (result.status !== 'ok') throw Error(result.message || '该榜单暂不可用')
          return result
        },
        onData(result, info) {
          if (disposed) return
          state.lists[id] = result.data.filter(item => item && typeof item.title === 'string')
          state.updated[id] = result.updatedAt || info.updatedAt
          state.messages[id] = info.stale ? '缓存已过期，正在更新…' : result.message || (result.data.length ? '' : '暂无榜单数据')
        },
        onError(error) { if (!disposed) state.messages[id] = (state.lists[id]?.length ? '显示上次数据；' : '') + error.message },
      })
      tasks.set(id, task)
    }
    // 订阅与布局只保存公开配置，不缓存用户凭据或上游会话。
    async function save() {
      if (!state.ready) return
      const version = ++saveVersion
      const preferences = { subscriptions: [...state.subscriptions], active: state.active, layout: state.layout }
      // 串行落盘，防止较早的异步写入覆盖较新的排序。
      const pending = saveQueue.catch(() => {}).then(() => GM_storage.setItem('preferences', preferences))
      saveQueue = pending
      try { await pending; if (version === saveVersion) state.error = '' }
      catch { if (version === saveVersion) { state.error = '设置保存失败，请重试'; state.retryAction = 'save' } }
    }
    function select(id) { if (state.active === id) return; state.active = id; root.querySelector?.('.topsearch-icon-content')?.scrollTo(0, 0); load(id); void save() }
    async function refresh(id = state.active) {
      if (state.busy[id]) return
      load(id); state.busy[id] = true
      try { await tasks.get(id)?.refresh({ force: true }) } catch { /* 错误已由调度回调展示。 */ }
      finally { state.busy[id] = false }
    }
    function subscribe(id) {
      const index = state.subscriptions.indexOf(id)
      if (index >= 0) {
        if (state.subscriptions.length === 1) { state.error = '至少选择 1 条订阅'; return }
        state.subscriptions.splice(index, 1)
      } else {
        if (state.subscriptions.length >= 5) { state.error = '最多只能选择 5 条订阅'; return }
        state.subscriptions.push(id)
      }
      if (state.category === '我的订阅' && !state.subscriptions.includes(state.active)) select(state.subscriptions[0])
      void save()
    }
    // 订阅排序由三个入口共用，统一持久化。
    function reorder(from, to) {
      if (from < 0 || to < 0 || from >= state.subscriptions.length || to >= state.subscriptions.length || from === to) return
      const list = [...state.subscriptions], [item] = list.splice(from, 1)
      list.splice(to, 0, item); state.subscriptions = list; void save()
    }
    let dragging = -1
    function dragStart(id, event) { dragging = state.subscriptions.indexOf(id); if (event.dataTransfer) { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', id) } }
    function dragEnd() { dragging = -1 }
    function dragDrop(id, event) { event.preventDefault(); reorder(dragging, state.subscriptions.indexOf(id)); dragging = -1 }
    function touchStart(id) { dragging = state.subscriptions.indexOf(id) }
    function touchEnd(event) {
      const point = event.changedTouches?.[0], target = point && document.elementFromPoint(point.clientX, point.clientY)?.closest('[data-sort-id]')
      if (target) reorder(dragging, state.subscriptions.indexOf(target.getAttribute('data-sort-id')))
      dragging = -1
    }
    function sizeMode(size) {
      const match = /^(\d+)x(\d+)$/.exec(size || ''), h = Number(match?.[1] || 2), w = Number(match?.[2] || 4)
      return h === 1 || w === 1 ? 'logo' : w >= 4 ? 'wide' : 'board'
    }
    function move(id, direction) {
      const index = state.subscriptions.indexOf(id), next = index + direction
      if (index < 0 || next < 0 || next >= state.subscriptions.length) return
      const list = [...state.subscriptions]; [list[index], list[next]] = [list[next], list[index]]
      state.subscriptions = list; void save()
    }
    // 所有新闻链接在用户点击时交给宿主，不允许脚本协议和任意内联 HTML。
    function open(item) {
      try {
        const url = new URL(item.link)
        if (!['http:', 'https:'].includes(url.protocol)) throw Error()
        GM_openURL(url.href)
      } catch { state.error = '此新闻链接无效' }
    }
    function heat(value) {
      return String(value ?? '').replace(/热度/g, '').trim()
    }
    function detail() { GM_openDetail({ width: 1000, height: 660, header: false, radius: 20 }).catch(() => { state.error = '暂时无法打开详情' }) }
    async function initialize() {
      const version = ++initVersion
      state.error = ''; state.retryAction = 'load'
      if (!state.ready) try {
        const preferences = await GM_storage.getItem('preferences')
        if (disposed || version !== initVersion) return
        if (preferences && Array.isArray(preferences.subscriptions)) {
          const ids = [...new Set(preferences.subscriptions.filter(id => typeof id === 'string' && /^[\w-]{1,64}$/.test(id)))].slice(0, 5)
          if (ids.length) state.subscriptions = ids
          state.active = ids.includes(preferences.active) ? preferences.active : state.subscriptions[0]
          state.layout = preferences.layout === 'grid' ? 'grid' : 'list'
        }
        state.ready = true
      } catch { state.error = '读取订阅失败，设置暂不保存；请重试' }
      load(state.active)
      try {
        const data = await api('categories')
        if (disposed || version !== initVersion) return
        state.boards = data.data.filter(item => item && /^[\w-]{1,64}$/.test(item.id) && typeof item.name === 'string')
      } catch (error) { if (!disposed && version === initVersion) state.error = error.message }
    }
    // 保存失败重试当前草稿；目录失败只重新加载目录，不重新覆盖已读取的偏好。
    function retry() { return state.retryAction === 'save' ? save() : initialize() }
    app = Vue.createApp({ setup() {
      const selected = computed(() => state.subscriptions.map(id => state.boards.find(board => board.id === id) || { id, name: id === 'Jb0vmloB1G' ? '百度' : id }))
      const categories = computed(() => ['我的订阅', '全部', ...new Set(state.boards.map(board => board.category).filter(Boolean))])
      const visible = computed(() => (state.category === '我的订阅' ? selected.value : state.boards.filter(board => state.category === '全部' || board.category === state.category)).filter(board => (board.name + (board.type || '')).includes(state.search)))
      const displayed = computed(() => state.layout === 'grid' ? visible.value.slice(0, state.visibleCount) : visible.value)
      const managementBoards = computed(() => state.boards.filter(b => (b.name + (b.category || '')).includes(state.manageSearch)))
      const activeBoard = computed(() => visible.value.find(board => board.id === state.active))
      // 网格详情仅为可见榜单取数，退出网格仍保留缓存。
      const unwatch = Vue.watch(() => [state.view, state.layout, state.active, state.subscriptions.join(','), displayed.value.map(b => b.id).join(',')], () => {
        const grid = state.view !== 'card' && state.layout === 'grid'
        const needed = new Set([state.active, ...state.subscriptions, ...(grid ? displayed.value.map(b => b.id) : [])])
        for (const [id, task] of tasks) if (!needed.has(id)) { task.stop(); tasks.delete(id) }
        if (grid) displayed.value.forEach(board => load(board.id))
      }, { immediate: true })
      stops.push(unwatch)
      function category(name) { state.visibleCount = 8; state.category = name; if (visible.value.length && !visible.value.some(b => b.id === state.active)) select(visible.value[0].id) }
      function searchChanged() { if (state.search) state.category = '全部'; state.visibleCount = 8; if (visible.value.length && !visible.value.some(b => b.id === state.active)) select(visible.value[0].id) }
      function loadMore(event) { const el = event.currentTarget; if (el.scrollHeight - el.scrollTop - el.clientHeight < 180) state.visibleCount += 8 }
      function refreshView() { if (state.layout === 'grid') displayed.value.forEach(board => refresh(board.id)); else refresh() }
      function fullscreen() { state.fullscreen = !state.fullscreen; if (typeof GM_setDetailFullscreen === 'function') GM_setDetailFullscreen(state.fullscreen) }
      function close() { if (typeof GM_closeDetail === 'function') GM_closeDetail() }
      function openSearch() { state.searchOpen = true; Vue.nextTick?.(() => root.querySelector?.('.ts-search input')?.focus()) }
      function closeSearch() { if (!state.search) state.searchOpen = false }
      function clearSearch() { state.search = ''; searchChanged() }
      function updateNav() { const el = root.querySelector?.('.category-tabs'); if (!el) return; state.navLeft = el.scrollLeft > 2; state.navRight = el.scrollLeft + el.clientWidth < el.scrollWidth - 2 }
      updateNavigation = updateNav
      const stopNav = Vue.watch(() => [state.view, categories.value.length, state.searchOpen], () => Vue.nextTick?.(updateNav), { immediate: true }); stops.push(stopNav)
      function navScroll(event) { event.preventDefault(); event.currentTarget.scrollLeft += event.deltaY || event.deltaX; updateNav() }
      function navStep(direction) { root.querySelector('.category-tabs')?.scrollBy({ left: direction * 240, behavior: 'smooth' }) }
      // 网格末尾进入视口后自动追加，避免首屏不足高度时停住。
      const stopGrid = Vue.watch(() => [state.view, state.layout, state.visibleCount, visible.value.length], () => {
        if (typeof IntersectionObserver === 'undefined' || !Vue.nextTick) return
        Vue.nextTick(() => {
          updateNav()
          gridObserver?.disconnect()
          if (disposed || state.view === 'card' || state.layout !== 'grid') return
          const container = root.querySelector('.ts-grid-scroll'), sentinel = root.querySelector('.ts-grid-sentinel')
          if (!container || !sentinel) return
          gridObserver = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) state.visibleCount += 8 }, { root: container, rootMargin: '180px' })
          gridObserver.observe(sentinel)
        })
      }, { immediate: true }); stops.push(stopGrid)
      return { state, selected, categories, visible, displayed, managementBoards, activeBoard, icons, logo, select, refresh, refreshView, subscribe, move, reorder, dragStart, dragEnd, dragDrop, touchStart, touchEnd, sizeMode, open, heat, detail, initialize, retry, save, category, searchChanged, loadMore, fullscreen, close, navScroll, navStep, openSearch, closeSearch, clearSearch, updateNav }
    }, template: `
      <section v-if="state.view==='card'" class="topsearch-icon" :class="{compact:sizeMode(state.size)==='logo'}" @click="detail">
        <img v-if="sizeMode(state.size)==='logo'" class="topsearch-logo" :src="logo" alt="热搜">
        <template v-else><header class="topsearch-icon-top"><span v-for="board in selected" :key="board.id" class="top-tag" :class="{active:state.active===board.id}" @mouseenter="select(board.id)" @touchstart.stop.prevent="select(board.id)" @click.stop="select(board.id)">{{board.name}}</span></header>
        <ul class="topsearch-icon-content" @wheel.stop><li v-for="(item,index) in (state.lists[state.active]||[])" :key="index" :title="item.title"><span class="icon-index">{{item.index||index+1}}</span><a href="#" @click.stop.prevent="open(item)">{{item.title}}</a><em v-if="sizeMode(state.size)==='wide'">{{heat(item.hotValue)}}</em></li><li v-if="!(state.lists[state.active]||[]).length" class="empty">{{state.messages[state.active]||'正在加载热搜…'}} <button @click.stop="refresh()">重试</button></li></ul></template>
        <div v-if="state.error||(state.lists[state.active]?.length&&state.messages[state.active])" class="card-status" role="status">{{state.error||state.messages[state.active]}}</div>
      </section>
      <section v-else class="topsearch" :class="{dark:state.theme==='dark'}">
        <header class="app-header"><img :src="logo" alt=""><h1>热搜榜</h1><div class="ts-toolbar"><button title="刷新" @click="refreshView"><svg viewBox="0 0 24 24"><path d="M20 7v5h-5M4 17v-5h5M5.5 9a7 7 0 0 1 12-2L20 12M4 12l2.5 5a7 7 0 0 0 12-2"/></svg></button><button title="管理订阅" @click="state.manage=!state.manage"><svg viewBox="0 0 24 24"><path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM19 13.5l2-1.5-2-1.5-.5-2.1.8-2.4-2.5-.4-1.6-1.5L14 2h-4L8.8 4.1 7.2 5.6l-2.5.4.8 2.4L5 10.5 3 12l2 1.5.5 2.1-.8 2.4 2.5.4 1.6 1.5L10 22h4l1.2-2.1 1.6-1.5 2.5-.4-.8-2.4Z"/></svg> <span>管理订阅</span></button><button :title="state.layout==='list'?'卡片模式':'列表模式'" @click="state.layout=state.layout==='list'?'grid':'list';state.visibleCount=8;save()"><svg v-if="state.layout==='list'" viewBox="0 0 24 24"><rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/></svg><svg v-else viewBox="0 0 24 24"><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/></svg></button></div><button :title="state.fullscreen?'还原':'最大化'" @click="fullscreen"><svg viewBox="0 0 24 24" aria-hidden="true"><path v-if="state.fullscreen" d="M8 3v5H3M16 3v5h5M8 21v-5H3M16 21v-5h5"/><path v-else d="M3 8V3h5M21 8V3h-5M3 16v5h5M21 16v5h-5"/></svg></button><button title="关闭" aria-label="关闭" @click="close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button></header>
        <div class="ts-nav"><button v-show="state.navLeft" class="ts-nav-arrow left" aria-label="向左滚动分类" @click="navStep(-1)">‹</button><nav class="category-tabs" @wheel="navScroll" @scroll="updateNav"><div class="ts-search" :class="{open:state.searchOpen}"><button aria-label="搜索榜单" @mousedown.prevent="openSearch"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m16 16 4 4"/></svg></button><input v-if="state.searchOpen" aria-label="搜索榜单" v-model="state.search" @input="searchChanged" @blur="closeSearch" placeholder="搜索"><button v-if="state.search" aria-label="清空搜索" @mousedown.prevent @click="clearSearch">×</button></div><button v-for="name in categories" :key="name" :class="{active:state.category===name}" @click="category(name)">{{name}}</button></nav><button v-show="state.navRight" class="ts-nav-arrow right" aria-label="向右滚动分类" @click="navStep(1)">›</button></div>
        <p v-if="state.error" class="error" role="alert">{{state.error}} <button @click="retry">重试</button></p>
        <div v-if="state.layout==='list'" class="ts-list-layout"><aside class="ts-list-aside"><div v-for="board in visible" :key="board.id" class="ts-list-board" :data-sort-id="board.id" :class="{active:state.active===board.id}" @click="select(board.id)" :draggable="state.category==='我的订阅'&&!state.search" @dragstart="dragStart(board.id,$event)" @dragend="dragEnd" @dragover.prevent @drop="dragDrop(board.id,$event)"><span v-if="state.category==='我的订阅'&&!state.search" class="handle" title="拖动排序" @touchstart.stop="touchStart(board.id)" @touchend.stop="touchEnd" @touchcancel="dragEnd">⋮⋮</span><img :src="icons[board.id]||logo" alt=""><span>{{board.name}}</span><button :title="state.subscriptions.includes(board.id)?'取消订阅':'订阅'" @click.stop="subscribe(board.id)">{{state.subscriptions.includes(board.id)?'−':'+'}}</button></div><p v-if="!visible.length" class="empty">无匹配榜单</p></aside><main v-if="activeBoard" class="ts-list-main"><header class="ts-card-head"><img :src="icons[state.active]||logo" alt=""><h2>{{activeBoard.name}} <small>{{activeBoard.type}}</small></h2><button @click="subscribe(state.active)">{{state.subscriptions.includes(state.active)?'−':'+'}}</button></header><p class="status" role="status">{{state.messages[state.active]}}</p><ul class="ts-list"><li v-for="(item,index) in (state.lists[state.active]||[])" :key="index" class="ts-item"><span class="ts-rank">{{item.index||index+1}}</span><a href="#" @click.prevent="open(item)">{{item.title}}</a><em>{{heat(item.hotValue)}}</em></li><li class="ts-list-end">已经到最底部了</li></ul></main></div>
        <div v-else class="ts-grid-scroll" @scroll="loadMore"><div class="ts-grid"><article v-for="board in displayed" :key="board.id" class="ts-card" :data-sort-id="board.id" @dragover.prevent @drop="dragDrop(board.id,$event)"><header class="ts-card-head" :draggable="state.category==='我的订阅'&&!state.search" @dragstart="dragStart(board.id,$event)" @dragend="dragEnd" @touchstart="state.category==='我的订阅'&&!state.search&&touchStart(board.id)" @touchend="touchEnd" @touchcancel="dragEnd"><img :src="icons[board.id]||logo" alt=""><h2>{{board.name}} <small>{{board.type}}</small></h2><button @click="subscribe(board.id)">{{state.subscriptions.includes(board.id)?'✓':'＋'}}</button></header><p class="status">{{state.messages[board.id]}}</p><ul class="ts-list" @wheel.stop><li v-for="(item,index) in (state.lists[board.id]||[])" :key="index" class="ts-item"><span class="ts-rank">{{item.index||index+1}}</span><a href="#" @click.prevent="open(item)">{{item.title}}</a><em>{{heat(item.hotValue)}}</em></li><li class="ts-list-end">已经到最底部了</li></ul></article><p v-if="!visible.length" class="empty">无匹配榜单</p><div v-if="displayed.length<visible.length" class="ts-grid-sentinel"></div><p v-if="displayed.length===visible.length" class="ts-grid-end">已经滚动到最底部了</p></div></div>
        <footer>数据来自平台公开热榜 · 缓存 5 分钟</footer>
        <div v-if="state.manage" class="ts-manage-mask" @click.self="state.manage=false"><aside class="ts-manage-panel"><header><h2>管理订阅 {{state.subscriptions.length}}/5</h2><button aria-label="关闭管理订阅" @click="state.manage=false">×</button></header><input v-model="state.manageSearch" placeholder="搜索榜单" aria-label="搜索订阅榜单"><p>已订阅 · 拖动排序</p><div v-for="(board,index) in selected" :key="board.id" class="ts-manage-item" :data-sort-id="board.id" draggable="true" @dragstart="dragStart(board.id,$event)" @dragend="dragEnd" @dragover.prevent @drop="dragDrop(board.id,$event)"><span class="handle" @touchstart.stop="touchStart(board.id)" @touchend.stop="touchEnd" @touchcancel="dragEnd">⋮⋮</span><img :src="icons[board.id]||logo" alt=""><span>{{board.name}}</span><button :disabled="index===0" title="上移" @click="move(board.id,-1)">↑</button><button :disabled="index===selected.length-1" title="下移" @click="move(board.id,1)">↓</button><button @click="subscribe(board.id)">取消</button></div><p>全部榜单</p><div class="ts-manage-list"><div v-for="board in managementBoards" :key="board.id" class="ts-manage-item"><img :src="icons[board.id]||logo" alt=""><span>{{board.name}}</span><small>{{board.category}}</small><button @click="subscribe(board.id)">{{state.subscriptions.includes(board.id)?'✓':'＋'}}</button></div></div></aside></div>
      </section>` })
    if (typeof GM_onLayoutChange === 'function') stops.push(GM_onLayoutChange(layout => { state.size = layout.size; state.theme = layout.theme }))
    // Escape 优先关闭内部浮层，其他情况交给宿主关闭详情。
    function escape(event) {
      if (event.key !== 'Escape' || state.view === 'card' || (!state.manage && !state.searchOpen)) return
      event.preventDefault(); event.stopImmediatePropagation()
      if (state.manage) state.manage = false
      else { state.search = ''; state.searchOpen = false }
    }
    document.addEventListener('keydown', escape, true)
    stops.push(() => document.removeEventListener('keydown', escape, true))
    stops.push(GM_onViewChange(view => { state.view = view; if (view === 'card' && !state.subscriptions.includes(state.active)) select(state.subscriptions[0]) }))
    app.mount(root)
    // 卡片字号随真实容器缩放，详情保持可读字号。
    observer = new ResizeObserver(() => { root.style.setProperty('--card-font', Math.max(16, Math.min(36, root.clientHeight / 5.4)) + 'px'); updateNavigation() })
    observer.observe(root)
    await initialize()
  } catch (error) { if (!disposed) root.textContent = '新闻插件加载失败：' + error.message }
})()
