<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { Desktop, Json } from '../native-model'
import type { CatalogItem } from '../init-config'
import { groupGlyph } from './group-icons'
import DesktopItem from './DesktopItem.vue'
import DesktopMenu, { type DesktopMenuItem } from './DesktopMenu.vue'
import DesktopMessage from './DesktopMessage.vue'
import DesktopDialog, { type DialogField } from './DesktopDialog.vue'
import DesktopIconDialog from './DesktopIconDialog.vue'
import DesktopConfirm from './DesktopConfirm.vue'
import DesktopWallpaper from './DesktopWallpaper.vue'
import DesktopGroupEditor from './DesktopGroupEditor.vue'
import DesktopSearchEngines, { type SearchEngine } from './DesktopSearchEngines.vue'
import DesktopSearchHistory from './DesktopSearchHistory.vue'
import { useSearchHistory } from './search-history'
import DesktopLocalSearch from './DesktopLocalSearch.vue'
import DesktopSettings from './DesktopSettings.vue'
import DesktopWallpaperPicker from './DesktopWallpaperPicker.vue'
import DesktopAddDialog from './DesktopAddDialog.vue'
import WallpaperSwitch from './wallpaper-switch.vue'
import WallpaperRotation from './wallpaper-rotation.vue'
import { Sortable } from './sortable.js'
import { THEME_VARIABLES } from './theme-variables'
import { scriptNetwork } from '../script-network'
import { renderWebsiteIcon } from '../website-icon-client'
import { folderDialogLayout, singleRowMetrics } from '../../native/icon-size.js'
import { GridDraggable, gridDraggableState, cancelGridDrag, type DragResult } from './grid-draggable.js'
import { GridStore } from './grid-store.js'
import { applyDrag, canMergeDrag, writePosition, setAutoSort } from './drag-model'
import { installDesktopSelection } from './selection.js'
import {
  activeGroupId,
  addEntry,
  addGroup,
  createEntry,
  findEntry,
  groupList,
  newId,
  removeEntry,
  removeGroup,
  releaseFolder,
  setActiveGroup,
  updateEntry,
} from './model'
import {
  clockConfig,
  clockParts,
  desktopGroups,
  entrySpan,
  gridMetrics,
  groupEntries,
  lunarText,
  placeEntries,
  readEntry,
  searchConfig,
  searchUrl,
  wallpaperMask,
  wallpaperSource,
  type DesktopEntry,
  type DesktopGroup,
} from './layout'
import './desktop.css'
import './reference-desktop.css'

const props = defineProps<{
  desktop: Desktop
  profile?: { nickname?: string | null; avatar?: string | null } | null
  defaults?: Desktop
  catalog?: CatalogItem[]
  blocked?: boolean
  service?: (name: string, params: Record<string, any>) => Promise<any>
  namespace?: string
}>()
const emit = defineEmits<{ change: [snapshot: Desktop]; accountMount: [target: HTMLElement | null]; backup: []; history: []; shareConsumed: [] }>()
const settingsOpen = ref(false),
  settingsTab = ref('account'),
  wallpaperOpen = ref(false),
  componentsOpen = ref(false),
  componentShare = ref(''),
  componentEditing = shallowRef<Record<string, Json>>(),
  localSearchOpen = ref(false)
/** 宿主和桌面入口共用弹层状态，不能依赖缺席的参考 iframe 消息。 */
function openSettings(tab = 'account') {
  settingsTab.value = tab
  settingsOpen.value = true
  menu.value = undefined
}
function openComponents(share = '') {
  componentShare.value = share
  componentEditing.value = undefined
  componentsOpen.value = true
  menu.value = undefined
}
defineExpose({ openSettings, openComponents })

/**
 * 本地编辑副本：修改后立即渲染并交给宿主保存，宿主校验回来的快照再覆盖本地，
 * 既有即时反馈，也不会绕过宿主的版本与冲突处理。
 */
const local = shallowRef<Desktop>(props.desktop)
watch(
  () => props.desktop,
  (value) => {
    if (value) local.value = value
  },
)

const groups = computed<DesktopGroup[]>(() => desktopGroups(local.value))
const activeGroup = ref(activeGroupId(props.desktop) || desktopGroups(props.desktop)[0]?.id || '')
const now = ref(new Date())
const searchHistory = useSearchHistory(computed(() => (local.value.baseConfig.search as Record<string, Json>)?.history === true))
const {
  query,
  items: historyItems,
  visible: historyVisible,
  ready: historyReady,
  keyIndex: historyIndex,
  composing: searchComposing,
} = searchHistory
const browserSearch = ref(false)
onMounted(() => {
  try {
    browserSearch.value = !!localStorage.getItem('use-chrome-search')
    // 当前参考产物在安装信息回调中清除此旧标记，保持相同初始化行为。
    if (browserSearch.value && globalThis.chrome?.search && globalThis.chrome.runtime?.sendMessage) {
      globalThis.chrome.runtime.sendMessage({ type: 'getInstallReason' }, () => {
        localStorage.removeItem('use-chrome-search')
        browserSearch.value = false
      })
    }
  } catch {
    /* 无本机存储时使用配置的搜索引擎。 */
  }
})
const openFolder = ref<DesktopEntry>()
const folderHidden = ref(false)
watch(openFolder, () => {
  if (!dragId.value) folderHidden.value = false
})
const folderGrid = ref<HTMLElement>()
const folderWidth = ref(720)
let folderObserver: ResizeObserver | undefined
// 文件夹使用实际内容区列数约束宽图标，保留保存尺寸供较大视口恢复。
watch(folderGrid, (element) => {
  folderObserver?.disconnect()
  if (!element) return
  folderObserver = new ResizeObserver(([entry]) => (folderWidth.value = entry.contentRect.width))
  folderObserver.observe(element)
})
onBeforeUnmount(() => folderObserver?.disconnect())
/** 与原版共用文件夹尺寸函数，横纵间距分别读取。 */
function folderItemStyle(entry: DesktopEntry) {
  return folderDialogLayout(entry.size, { size: metrics.value.cell, x: metrics.value.gap, y: metrics.value.rowGap }, folderWidth.value)
}
const viewportWidth = ref(typeof window === 'undefined' ? 1440 : window.innerWidth)
const dragId = ref('')
const desktopRoot = ref<HTMLElement>()
const dragInstances = new Map<HTMLElement, GridDraggable>()
let navDraggable: GridDraggable | undefined
let navDragging = false
let suppressOpenUntil = 0
let pendingFolder: DragResult['folderData']

/** 视口变化时重新计算列数与格子尺寸，与参考实现同一套 resize 逻辑。 */
function measure() {
  viewportWidth.value = window.innerWidth
}

let timer: ReturnType<typeof setInterval> | undefined, fontLink: HTMLLinkElement | undefined

onMounted(() => {
  timer = setInterval(() => (now.value = new Date()), 1000)
  window.addEventListener('resize', measure)
  // 原版时钟与标题使用 HarmonyOS_Sans，字体从自有资源副本加载，保证字体度量一致。
  if (!document.querySelector('link[data-own-fonts]')) {
    fontLink = document.createElement('link')
    fontLink.rel = 'stylesheet'
    fontLink.href = '/media/webfont/index.css'
    fontLink.dataset.ownFonts = '1'
    document.head.appendChild(fontLink)
  }
})
onBeforeUnmount(() => {
  clearInterval(timer)
  window.removeEventListener('resize', measure)
  fontLink?.remove()
})

const clock = computed(() => clockConfig(local.value))
const parts = computed(() => clockParts(now.value, clock.value.hour24, clock.value.second))
const search = computed(() => searchConfig(local.value))
const engines = computed(() => search.value.engines)
const activeEngine = ref('')
const wallpaper = computed(() => wallpaperSource(local.value))
const mask = computed(() => wallpaperMask(local.value))
const metrics = computed(() => gridMetrics(local.value, viewportWidth.value))
const noWrap = computed(() => (local.value.baseConfig.icon as Record<string, Json>)?.autoWrap === false)
/** 不换行模式按每个分组的总跨度计算，复用原版圆整与最小 24px 算法。 */
function gridFor(groupId: string) {
  const base = metrics.value
  if (!noWrap.value) return base
  const row = singleRowMetrics({
    columns: groupEntries(local.value, groupId).reduce((sum, item) => sum + entrySpan(item).cols, 0),
    width: base.width,
    size: base.cell,
    gapX: base.gap,
    gapY: base.rowGap,
    radius: base.radius,
  })
  return row
    ? { ...base, columns: row.column, cell: row.size, gap: row.x, rowGap: row.y, radius: row.radius, width: parseFloat(row.width) }
    : base
}
function gridStyle(groupId: string) {
  const grid = gridFor(groupId)
  return {
    '--app-grid-width': grid.width + 'px',
    '--app-grid-template-columns': `repeat(${grid.columns}, ${grid.cell}px)`,
    '--app-grid-auto-rows': grid.cell + 'px',
    ...(noWrap.value
      ? {
          '--icon-size': grid.cell + 'px',
          '--icon-radius': grid.radius + 'px',
          '--icon-gap-x': grid.rowGap + 'px',
          '--icon-gap-y': grid.gap + 'px',
        }
      : {}),
    pointerEvents: 'auto' as const,
  }
}
function mainItemStyle(entry: DesktopEntry, groupId: string) {
  const grid = gridFor(groupId),
    span = entrySpan(entry),
    cols = Math.min(span.cols, grid.columns)
  return {
    gridArea: itemGridArea(entry, groupId),
    width: cols * grid.cell + (cols - 1) * grid.gap + 'px',
    height: span.rows * grid.cell + (span.rows - 1) * grid.rowGap + 'px',
  }
}
const iconConfig = computed(() => {
  const icon = (local.value.baseConfig.icon ?? {}) as Record<string, unknown>
  return {
    nameSize: typeof icon.nameSize === 'number' && icon.nameSize > 0 ? icon.nameSize : 12,
    nameColor: typeof icon.nameColor === 'string' && icon.nameColor ? icon.nameColor : '#fff',
  }
})

/** 首屏选存储里记住的分组，缺失或失效时回退第一个分组。 */
function syncGroup() {
  if (!groups.value.some((group) => group.id === activeGroup.value)) activeGroup.value = groups.value[0]?.id ?? ''
}
/** 引擎跟随桌面配置，配置变化时回退到第一个可用项。 */
function syncEngine() {
  activeEngine.value = search.value.active
}
watch(groups, syncGroup, { immediate: true })
watch(engines, syncEngine, { immediate: true })

/** 所有编辑先克隆再改，改完立即通知宿主保存；桌面快照是纯 JSON，用 JSON 深拷贝避开响应式代理。 */
function commit(mutate: (desktop: Desktop) => void) {
  const next = JSON.parse(JSON.stringify(local.value)) as Desktop
  mutate(next)
  local.value = next
  // 文件夹弹层始终读取最新快照，子项编辑、删除和尺寸调整即时反映到弹层。
  if (openFolder.value) {
    const folder = findEntry(next, openFolder.value.id)
    openFolder.value = folder ? (readEntry(folder.node) ?? undefined) : undefined
  }
  emit('change', next)
}
/** 子弹层返回完整快照，仍经过同一提交入口与文件夹刷新流程。 */
function acceptSnapshot(snapshot: Desktop) {
  commit((desktop) => Object.assign(desktop, snapshot))
}

/** 切换分组时写入 menuActiveId，刷新后停留在同一分组（与原版一致）。 */
function switchGroup(groupId: string) {
  if (navDragging || Date.now() < suppressOpenUntil) return
  activeGroup.value = groupId
  if (activeGroupId(local.value) !== groupId) commit((desktop) => setActiveGroup(desktop, groupId))
}

/** 提交保留原版输入法保护、历史记录、Chrome默认引擎及500ms清空行为。 */
function submitSearch(keyword = query.value) {
  if (props.blocked || !searchHistory.canSubmit()) return
  const text = keyword.trim()
  const url = searchUrl(engines.value, activeEngine.value, text)
  const chromeSearch = globalThis.chrome?.search
  if (!text || (!url && !(browserSearch.value && chromeSearch))) return
  searchHistory.save(text)
  if (browserSearch.value && chromeSearch) chromeSearch.query({ text, disposition: search.value.blank ? 'NEW_TAB' : 'CURRENT_TAB' })
  else if (search.value.blank) window.open(url, '_blank', 'noopener')
  else location.href = url
  searchHistory.afterSearch()
}
/** 输入与引擎面板互斥，空输入时可以选择本机历史。 */
function inputSearch() {
  engineOpen.value = false
  searchHistory.input()
}
function openSearchHistory() {
  engineOpen.value = false
  searchHistory.open()
}
function clearSearch() {
  engineOpen.value = false
  searchHistory.clear()
}
/** 上下键循环历史；Tab按原版循环引擎；IME确认键不发起搜索。 */
function searchKeydown(event: KeyboardEvent) {
  if (event.isComposing || searchComposing.value) return
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    engineOpen.value = false
    searchHistory.select(event.key === 'ArrowDown' ? 1 : -1)
  } else if (event.key === 'Tab') {
    event.preventDefault()
    const index = engines.value.findIndex((engine) => engine.key === activeEngine.value)
    const next = engines.value[(index + 1) % engines.value.length]
    if (next) selectEngine(next.key)
  } else if (event.key === 'Enter') {
    event.preventDefault()
    submitSearch()
  }
}
/** 图标打开目标网址；文件夹展开浮层，组件卡片暂不响应。 */
function openEntry(entry: DesktopEntry, event?: MouseEvent) {
  if (props.blocked || gridDraggableState.dragId || Date.now() < suppressOpenUntil) return
  if (/^xtab:\/\/(?:add|store)(?:[/?#]|$)/.test(entry.url)) return openComponents()
  if (/^xtab:\/\/setting(?:[/?#]|$)/.test(entry.url)) return openSettings()
  if (/^(?:chrome|edge):\/\/history/.test(entry.url)) {
    emit('history')
    return
  }
  if (entry.type === 'folder') {
    openFolder.value = entry
    return
  }
  if (!['icon', 'text'].includes(entry.type) || !entry.url) return
  // 普通点击、中键和 Ctrl/Command 点击共用原版开页规则。
  if (event) return openSearchEntry(findEntry(local.value, entry.id)?.node || entry, event)
  // 浏览器内部页只能通过扩展 tabs API 打开，与原版非 HTTP 分支一致。
  if (!entry.url.includes('http')) {
    if (globalThis.chrome?.tabs?.create) void globalThis.chrome.tabs.create({ url: entry.url })
    return
  }
  if (local.value.baseConfig.open && (local.value.baseConfig.open as Record<string, unknown>).iconBlank === false) location.href = entry.url
  else window.open(entry.url, '_blank', 'noopener')
}
/** 全局搜索保留原版鼠标修饰键、条目 target 和扩展后台开页行为。 */
function openSearchEntry(value: Record<string, any>, event: MouseEvent | KeyboardEvent) {
  if (props.blocked || gridDraggableState.dragId || Date.now() < suppressOpenUntil) return
  const entry = readEntry(value)
  if (!entry) return
  if (
    entry.type === 'folder' ||
    entry.type === 'component' ||
    /^xtab:\/\//.test(entry.url) ||
    /^(?:chrome|edge):\/\/history/.test(entry.url)
  ) {
    openEntry(entry)
    return
  }
  if (!entry.url) return
  const modifier = /Mac|iPhone|iPad/.test(navigator.platform) ? event.metaKey : event.ctrlKey
  let target = (local.value.baseConfig.open as Record<string, unknown> | undefined)?.iconBlank ? '_blank' : '_self'
  if ('button' in event && ((modifier && event.button === 0) || event.button === 1)) {
    target = '_blank'
    if (globalThis.chrome?.tabs?.create) {
      void globalThis.chrome.tabs.create({ url: entry.url, active: false })
      return
    }
  }
  if (entry.url.includes('http'))
    window.open(entry.url, typeof value.target === 'string' && value.target ? value.target : target, 'noopener')
  else if (globalThis.chrome?.tabs?.create) void globalThis.chrome.tabs.create({ url: entry.url })
}
/** 文件夹里的子项按普通图标处理，点击后关闭浮层。 */
function openChild(entry: DesktopEntry, event?: MouseEvent) {
  if (gridDraggableState.dragId || Date.now() < suppressOpenUntil) return
  openFolder.value = undefined
  openEntry(entry, event)
}

/** 文件夹标题直接编辑，失焦提交，保持原版的输入交互。 */
function renameFolder(event: Event) {
  const name = (event.target as HTMLInputElement).value.trim()
  if (!name || !openFolder.value) return
  const id = openFolder.value.id
  commit((desktop) => updateEntry(desktop, id, { name }))
  openFolder.value = { ...openFolder.value, name }
}

/** Esc 关闭当前展开层；搜索菜单在点击其外部时关闭。 */
function onDesktopKey(event: KeyboardEvent) {
  if (props.blocked) return
  const modifier = /Mac|iPhone|iPad/.test(navigator.platform) ? event.metaKey : event.ctrlKey
  if (modifier && ['KeyS', 'KeyG', 'KeyF'].includes(event.code)) {
    event.preventDefault()
    if (event.code === 'KeyS') {
      settingsTab.value = 'account'
      settingsOpen.value = !settingsOpen.value
    }
    if (event.code === 'KeyG') wallpaperOpen.value = !wallpaperOpen.value
    if (event.code === 'KeyF') localSearchOpen.value = !localSearchOpen.value
    return
  }
  if (event.key === 'Escape') {
    cancelDrag()
    openFolder.value = undefined
    engineOpen.value = false
    historyVisible.value = false
  }
}
function onDesktopPointer(event: MouseEvent) {
  if (!(event.target as HTMLElement).closest('.app-search-box')) {
    engineOpen.value = false
    historyVisible.value = false
  }
}
onMounted(() => {
  document.addEventListener('keydown', onDesktopKey)
  document.addEventListener('mousedown', onDesktopPointer)
})
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onDesktopKey)
  document.removeEventListener('mousedown', onDesktopPointer)
})

// ---------- 原版指针拖拽 ----------
/** 卸载来源网格前取消指针会话，防止 Escape 留下克隆、自动滚动及全局拖动态。 */
function cancelDrag() {
  cancelGridDrag()
  navDragging = false
  clearTimeout(folderCloseTimer)
  folderCloseTimer = undefined
  pendingFolder = undefined
  dragId.value = ''
  folderHidden.value = false
}
const layoutMode = computed(() => ((local.value.baseConfig.icon as Record<string, Json>)?.autoSort === false ? 'sparse' : 'dense'))
/** 自由布局按当前列数恢复原版位置串；自动排序交给 CSS dense 网格。 */
function placements(groupId: string) {
  return placeEntries(groupEntries(local.value, groupId), gridFor(groupId).columns)
}
function itemGridArea(entry: DesktopEntry, groupId: string) {
  const cell = placements(groupId).find((item) => item.entry.id === entry.id)
  if (layoutMode.value === 'sparse' && cell) return `${cell.y} / ${cell.x} / span ${cell.h} / span ${cell.w}`
  return `span ${entrySpan(entry).rows} / span ${Math.min(entrySpan(entry).cols, gridFor(groupId).columns)}`
}
/** 落下后等待引擎清理克隆节点，再交给 Vue 更新快照，防止两者同时操作 DOM。 */
function finishDrag(result: DragResult) {
  clearTimeout(folderCloseTimer)
  folderCloseTimer = undefined
  if (result.toDraggableId === 'folder' && !result.folderData) result.folderData = pendingFolder
  pendingFolder = undefined
  suppressOpenUntil = Date.now() + 350
  queueMicrotask(() => {
    commit((desktop) => applyDrag(desktop, result, activeGroup.value, gridFor(activeGroup.value).columns, openFolder.value?.id))
    dragId.value = ''
    if (folderHidden.value) {
      openFolder.value = undefined
      folderHidden.value = false
    }
  })
}
/** 原版引擎负责排序、悬停合并、自动滚动与自由布局碰撞。 */
function bindGrids() {
  const roots = [...(desktopRoot.value?.querySelectorAll<HTMLElement>('.app-grid[data-dragroot]') || [])]
  for (const [root, instance] of dragInstances)
    if (!roots.includes(root)) {
      instance.destroy()
      dragInstances.delete(root)
    }
  for (const root of roots) {
    const folder = root === folderGrid.value
    const id = folder ? 'folder' : root.dataset.dragroot!
    if (dragInstances.has(root)) {
      dragInstances.get(root)!.setLayout(folder ? 'dense' : layoutMode.value)
      continue
    }
    const scroll = root.parentElement!
    const instance = new GridDraggable({
      id,
      root,
      scrollContainer: scroll,
      dropRoot: scroll,
      selector: '.app-item',
      layout: folder ? 'dense' : layoutMode.value,
      appendToBody: true,
      canFolder: (source, target) => canMergeDrag(local.value, source, target),
      isFolder: (itemId) => findEntry(local.value, itemId)?.node.type === 'folder',
      canDrop: () => !!findEntry(local.value, gridDraggableState.dragId || '') && (folder || id === activeGroup.value),
    })
    instance
      .on('dragstart', (event) => {
        const item = findEntry(local.value, event.dragId)
        if (!item) return
        const span = entrySpan(readEntry(item.node)!)
        event.setData({ w: Math.min(span.cols, metrics.value.columns), h: span.rows })
        // 原版克隆挂在 body，继承桌面变量和工具类，避免分组 transform 改变 fixed 坐标系。
        const clone = gridDraggableState.cloneElement
        if (clone && desktopRoot.value) {
          clone.classList.add('own-drag-layer')
          const source = root.querySelector<HTMLElement>(`.app-item[data-dragid="${CSS.escape(event.dragId)}"]`)
          const style = getComputedStyle(source || desktopRoot.value)
          for (const [key, value] of Object.entries(rootStyle.value)) clone.style.setProperty(key, style.getPropertyValue(key) || value)
          clone.style.fontFamily = getComputedStyle(desktopRoot.value).fontFamily
          clone.style.fontSize = '14px'
          clone.style.lineHeight = '1.5'
        }
        dragId.value = event.dragId
        pendingFolder = undefined
        menu.value = undefined
      })
      .on('gridstate', (event) => {
        const grid = gridFor(activeGroup.value)
        const store = new GridStore(grid.columns)
        for (const cell of placements(activeGroup.value)) store.add({ id: cell.entry.id, x: cell.x, y: cell.y, w: cell.w, h: cell.h })
        event.setData({
          columns: grid.columns,
          rows: store.getArea().y + 2,
          cellWidth: grid.cell,
          cellHeight: grid.cell,
          gapX: grid.gap,
          gapY: grid.rowGap,
          store,
        })
      })
      .on('dragend', finishDrag)
      .on('makefolder', (event) => {
        const target = findEntry(local.value, event.targetId)?.node
        if (!target) return
        const folder =
          target.type === 'folder' ? { ...target } : { id: newId(), name: '文件夹', type: 'folder', size: '1x1', children: [target] }
        openFolder.value = readEntry(folder)!
        pendingFolder = { folder, replaceId: String(target.id) }
        event.setData(pendingFolder)
      })
      .on('dragmove', (event) => {
        // 拖出文件夹范围时与原版一样延迟收起，允许将子项放回桌面。
        if (!openFolder.value) return
        const panel = folderGrid.value?.closest('.icon-folder-dialog')?.getBoundingClientRect()
        if (panel && (event.clientY < panel.top || event.clientY > panel.bottom)) {
          if (!folderCloseTimer)
            folderCloseTimer = setTimeout(() => {
              folderHidden.value = true
              folderCloseTimer = undefined
            }, 1000)
        } else {
          clearTimeout(folderCloseTimer)
          folderCloseTimer = undefined
        }
      })
    dragInstances.set(root, instance)
  }
}
let folderCloseTimer: ReturnType<typeof setTimeout> | undefined
watch([() => groups.value.map((group) => group.id).join('|'), openFolder, layoutMode], () => nextTick(bindGrids), { flush: 'post' })
onMounted(bindGrids)
onBeforeUnmount(() => {
  cancelDrag()
  navDraggable?.destroy()
  for (const instance of dragInstances.values()) instance.destroy()
})
let disposeSelection: (() => void) | undefined
onMounted(() => {
  disposeSelection = installDesktopSelection({
    nav: computed(() => local.value.navConfig),
    active: activeGroup,
    save: (groupId, items) =>
      commit((desktop) => {
        const group = desktop.navConfig.find((group) => group.id === groupId)
        if (group) group.children = JSON.parse(JSON.stringify(items))
        // 原版保存框选结果后重排；位置串仍兼容其他列数。
        for (const cell of placeEntries(groupEntries(desktop, groupId), metrics.value.columns)) {
          const node = findEntry(desktop, cell.entry.id)?.node
          if (node) writePosition(node, metrics.value.columns, cell.x, cell.y)
        }
      }),
  })
})
onBeforeUnmount(() => disposeSelection?.())

// ---------- 右键菜单 ----------
type MenuState =
  | { kind: 'entry'; x: number; y: number; entry: DesktopEntry }
  | { kind: 'group'; x: number; y: number; group: DesktopGroup }
  | { kind: 'engine'; x: number; y: number }
  | { kind: 'blank'; x: number; y: number; addId?: string }
const menu = ref<MenuState>()
const menuItems = computed<DesktopMenuItem[]>(() => {
  const state = menu.value
  if (!state) return []
  if (state.kind === 'engine') return engines.value.map((engine) => ({ key: 'engine:' + engine.key, label: engine.title }))
  if (state.kind === 'entry') {
    if (state.entry.type === 'folder')
      return [
        { key: 'layout', label: '布局' },
        { key: 'remove', label: '删除' },
        { key: 'release', label: '释放' },
      ]
    return [
      { key: 'open', label: '在新标签页打开' },
      { key: 'layout', label: '布局' },
      { key: 'edit', label: '编辑图标' },
      { key: 'remove', label: '删除' },
    ]
  }
  if (state.kind === 'group')
    return [
      { key: 'rename', label: '编辑', icon: 'edit' },
      { key: 'remove-group', label: '移除', icon: 'remove' },
    ]
  return [
    { key: 'add-entry', label: '添加图标', icon: 'add' },
    ...(state.kind === 'blank' && state.addId ? [{ key: 'remove-add', label: '删除', icon: 'remove' }] : []),
    { key: 'add-components', label: '添加组件', icon: 'components' },
    {
      key: 'toggle-layout',
      label: layoutMode.value === 'dense' ? '自由布局' : '固定布局',
      icon: layoutMode.value === 'dense' ? 'unlock' : 'lock',
    },
    { key: 'wallpaper', label: '换壁纸', title: '使用快捷键Ctrl+G快速打开壁纸库' },
    { key: 'settings', label: '设置' },
  ]
})

/** 尺寸上限读取当前可见网格，保留标题和内边距所占空间。 */
const menuSize = computed(() => {
  if (menu.value?.kind !== 'entry') return undefined
  const scroll = document.querySelector('.own-desktop .icon-grid-scroll') as HTMLElement | null
  const main = scroll?.querySelector('.app-grid') as HTMLElement | null
  const top = scroll?.getBoundingClientRect().top ?? 0
  const padding = main ? parseFloat(getComputedStyle(main).paddingTop) : 0
  const label = main?.querySelector('.app-item-title')?.getBoundingClientRect().height ?? 0
  const height = Math.min(scroll?.clientHeight ?? innerHeight, innerHeight - Math.max(0, top))
  return {
    ...entrySpan(menu.value.entry),
    maxCols: metrics.value.columns,
    maxRows: Math.max(1, Math.floor((height - padding - label + metrics.value.rowGap) / (metrics.value.cell + metrics.value.rowGap))),
  }
})
/** 滑块即时改跨度并回写快照，菜单保持打开。 */
function resizeEntry(axis: 'cols' | 'rows', value: number) {
  const state = menu.value
  if (state?.kind !== 'entry' || !menuSize.value) return
  const span = entrySpan(state.entry)
  span[axis] = Math.max(1, Math.min(value, axis === 'cols' ? menuSize.value.maxCols : menuSize.value.maxRows))
  const size = `${span.rows}x${span.cols}`
  commit((desktop) => updateEntry(desktop, state.entry.id, { size }))
  menu.value = { ...state, entry: { ...state.entry, size } }
}

/** 图标/文件夹右键：菜单内容相同，动作按条目类型分派。 */
function openEntryMenu(event: MouseEvent, entry: DesktopEntry) {
  if (entry.url.includes('xtab://add')) {
    menu.value = { kind: 'blank', x: event.clientX, y: event.clientY, addId: entry.id }
    return
  }
  menu.value = { kind: 'entry', x: event.clientX, y: event.clientY, entry }
}
/** 分组右键：添加图标、重命名、删除。 */
function openGroupMenu(event: MouseEvent, group: DesktopGroup) {
  event.preventDefault()
  menu.value = { kind: 'group', x: event.clientX, y: event.clientY, group }
}
/** 空白菜单只绑定主内容区，与原版一致，弹层内不冒泡打开桌面菜单。 */
function openBlankMenu(event: MouseEvent) {
  if ((event.target as HTMLElement).closest('.app-item, .app-group-item')) return
  event.preventDefault()
  event.stopPropagation()
  menu.value = { kind: 'blank', x: event.clientX, y: event.clientY }
}
let longPressTimer: ReturnType<typeof setTimeout> | undefined
let longPressPoint: { x: number; y: number } | undefined
let syntheticClickTimer: ReturnType<typeof setTimeout> | undefined
/** 长按后吞掉浏览器合成的单击，菜单本身的点击仍正常执行。 */
function suppressTouchClick(event: MouseEvent) {
  document.removeEventListener('click', suppressTouchClick, true)
  if (!(event.target as HTMLElement)?.closest('.d-contextmenu,.v-contextmenu')) {
    event.preventDefault()
    event.stopPropagation()
  }
}
/** 触屏空白长按 500ms 开菜单，移动达到 10px 后取消。 */
function cancelLongPress() {
  clearTimeout(longPressTimer)
  longPressPoint = undefined
  document.removeEventListener('pointermove', moveLongPress, true)
  document.removeEventListener('pointerup', cancelLongPress, true)
  document.removeEventListener('pointercancel', cancelLongPress, true)
}
function moveLongPress(event: PointerEvent) {
  if (longPressPoint && Math.hypot(event.clientX - longPressPoint.x, event.clientY - longPressPoint.y) >= 10) cancelLongPress()
}
function startLongPress(event: PointerEvent) {
  if (event.pointerType === 'mouse' || (event.target as HTMLElement).closest('.app-item,.app-search-box,input,textarea,button,a')) return
  cancelLongPress()
  longPressPoint = { x: event.clientX, y: event.clientY }
  document.addEventListener('pointermove', moveLongPress, true)
  document.addEventListener('pointerup', cancelLongPress, true)
  document.addEventListener('pointercancel', cancelLongPress, true)
  longPressTimer = setTimeout(() => {
    const point = longPressPoint
    cancelLongPress()
    if (point) {
      menu.value = { kind: 'blank', ...point }
      document.addEventListener('click', suppressTouchClick, true)
      clearTimeout(syntheticClickTimer)
      syntheticClickTimer = setTimeout(() => document.removeEventListener('click', suppressTouchClick, true), 700)
    }
  }, 500)
}
onBeforeUnmount(() => {
  cancelLongPress()
  clearTimeout(syntheticClickTimer)
  document.removeEventListener('click', suppressTouchClick, true)
})
/** 搜索引擎下拉：点引擎按钮展开，选中即切换。 */
const engineOpen = ref(false)
function openEngineMenu() {
  engineOpen.value = !engineOpen.value
  if (engineOpen.value) historyVisible.value = false
}
/** 切换引擎同步保存，刷新后保留选择，与参考页一致。 */
function selectEngine(key: string) {
  activeEngine.value = key
  browserSearch.value = false
  try {
    localStorage.removeItem('use-chrome-search')
  } catch {
    /* 内存选择仍可生效。 */
  }
  commit((desktop) => {
    desktop.baseConfig.useSearch = key
  })
  engineOpen.value = false
}
/** 引擎管理仍走自有快照，避免只改变本次渲染。 */
function removeEngine(key: string) {
  if (key === activeEngine.value) {
    showDesktopMessage('当前搜索正在使用,请先切换其他搜索', 'warning')
    return
  }
  if (engines.value.length <= 1) return
  commit((desktop) => {
    desktop.baseConfig.searchEngine = (desktop.baseConfig.searchEngine as Record<string, Json>[]).filter((engine) => engine.key !== key)
  })
}
function addEngine() {
  searchEditor.value = true
}
const searchEditor = ref(false)
/** 原版勾选引擎立即保存，关闭弹层时不再重复提交。 */
function saveEngines(list: SearchEngine[]) {
  commit((desktop) => {
    desktop.baseConfig.searchEngine = list.map((engine) => ({ ...engine }))
  })
}
const sortingLists: Sortable[] = []
/** 搜索引擎使用原版 Sortable；先还原它移动的节点，再由 Vue 按快照重排。 */
onMounted(() => {
  for (const [selector, draggable] of [['.se-engines .contents', '.se-engine']]) {
    const root = desktopRoot.value?.querySelector<HTMLElement>(selector)
    if (!root) continue
    sortingLists.push(
      new Sortable(root, {
        animation: 200,
        draggable,
        onEnd(event: { item: HTMLElement; oldIndex: number; newIndex: number }) {
          if (event.oldIndex === event.newIndex) return
          event.item.remove()
          root.insertBefore(event.item, root.children[event.oldIndex] || null)
          commit((desktop) => {
            const list = desktop.baseConfig.searchEngine as Json[]
            list.splice(event.newIndex, 0, list.splice(event.oldIndex, 1)[0])
          })
        },
      }),
    )
  }
  // 分组排序实际使用 GridDraggable，与图标共用指针状态机，而非引擎列表的 Sortable。
  const navRoot = desktopRoot.value?.querySelector<HTMLElement>('.app-sidebar-ul')
  if (navRoot) {
    navDraggable = new GridDraggable({
      id: 'nav',
      root: navRoot,
      scrollContainer: navRoot.parentElement!,
      selector: '.app-group-item',
      layout: 'dense',
      appendToBody: false,
      canFolder: () => false,
      isFolder: () => false,
      canDrop: () => groups.value.some((group) => group.id === gridDraggableState.dragId),
    })
    navDraggable
      .on('dragstart', (event) => {
        // 原版分组调用遗漏此项，迁入时补齐引擎必需的进入判定数据。
        event.setData({ w: 1, h: 1 })
        navDragging = true
      })
      .on('dragend', (event: DragResult) => {
        navDragging = false
        suppressOpenUntil = Date.now() + 350
        queueMicrotask(() =>
          commit((desktop) => {
            const index = desktop.navConfig.findIndex((group) => group.id === event.dragId)
            if (index >= 0 && index !== event.toIndex) desktop.navConfig.splice(event.toIndex, 0, desktop.navConfig.splice(index, 1)[0])
          }),
        )
      })
  }
})
onBeforeUnmount(() => sortingLists.forEach((instance) => instance.destroy()))

// ---------- 弹窗 ----------
interface DialogState {
  title: string
  fields: DialogField[]
  deletable: boolean
  apply: (values: Record<string, string>) => void
  remove?: () => void
}
const dialog = ref<DialogState>()
const dialogFields = computed(() => dialog.value?.fields ?? [])

/** 图标编辑：名称必填，图标可改网址与背景色；文件夹只改名称。 */
function editEntry(entry: DesktopEntry) {
  menu.value = undefined
  // 自定义脚本沿用商城源码编辑器，保持条目 id、私有存储与布局位置。
  const source = findEntry(local.value, entry.id)?.node
  if (source?.component === 'xtabScript') {
    openComponents()
    componentEditing.value = source
    return
  }
  if (entry.type === 'icon' || entry.type === 'text') {
    if (source) iconDialog.value = { ...source, src: entry.src }
    return
  }
  dialog.value = {
    title: entry.type === 'folder' ? '重命名文件夹' : '编辑图标',
    fields: [
      { key: 'name', label: '名称', value: entry.name },
      ...(entry.type === 'folder'
        ? []
        : [
            { key: 'url', label: '网址', value: entry.url, placeholder: 'https://' },
            { key: 'backgroundColor', label: '背景色', value: entry.background || '#3b82f6', placeholder: '#3b82f6' },
          ]),
    ],
    deletable: true,
    apply: (values) =>
      commit((desktop) => {
        updateEntry(desktop, entry.id, {
          name: values.name,
          url: values.url,
          backgroundColor: values.backgroundColor,
        })
      }),
    remove: () => removeById(entry.id),
  }
}
/** 新建图标：填名称与网址后追加到当前分组末尾。 */
function addIcon() {
  menu.value = undefined
  iconDialog.value = null
}
const iconDialog = ref<Record<string, Json> | null | undefined>()
/** 图标表单复用原版输入与图片逻辑，保存由本地快照统一管理。 */
function saveIcon({ id, groupId, fields }: { id?: string; groupId: string; fields: Record<string, Json> }) {
  commit((desktop) => {
    if (id) {
      const found = findEntry(desktop, id)
      if (found) Object.assign(found.node, fields)
    } else {
      addEntry(desktop, groupId, { ...createEntry(), ...fields })
      setActiveGroup(desktop, groupId)
      activeGroup.value = groupId
    }
  })
}
/** 图标获取直连已有宿主服务，不依赖参考 iframe 的全局变量。 */
async function iconService(service: string, params: Record<string, any>) {
  if (service === 'scriptFetch') return scriptNetwork(params)
  if (service === 'websiteIconRender') return renderWebsiteIcon(params)
  throw new Error('不支持的图标服务')
}
/** 新建分组：保存后立即切换过去。 */
function createGroup() {
  menu.value = undefined
  groupEditor.value = null
}
const groupEditor = ref<DesktopGroup | null | undefined>()
/** 分组选图标和名称保存到原有 navConfig，新增时与原版一样保留当前分组。 */
function saveGroup(values: { name: string; icon: string }) {
  const editing = groupEditor.value
  commit((desktop) => {
    const id = editing?.id || addGroup(desktop, values.name)
    const group = desktop.navConfig.find((group) => group.id === id)
    if (group) Object.assign(group, values)
  })
  groupEditor.value = undefined
}
/** 重命名分组。 */
function editGroupName(group: DesktopGroup) {
  menu.value = undefined
  groupEditor.value = group
}
/** 删除条目并关闭可能打开的文件夹浮层。 */
function removeById(id: string) {
  const found = findEntry(local.value, id)
  if (found) {
    removedIcon.value = {
      item: JSON.parse(JSON.stringify(found.node)),
      index: found.index,
      groupId: found.groupId,
      folderId: found.folderId,
    }
    clearTimeout(undoTimer)
    undoTimer = setTimeout(() => {
      removedIcon.value = undefined
    }, 4500)
  }
  menu.value = undefined
  dialog.value = undefined
  if (openFolder.value?.id === id) openFolder.value = undefined
  commit((desktop) => removeEntry(desktop, id))
}
const removedIcon = ref<{ item: Record<string, Json>; index: number; groupId: string; folderId?: string }>()
let undoTimer: ReturnType<typeof setTimeout> | undefined
/** 撤销仅插回被删条目，不覆盖删除以后发生的图标编辑或新增。 */
function undoRemove() {
  const removed = removedIcon.value
  if (!removed) return
  commit((desktop) => {
    if (findEntry(desktop, String(removed.item.id))) return
    const list = removed.folderId
      ? (findEntry(desktop, removed.folderId)?.node.children as Json[] | undefined)
      : groupList(desktop, removed.groupId)
    list?.splice(Math.min(removed.index, list.length), 0, removed.item)
  })
  clearTimeout(undoTimer)
  removedIcon.value = undefined
}
onBeforeUnmount(() => clearTimeout(undoTimer))
const deleteFolder = ref<DesktopEntry>()
/** 原版删除文件夹要先确认，释放则只移除容器并保留所有子图标。 */
function confirmFolderRemoval() {
  if (deleteFolder.value) removeById(deleteFolder.value.id)
  deleteFolder.value = undefined
}
/** 复制条目：生成新标识并插到原条目之后。 */
function copyEntry(entry: DesktopEntry) {
  menu.value = undefined
  commit((desktop) => {
    const group = (desktop.navConfig as Record<string, Json>[]).find((item) => item.id === activeGroup.value)
    if (!group || !Array.isArray(group.children)) return
    const source = group.children.find((item) => (item as Record<string, Json>).id === entry.id)
    if (!source || typeof source !== 'object' || Array.isArray(source)) return
    const index = group.children.indexOf(source)
    const copy = {
      ...(JSON.parse(JSON.stringify(source)) as Record<string, Json>),
      id: newId(),
      name: entry.name + ' 副本',
    }
    group.children.splice(index + 1, 0, copy as Json)
  })
}
/** 删除当前分组，并切换到剩余的第一个分组。 */
function deleteGroup(group: DesktopGroup) {
  menu.value = undefined
  commit((desktop) => {
    if (!removeGroup(desktop, group.id)) return
    const first = desktopGroups(desktop)[0]
    if (first) {
      activeGroup.value = first.id
      setActiveGroup(desktop, first.id)
    }
  })
}
const deleteGroupTarget = ref<DesktopGroup>()
const desktopMessage = ref<{ text: string; type: 'success' | 'info' | 'warning'; duration: number; close: boolean; id: number }>()
/** 原版布局操作和最后分组保护均通过同一消息外壳反馈。 */
function showDesktopMessage(text: string, type: 'success' | 'info' | 'warning' = 'info') {
  desktopMessage.value = { text, type, duration: type === 'success' ? 2000 : 3000, close: type === 'success', id: Date.now() }
}
/** 分组移除保留原版确认步骤，避免误删整个分组内容。 */
function confirmGroupRemoval() {
  if (deleteGroupTarget.value) deleteGroup(deleteGroupTarget.value)
  deleteGroupTarget.value = undefined
}

/** 执行菜单动作，未命中的情况统一关闭菜单。 */
function onMenuSelect(key: string) {
  const state = menu.value
  if (!state) return
  if (key.startsWith('engine:')) {
    activeEngine.value = key.slice('engine:'.length)
    menu.value = undefined
    return
  }
  if (key === 'add-entry') return addIcon()
  if (key === 'add-components') return openComponents()
  if (key === 'settings') return openSettings()
  if (key === 'wallpaper') {
    menu.value = undefined
    wallpaperOpen.value = true
    return
  }
  if (key === 'remove-add' && state.kind === 'blank' && state.addId) return removeById(state.addId)
  if (key === 'toggle-layout') {
    menu.value = undefined
    commit((desktop) => setAutoSort(desktop, layoutMode.value === 'sparse', (id) => gridFor(id).columns))
    showDesktopMessage(layoutMode.value === 'sparse' ? '已切换为自由布局' : '已切换为固定布局', 'success')
    return
  }
  if (key === 'add-group') return createGroup()
  if (key === 'open' && state.kind === 'entry') {
    menu.value = undefined
    if (state.entry.type === 'folder') return openEntry(state.entry)
    if (state.entry.url) window.open(state.entry.url, '_blank', 'noopener')
    return
  }
  if (key === 'edit' && state.kind === 'entry') return editEntry(state.entry)
  if (key === 'copy' && state.kind === 'entry') return copyEntry(state.entry)
  if (key === 'remove' && state.kind === 'entry') {
    if (state.entry.type === 'folder') {
      menu.value = undefined
      deleteFolder.value = state.entry
      return
    }
    return removeById(state.entry.id)
  }
  if (key === 'release' && state.kind === 'entry') {
    menu.value = undefined
    commit((desktop) => releaseFolder(desktop, state.entry.id))
    return
  }
  if (key === 'rename' && state.kind === 'group') return editGroupName(state.group)
  if (key === 'remove-group' && state.kind === 'group') {
    menu.value = undefined
    if (groups.value.length > 1) deleteGroupTarget.value = state.group
    else showDesktopMessage('必须预留一个分组')
    return
  }
  menu.value = undefined
}

/** 弹窗保存：交给对应动作后关闭。 */
function onDialogSave(values: Record<string, string>) {
  const state = dialog.value
  dialog.value = undefined
  state?.apply(values)
}
/** 弹窗删除：只对可删除对象生效。 */
function onDialogRemove() {
  const state = dialog.value
  if (!state?.remove) return
  dialog.value = undefined
  state.remove()
}

/** 侧栏头像：优先账号头像，没有时使用资源副本里的默认头像。 */
const avatarUrl = computed(() => props.profile?.avatar || '/media/catalog/001.png')
const avatarLabel = computed(() => props.profile?.nickname || '登录')

/** 分组图标：使用参考运行时同一份 Tabler 路径，未知图标回退主页。 */
function glyphFor(group: DesktopGroup) {
  return groupGlyph(group.icon, group.name)
}

const prefersDark = ref(window.matchMedia('(prefers-color-scheme: dark)').matches)
const colorScheme = window.matchMedia('(prefers-color-scheme: dark)')
function syncColorScheme(event: MediaQueryListEvent) {
  prefersDark.value = event.matches
}
onMounted(() => colorScheme.addEventListener('change', syncColorScheme))
onBeforeUnmount(() => colorScheme.removeEventListener('change', syncColorScheme))
/** 主题与系统选项使用原版全部变量，不能只切换面板背景色。 */
const theme = computed(() => {
  const config = local.value.baseConfig.theme as Record<string, unknown> | undefined
  const mode = config?.system ? (prefersDark.value ? 'dark' : 'light') : config?.mode === 'dark' ? 'dark' : 'light'
  const variables = THEME_VARIABLES[mode]
  return { mode, variables, panel: variables['--d-bg-panel'], label: variables['--d-label'] }
})

/** 外观配置直接驱动原版变量，不用固定值覆盖用户设置。 */
const appearance = computed(() => {
  const base = local.value.baseConfig
  const icon = (base.icon ?? {}) as Record<string, unknown>
  const sidebar = (base.sidebar ?? {}) as Record<string, unknown>
  const wall = (base.wallpaper ?? {}) as Record<string, unknown>
  return {
    names: icon.name === 0 ? 'none' : 'block',
    opacity: typeof icon.opactiy === 'number' ? icon.opactiy : 1,
    placement: sidebar.placement === 'right' ? 'right' : 'left',
    autoHide: sidebar.autoHide === true,
    sidebarOpacity: typeof sidebar.opacity === 'number' ? sidebar.opacity : 0.4,
    blur: typeof wall.blur === 'number' ? wall.blur : 0,
    searchVisible: (base.search as Record<string, unknown>)?.show !== false,
  }
})
const sidebarActive = ref(false)
let sidebarHideTimer: ReturnType<typeof setTimeout> | undefined
/** 原版自动隐藏延迟 500ms，编辑分组和菜单展开时保持侧栏可见。 */
function enterSidebar() {
  clearTimeout(sidebarHideTimer)
  sidebarActive.value = true
}
function leaveSidebar() {
  clearTimeout(sidebarHideTimer)
  sidebarHideTimer = setTimeout(() => {
    if (groupEditor.value === undefined && menu.value?.kind !== 'group') sidebarActive.value = false
  }, 500)
}
onBeforeUnmount(() => clearTimeout(sidebarHideTimer))

/** 搜索框尺寸与透明度，取自桌面配置（原版通过同名 CSS 变量下发）。 */
const searchMetrics = computed(() => {
  const config = (local.value.baseConfig.search ?? {}) as Record<string, unknown>
  return {
    height: typeof config.height === 'number' ? config.height : 46,
    radius: typeof config.radius === 'number' ? config.radius : 23,
    alpha: search.value.alpha,
  }
})

/** 桌面根变量：与原版一致，供已落到本仓库的桌面样式使用。 */
const rootStyle = computed(() => ({
  '--sidebar-width': metrics.value.sidebar + 'px',
  '--icon-size': metrics.value.cell + 'px',
  '--icon-radius': metrics.value.radius + 'px',
  '--icon-gap-x': metrics.value.rowGap + 'px',
  '--icon-gap-y': metrics.value.gap + 'px',
  '--icon-max-width': metrics.value.frameWidth,
  '--icon-name': appearance.value.names,
  '--icon-nameColor': iconConfig.value.nameColor,
  '--icon-nameSize': iconConfig.value.nameSize + 'px',
  '--icon-opacity': String(appearance.value.opacity),
  '--time-size': clock.value.size + 'px',
  '--time-font': clock.value.font,
  '--time-color': clock.value.color,
  '--time-fontWeight': String(clock.value.fontWeight),
  '--time-month': clock.value.month,
  '--time-week': clock.value.week,
  '--time-lunar': clock.value.lunar,
  '--time-sec': clock.value.second ? 'inline' : 'none',
  ...theme.value.variables,
  '--img-bg': '0, 0, 0',
  '--img-text': '#fff',
  '--sidebar-opacity': String(appearance.value.sidebarOpacity),
  '--primary-color': String((local.value.baseConfig.theme as Record<string, Json>)?.color || '#1890ff'),
  '--search-height': searchMetrics.value.height + 'px',
  '--search-radius': searchMetrics.value.radius + 'px',
  '--search-bgColor': `rgba(var(--alpha-bg), ${searchMetrics.value.alpha})`,
  '--wall-blur': appearance.value.blur + 'px',
  '--wall-mask': String(mask.value),
  '--own-panel': theme.value.panel,
  '--own-label': theme.value.label,
}))

/** 搜索引擎图标：使用参考资源里的同名图标（离线资源映射里的 search/*.svg）。 */
const ENGINE_ICONS: Record<string, string> = {
  '360': '/media/offline/cd26d57de65ec6a7.svg',
  baidu: '/media/offline/71aec2c8a89d44f0.svg',
  bing: '/media/offline/84f188bef706a074.svg',
}
function engineIcon(key: string) {
  return ENGINE_ICONS[key] || `/media/search/${['360', 'baidu', 'bing'].includes(key) ? key : 'custom'}.svg`
}

/** 搜索栏图标路径：下拉箭头、放大镜、清空，取自参考运行时同一套 Tabler 图标。 */
const CARET_PATH =
  'M18 9c.852 0 1.297 .986 .783 1.623l-.076 .084l-6 6a1 1 0 0 1 -1.32 .083l-.094 -.083l-6 -6l-.083 -.094l-.054 -.077l-.054 -.096l-.017 -.036l-.027 -.067l-.032 -.108l-.01 -.053l-.01 -.06l-.004 -.057v-.118l.005 -.058l.009 -.06l.01 -.052l.032 -.108l.027 -.067l.07 -.132l.065 -.09l.073 -.081l.094 -.083l.077 -.054l.096 -.054l.036 -.017l.067 -.027l.108 -.032l.053 -.01l.06 -.01l.057 -.004l12.059 -.002z'
const SEARCH_PATHS = ['M3 10a7 7 0 1 0 14 0a7 7 0 1 0 -14 0', 'M21 21l-6 -6']
const CLEAR_PATHS = ['M18 6l-12 12', 'M6 6l12 12']

/** 时间日期拆分：日期行由「月日」「星期」「农历」三段组成，与原版一致。 */
const dateLine = computed(() => {
  const date = now.value
  return {
    monthDay: `${date.getMonth() + 1}月${date.getDate()}日`,
    week: `星期${['日', '一', '二', '三', '四', '五', '六'][date.getDay()]}`,
    lunar: lunarText(date),
  }
})
</script>
<template>
  <div ref="desktopRoot" class="own-desktop" :class="theme.mode" :style="rootStyle" :inert="blocked || undefined">
    <DesktopWallpaper
      v-if="wallpaper"
      :source="wallpaper"
      :type="Number((local.baseConfig.wallpaper as Record<string, Json>)?.type || 1)"
      :thumb="String((local.baseConfig.wallpaper as Record<string, Json>)?.thumb || '')"
      :blur="appearance.blur"
      :mask="mask"
    />
    <WallpaperRotation :desktop="local" :namespace="namespace || 'fidelity-fixture'" @change="acceptSnapshot" />
    <div
      id="app-sidebar"
      class="app-sidebar fixed top-0 bottom-0"
      :class="['is-' + appearance.placement, { 'is-autoHide': appearance.autoHide, active: sidebarActive }]"
      @mouseenter="enterSidebar"
      @mouseleave="leaveSidebar"
      data-v-4f9cb841
      :style="{ width: metrics.sidebar + 'px' }"
    >
      <div class="app-sidebar-body text-center text-xs flex flex-col justify-center size-full" data-v-4f9cb841>
        <div class="app-sidebar-avatar" data-v-4f9cb841 @click="openSettings('account')">
          <span data-v-4f9cb841
            ><span class="el-avatar el-avatar--circle" data-v-4f9cb841 :style="{ '--el-avatar-size': '30px' }"
              ><img :src="avatarUrl" alt="" /></span
            ><p class="d-elip opacity-60" data-v-4f9cb841>{{ avatarLabel }}</p></span
          >
        </div>
        <div class="app-sidebar-group d-scrollbar-hide" data-v-4f9cb841>
          <ul class="app-sidebar-ul" data-v-4f9cb841>
            <li
              v-for="group in groups"
              :key="group.id"
              class="app-group-item select-none"
              :class="{ active: group.id === activeGroup }"
              :data-dragid="group.id"
              data-v-4f9cb841
              @click="switchGroup(group.id)"
              @contextmenu="openGroupMenu($event, group)"
              @pointerenter="dragId && switchGroup(group.id)"
            >
              <div class="opacity-60" :title="group.name" :id="group.id" data-v-4f9cb841>
                <i class="d-icon f22" data-v-4f9cb841 data-v-761339c4>
                  <svg
                    viewBox="0 0 24 24"
                    width="24"
                    height="24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2.4"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  >
                    <path v-for="(path, index) in glyphFor(group).paths" :key="index" :d="path" />
                  </svg>
                </i>
                <p class="d-elip app-group-item-title select-none" data-v-4f9cb841>{{ group.name }}</p>
              </div>
            </li>
          </ul>
          <li class="app-group-item select-none" data-v-4f9cb841 id="appGroupAdd" @click="createGroup">
            <i class="d-icon f20 opacity-60" data-v-4f9cb841 data-v-761339c4>
              <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                <path d="M12 5v14" />
                <path d="M5 12h14" />
              </svg>
            </i>
          </li>
        </div>
        <div class="app-sidebar-setting d-flex-center opacity-60" data-v-4f9cb841 @click="openSettings()">
          <p data-v-4f9cb841>
            <i class="f22 d-icon" data-v-4f9cb841 data-v-761339c4>
              <svg
                viewBox="0 0 24 24"
                width="24"
                height="24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path
                  d="M19.875 6.27a2.225 2.225 0 0 1 1.125 1.948v7.284c0 .809 -.443 1.555 -1.158 1.948l-6.75 4.27a2.269 2.269 0 0 1 -2.184 0l-6.75 -4.27a2.225 2.225 0 0 1 -1.158 -1.948v-7.285c0 -.809 .443 -1.554 1.158 -1.947l6.75 -3.98a2.33 2.33 0 0 1 2.25 0l6.75 3.98h-.033"
                />
                <path d="M9 12a3 3 0 1 0 6 0a3 3 0 1 0 -6 0" />
              </svg>
            </i>
          </p>
        </div>
      </div>
    </div>
    <div
      id="app-main"
      class="app-main relative h-full flex flex-col"
      data-v-2dc54a20
      @contextmenu="openBlankMenu"
      @pointerdown="startLongPress"
    >
      <div class="app-header relative" data-v-13f94160 data-v-2dc54a20 style="margin-top: 0vh" />
      <div v-show="clock.show" class="app-date-box ac xtab-date" data-v-8a8d9430 data-v-2dc54a20 style="font-family: auto">
        <div class="app-time" data-v-8a8d9430 :style="{ color: clock.color }">
          <time class="hh" data-v-8a8d9430>{{ parts.hour }}</time><span class="colon" data-v-8a8d9430>:</span
          ><time class="mm" data-v-8a8d9430>{{ parts.minute }}</time
          ><span class="colon" data-v-8a8d9430 :style="{ display: clock.second ? 'inline' : 'none' }">:</span
          ><span class="sec" data-v-8a8d9430>{{ parts.second }}</span>
        </div>
        <div class="app-date" data-v-8a8d9430>
          <span class="time-month" data-v-8a8d9430>{{ dateLine.monthDay }}</span><span class="time-week" data-v-8a8d9430>{{
            dateLine.week
          }}</span
          ><span class="time-lunar" data-v-8a8d9430>{{ dateLine.lunar }}</span>
        </div>
      </div>
      <div v-show="appearance.searchVisible" id="app-search-wrap" class="w-full" data-v-e4fcc6ab data-v-2dc54a20>
        <div class="app-search-box relative" data-v-e4fcc6ab>
          <form class="se-form relative overflow-hidden flex items-center" :class="{ active: !!query }" data-v-e4fcc6ab @submit.prevent>
            <div id="searchEngineBtn" class="se-engine-btn" data-v-e4fcc6ab @click="openEngineMenu">
              <img
                class="se-icon"
                data-v-e4fcc6ab
                :src="browserSearch ? '/media/offline/cd26d57de65ec6a7.svg' : engineIcon(activeEngine)"
                alt=""
                :style="{ width: '20px', height: '20px' }"
              />
              <i
                class="d-icon select-icon-arrow f12 absolute top-1/2 mt-[-5px] right-0.5"
                data-v-e4fcc6ab
                :style="{ color: 'rgba(var(--alpha-color), 0.2)' }"
              >
                <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" stroke="none">
                  <path :d="CARET_PATH" />
                </svg>
              </i>
            </div>
            <input
              id="searchInput"
              v-model.trim="query"
              type="text"
              class="se-input w-full h-full f14 bg-transparent leading-5"
              data-v-e4fcc6ab
              autocomplete="off"
              maxlength="220"
              placeholder="输入搜索内容"
              @input="inputSearch"
              @click="openSearchHistory"
              @compositionstart="searchComposing = true"
              @compositionend="searchHistory.compositionEnd"
              @keydown="searchKeydown"
            />
            <div class="se-clear flex cursor-pointer" :class="{ active: !!query }" data-v-e4fcc6ab @click="clearSearch">
              <i class="d-icon select-icon f20" data-v-e4fcc6ab data-v-761339c4>
                <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                  <path v-for="(path, index) in CLEAR_PATHS" :key="index" :d="path" />
                </svg>
              </i>
            </div>
            <button type="button" class="se-submit" data-v-e4fcc6ab @click="submitSearch()">
              <i class="d-icon select-icon f20" data-v-e4fcc6ab data-v-761339c4>
                <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                  <path v-for="(path, index) in SEARCH_PATHS" :key="index" :d="path" />
                </svg>
              </i>
            </button>
          </form>
          <div class="se-dropdown absolute left-0 w-full z-10" data-v-e4fcc6ab>
            <ul
              class="se-engines h-0 overflow-hidden w-full z-0 origin-top flex"
              :class="{ 'is-active': engineOpen }"
              data-v-ac9b97f2
              data-v-e4fcc6ab
            >
              <div class="contents" animation="200" data-v-ac9b97f2>
                <li
                  v-for="engine in engines"
                  :key="engine.key"
                  class="se-engine"
                  :title="engine.title"
                  data-v-ac9b97f2
                  @click="selectEngine(engine.key)"
                >
                  <i class="f12 d-icon se-engine-del" title="删除" data-v-ac9b97f2 @click.stop="removeEngine(engine.key)">
                    <svg
                      viewBox="0 0 24 24"
                      width="24"
                      height="24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                    >
                      <path v-for="path in CLEAR_PATHS" :key="path" :d="path" />
                    </svg>
                  </i>
                  <span class="se-engine-icon" :class="{ 'is-active': engine.key === activeEngine }" data-v-ac9b97f2
                    ><img class="se-icon" :src="engineIcon(engine.key)" loading="lazy" data-v-ac9b97f2
                  /></span>
                  <p class="d-elip se-engine-title" data-v-ac9b97f2>{{ engine.key === '360' ? '综合搜索' : engine.title }}</p>
                </li>
              </div>
              <li class="se-engine h-[70px]" title="添加" data-v-ac9b97f2 @click="addEngine">
                <span class="se-engine-icon" style="color: var(--primary-color)" data-v-ac9b97f2
                  ><i class="f18 d-icon" data-v-ac9b97f2
                    ><svg
                      viewBox="0 0 24 24"
                      width="24"
                      height="24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                    >
                      <path d="M12 5l0 14" />
                      <path d="M5 12l14 0" /></svg></i
                ></span>
                <p class="d-elip se-engine-title" data-v-ac9b97f2>添加</p>
              </li>
            </ul>
            <DesktopSearchHistory
              v-if="historyReady"
              :items="historyItems"
              :visible="historyVisible"
              :selected="historyIndex"
              :mobile="viewportWidth < 570"
              @select="submitSearch"
              @remove="searchHistory.remove"
            />
          </div>
        </div>
      </div>
      <!-- 网格层级沿用原版：外层分配剩余高度，内层独立滚动，避免 flex 压缩头部。 -->
      <div id="app-icon-grid-wrap" class="app-icon-grid-wrap flex-1" data-v-8a77cb07 data-v-2dc54a20 style="flex: 1 1 0%">
        <div class="app-icon-grid h-full overflow-hidden" data-v-8a77cb07>
          <ul class="app-icon-wrap relative h-full" data-v-8a77cb07>
            <li
              v-for="(group, groupIndex) in groups"
              :key="group.id"
              class="app-icon-item"
              data-v-8a77cb07
              :name="group.id"
              :style="{ transform: `translateY(${(groupIndex - groups.findIndex((item) => item.id === activeGroup)) * 100}%) scale(1)` }"
            >
              <div
                class="w-full h-full d-scrollbar-hide overflow-hidden overflow-y-auto icon-grid-scroll"
                :id="'app-grid_' + group.id"
                scene="icon"
                :class="{ 'xtab-no-wrap': noWrap }"
                :style="gridStyle(group.id)"
              >
                <main class="app-grid" :data-layout="layoutMode" :data-dragroot="group.id">
                  <DesktopItem
                    v-for="entry in group.id === activeGroup || dragId ? groupEntries(local, group.id) : []"
                    :key="entry.id"
                    :entry="entry"
                    :cell="gridFor(group.id).cell"
                    :gap="gridFor(group.id).gap"
                    :radius="gridFor(group.id).radius"
                    :name-size="iconConfig.nameSize"
                    :name-color="iconConfig.nameColor"
                    :style="mainItemStyle(entry, group.id)"
                    @open="openEntry"
                    @menu="openEntryMenu"
                  />
                </main>
              </div>
            </li>
          </ul>
        </div>
      </div>
    </div>
    <!-- 原版文件夹弹层：透明标题、磨砂遮罩和自适应子项网格。 -->
    <div v-if="openFolder" v-show="!folderHidden" class="el-overlay icon-dialog-model el-modal-dialog" style="z-index: 2004">
      <div class="el-overlay-dialog" role="dialog" aria-modal="true" :aria-label="openFolder.name" @click.self="openFolder = undefined">
        <div
          class="el-dialog icon-folder-dialog max-w-full"
          tabindex="-1"
          style="--el-dialog-margin-top: 30vh; --el-dialog-width: 820px; --el-bg-color: transparent"
        >
          <header class="el-dialog__header">
            <input
              class="icon-folder-title w-full h-[46px] text-2xl text-center rounded-xl"
              data-v-d4b44ddd
              type="text"
              maxlength="16"
              :value="openFolder.name"
              style="color: #fff"
              @change="renameFolder"
              @keydown.enter="($event.target as HTMLInputElement).blur()"
            />
          </header>
          <div class="el-dialog__body">
            <div class="p-4 max-h-[60vh] overflow-auto d-scrollbar-hide" data-v-d4b44ddd>
              <ul
                ref="folderGrid"
                class="app-grid p20 pb-[120px] justify-center"
                data-v-d4b44ddd
                :data-dragroot="openFolder.id"
                :style="{ gridTemplateColumns: `repeat(auto-fill, ${metrics.cell}px)`, gridAutoRows: metrics.cell + 'px' }"
              >
                <DesktopItem
                  tag="li"
                  v-for="child in openFolder.children"
                  :key="child.id"
                  :entry="child"
                  :style="folderItemStyle(child)"
                  :cell="metrics.cell"
                  :gap="metrics.gap"
                  :radius="metrics.radius"
                  :name-size="iconConfig.nameSize"
                  :name-color="iconConfig.nameColor"
                  @open="openChild"
                  @menu="openEntryMenu"
                />
              </ul>
            </div>
          </div>
        </div>
      </div>
    </div>
    <DesktopMenu
      v-if="menu"
      :id="openFolder ? 'menufolder-dialog' : undefined"
      :x="menu.x"
      :y="menu.y"
      :items="menuItems"
      :home="menu.kind === 'blank'"
      :size="menuSize"
      @resize="resizeEntry"
      @select="onMenuSelect"
      @close="menu = undefined"
    />
    <DesktopDialog
      v-if="dialog"
      :title="dialog.title"
      :fields="dialogFields"
      :deletable="dialog.deletable"
      @save="onDialogSave"
      @remove="onDialogRemove"
      @cancel="dialog = undefined"
    />
    <DesktopIconDialog
      v-if="iconDialog !== undefined"
      :item="iconDialog"
      :groups="local.navConfig"
      :active="activeGroup"
      :save-icon="saveIcon"
      :service="iconService"
      @close="iconDialog = undefined"
    />
    <DesktopConfirm v-if="deleteFolder" @cancel="deleteFolder = undefined" @confirm="confirmFolderRemoval" />
    <DesktopMessage
      v-if="desktopMessage"
      :key="desktopMessage.id"
      :message="desktopMessage.text"
      :type="desktopMessage.type"
      :duration="desktopMessage.duration"
      :show-close="desktopMessage.close"
      @close="desktopMessage = undefined"
    />
    <div v-if="removedIcon" class="el-notification un-icon-del left" role="alert" style="bottom: 16px; z-index: 2005">
      <div class="el-notification__group"
        ><div class="el-notification__content" style="margin-top: 0">
          <p style="font-size: 13px; color: #efefef"
            ><span>已删除"{{ removedIcon.item.name }}"</span
            ><i style="color: #007fff; margin-left: 20px; cursor: pointer" @click="undoRemove">撤销</i></p
          >
        </div></div
      >
    </div>
    <DesktopConfirm
      v-if="deleteGroupTarget"
      title="Tips"
      message="此操作将会删除分组下的所有内容, 是否继续?"
      confirm-text="确定"
      @cancel="deleteGroupTarget = undefined"
      @confirm="confirmGroupRemoval"
    />
    <DesktopGroupEditor
      v-if="groupEditor !== undefined"
      :group="groupEditor || undefined"
      :placement="appearance.placement"
      @save="saveGroup"
      @close="groupEditor = undefined"
    />
    <DesktopSearchEngines v-if="searchEditor" :engines="engines" @change="saveEngines" @close="searchEditor = false" />
    <DesktopLocalSearch v-if="localSearchOpen" :desktop="local" @close="localSearchOpen = false" @open="openSearchEntry" />
    <DesktopSettings
      v-if="settingsOpen"
      :desktop="local"
      :defaults="defaults"
      :initial-tab="settingsTab"
      :service="service"
      @change="acceptSnapshot"
      @close="settingsOpen = false"
      @account-mount="emit('accountMount', $event)"
      @backup="emit('backup')"
      @wallpaper="wallpaperOpen = true"
    />
    <DesktopWallpaperPicker
      v-if="wallpaperOpen"
      :desktop="local"
      :namespace="namespace || 'fidelity-fixture'"
      @change="acceptSnapshot"
      @close="wallpaperOpen = false"
    />
    <WallpaperSwitch
      v-if="(local.baseConfig.wallpaper as Record<string, Json>)?.switchBtn"
      :desktop="local"
      :settings-visible="settingsOpen"
      @change="acceptSnapshot"
    />
    <DesktopAddDialog
      v-if="componentsOpen"
      :desktop="local"
      :active="activeGroup"
      :catalog="catalog"
      :pending-share="componentShare"
      :editing-entry="componentEditing"
      @share-consumed="emit('shareConsumed')"
      :grid="{ size: metrics.cell, x: metrics.gap, y: metrics.rowGap, column: metrics.columns }"
      :service="service"
      @change="acceptSnapshot"
      @close="componentsOpen = false; componentShare = ''; componentEditing = undefined"
    />
  </div>
</template>
