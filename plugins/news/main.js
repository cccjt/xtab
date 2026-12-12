// ==UserScript==
// @name 新闻
// @description 热搜榜：聚合新闻热点，支持榜单订阅、搜索、排序和定时更新。
// @version 1.0.0
// @author 云创未来
// @category 资讯
// @size 2x4
// @require vue3
// ==/UserScript==

/* global GM_addStyle, GM_fetch, GM_info, GM_onDispose, GM_onViewChange, GM_openDetail, GM_openURL, GM_poll, GM_readFile, GM_storage, Vue, root */

/* 从原热搜卡片与详情迁移展示结构，宿主依赖改为公开插件 SDK。 */
;(async () => {
  let disposed = false, app, observer, saveVersion = 0, initVersion = 0
  const tasks = new Map(), stops = []
  GM_onDispose(() => {
    disposed = true
    for (const task of tasks.values()) task.stop()
    for (const stop of stops) stop()
    observer?.disconnect()
    app?.unmount()
  })
  try {
    GM_addStyle(await GM_readFile(['assets', 'style.css'].join('/'), { mode: 'text' }))
    if (disposed) return
    const { reactive, computed, ref } = Vue
    const state = reactive({ view: GM_info.view, active: 'Jb0vmloB1G', boards: [], subscriptions: ['Jb0vmloB1G'], lists: {}, messages: {}, updated: {}, busy: {}, category: '我的订阅', search: '', manage: false, layout: 'list', error: '', retryAction: 'load', ready: false })
    const icons = {}
    // 平台图标来自原资源，使用包内 data 地址，避免依赖旧站点路径。
    const iconNames = { Jb0vmloB1G: 'Jb0vmloB1G', KqndgxeLl9: 'KqndgxeLl9', zhihu: 'mproPpoq6O', '74KvxwokxM': '74KvxwokxM', toutiao: 'toutiao', Y2KeDGQdNP: 'Y2KeDGQdNP', DpQvNABoNE: 'DpQvNABoNE', Om4ejxvxEN: 'Om4ejxvxEN' }
    await Promise.all(Object.entries(iconNames).map(async ([id, file]) => {
      icons[id] = await GM_readFile(['assets', file + '.png'].join('/'))
    }))
    if (disposed) return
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
          const result = await api('list?id=' + encodeURIComponent(id) + '&size=50', signal)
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
      try { await GM_storage.setItem('preferences', { subscriptions: [...state.subscriptions], active: state.active, layout: state.layout }); if (version === saveVersion) state.error = '' }
      catch { if (version === saveVersion) { state.error = '设置保存失败，请重试'; state.retryAction = 'save' } }
    }
    function select(id) { state.active = id; load(id); void save() }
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
      if (!state.subscriptions.includes(state.active)) select(state.subscriptions[0])
      void save()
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
      const text = String(value ?? '').replace(/热度/g, '').trim(), match = text.replace(/[,，\s]/g, '').match(/^(\d+(?:\.\d+)?)([万亿]?)$/)
      return match ? (Number(match[1]) * (match[2] === '亿' ? 10000 : match[2] === '万' ? 1 : .0001)).toFixed(1) + '万' : text
    }
    function detail() { GM_openDetail().catch(() => { state.error = '暂时无法打开详情' }) }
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
      const activeBoard = computed(() => state.boards.find(board => board.id === state.active) || selected.value.find(board => board.id === state.active))
      // 网格详情仅为可见榜单取数，退出网格仍保留缓存。
      const unwatch = Vue.watch(() => [state.view, state.layout, state.active, state.subscriptions.join(','), visible.value.map(b => b.id).join(',')], () => {
        const grid = state.view !== 'card' && state.layout === 'grid'
        const needed = new Set([state.active, ...state.subscriptions, ...(grid ? visible.value.map(b => b.id) : [])])
        for (const [id, task] of tasks) if (!needed.has(id)) { task.stop(); tasks.delete(id) }
        if (grid) visible.value.forEach(board => load(board.id))
      }, { immediate: true })
      stops.push(unwatch)
      function category(name) { state.category = name; if (visible.value.length && !visible.value.some(b => b.id === state.active)) select(visible.value[0].id) }
      return { state, selected, categories, visible, activeBoard, icons, select, refresh, subscribe, move, open, heat, detail, initialize, retry, save, category }
    }, template: `
      <section v-if="state.view==='card'" class="topsearch-icon" @dblclick="detail">
        <header class="topsearch-icon-top"><button v-for="board in selected" :key="board.id" class="top-tag" :class="{active:state.active===board.id}" @mouseenter="select(board.id)" @click="select(board.id)">{{board.name}}</button><button class="expand" title="打开新闻详情" @click="detail">↗</button></header>
        <ul class="topsearch-icon-content" @wheel.stop><li v-for="(item,index) in (state.lists[state.active]||[])" :key="index" :title="item.title"><span class="icon-index">{{item.index||index+1}}</span><a href="#" @click.prevent="open(item)">{{item.title}}</a><em>{{heat(item.hotValue)}}</em></li><li v-if="!(state.lists[state.active]||[]).length" class="empty">{{state.messages[state.active]||'正在加载热搜…'}} <button @click="refresh()">重试</button></li></ul>
        <div v-if="state.error||(state.lists[state.active]?.length&&state.messages[state.active])" class="card-status" role="status">{{state.error||state.messages[state.active]}}</div>
      </section>
      <section v-else class="topsearch">
        <header class="app-header"><h1>热搜榜</h1><input aria-label="搜索榜单" v-model="state.search" placeholder="搜索榜单"><button @click="state.layout=state.layout==='list'?'grid':'list';save()">{{state.layout==='list'?'网格视图':'列表视图'}}</button><button @click="state.manage=!state.manage">管理订阅</button><button :disabled="state.busy[state.active]" @click="refresh()">刷新</button></header>
        <nav class="category-tabs"><button v-for="name in categories" :class="{active:state.category===name}" @click="category(name)">{{name}}</button></nav>
        <p v-if="state.error" class="error" role="alert">{{state.error}} <button @click="retry">重试</button></p>
        <div v-if="state.layout==='list'" class="ts-list-layout"><aside class="ts-list-aside"><button v-for="board in visible" class="ts-list-board" :class="{active:state.active===board.id}" @click="select(board.id)"><img v-if="icons[board.id]" :src="icons[board.id]" alt=""><span>{{board.name}}</span></button><p v-if="!visible.length" class="empty">无匹配榜单</p></aside><main class="ts-list-main"><header class="ts-card-head"><img v-if="icons[state.active]" :src="icons[state.active]" alt=""><h2>{{activeBoard?.name||'热搜榜'}} <small>{{activeBoard?.type}}</small></h2><button @click="subscribe(state.active)">{{state.subscriptions.includes(state.active)?'取消订阅':'订阅'}}</button></header><p class="status" role="status">{{state.messages[state.active]}} <time v-if="state.updated[state.active]">更新于 {{new Date(state.updated[state.active]).toLocaleString()}}</time></p><ul class="ts-list"><li v-for="(item,index) in (state.lists[state.active]||[])" :key="index" class="ts-item"><span class="ts-rank">{{item.index||index+1}}</span><a href="#" @click.prevent="open(item)">{{item.title}}</a><em>{{heat(item.hotValue)}}</em></li></ul></main></div>
        <div v-else class="ts-grid"><article v-for="board in visible" :key="board.id" class="ts-card"><header class="ts-card-head"><img v-if="icons[board.id]" :src="icons[board.id]" alt=""><h2>{{board.name}}</h2><button @click="subscribe(board.id)">{{state.subscriptions.includes(board.id)?'✓':'＋'}}</button><button title="刷新榜单" @click="refresh(board.id)">↻</button></header><p class="status">{{state.messages[board.id]}}</p><ul class="ts-list"><li v-for="(item,index) in (state.lists[board.id]||[])" :key="index" class="ts-item"><span class="ts-rank">{{item.index||index+1}}</span><a href="#" @click.prevent="open(item)">{{item.title}}</a><em>{{heat(item.hotValue)}}</em></li></ul></article><p v-if="!visible.length" class="empty">无匹配榜单</p></div>
        <div v-if="state.manage" class="ts-manage-mask" @click.self="state.manage=false"><aside class="ts-manage-panel"><header><h2>管理订阅 {{state.subscriptions.length}}/5</h2><button aria-label="关闭管理订阅" @click="state.manage=false">×</button></header><p>已订阅</p><div v-for="(board,index) in selected" class="ts-manage-item"><span>{{board.name}}</span><button :disabled="index===0" title="上移" @click="move(board.id,-1)">↑</button><button :disabled="index===selected.length-1" title="下移" @click="move(board.id,1)">↓</button><button @click="subscribe(board.id)">取消</button></div><p>全部榜单</p><div v-for="board in state.boards" class="ts-manage-item"><img v-if="icons[board.id]" :src="icons[board.id]" alt=""><span>{{board.name}}</span><button @click="subscribe(board.id)">{{state.subscriptions.includes(board.id)?'已订阅':'订阅'}}</button></div></aside></div>
      </section>` })
    stops.push(GM_onViewChange(view => { state.view = view }))
    app.mount(root)
    // 卡片字号随真实容器缩放，详情保持可读字号。
    observer = new ResizeObserver(() => root.style.setProperty('--card-font', Math.max(16, Math.min(36, root.clientHeight / 5.4)) + 'px'))
    observer.observe(root)
    await initialize()
  } catch (error) { if (!disposed) root.textContent = '新闻插件加载失败：' + error.message }
})()
