// ==UserScript==
// @name 新闻
// @description 热搜榜：聚合新闻热点，支持榜单订阅、搜索、排序和定时更新。
// @version 1.2.10
// @author 云创未来
// @category 资讯
// @size 2x4
// @require vue3
// ==/UserScript==

/* global GM_addStyle, GM_fetch, GM_info, GM_onDispose, GM_onViewChange, GM_onLayoutChange, GM_closeDetail, GM_setDetailFullscreen, GM_openDetail, GM_openURL, GM_openPage, GM_poll, GM_readFile, GM_cloudStorage, Vue, root */

/* 旧版新闻卡片与热搜榜详情迁移到插件 SDK，数据仍走自有热榜接口。 */
;(async () => {
  let disposed = false, app, observer, gridObserver, saveVersion = 0, initVersion = 0, toastTimer = 0
  const setTimer = (fn, ms) => typeof setTimeout === 'function' ? setTimeout(fn, ms) : 0
  const clearTimer = id => { if (typeof clearTimeout === 'function') clearTimeout(id) }
  const tasks = new Map(), stops = []
  let saveQueue = Promise.resolve(), updateNavigation = () => {}
  GM_onDispose(() => {
    disposed = true
    clearTimer(toastTimer)
    for (const task of tasks.values()) task.stop()
    for (const stop of stops) stop()
    observer?.disconnect()
    gridObserver?.disconnect()
    app?.unmount()
  })
  try {
    GM_addStyle(await GM_readFile(['assets', 'style.css'].join('/'), { mode: 'text' }))
    // 卡片条目标题字号以脚本源码为准，避免旧插件包样式缓存；详情列表字号不变。
    GM_addStyle('.topsearch-icon .topsearch-icon-content li{font-size:.75em}')
    if (disposed) return
    const { reactive, computed } = Vue
    // 默认订阅沿用旧版三项；榜单名称在目录返回前使用本地已知名称，避免标签闪烁。
    const DEFAULT_SUBSCRIPTIONS = ['Jb0vmloB1G', 'KqndgxeLl9', 'DpQvNABoNE']
    const BOARD_NAMES = { Jb0vmloB1G: '百度', KqndgxeLl9: '微博', zhihu: '知乎', mproPpoq6O: '知乎', '74KvxwokxM': '哔哩哔哩', toutiao: '今日头条', Y2KeDGQdNP: '少数派', DpQvNABoNE: '抖音', Om4ejxvxEN: '百度贴吧' }
    const logo = await GM_readFile(['assets', 'logo.svg'].join('/'))
    const icons = {}
    const iconNames = { Jb0vmloB1G: 'Jb0vmloB1G', KqndgxeLl9: 'KqndgxeLl9', zhihu: 'mproPpoq6O', '74KvxwokxM': '74KvxwokxM', toutiao: 'toutiao', Y2KeDGQdNP: 'Y2KeDGQdNP', DpQvNABoNE: 'DpQvNABoNE', Om4ejxvxEN: 'Om4ejxvxEN' }
    await Promise.all(Object.entries(iconNames).map(async ([id, file]) => {
      icons[id] = await GM_readFile(['assets', file + '.png'].join('/'))
    }))
    if (disposed) return

    // Tabler 图标路径与旧版一致，用于工具栏、订阅按钮和管理面板。
    const createIcon = (name, paths, kind = 'outline') => ({
      props: { size: { default: 24 }, strokeWidth: { default: 2 } },
      setup(props) {
        return () => Vue.h('svg', {
          xmlns: 'http://www.w3.org/2000/svg', width: props.size, height: props.size, viewBox: '0 0 24 24',
          fill: kind === 'filled' ? 'currentColor' : 'none', stroke: kind === 'filled' ? 'none' : 'currentColor',
          ...(kind === 'filled' ? {} : { 'stroke-width': props.strokeWidth }),
          'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: ['tabler-icon', 'tabler-icon-' + name],
        }, paths.map(([tag, attrs]) => Vue.h(tag, attrs)))
      },
    })
    const IconCheck = createIcon('check', [['path', { d: 'M5 12l5 5l10 -10' }]])
    const IconPlus = createIcon('plus', [['path', { d: 'M12 5l0 14' }], ['path', { d: 'M5 12l14 0' }]])
    const IconMinus = createIcon('minus', [['path', { d: 'M5 12l14 0' }]])
    const IconGripVertical = createIcon('grip-vertical', [
      ['path', { d: 'M8 5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0' }], ['path', { d: 'M8 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0' }],
      ['path', { d: 'M8 19a1 1 0 1 0 2 0a1 1 0 1 0 -2 0' }], ['path', { d: 'M14 5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0' }],
      ['path', { d: 'M14 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0' }], ['path', { d: 'M14 19a1 1 0 1 0 2 0a1 1 0 1 0 -2 0' }],
    ])
    const IconX = createIcon('x', [['path', { d: 'M18 6l-12 12' }], ['path', { d: 'M6 6l12 12' }]])
    const IconSearch = createIcon('search', [['path', { d: 'M3 10a7 7 0 1 0 14 0a7 7 0 1 0 -14 0' }], ['path', { d: 'M21 21l-6 -6' }]])
    const IconRefresh = createIcon('refresh', [['path', { d: 'M20 11a8.1 8.1 0 0 0 -15.5 -2m-.5 -4v4h4' }], ['path', { d: 'M4 13a8.1 8.1 0 0 0 15.5 2m.5 4v-4h-4' }]])
    const IconSettings = createIcon('settings', [
      ['path', { d: 'M10.325 4.317c.426 -1.756 2.924 -1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543 -.94 3.31 .826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756 .426 1.756 2.924 0 3.35a1.724 1.724 0 0 0 -1.066 2.573c.94 1.543 -.826 3.31 -2.37 2.37a1.724 1.724 0 0 0 -2.572 1.065c-.426 1.756 -2.924 1.756 -3.35 0a1.724 1.724 0 0 0 -2.573 -1.066c-1.543 .94 -3.31 -.826 -2.37 -2.37a1.724 1.724 0 0 0 -1.065 -2.572c-1.756 -.426 -1.756 -2.924 0 -3.35a1.724 1.724 0 0 0 1.066 -2.573c-.94 -1.543 .826 -3.31 2.37 -2.37c1 .608 2.296 .07 2.572 -1.065' }],
      ['path', { d: 'M9 12a3 3 0 1 0 6 0a3 3 0 0 0 -6 0' }],
    ])
    const IconLayoutGrid = createIcon('layout-grid', [
      ['path', { d: 'M4 5a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -4' }],
      ['path', { d: 'M14 5a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -4' }],
      ['path', { d: 'M4 15a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -4' }],
      ['path', { d: 'M14 15a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -4' }],
    ])
    const IconList = createIcon('list', [
      ['path', { d: 'M9 6l11 0' }], ['path', { d: 'M9 12l11 0' }], ['path', { d: 'M9 18l11 0' }],
      ['path', { d: 'M5 6l0 .01' }], ['path', { d: 'M5 12l0 .01' }], ['path', { d: 'M5 18l0 .01' }],
    ])
    const IconChevronLeft = createIcon('chevron-left', [['path', { d: 'M15 6l-6 6l6 6' }]])
    const IconChevronRight = createIcon('chevron-right', [['path', { d: 'M9 6l6 6l-6 6' }]])
    const IconMaximize = createIcon('maximize', [
      ['path', { d: 'M4 8v-2a2 2 0 0 1 2 -2h2' }], ['path', { d: 'M4 16v2a2 2 0 0 0 2 2h2' }],
      ['path', { d: 'M16 4h2a2 2 0 0 1 2 2v2' }], ['path', { d: 'M16 20h2a2 2 0 0 0 2 -2v-2' }],
    ])
    const IconMinimize = createIcon('minimize', [
      ['path', { d: 'M15 19v-2a2 2 0 0 1 2 -2h2' }], ['path', { d: 'M15 5v2a2 2 0 0 0 2 2h2' }],
      ['path', { d: 'M5 15h2a2 2 0 0 1 2 2v2' }], ['path', { d: 'M5 9h2a2 2 0 0 0 2 -2v-2' }],
    ])
    // Element Plus 消息提示图标沿用旧版路径。
    const createMessageIcon = (kind) => ({
      setup() {
        return () => Vue.h('svg', { xmlns: 'http://www.w3.org/2000/svg', viewBox: '0 0 1024 1024' }, [
          Vue.h('path', { fill: 'currentColor', d: kind === 'success'
            ? 'M512 64a448 448 0 1 1 0 896 448 448 0 0 1 0-896m-55.808 536.384-99.52-99.584a38.4 38.4 0 1 0-54.336 54.336l126.72 126.72a38.27 38.27 0 0 0 54.336 0l262.4-262.464a38.4 38.4 0 1 0-54.272-54.336z'
            : 'M512 64a448 448 0 1 1 0 896 448 448 0 0 1 0-896m0 393.664L407.936 353.6a38.4 38.4 0 1 0-54.336 54.336L457.664 512 353.6 616.064a38.4 38.4 0 1 0 54.336 54.336L512 566.336 616.064 670.4a38.4 38.4 0 1 0 54.336-54.336L566.336 512 670.4 407.936a38.4 38.4 0 1 0-54.336-54.336z' }),
        ])
      },
    })
    const ElSuccessIcon = createMessageIcon('success')
    const ElErrorIcon = createMessageIcon('error')

    // 旧版详情使用 Element Plus 滚动区域，保留相同的 DOM 与滚动类名。
    const ElScrollbar = {
      setup(_, { slots }) {
        return () => Vue.h('div', { class: 'el-scrollbar' }, [
          Vue.h('div', { class: 'el-scrollbar__wrap el-scrollbar__wrap--hidden-default' }, [
            Vue.h('div', { class: 'el-scrollbar__view' }, slots.default?.()),
          ]),
          Vue.h('div', { class: 'el-scrollbar__bar is-horizontal', style: { display: 'none' } }, [Vue.h('div', { class: 'el-scrollbar__thumb' })]),
          Vue.h('div', { class: 'el-scrollbar__bar is-vertical', style: { display: 'none' } }, [Vue.h('div', { class: 'el-scrollbar__thumb' })]),
        ])
      },
    }
    // 旧版输入框结构：wrapper、inner、prefix/suffix；清空逻辑由插件保存。
    const ClearIcon = { setup() { return () => Vue.h('svg', { xmlns: 'http://www.w3.org/2000/svg', viewBox: '0 0 1024 1024' }, [
      Vue.h('path', { fill: 'currentColor', d: 'm466.752 512-90.496-90.496a32 32 0 0 1 45.248-45.248L512 466.752l90.496-90.496a32 32 0 1 1 45.248 45.248L557.248 512l90.496 90.496a32 32 0 1 1-45.248 45.248L512 557.248l-90.496 90.496a32 32 0 0 1-45.248-45.248z' }),
      Vue.h('path', { fill: 'currentColor', d: 'M512 896a384 384 0 1 0 0-768 384 384 0 0 0 0 768m0 64a448 448 0 1 1 0-896 448 448 0 0 1 0 896' }),
    ]) } }
    const ElInput = {
      props: { modelValue: { default: '' }, placeholder: { default: '' }, size: { default: '' }, clearable: Boolean },
      emits: ['update:modelValue', 'input', 'blur', 'focus', 'keydown'],
      setup(props, { emit, slots }) {
        return () => Vue.h('div', { class: ['el-input', props.size === 'small' ? 'el-input--small' : '', slots.prefix ? 'el-input--prefix' : '', props.clearable ? 'el-input--suffix' : ''] }, [
          Vue.h('div', { class: 'el-input__wrapper' }, [
            slots.prefix ? Vue.h('span', { class: 'el-input__prefix' }, [Vue.h('span', { class: 'el-input__prefix-inner' }, slots.prefix())]) : null,
            Vue.h('input', {
              class: 'el-input__inner', type: 'text', autocomplete: 'off', placeholder: props.placeholder, value: props.modelValue ?? '',
              onInput: event => { emit('update:modelValue', event.target.value); emit('input', event) },
              onBlur: event => emit('blur', event), onFocus: event => emit('focus', event), onKeydown: event => emit('keydown', event),
            }),
            props.clearable ? Vue.h('span', { class: 'el-input__suffix' }, [Vue.h('span', { class: 'el-input__suffix-inner' }, [
              Vue.h('i', { class: 'el-icon el-input__icon el-input__clear', style: { visibility: props.modelValue ? 'visible' : 'hidden' }, onClick: event => {
                event.stopPropagation()
                emit('update:modelValue', '')
                emit('input', { target: { value: '' } })
              } }, [Vue.h(ClearIcon)]),
            ])]) : null,
          ]),
        ])
      },
    }
    // 加载时的骨架屏行数与旧版一致。
    const ElSkeleton = {
      props: { rows: { type: Number, default: 3 }, animated: Boolean },
      setup(props) {
        return () => Vue.h('div', { class: ['el-skeleton', props.animated ? 'is-animated' : ''] }, [
          Vue.h('div', { class: 'el-skeleton__item el-skeleton__p is-first' }),
          ...Array.from({ length: props.rows }, (_, index) => Vue.h('div', {
            class: ['el-skeleton__item', 'el-skeleton__paragraph', 'el-skeleton__p', index === props.rows - 1 && props.rows > 1 ? 'is-last' : ''],
          })),
        ])
      },
    }

    const state = reactive({
      view: GM_info.view || 'card',
      active: 'Jb0vmloB1G',
      subscriptions: [...DEFAULT_SUBSCRIPTIONS],
      boards: [],
      lists: {},
      messages: {},
      updated: {},
      busy: {},
      category: '我的订阅',
      search: '',
      searchOpen: false,
      navLeft: false,
      navRight: false,
      manage: false,
      manageSearch: '',
      layout: 'list',
      size: GM_info.size || '2x4',
      theme: GM_info.theme || 'light',
      fullscreen: false,
      refreshing: false,
      loading: true,
      serviceMessage: '正在加载热搜…',
      visibleCount: 8,
      scrolled: false,
      error: '',
      retryAction: 'load',
      ready: false,
      cardFont: 16,
      cardRadius: GM_info.cardRadius ?? 16,
      toast: null,
    })

    const themeClass = computed(() => state.theme === 'dark' ? 'dark' : 'light')
    // 旧版主题变量挂在根元素上，保证 body 上的 Element Plus 变量也能取到主题色。
    function syncDocumentTheme() {
      const html = typeof document !== 'undefined' ? document.documentElement : null
      if (!html?.classList) return
      const dark = state.theme === 'dark'
      html.classList.toggle('dark', dark)
      html.classList.toggle('light', !dark)
    }
    syncDocumentTheme()
    // 旧版以实际网格尺寸决定卡片内容模板。
    function parseSize(value) {
      const match = /^([1-9]\d{0,2})x([1-9]\d{0,2})$/i.exec(value || '')
      return match ? { h: Number(match[1]), w: Number(match[2]) } : { h: 2, w: 4 }
    }
    function contentSize(value) {
      const { h, w } = parseSize(value)
      return h === 1 ? (w === 1 ? '1x1' : '1x2') : w === 1 ? '2x1' : w >= 4 ? '2x4' : '2x2'
    }
    function sizeMode(size) {
      const { h, w } = parseSize(size)
      return h === 1 || w === 1 ? 'logo' : w >= 4 ? 'wide' : 'board'
    }
    const cardContentSize = computed(() => contentSize(state.size))
    const cardMode = computed(() => sizeMode(state.size))
    function updateCardMetrics() {
      const bounds = GM_info.cardBounds
      let width = bounds?.width, height = bounds?.height
      if (!(width > 0 && height > 0)) {
        width = root?.clientWidth
        height = root?.clientHeight
      }
      if (!(width > 0 && height > 0)) return
      // 字号按卡片短边等比缩放，除数为 9 时与旧版卡片字形相对尺寸一致；下限只防极小卡片，不参与放大。
      state.cardFont = Math.max(12, Math.round(Math.min(width, height) / 9))
      if (Number.isFinite(GM_info.cardRadius)) state.cardRadius = GM_info.cardRadius
    }
    updateCardMetrics()

    const subscribed = id => state.subscriptions.includes(id)
    // 订阅项按已保存顺序展示；目录返回前使用本地已知名称和图标。
    const selected = computed(() => state.subscriptions.map(id => {
      const board = state.boards.find(item => item.id === id)
      if (board) return board
      return { id, name: BOARD_NAMES[id] || id, icon: logo, category: '', type: '' }
    }))
    const visible = computed(() => {
      if (state.category === '我的订阅') return selected.value.filter(board => board && board.id)
      if (state.category !== '全部') return state.boards.filter(board => board.category === state.category)
      return state.boards
    })
    // 分类栏搜索仅过滤列表侧栏与列表内容，和旧版保持一致。
    const filteredVisible = computed(() => state.search
      ? visible.value.filter(board => board.name.includes(state.search) || (board.type || '').includes(state.search))
      : visible.value)
    const displayed = computed(() => visible.value.slice(0, state.visibleCount))
    const sideBoards = computed(() => (state.category === '我的订阅' && !state.search ? selected.value : filteredVisible.value))
    const isSubscribeTab = computed(() => state.category === '我的订阅')
    const categories = computed(() => [
      { name: '我的订阅', id: '我的订阅' },
      { name: '全部', id: '全部' },
      ...state.boards.filter((board, index, list) => board.category && list.findIndex(item => item.category === board.category) === index).map(board => ({ name: board.category, id: board.category })),
    ])
    const activeBoard = computed(() => visible.value.find(board => board.id === state.active) || filteredVisible.value[0] || null)
    const managementBoards = computed(() => state.manageSearch
      ? state.boards.filter(board => board.name.includes(state.manageSearch) || (board.category || '').includes(state.manageSearch))
      : state.boards)
    const cardItems = computed(() => (state.lists[state.active] || []).slice(0, 20))
    const boardItems = id => state.lists[id] || []
    // 热度统一显示为「780.9万」；接口数值、已格式化文本与空值都兼容。
    function hotText(value) {
      const text = String(value ?? '').replace(/热度/g, '').trim()
      if (!text || !/^\d+(?:\.\d+)?$/.test(text)) return text
      const number = Number(text)
      return Number.isFinite(number) && number >= 10000 ? (number / 10000).toFixed(1) + '万' : text
    }
    function heat(value) {
      return hotText(value)
    }
    function cardHot(item) {
      return hotText(item?.hotValue)
    }
    // 手机端打开百度手机页，桌面/宽屏保持平台原始链接。
    const mobileUA = typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile|HarmonyOS|Windows Phone/i.test(navigator.userAgent || '')
    function itemHref(item) {
      const link = typeof item?.link === 'string' ? item.link : ''
      return mobileUA ? link.replace(/^https?:\/\/www\.baidu\.com/, 'https://m.baidu.com') : link
    }
    function cardHref(item) { return itemHref(item) }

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
    const DEFAULT_CACHE_TTL = 14400000
    let cacheTtlMs = DEFAULT_CACHE_TTL
    let categoriesTask = null, categoriesRead = null
    // 分类缓存由宿主管理，设置只保留有效期；刷新失败可继续使用旧分类。
    function cachedCategories() {
      if (categoriesRead) return categoriesRead
      let data
      categoriesTask = GM_poll({ key: 'news:categories:v1', interval: cacheTtlMs, retryInterval: 600000,
        async load({ signal }) {
          const result = await api('categories', signal)
          if (result.status !== 'ok') throw Error(result.message || '分类暂不可用')
          return result
        },
        onData(value) { data = value }, onError() {},
      })
      const task = categoriesTask
      categoriesRead = task.refresh().catch(error => { if (!data) throw error }).then(() => data).finally(() => {
        task.stop(); if (categoriesTask === task) categoriesTask = null; categoriesRead = null
      })
      return categoriesRead
    }
    stops.push(() => categoriesTask?.stop())
    // 任务以榜单为键缓存；切换视图不重建任务，不让迟到响应写入其他榜单。
    function load(id) {
      if (!id || disposed || tasks.has(id)) return
      state.messages[id] = '正在加载热搜…'
      if (!state.lists[id]) state.busy[id] = true
      const task = GM_poll({ key: 'news:' + id + ':v1', interval: cacheTtlMs, retryInterval: 60000,
        async load({ signal }) {
          const result = await limitedList('list?id=' + encodeURIComponent(id) + '&size=50', signal)
          if (result.status !== 'ok') throw Error(result.message || '该榜单暂不可用')
          return result
        },
        onData(result, info) {
          if (disposed) return
          state.busy[id] = false
          const rows = Array.isArray(result.data) ? result.data.filter(item => item && typeof item.title === 'string') : []
          state.lists[id] = rows
          state.updated[id] = result.updatedAt || info?.updatedAt
          state.messages[id] = result.message || '暂无榜单数据'
        },
        onError() {
          if (disposed) return
          state.busy[id] = false
          state.messages[id] = '热搜请求失败，请稍后重试'
        },
      })
      tasks.set(id, task)
    }
    // 订阅与布局只保存公开配置，不缓存用户凭据或上游会话。
    async function save() {
      if (!state.ready) return
      const version = ++saveVersion
      const preferences = { subscriptions: [...state.subscriptions], active: state.active, layout: state.layout, cacheTtlMs }
      // 串行落盘，防止较早的异步写入覆盖较新的排序。
      const pending = saveQueue.catch(() => {}).then(() => GM_cloudStorage.setItem('preferences', preferences))
      saveQueue = pending
      try { await pending; if (version === saveVersion) state.error = '' }
      catch { if (version === saveVersion) { state.error = '设置保存失败，请重试'; state.retryAction = 'save' } }
    }
    function showToast(type, message) {
      state.toast = { type, message, top: 16 }
      clearTimer(toastTimer)
      toastTimer = setTimer(() => { if (!disposed) state.toast = null }, 3000)
    }
    function scrollContentReset() {
      root.querySelector?.('.topsearch-icon-content')?.scrollTo?.(0, 0)
    }
    function select(id) {
      if (!id) return
      state.active = id
      scrollContentReset()
      load(id)
      void save()
    }
    async function refresh(id = state.active) {
      if (!id) return
      if (!tasks.has(id)) load(id)
      const task = tasks.get(id)
      try { await task?.refresh({ force: true }) } catch { /* 错误已由调度回调展示。 */ }
    }
    async function refreshView() {
      if (state.refreshing) return
      state.refreshing = true
      const started = Date.now()
      try {
        if (state.layout === 'grid') await Promise.all(displayed.value.map(board => refresh(board.id)))
        else if (state.active) await refresh(state.active)
      } finally {
        const wait = 500 - (Date.now() - started)
        if (wait > 0) await new Promise(resolve => setTimer(resolve, wait))
        state.refreshing = false
      }
    }
    function subscribe(id, action) {
      if (!id) return
      const current = state.subscriptions.includes(id)
      const adding = action ? action === 'add' : !current
      let message = '取消订阅'
      if (adding) {
        if (current) return
        if (state.subscriptions.length >= 5) { showToast('error', '最多只能选5条'); return }
        state.subscriptions = [...state.subscriptions, id]
        message = '订阅成功'
      } else {
        if (!current) return
        if (state.subscriptions.length <= 1) { showToast('error', '至少选择1条'); return }
        state.subscriptions = state.subscriptions.filter(item => item !== id)
      }
      showToast('success', message)
      void save()
    }
    // 订阅排序由三个入口共用，统一持久化。
    function reorder(from, to) {
      if (from < 0 || to < 0 || from >= state.subscriptions.length || to >= state.subscriptions.length || from === to) return
      const list = [...state.subscriptions], [item] = list.splice(from, 1)
      list.splice(to, 0, item); state.subscriptions = list; void save()
    }
    let dragging = -1
    function dragStart(id, event) {
      dragging = state.subscriptions.indexOf(id)
      if (dragging < 0) { dragging = -1; return }
      if (event?.dataTransfer) { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', id) }
    }
    function dragEnd() { dragging = -1 }
    function dragDrop(id, event) {
      event?.preventDefault?.()
      if (dragging < 0) return
      reorder(dragging, state.subscriptions.indexOf(id))
      dragging = -1
    }
    function touchStart(id) { dragging = state.subscriptions.indexOf(id) }
    function touchEnd(event) {
      const point = event?.changedTouches?.[0]
      const target = point && document.elementFromPoint?.(point.clientX, point.clientY)?.closest?.('[data-sort-id]')
      if (target) dragDrop(target.getAttribute('data-sort-id'), event)
      dragging = -1
    }
    // 所有新闻链接在用户点击时交给宿主，不允许脚本协议和任意内联 HTML。
    function open(item) {
      try {
        const url = new URL(item.link)
        if (!['http:', 'https:'].includes(url.protocol)) throw Error()
        GM_openURL(url.href)
      } catch { showToast('error', '此新闻链接无效') }
    }
    function openCardItem(item) { open({ ...item, link: cardHref(item) }) }
    function openItem(item) { open(item) }
    function detail() {
      GM_openDetail({ width: 1000, height: 662, header: false, radius: 20, frame: true }).catch(() => { state.error = '暂时无法打开详情' })
    }
    function onCardClick(event) {
      if (event?.target?.closest?.('.top-tag,a')) return
      detail()
    }
    function toggleFullscreen() {
      const next = !state.fullscreen
      if (typeof GM_setDetailFullscreen === 'function') { state.fullscreen = next; GM_setDetailFullscreen(next) }
      else state.fullscreen = next
    }
    function close() { if (typeof GM_closeDetail === 'function') GM_closeDetail() }
    function openWindow() {
      if (typeof GM_openPage === 'function') { try { GM_openPage('') } catch { /* 忽略独立页打开失败。 */ } }
    }
    function toggleViewMode() {
      state.layout = state.layout === 'list' ? 'grid' : 'list'
      state.visibleCount = 8
      state.search = ''
      state.scrolled = false
      void Vue.nextTick?.(() => { const el = root.querySelector?.('.ts-body .el-scrollbar__wrap'); if (el) el.scrollTop = 0; updateNav() })
      if (state.layout === 'grid') {
        for (const board of displayed.value) load(board.id)
        void Vue.nextTick?.(() => { resetVisibleCount(); observeGridEnd() })
      }
      void save()
    }
    // 顶部标签栏滚动与隐藏滚动条逻辑与旧版一致。
    let navFrame = 0, navTarget = 0, navMoving = false
    function cancelNav() { if (navFrame) cancelAnimationFrame?.(navFrame); navFrame = 0; navMoving = false }
    function navWheel(event) {
      const el = root.querySelector?.('.ts-nav-list')
      if (!el) { event.preventDefault?.(); return }
      const max = Math.max(0, el.scrollWidth - el.clientWidth)
      if (!navMoving) navTarget = el.scrollLeft
      navTarget = Math.max(0, Math.min(max, navTarget + (event.deltaY || event.deltaX)))
      if (!navMoving && typeof requestAnimationFrame === 'function') { navMoving = true; navStepFrame() }
    }
    function navStepFrame() {
      const el = root.querySelector?.('.ts-nav-list')
      if (!el) return cancelNav()
      const delta = navTarget - el.scrollLeft
      if (Math.abs(delta) < 0.8) { el.scrollLeft = navTarget; cancelNav(); updateNav(); return }
      el.scrollLeft += 0.2 * delta
      updateNav()
      navFrame = requestAnimationFrame(navStepFrame)
    }
    function navStep(direction) {
      cancelNav()
      const el = root.querySelector?.('.ts-nav-list')
      el?.scrollBy?.({ left: direction * Math.max(200, 0.55 * el.clientWidth), behavior: 'smooth' })
    }
    function updateNav() {
      const el = root.querySelector?.('.ts-nav-list')
      if (!el) { state.navLeft = false; state.navRight = false; return }
      state.navLeft = el.scrollLeft > 2
      state.navRight = el.scrollLeft + el.clientWidth < el.scrollWidth - 2
    }
    updateNavigation = () => { state.navLeft = false; state.navRight = false }
    function onNavSearchMousedown(event) {
      if (!state.searchOpen) {
        event?.preventDefault?.()
        state.searchOpen = true
        void Vue.nextTick?.(() => {
          const input = root.querySelector?.('.ts-nav-list input')
          input?.focus?.({ preventScroll: true })
        })
        return
      }
      if (event?.target !== root.querySelector?.('.ts-nav-list input')) event?.preventDefault?.()
    }
    function onNavSearchInput(event) {
      state.search = event.target.value
      if (state.search && state.category !== '全部') state.category = '全部'
    }
    function onNavSearchBlur() { if (!state.search) state.searchOpen = false }
    function onNavSearchFocus() {
      if (!state.searchOpen) state.searchOpen = true
    }
    function clearSearch() { state.search = ''; if (state.category !== '我的订阅' && state.category !== '全部') state.category = '全部' }
    function selectCategory(id, event) {
      state.category = id
      state.visibleCount = 8
      state.scrolled = false
      const el = root.querySelector?.('.ts-nav-list')
      const target = event?.currentTarget
      if (el && target) {
        const listRect = el.getBoundingClientRect(), rect = target.getBoundingClientRect(), edge = 40
        let left = el.scrollLeft
        if (rect.right > listRect.right - edge) left += rect.right - listRect.right + target.offsetWidth + 16
        else if (rect.left < listRect.left + edge) left += rect.left - listRect.left - target.offsetWidth - 16
        const max = Math.max(0, el.scrollWidth - el.clientWidth)
        el.scrollTo?.({ left: Math.max(0, Math.min(max, left)), behavior: 'smooth' })
      }
      if (visible.value.length && !visible.value.some(board => board.id === state.active)) select(visible.value[0].id)
      if (state.layout === 'grid') { for (const board of displayed.value) load(board.id); resetVisibleCount(); observeGridEnd() } else if (state.active) load(state.active)
    }
    // 网格首屏列数与行数决定增量加载数量。
    function gridPerPage() {
      const wrap = root.querySelector?.('.ts-body .el-scrollbar__wrap')
      if (!wrap) return 8
      const cols = (getComputedStyle(wrap.querySelector('.ts-grid') || wrap).gridTemplateColumns.split(' ').filter(Boolean).length || 4)
      return cols * Math.max(1, Math.ceil(wrap.clientHeight / 370) + 1)
    }
    function resetVisibleCount() {
      state.visibleCount = Math.min(visible.value.length || gridPerPage(), gridPerPage())
    }
    function loadMore() {
      if (state.visibleCount >= visible.value.length) return
      state.visibleCount = Math.min(visible.value.length, state.visibleCount + gridPerPage())
    }
    function observeGridEnd() {
      if (typeof IntersectionObserver === 'undefined') return
      Vue.nextTick?.(() => {
        updateNav()
        gridObserver?.disconnect()
        if (disposed || state.view === 'card' || state.layout !== 'grid') return
        const container = root.querySelector?.('.ts-body .el-scrollbar__wrap')
        const sentinel = root.querySelector?.('.ts-grid-sentinel')
        if (!container || !sentinel) return
        gridObserver = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) loadMore() }, { root: container, rootMargin: '180px' })
        gridObserver.observe(sentinel)
      })
    }
    function onGridScroll(event) {
      const top = event?.target?.scrollTop || 0
      state.scrolled = top > 4
    }
    function searchChanged() {
      if (state.search && state.category !== '全部') state.category = '全部'
      state.visibleCount = 8
      if (state.layout === 'grid') { for (const board of displayed.value) load(board.id); resetVisibleCount(); observeGridEnd() } else if (state.active) load(state.active)
    }
    function openSearch() { state.searchOpen = true }
    function closeSearch() { if (!state.search) state.searchOpen = false }
    function onKeydown(event) {
      if (event.key !== 'Escape' || state.view === 'card') return
      if (state.manage) { event.preventDefault?.(); event.stopImmediatePropagation?.(); state.manage = false; return }
      if (state.searchOpen && state.search) { event.preventDefault?.(); event.stopImmediatePropagation?.(); state.search = ''; state.searchOpen = false }
    }
    async function initialize(reloadPreferences = false) {
      const version = ++initVersion, readingSaveVersion = saveVersion
      state.error = ''; state.retryAction = 'load'
      if (!state.ready || reloadPreferences) try {
        const preferences = await GM_cloudStorage.getItem('preferences')
        if (disposed || version !== initVersion) return
        if (readingSaveVersion === saveVersion) {
          cacheTtlMs = Number.isFinite(preferences?.cacheTtlMs) && preferences.cacheTtlMs >= 60000 ? preferences.cacheTtlMs : DEFAULT_CACHE_TTL
          if (preferences && Array.isArray(preferences.subscriptions)) {
            const ids = [...new Set(preferences.subscriptions.filter(id => typeof id === 'string' && /^[\w-]{1,64}$/.test(id)))].slice(0, 5)
            state.subscriptions = ids
            state.active = ids.includes(preferences.active) ? preferences.active : state.subscriptions[0]
            state.layout = preferences.layout === 'grid' ? 'grid' : 'list'
          } else state.active = state.subscriptions[0]
          state.ready = true
        }
      } catch { if (!disposed && version === initVersion && readingSaveVersion === saveVersion) { state.ready = false; state.error = '读取订阅失败，设置暂不保存；请重试' } }
      load(state.active)
      try {
        const data = await cachedCategories()
        if (disposed || version !== initVersion) return
        const rows = Array.isArray(data.data) ? data.data : []
        state.boards = rows.filter(item => item && /^[\w-]{1,64}$/.test(item.id) && typeof item.name === 'string').map(item => ({
          ...item,
          icon: icons[item.id] || (typeof item.icon === 'string' && /^https?:/.test(item.icon) ? item.icon : logo),
          category: typeof item.category === 'string' ? item.category : '',
          type: typeof item.type === 'string' ? item.type : '',
        }))
        state.serviceMessage = data.status === 'ok' ? '数据来自平台公开热榜 · 缓存 ' + (cacheTtlMs / 3600000) + ' 小时' : (data.message || '热搜暂不可用')
      } catch {
        if (!disposed && version === initVersion) state.serviceMessage = '热搜请求失败，请稍后重试'
      } finally {
        if (!disposed && version === initVersion) state.loading = false
      }
      if (state.layout === 'grid') observeGridEnd()
    }
    function retry() { return state.retryAction === 'save' ? save() : initialize() }
    stops.push(GM_cloudStorage.onChange(event => {
      if (disposed || event.key != null && event.key !== 'preferences') return
      void initialize(true)
    }))

    const components = {
      IconCheck, IconPlus, IconMinus, IconGripVertical, IconX, IconSearch, IconRefresh, IconSettings, IconLayoutGrid, IconList,
      IconChevronLeft, IconChevronRight, IconMaximize, IconMinimize, ElSuccessIcon, ElErrorIcon, ClearIcon,
      ElScrollbar, ElInput, ElSkeleton,
    }
    app = Vue.createApp({
      components,
      setup() {
        // 网格只保留当前可见榜单的轮询任务，离开网格后释放其它榜单。
        const unwatch = Vue.watch(() => [state.view, state.layout, state.active, state.subscriptions.join(','), displayed.value.map(board => board.id).join(',')], () => {
          const grid = state.view !== 'card' && state.layout === 'grid'
          const needed = new Set([state.active, ...state.subscriptions, ...(grid ? displayed.value.map(board => board.id) : [])])
          for (const [id, task] of tasks) if (!needed.has(id)) { task.stop(); tasks.delete(id) }
          if (grid) displayed.value.forEach(board => load(board.id))
        }, { immediate: true })
        stops.push(unwatch)
        return {
          state, selected, visible, filteredVisible, displayed, sideBoards, isSubscribeTab, categories, activeBoard, managementBoards,
          cardContentSize, cardMode, cardItems, boardItems, ElScrollbar, ElInput, ElSkeleton,
          IconCheck, IconPlus, IconMinus, IconGripVertical, IconX, IconSearch, IconRefresh, IconSettings, IconLayoutGrid, IconList,
          IconChevronLeft, IconChevronRight, IconMaximize, IconMinimize, ElSuccessIcon, ElErrorIcon, ClearIcon,
          logo, themeClass, heat, cardHot, itemHref, cardHref, subscribed, select, refresh, refreshView, subscribe, reorder,
          dragStart, dragEnd, dragDrop, touchStart, touchEnd, open, openCardItem, openItem, detail, onCardClick, toggleFullscreen,
          close, openWindow, toggleViewMode, navWheel, navStep, updateNav, onNavSearchMousedown, onNavSearchInput, onNavSearchBlur,
          onNavSearchFocus, clearSearch, selectCategory, onGridScroll, loadMore, searchChanged, openSearch, closeSearch, onKeydown,
          initialize, retry, save, sizeMode,
        }
      },
      template: `
        <section v-if="state.view === 'card'" class="xtab-xtab-topsearch" :class="themeClass" :style="{width:'100%', height:'100%', fontSize:'22px', overflow:'hidden', borderRadius:'inherit', '--icon-radius': state.cardRadius + 'px'}" @click="onCardClick">
          <div class="d-watch-resize size-full w-full" :style="{fontSize: state.cardFont + 'px'}">
            <img v-if="cardMode === 'logo'" class="topsearch-logo block size-full object-contain" :src="logo" alt="热搜">
            <div v-else :class="[cardContentSize, 'topsearch-icon', 'p-3', 'size-full', 'relative']" style="padding: 0.54em">
              <div class="topsearch-icon-top">
                <span v-for="board in selected" :key="board.id" class="top-tag" :class="{active: state.active === board.id}" @mouseenter="select(board.id)" @touchstart.stop.prevent="select(board.id)">{{ board.name }}</span>
              </div>
              <ul class="topsearch-icon-content overflow-y-auto d-scrollbar-hide" :data-message="state.messages[state.active] || '正在加载热搜…'" @wheel.stop>
                <li v-for="(item, index) in cardItems" :key="(item.id || index) + ''" class="d-flex-y d-elip" :title="item.title">
                  <span class="icon-index mr5">{{ item.index != null ? item.index : index + 1 }}</span>
                  <a class="d-elip d-cell title" :href="cardHref(item)" target="_blank" @click.stop.prevent="openCardItem(item)" @mouseup.stop>{{ item.title }}</a>
                  <span v-if="cardMode === 'wide'" class="d-hidden ml5 text-gray-500" style="max-width: 60px; color: #b3b6bb">{{ cardHot(item) }}</span>
                </li>
              </ul>
            </div>
          </div>
        </section>
        <div v-else class="xtab-news-detail" :class="themeClass" style="position: relative; width: 100%; height: 100%; overflow: hidden">
          <div class="d-dialog-header">
            <div class="d-dialog-tool is-win">
              <span class="toggle-fullscreen" title="放大/缩小" @click="toggleFullscreen"><i class="d-icon f14"><IconMaximize v-if="!state.fullscreen" :size="24" :stroke-width="3" /><IconMinimize v-else :size="24" :stroke-width="3" /></i></span>
              <span class="close-window" title="关闭" @click="close"><i class="d-icon f14"><IconX :size="24" :stroke-width="3" /></i></span>
            </div>
            <div class="d-dialog-title"></div>
          </div>
          <div class="topsearch relative flex h-full flex-col overflow-hidden d-bg-page">
            <header class="app-header d-bg-panel relative flex shrink-0 items-center px-2 border-b border-(--d-card-border-color)" style="height: 44px">
              <div class="flex min-w-0 items-center">
                <div class="app-header-logo mr-3 flex size-6 shrink-0 items-center justify-center overflow-hidden"><img class="size-full object-cover" :src="logo" alt="热搜榜"></div>
                <div class="min-w-0"><h1 class="d-label m-0 text-[18px] font-semibold leading-6">热搜榜</h1></div>
              </div>
              <div class="ml-auto flex items-center">
                <div class="ts-toolbar flex items-center relative right-15">
                  <button class="ts-tool" type="button" title="刷新" :disabled="state.refreshing" @click="refreshView"><IconRefresh :size="16" :stroke-width="2" :class="{'animate-spin': state.refreshing}" /></button>
                  <button :class="['ts-tool', 'is-text', {active: state.manage}]" type="button" title="管理订阅" @click="state.manage = !state.manage"><IconSettings :size="16" :stroke-width="2" /><span class="ts-manage-label">管理订阅</span></button>
                  <i class="ts-tool-split"></i>
                  <button class="ts-tool" type="button" :title="state.layout === 'list' ? '卡片模式' : '列表模式'" @click="toggleViewMode"><IconLayoutGrid v-if="state.layout === 'list'" :size="16" :stroke-width="2" /><IconList v-else :size="16" :stroke-width="2" /></button>
                </div>
              </div>
            </header>
            <nav :class="['ts-nav', {'is-scrolled': state.scrolled}]">
              <button type="button" :class="['ts-nav-arrow', 'is-left', {show: state.navLeft}]" @click="navStep(-1)"><IconChevronLeft :size="16" :stroke-width="2.4" /></button>
              <div class="ts-nav-list d-scrollbar-hide" @wheel.prevent="navWheel" @scroll="updateNav">
                <div :class="['relative', 'z-10', 'h-8', 'shrink-0', 'overflow-hidden', 'rounded-full', 'border', 'border-(--d-card-border-color)', 'bg-(--d-bg-panel)', 'text-(--d-label)', 'transition-[width]', 'duration-200', state.searchOpen ? 'cursor-text' : 'cursor-pointer hover:text-(--primary-color)']" :style="{width: state.searchOpen ? '140px' : '32px'}" @mousedown="onNavSearchMousedown">
                  <span class="pointer-events-none absolute top-2 left-2 flex"><IconSearch :size="16" :stroke-width="2" /></span>
                  <input :class="['absolute', 'inset-0', 'bg-transparent', 'pl-8', 'text-[13px]', 'outline-none', 'placeholder:text-(--d-label-3)', state.searchOpen ? '' : 'pointer-events-none', state.search ? 'pr-8' : 'pr-2.5']" placeholder="搜索" :value="state.search" @input="onNavSearchInput" @focus="onNavSearchFocus" @blur="onNavSearchBlur">
                  <button v-if="state.search" type="button" class="absolute top-2 right-2 z-10 flex cursor-pointer text-(--d-label) hover:text-(--primary-color)" title="清空" @mousedown.prevent @click="clearSearch"><IconX :size="16" :stroke-width="2" /></button>
                </div>
                <button v-for="cat in categories" :key="cat.id" type="button" :class="['ts-nav-item', {active: state.category === cat.id}]" @click="selectCategory(cat.id, $event)">{{ cat.name }}</button>
              </div>
              <button type="button" :class="['ts-nav-arrow', 'is-right', {show: state.navRight}]" @click="navStep(1)"><IconChevronRight :size="16" :stroke-width="2.4" /></button>
            </nav>
            <ElScrollbar v-if="state.layout === 'grid'" class="ts-body" @scroll="onGridScroll">
              <div class="ts-grid">
                <article v-for="board in displayed" :key="board.id" class="ts-card">
                  <div class="ts-card-head flex shrink-0 items-center">
                    <div :class="['ts-card-drag', 'flex', 'min-w-0', 'flex-1', 'items-center', {grab: isSubscribeTab}]">
                      <img class="ts-card-icon size-6 mr-2 rounded-lg object-cover" :src="board.icon" :alt="board.name">
                      <h2 class="d-elip d-label m-0 min-w-0 flex-1" :title="board.name + (board.type ? ' · ' + board.type : '')">{{ board.name }} <span class="--d-label-2 text-[12px] font-normal">{{ board.type }}</span></h2>
                    </div>
                    <button type="button" :class="['ts-sub-btn', {on: subscribed(board.id)}]" :title="subscribed(board.id) ? '取消订阅' : '订阅'" @click.stop="subscribe(board.id, subscribed(board.id) ? 'del' : 'add')"><IconCheck v-if="subscribed(board.id)" :size="14" :stroke-width="3" /><IconPlus v-else :size="14" :stroke-width="2.4" /></button>
                  </div>
                  <ElSkeleton v-if="state.busy[board.id] && !boardItems(board.id).length" class="px-4 pt-2 pb-4" :rows="8" animated />
                  <ElScrollbar v-else class="ts-list" @wheel.stop>
                    <ul>
                      <li v-if="!boardItems(board.id).length" class="--d-label-2 py-6 text-center text-[13px]">{{ state.messages[board.id] || '暂无榜单数据' }}</li>
                      <a v-for="(item, index) in boardItems(board.id)" :key="board.id + '-' + index" class="ts-item" :href="itemHref(item)" target="_blank" :title="item.title" @click.prevent="openItem(item)">
                        <span class="ts-rank">{{ item.index }}</span>
                        <span class="ts-item-title d-elip min-w-0 flex-1">{{ item.title }}</span>
                        <em>{{ heat(item.hotValue) }}</em>
                      </a>
                      <li class="ts-list-end">已经到最底部了</li>
                    </ul>
                  </ElScrollbar>
                </article>
                <div v-if="displayed.length < visible.length" class="ts-grid-sentinel"></div>
                <p v-else class="ts-grid-end">已经滚动到最底部了</p>
              </div>
            </ElScrollbar>
            <div v-else class="ts-list-layout">
              <aside class="ts-list-aside">
                <ElScrollbar v-if="sideBoards.length" class="ts-list-aside-scroll">
                  <div>
                    <div v-for="board in sideBoards" :key="board.id" :data-sort-id="board.id" :class="['ts-list-board', 'relative', 'flex', 'items-center', 'w-full', {active: state.active === board.id}]" :draggable="isSubscribeTab && !state.search" @click="select(board.id)" @dragstart="dragStart(board.id, $event)" @dragend="dragEnd" @dragover.prevent @drop="dragDrop(board.id, $event)">
                      <i v-if="isSubscribeTab && !state.search" title="拖动" class="d-icon handle d-label-2 cursor-grab" @click.stop @touchstart.stop="touchStart(board.id)" @touchend.stop="touchEnd" @touchcancel="dragEnd"><IconGripVertical :size="16" /></i>
                      <img class="size-5.5 shrink-0 rounded-md object-cover" :src="board.icon" :alt="board.name">
                      <span class="d-elip d-cell text-left">{{ board.name }}</span>
                      <span :class="['ts-sub-btn', 'sm', {on: subscribed(board.id)}]" :title="subscribed(board.id) ? '取消订阅' : '订阅'" @click.stop="subscribe(board.id, subscribed(board.id) ? 'del' : 'add')"><IconMinus v-if="subscribed(board.id)" :size="12" :stroke-width="2.4" /><IconPlus v-else :size="12" :stroke-width="2.4" /></span>
                    </div>
                  </div>
                </ElScrollbar>
                <p v-else class="--d-label-2 min-h-0 py-5 text-center text-[13px]">无数据</p>
              </aside>
              <section v-if="activeBoard" class="ts-list-main">
                <div class="ts-list-main-head flex items-center gap-2.5">
                  <img class="size-7 shrink-0 rounded-lg object-cover" :src="activeBoard.icon" :alt="activeBoard.name">
                  <h2 class="d-elip d-label m-0 min-w-0 flex-1 text-[16px] font-semibold">{{ activeBoard.name }}<span v-if="activeBoard.type" class="--d-label-2 font-normal"> · {{ activeBoard.type }}</span></h2>
                  <button type="button" :class="['ts-sub-btn', {on: subscribed(activeBoard.id)}]" :title="subscribed(activeBoard.id) ? '取消订阅' : '订阅'" @click="subscribe(activeBoard.id, subscribed(activeBoard.id) ? 'del' : 'add')"><IconMinus v-if="subscribed(activeBoard.id)" :size="14" :stroke-width="2.4" /><IconPlus v-else :size="14" :stroke-width="2.4" /></button>
                </div>
                <ElSkeleton v-if="state.busy[activeBoard.id] && !boardItems(activeBoard.id).length" class="px-5 pt-2 pb-4" :rows="10" animated />
                <ElScrollbar v-else class="ts-list-main-scroll">
                  <ul>
                    <li v-if="!boardItems(activeBoard.id).length" class="--d-label-2 py-10 text-center text-[13px]">{{ state.messages[activeBoard.id] || '暂无榜单数据' }}</li>
                    <a v-for="(item, index) in boardItems(activeBoard.id)" :key="activeBoard.id + '-' + index" class="ts-item is-row" :href="itemHref(item)" target="_blank" :title="item.title" @click.prevent="openItem(item)"><span class="ts-rank">{{ item.index }}</span><span class="ts-item-title d-elip min-w-0 flex-1">{{ item.title }}</span><em>{{ heat(item.hotValue) }}</em></a>
                    <li class="ts-list-end">已经到最底部了</li>
                  </ul>
                </ElScrollbar>
              </section>
            </div>
            <p v-if="!(visible.length || state.loading)" class="--d-label-2 absolute top-[180px] right-0 left-0 py-6 text-center text-[13px]">{{ state.category === '我的订阅' ? '还没有订阅榜单，点击右上角「管理订阅」添加' : '该分类暂无榜单' }}</p>
            <footer class="--d-label-2 h-[20px] shrink-0 text-center text-[11px] leading-[20px]" title="平台公开热榜经自有服务转接并短时缓存；受限平台显示不可用，链接打开原始平台。">{{ state.serviceMessage }}</footer>
            <div :class="['ts-manage-mask', {open: state.manage}]" @click="state.manage = false"></div>
            <aside :class="['ts-manage-panel', {open: state.manage}]">
              <div class="ts-manage-head">
                <div class="flex min-w-0 items-center gap-2"><span class="font-semibold">管理订阅</span><span class="--d-label-2 f12">{{ state.subscriptions.length }}/5</span></div>
                <button type="button" class="ts-manage-close" title="关闭" @click="state.manage = false"><IconX :size="16" :stroke-width="2.4" /></button>
              </div>
              <ElInput class="mb-3" :model-value="state.manageSearch" placeholder="搜索榜单" clearable @update:model-value="v => state.manageSearch = v"><template #prefix><IconSearch class="size-4" :stroke-width="2" /></template></ElInput>
              <p class="--d-label-2 mt-1 mb-2 text-xs">已订阅 · 拖动排序</p>
              <div class="mb-2">
                <div v-for="board in selected" :key="board.id" :data-sort-id="board.id" class="ts-manage-item" draggable="true" @dragstart="dragStart(board.id, $event)" @dragend="dragEnd" @dragover.prevent @drop="dragDrop(board.id, $event)">
                  <i title="拖动" class="d-icon handle d-label-2 cursor-grab" @touchstart.stop="touchStart(board.id)" @touchend.stop="touchEnd" @touchcancel="dragEnd"><IconGripVertical :size="16" /></i>
                  <img class="ts-manage-icon" :src="board.icon" :alt="board.name">
                  <span class="d-elip d-cell">{{ board.name }}</span>
                  <button type="button" class="ts-manage-del" @click="subscribe(board.id, 'del')"> 取消 </button>
                </div>
              </div>
              <p class="--d-label-2 mt-1 mb-2 text-xs">全部榜单</p>
              <ElScrollbar class="ts-manage-list">
                <ul>
                  <li v-for="board in managementBoards" :key="board.id" class="ts-manage-item">
                    <img class="ts-manage-icon" :src="board.icon" :alt="board.name">
                    <span class="d-elip d-cell" :title="board.name">{{ board.name }}</span>
                    <em class="--d-label-2 shrink-0 text-[11px] not-italic">{{ board.category }}</em>
                    <button type="button" :class="['ts-sub-btn', 'sm', {on: subscribed(board.id)}]" :title="subscribed(board.id) ? '取消订阅' : '订阅'" @click="subscribe(board.id, subscribed(board.id) ? 'del' : 'add')"><IconCheck v-if="subscribed(board.id)" :size="12" :stroke-width="3" /><IconPlus v-else :size="12" :stroke-width="2.4" /></button>
                  </li>
                </ul>
              </ElScrollbar>
            </aside>
            <div v-if="state.toast" :class="['el-message', 'el-message--' + state.toast.type, 'is-center']" role="alert" :style="{top: state.toast.top + 'px', zIndex: 2001}">
              <i :class="['el-icon', 'el-message__icon', state.toast.type === 'success' ? 'el-message-icon--success' : 'el-message-icon--error']"><ElSuccessIcon v-if="state.toast.type === 'success'" /><ElErrorIcon v-else /></i>
              <p class="el-message__content">{{ state.toast.message }}</p>
            </div>
          </div>
        </div>`,
    })
    if (typeof GM_onLayoutChange === 'function') stops.push(GM_onLayoutChange(layout => {
      if (layout?.size) state.size = layout.size
      if (layout?.theme) { state.theme = layout.theme; syncDocumentTheme() }
      if (layout && layout.cardBounds) {
        if (Number.isFinite(layout.cardRadius)) state.cardRadius = layout.cardRadius
        updateCardMetrics()
      }
    }))
    stops.push(() => clearTimer(toastTimer))
    stops.push(GM_onViewChange(view => {
      state.view = view
      if (view === 'card') { state.fullscreen = false; state.manage = false }
      if (view === 'card' && !state.subscriptions.includes(state.active)) select(state.subscriptions[0])
    }))
    const keydown = event => onKeydown(event)
    document.addEventListener?.('keydown', keydown, true)
    stops.push(() => document.removeEventListener?.('keydown', keydown, true))
    app.mount(root)
    // 卡片字号随真实容器缩放，详情保持可读字号。
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => { updateCardMetrics(); updateNav() })
      observer.observe(root)
    }
    await initialize()
  } catch (error) { if (!disposed) root.textContent = '新闻插件加载失败：' + error.message }
})()
