<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, shallowRef, watch } from 'vue'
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
import DesktopGuide from './DesktopGuide.vue'
import DesktopLayoutTips from './DesktopLayoutTips.vue'
import WallpaperSwitch from './wallpaper-switch.vue'
import WallpaperRotation from './wallpaper-rotation.vue'
import { createWallpaperRecovery } from './wallpaper-recovery'
import type { WallpaperColors, WallpaperFailure, WallpaperSwitchEnd } from './wallpaper-lifecycle'
import { Sortable } from './sortable.js'
import { THEME_VARIABLES } from './theme-variables'
import { scriptNetwork } from '../script-network'
import { renderWebsiteIcon } from '../website-icon-client'
import { folderDialogLayout, singleRowMetrics } from '../../native/icon-size.js'
import { GridDraggable, gridDraggableState, cancelGridDrag, type DragResult } from './grid-draggable.js'
import { GridStore } from './grid-store.js'
import { applyDrag, canMergeDrag, writePosition } from './drag-model'
import {
  edgeResizeSpan,
  entrySizeRange,
  resizeDesktopEntry,
  shiftResizeAnchor,
  type ResizeEdge,
  type ResizeMetrics,
  type ResizeShift,
} from './resize-model'
import { pinEntry, unpinEntry, reconcilePinnedEntries, pinnedEntries } from './pinning'
import { canvasPlacements, canvasPoint, canvasHeight, setCanvasMode, moveCanvasEntry } from './canvas-layout'
import { installPixelDrag } from './pixel-drag'
import { installDesktopSelection } from './selection.js'
import { installDesktopGridScroll } from './grid-scroll'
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
  freeGridMetrics,
  gridMetrics,
  groupEntries,
  lunarText,
  placeEntries,
  readEntry,
  assetPath,
  searchConfig,
  searchUrl,
  wallpaperMask,
  wallpaperSource,
  type DesktopEntry,
  type DesktopGroup,
} from './layout'
import './desktop.css'
import './shell.css'

const props = defineProps<{
  desktop: Desktop
  profile?: { nickname?: string | null; avatar?: string | null } | null
  defaults?: Desktop
  catalog?: CatalogItem[]
  blocked?: boolean
  service?: (name: string, params: Record<string, any>) => Promise<any>
  namespace?: string
}>()
const emit = defineEmits<{
  change: [snapshot: Desktop]
  accountMount: [target: HTMLElement | null]
  backup: []
  history: []
  shareConsumed: []
  editing: [value: boolean]
}>()
// 图标和壁纸共用账号分区，跨账号私有媒体不能复用本地对象地址。
provide(
  'xtab-media-owner',
  computed(() => props.namespace || 'guest'),
)
const settingsOpen = ref(false),
  settingsTab = ref('account'),
  wallpaperOpen = ref(false),
  componentsOpen = ref(false),
  componentShare = ref(''),
  componentEditing = shallowRef<Record<string, Json>>(),
  guideOpen = ref(false),
  layoutTipsOpen = ref(false),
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
/** 关闭商城时同时清理本次分享和编辑目标。 */
function closeComponents() {
  componentsOpen.value = false
  componentShare.value = ''
  componentEditing.value = undefined
}
defineExpose({ openSettings, openComponents, getItemRect })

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
const viewMode = computed(() => (local.value.baseConfig.layout as Record<string, Json> | undefined)?.view || 'widget')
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
  const style = folderDialogLayout(
    entry.size,
    { size: metrics.value.cell, x: metrics.value.gap, y: metrics.value.rowGap },
    folderWidth.value,
  )
  const preview = previewFor(entry)
  return preview
    ? {
        ...style,
        width: preview.width + 'px',
        height: preview.height + 'px',
        ...(preview.offsetX || preview.offsetY ? { transform: `translate(${-preview.offsetX}px, ${-preview.offsetY}px)` } : {}),
      }
    : style
}
const viewportWidth = ref(typeof window === 'undefined' ? 1440 : window.innerWidth)
const dragId = ref('')
const desktopRoot = ref<HTMLElement>()
const mainElement = ref<HTMLElement>()
const groupAdd = ref<HTMLElement>()
const groupWrap = ref<HTMLElement>()
const groupHeight = ref(0)
const canvasTop = ref(260)
let groupObserver: ResizeObserver | undefined
// 原版按容器 offsetHeight 的整数像素切组，避免百分比保留小数造成位移差。
watch(
  groupWrap,
  (element) => {
    groupObserver?.disconnect()
    if (!element) return
    const measureHeight = () => (groupHeight.value = element.offsetHeight)
    measureHeight()
    groupObserver = new ResizeObserver(measureHeight)
    groupObserver.observe(element)
  },
  { flush: 'post' },
)
onBeforeUnmount(() => groupObserver?.disconnect())
let desktopScroll: ReturnType<typeof installDesktopGridScroll> | undefined
let restoreRoot: (() => void) | undefined
/** 外壳使用 Vue 挂载容器本身，侧栏与主内容不再多包两层节点。 */
onMounted(() => {
  const root = mainElement.value?.parentElement
  if (!root) return
  desktopRoot.value = root
  const previousClass = root.getAttribute('class')
  const previousStyle = root.getAttribute('style')
  const previousInert = root.inert
  root.classList.add('own-desktop', 'native-own-host')
  const stop = watch(
    [rootStyle, () => theme.value.mode, () => props.blocked],
    () => {
      root.classList.toggle('dark', theme.value.mode === 'dark')
      root.classList.toggle('light', theme.value.mode === 'light')
      // 片段根节点的弹层也是兄弟节点；保存/导入期间统一阻止键盘与鼠标输入。
      root.inert = !!props.blocked
      for (const [key, value] of Object.entries(rootStyle.value)) root.style.setProperty(key, value)
    },
    { immediate: true, flush: 'sync' },
  )
  restoreRoot = () => {
    stop()
    if (previousClass === null) root.removeAttribute('class')
    else root.setAttribute('class', previousClass)
    if (previousStyle === null) root.removeAttribute('style')
    else root.setAttribute('style', previousStyle)
    root.inert = previousInert
    desktopRoot.value = undefined
  }
})
onBeforeUnmount(() => restoreRoot?.())
const dragInstances = new Map<HTMLElement, GridDraggable>()
const pixelDropRoots = new Set<HTMLElement>()
/** 记录每个拖拽实例实际使用的落点根；布局切换时落点范围变化需要重建实例。 */
const dragDropRoots = new Map<HTMLElement, HTMLElement>()
let navDraggable: GridDraggable | undefined
let navDragging = false
let suppressOpenUntil = 0
let pendingFolder: DragResult['folderData']

/** 视口变化时重新计算列数与格子尺寸，与参考实现同一套 resize 逻辑。 */
function measure() {
  viewportWidth.value = window.innerWidth
  // 两种模式都铺满主区，首次排布仍从搜索框下方开始。
  const main = mainElement.value
  if (main) {
    const header = main.querySelector<HTMLElement>('#app-search-wrap')
    const clock = main.querySelector<HTMLElement>('.app-date-box')
    const bottom = Math.max(
      ...[header, clock].filter((node) => node && node.offsetHeight).map((node) => node!.getBoundingClientRect().bottom),
      main.getBoundingClientRect().top,
    )
    canvasTop.value = Math.max(0, bottom - main.getBoundingClientRect().top + window.innerHeight * 0.04)
  }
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
// 原版秒数持续更新，由 CSS 变量隐藏；指定字体使用基线对齐修正。
const parts = computed(() => clockParts(now.value, clock.value.hour24, true))
const clockFontAlign = computed(() => ['BungeeHairline', 'inherit', 'Silkscreen', 'Merriweather', 'SFUI'].includes(clock.value.font))
const search = computed(() => searchConfig(local.value))
const engines = computed(() => search.value.engines)
const activeEngine = ref('')
const wallpaper = computed(() => wallpaperSource(local.value))
const wallpaperColors = ref<WallpaperColors>(readWallpaperColors())
const wallpaperRecovery = createWallpaperRecovery({
  desktop: () => local.value,
  commit: acceptSnapshot,
  blocked: () => !!props.blocked,
  namespace: () => props.namespace || '',
  defaults: () => props.defaults,
})
watch(
  () => {
    const wall = local.value.baseConfig.wallpaper as Record<string, Json> | undefined
    return [wall?.src, wall?.type, wall?.thumb, props.blocked, props.namespace]
  },
  wallpaperRecovery.changed,
  { flush: 'sync' },
)
onBeforeUnmount(wallpaperRecovery.dispose)
/** 初始配色沿用原版 sidebarColor，图片首次显示不覆盖此值。 */
function readWallpaperColors(): WallpaperColors {
  try {
    const color = JSON.parse(localStorage.getItem('sidebarColor') || 'null')
    if (typeof color?.bg === 'string' && typeof color?.text === 'string') return { bg: color.bg, text: color.text }
  } catch {
    /* 存储不可用或损坏时沿用默认配色。 */
  }
  return { bg: '0, 0, 0', text: '#fff' }
}
/** 当前原版只有纯色切换持久化 sidebarColor；图片配色只更新本页变量。 */
function applyWallpaperColors(colors: WallpaperColors) {
  wallpaperColors.value = colors
  if ((local.value.baseConfig.wallpaper as Record<string, Json>)?.type === 3) {
    try {
      localStorage.setItem('sidebarColor', JSON.stringify(colors))
    } catch {
      /* 本页样式仍然更新。 */
    }
  }
}
/** 切换状态由媒体预加载驱动，不能在地址写入后提前显示成功。 */
function wallpaperSwitchStarted() {
  desktopMessage.value = { text: '切换中...', type: 'info', duration: 0, close: false, id: Date.now() }
}
function wallpaperSwitchEnded(event: WallpaperSwitchEnd) {
  if (event.status === 'applied') showDesktopMessage('切换成功', 'success')
  else if (desktopMessage.value?.text === '切换中...') desktopMessage.value = undefined
}
/** 失败恢复经过最新快照合并；换设备、导入或用户再选图会取消旧恢复任务。 */
function wallpaperFailed(failure: WallpaperFailure) {
  if (props.blocked) return
  // 网络暂不可用保留用户选择；组件已显示旧画面/内置背景，联网后再试。
  if (failure.wallpaper.src.startsWith('https://')) {
    showDesktopMessage('壁纸暂时无法加载，已保留当前设置', 'warning')
    return
  }
  showDesktopMessage(failure.local ? '本地壁纸已失效，正在恢复壁纸' : '壁纸切换失败，正在恢复壁纸', 'warning')
  void wallpaperRecovery.failed(failure)
}
const mask = computed(() => wallpaperMask(local.value))
const metrics = computed(() => gridMetrics(local.value, viewportWidth.value))
const noWrap = computed(() => (local.value.baseConfig.icon as Record<string, Json>)?.autoWrap === false)
/** 不换行模式按每个分组的总跨度计算，复用原版圆整与最小 24px 算法。 */
function gridFor(groupId: string) {
  const base = layoutMetrics.value
  if (viewMode.value === 'widget' || !noWrap.value) return base
  // 不换行时固定项也必须共用网格尺寸，不能随各页图标数量缩放到不同位置。
  const hasPins = local.value.navConfig.some((group) => groupEntries(local.value, String(group.id)).some((entry) => entry.pinnedId))
  const spanFor = (id: string) => groupEntries(local.value, id).reduce((sum, item) => sum + entrySpan(item).cols, 0)
  const row = singleRowMetrics({
    columns: hasPins ? Math.max(...groups.value.map((group) => spanFor(group.id))) : spanFor(groupId),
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
    '--icon-size': grid.cell + 'px',
    '--icon-radius': grid.radius + 'px',
    '--icon-gap-x': grid.rowGap + 'px',
    '--icon-gap-y': grid.gap + 'px',
    pointerEvents: 'auto' as const,
  }
}
function mainItemStyle(entry: DesktopEntry, groupId: string) {
  const grid = gridFor(groupId),
    span = entrySpan(entry),
    cols = Math.min(span.cols, grid.columns),
    preview = previewFor(entry)
  return {
    gridArea: itemGridArea(entry, groupId),
    width: (preview ? preview.width : cols * grid.cell + (cols - 1) * grid.gap) + 'px',
    height: (preview ? preview.height : span.rows * grid.cell + (span.rows - 1) * grid.rowGap) + 'px',
    // 左/上边拖拽时整体反向平移，保证对边视觉固定。
    ...(preview && (preview.offsetX || preview.offsetY) ? { transform: `translate(${-preview.offsetX}px, ${-preview.offsetY}px)` } : {}),
    ...(layoutMode.value === 'sparse'
      ? {
          position: 'absolute' as const,
          gridArea: 'auto',
          left: itemCanvasPoint(entry, groupId).x + 'px',
          top: itemCanvasPoint(entry, groupId).y + 'px',
        }
      : {}),
  }
}
/** 固定层抵消固定时的滚动偏移，之后不读取页面 scrollTop，切页和滚动都不会移动。 */
function pinnedItemStyle(entry: DesktopEntry) {
  const fallback = itemCanvasPoint(entry, activeGroup.value)
  const point = entry.pinnedPixel || {
    x: Math.max(0, fallback.x - (entry.pinnedOffset?.x || 0)),
    y: Math.max(0, fallback.y - (entry.pinnedOffset?.y || 0)),
  }
  return {
    ...mainItemStyle(entry, activeGroup.value),
    position: 'absolute' as const,
    gridArea: 'auto',
    left: point.x + 'px',
    top: point.y + 'px',
  }
}
/** 读取独立像素坐标；新条目沿用当前网格落点作为起点。 */
function itemCanvasPoint(entry: DesktopEntry, groupId: string) {
  if (layoutMode.value === 'sparse' && entry.freePosition) return entry.freePosition
  const cell = placements(groupId).find(
    (cell) => cell.entry.id === entry.id || (!!entry.pinnedId && cell.entry.pinnedId === entry.pinnedId),
  )
  return cell ? canvasPoint(cell, gridFor(groupId)) : { x: 0, y: canvasTop.value }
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
  if (props.blocked) return
  const next = JSON.parse(JSON.stringify(local.value)) as Desktop
  mutate(next)
  // 所有菜单、组件编辑、分组和框选操作共享固定项同步入口。
  reconcilePinnedEntries(next, local.value)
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

/** 时钟点击切换原版视图；首次提示兼容原版 db: 存储键，存储不可用时仍能切换。 */
function toggleLayoutView() {
  if (props.blocked) return
  cancelDrag()
  openFolder.value = undefined
  menu.value = undefined
  try {
    const stored = JSON.parse(localStorage.getItem('db:layoutViewNotice') || 'null')
    const seen = stored?.exp ? (stored.exp >= Date.now() ? stored.data : null) : stored
    if (!seen) {
      layoutTipsOpen.value = true
      localStorage.setItem('db:layoutViewNotice', '1')
    }
  } catch {
    layoutTipsOpen.value = true
  }
  commit((desktop) => {
    const layout = (desktop.baseConfig.layout || {}) as Record<string, Json>
    desktop.baseConfig.layout = { ...layout, view: layout.view === 'simple' ? 'widget' : 'simple' }
  })
}

/** 截图宿主直接调用自有 DOM；切组后等待 Vue 和两帧布局，不再借道 iframe。 */
async function getItemRect(itemId: string, groupId = '') {
  if (props.blocked || !itemId || !desktopRoot.value) return { found: false }
  if (groupId && groups.value.some((group) => group.id === groupId)) switchGroup(groupId)
  await nextTick()
  const elements = [...(desktopRoot.value?.querySelectorAll<HTMLElement>('.app-item') || [])]
  let element = elements.find((node) => node.getAttribute('data-dragid') === itemId)
  // 分页副本只有占位节点，截图定位到独立显示层中的同一个组件。
  if (element?.getAttribute('aria-hidden') === 'true') {
    const pinnedId = element.getAttribute('data-pinned-id')
    element = pinnedId
      ? elements.find((node) => node.getAttribute('data-pinned-id') === pinnedId && node.getAttribute('aria-hidden') !== 'true')
      : undefined
  }
  if (!element) return { found: false }
  element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  // 切组的 transform 过渡尚未结束时矩形仍在移动，截图必须等待该组停稳。
  await Promise.allSettled((element.closest?.('.app-icon-item')?.getAnimations?.() || []).map((animation) => animation.finished))
  if (props.blocked || !desktopRoot.value?.contains(element)) return { found: false }
  const rect = element.getBoundingClientRect()
  return {
    found: true,
    rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    name: element.querySelector('.app-item-title')?.textContent?.trim() || '',
  }
}

/** 切换分组时写入 menuActiveId，刷新后停留在同一分组（与原版一致）。 */
function switchGroup(groupId: string) {
  if (navDragging || Date.now() < suppressOpenUntil) return
  activeGroup.value = groupId
  if (activeGroupId(local.value) !== groupId) commit((desktop) => setActiveGroup(desktop, groupId))
}

/** 提交保留原版输入法保护、历史记录、Chrome默认引擎及500ms清空行为；右键可指定打开方式。 */
function submitSearch(keyword = query.value, disposition?: 'new' | 'current') {
  if (props.blocked || !searchHistory.canSubmit()) return
  const text = keyword.trim()
  const url = searchUrl(engines.value, activeEngine.value, text)
  const chromeSearch = globalThis.chrome?.search
  if (!text || (!url && !(browserSearch.value && chromeSearch))) return
  searchHistory.save(text)
  const blank = disposition ? disposition === 'new' : search.value.blank
  if (browserSearch.value && chromeSearch) chromeSearch.query({ text, disposition: blank ? 'NEW_TAB' : 'CURRENT_TAB' })
  else if (blank) window.open(url, '_blank', 'noopener')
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
  if (props.blocked || resizingId.value || gridDraggableState.dragId || Date.now() < suppressOpenUntil) return
  if (entry.type === 'folder') {
    openFolder.value = entry
    return
  }
  // 鼠标入口统一交给开页分支，避免修饰键路径重复累计次数。
  if (event) return openSearchEntry(findEntry(local.value, entry.id)?.node || entry, event)
  recordEntryOpen(entry.id)
  if (/^xtab:\/\/(?:add|store)(?:[/?#]|$)/.test(entry.url)) return openComponents()
  if (/^xtab:\/\/setting(?:[/?#]|$)/.test(entry.url)) return openSettings()
  if (/^xtab:\/\/guide(?:[/?#]|$)/.test(entry.url)) {
    guideOpen.value = true
    return
  }
  if (/^(?:chrome|edge):\/\/history/.test(entry.url)) {
    emit('history')
    return
  }
  if (!['icon', 'text'].includes(entry.type) || !entry.url) return
  // 浏览器内部页只能通过扩展 tabs API 打开，与原版非 HTTP 分支一致。
  if (!entry.url.includes('http')) {
    if (globalThis.chrome?.tabs?.create) void globalThis.chrome.tabs.create({ url: entry.url })
    return
  }
  if (local.value.baseConfig.open && (local.value.baseConfig.open as Record<string, unknown>).iconBlank === false) location.href = entry.url
  else window.open(entry.url, '_blank', 'noopener')
}
/** 原版在打开非文件夹条目时累计 view，统一经过快照提交保留使用记录。 */
function recordEntryOpen(id: string) {
  if (!findEntry(local.value, id)) return
  commit((desktop) => {
    const node = findEntry(desktop, id)!.node
    node.view = (Number(node.view) || 0) + 1
  })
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
  recordEntryOpen(entry.id)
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
  if (resizingId.value || gridDraggableState.dragId || Date.now() < suppressOpenUntil) return
  openFolder.value = undefined
  openEntry(entry, event)
}

/** 文件夹标题直接编辑，失焦提交；允许清空名称，保持原版的输入交互。 */
function renameFolder(event: Event) {
  const name = (event.target as HTMLInputElement).value.trim()
  if (!openFolder.value) return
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
    resizingId.value = ''
    openFolder.value = undefined
    engineOpen.value = false
    historyVisible.value = false
  }
}
function onDesktopPointer(event: MouseEvent) {
  const target = event.target as HTMLElement
  if (!target.closest('.app-search-box')) {
    engineOpen.value = false
    historyVisible.value = false
  }
  // 点击拖拽框之外即退出尺寸编辑；边框上的按下会继续保留状态。
  if (resizingId.value && !target.closest('.is-resize-target')) resizingId.value = ''
}
/** 扩展外部入口与 Ctrl+F 共用搜索覆盖层，并在卸载时移除监听。 */
function onOverlayMessage(message: { type?: string }) {
  if (message?.type === 'openXtabOverlay' && !props.blocked) localSearchOpen.value = !localSearchOpen.value
  return false
}
onMounted(() => {
  document.addEventListener('keydown', onDesktopKey)
  document.addEventListener('mousedown', onDesktopPointer)
  globalThis.chrome?.runtime?.onMessage?.addListener(onOverlayMessage)
  // 原版滚轮只作用于桌面主区，文件夹和设置弹层保留自身滚动。
  if (mainElement.value)
    desktopScroll = installDesktopGridScroll({
      main: mainElement.value,
      active: () => activeGroup.value,
      groups: () => groups.value,
      config: () => ({
        layout: { view: viewMode.value },
        sidebar: { mouseGroup: (local.value.baseConfig.sidebar as Record<string, Json>)?.mouseGroup },
        icon: { iconSize: (local.value.baseConfig.icon as Record<string, Json>)?.iconSize },
      }),
      blocked: () => !!props.blocked,
      switchGroup,
    })
})
watch([activeGroup, viewMode], () => desktopScroll?.reset(), { flush: 'post' })
onBeforeUnmount(() => {
  desktopScroll?.dispose()
  document.removeEventListener('keydown', onDesktopKey)
  document.removeEventListener('mousedown', onDesktopPointer)
  globalThis.chrome?.runtime?.onMessage?.removeListener(onOverlayMessage)
})

// ---------- 原版指针拖拽 ----------
/** 卸载来源网格前取消指针会话，防止 Escape 留下克隆、自动滚动及全局拖动态。 */
function cancelDrag() {
  cancelGridDrag()
  pixelDrag?.cancel()
  finishEntryResize(false)
  navDragging = false
  clearTimeout(folderCloseTimer)
  folderCloseTimer = undefined
  pendingFolder = undefined
  dragId.value = ''
  folderHidden.value = false
}
const layoutMode = computed(() => ((local.value.baseConfig.icon as Record<string, Json>)?.autoSort === false ? 'sparse' : 'dense'))
// 切页、切视图或切换布局后目标条目已不在原位，退出尺寸编辑避免悬空拖拽框。
watch([activeGroup, viewMode, layoutMode], () => (resizingId.value = ''))
/** 两种模式共用全屏画布度量，区别仅为网格吸附或逐像素移动。 */
const layoutMetrics = computed(() => freeGridMetrics(local.value, viewportWidth.value))
// 固定层和滚动占位共用一次排布结果，避免每个图标重复计算全页碰撞。
const placementCache = computed(
  () =>
    new Map(
      groups.value.map((group) => [group.id, canvasPlacements(local.value, group.id, gridFor(group.id), metrics.value, canvasTop.value)]),
    ),
)
/** 自由布局按当前列数恢复原版位置串；自动排序交给 CSS dense 网格。 */
function placements(groupId: string) {
  return placementCache.value.get(groupId) || []
}
function itemGridArea(entry: DesktopEntry, groupId: string) {
  // 固定层使用原条目身份，其他页面按关联标识寻找对应占位。
  const cell = placements(groupId).find(
    (item) => item.entry.id === entry.id || (!!entry.pinnedId && item.entry.pinnedId === entry.pinnedId),
  )
  if (cell) return `${cell.y} / ${cell.x} / span ${cell.h} / span ${cell.w}`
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
    commit((desktop) => {
      // 首次拖动前保存整页初始坐标，碰撞后的其他条目不会跳回旧坐标系。
      setCanvasMode(desktop, layoutMode.value === 'dense', layoutMetrics.value, placementCache.value)
      applyDrag(desktop, result, activeGroup.value, gridFor(activeGroup.value).columns, openFolder.value?.id)
      for (const cell of result.movedItems || []) {
        const found = findEntry(desktop, cell.id)
        if (found && !found.folderId && !found.node.pinnedId) found.node.gridPosition = found.node.pos
      }
      // 自由布局保留文件夹拖出能力：接收区负责跨容器转移，最终落点保存为像素。
      if (layoutMode.value === 'sparse' && result.fromDraggableId === 'folder' && result.toDraggableId !== 'folder' && lastDragPoint) {
        const found = findEntry(desktop, result.dragId)
        const root = document.querySelector<HTMLElement>(`.app-grid[data-dragroot="${CSS.escape(activeGroup.value)}"]`)
        if (found && !found.folderId && root) {
          const grid = gridFor(activeGroup.value),
            span = entrySpan(readEntry(found.node)!),
            rect = root.getBoundingClientRect()
          const size = {
            width: span.cols * grid.cell + (span.cols - 1) * grid.gap,
            height: span.rows * grid.cell + (span.rows - 1) * grid.rowGap,
          }
          moveCanvasEntry(
            desktop,
            result.dragId,
            { x: lastDragPoint.x - rect.left - size.width / 2, y: lastDragPoint.y - rect.top - size.height / 2 },
            { width: grid.width, height: Math.max(root.clientHeight, groupHeight.value) },
            size,
          )
        }
      }
    })
    dragId.value = ''
    if (folderHidden.value) {
      openFolder.value = undefined
      folderHidden.value = false
    }
  })
}
let lastDragPoint: { x: number; y: number } | undefined
/**
 * 自由布局下落点落在格子间隙时引擎不会产生新位置；
 * 按指针最近的格子补一次落位，保证整页任意位置都能放下。
 */
function sparseGapDrop(result: DragResult, root: HTMLElement, folder: boolean) {
  if (folder || layoutMode.value !== 'dense' || result.movedItems?.length) return
  if (result.willFolder || result.folderData || result.gridPlaced) return
  if (result.toDraggableId !== result.fromDraggableId || !lastDragPoint) return
  const found = findEntry(local.value, result.dragId)
  if (!found || found.folderId) return
  const rect = root.getBoundingClientRect(),
    point = lastDragPoint
  if (point.x < rect.left || point.x > rect.right || point.y < rect.top || point.y > rect.bottom) return
  const grid = gridFor(activeGroup.value),
    style = getComputedStyle(root),
    x = point.x - rect.left - (parseFloat(style.paddingLeft) || 0),
    y = point.y - rect.top - (parseFloat(style.paddingTop) || 0),
    span = entrySpan(readEntry(found.node)!),
    w = Math.min(span.cols, grid.columns),
    // 以格子中心为基准取最近的一格，间隙两侧都能命中。
    column = Math.max(1, Math.min(Math.round((x - grid.cell / 2) / (grid.cell + grid.gap)) + 1, grid.columns - w + 1)),
    row = Math.max(1, Math.round((y - grid.cell / 2) / (grid.cell + grid.rowGap)) + 1)
  // 间隙落点补偿也必须避开固定占位，不能绕过引擎的固定项保护。
  if (
    placements(activeGroup.value).some(
      (cell) => cell.entry.pinnedId && column < cell.x + cell.w && column + w > cell.x && row < cell.y + cell.h && row + span.rows > cell.y,
    )
  )
    return
  result.movedItems = [{ id: result.dragId, x: column, y: row, w, h: span.rows }]
}
/** 原版引擎负责排序、悬停合并、自动滚动与自由布局碰撞。 */
function bindGrids() {
  const roots = [...(desktopRoot.value?.querySelectorAll<HTMLElement>('.app-grid[data-dragroot]') || [])]
  for (const [root, instance] of dragInstances)
    if (!roots.includes(root)) {
      instance.destroy()
      dragInstances.delete(root)
      dragDropRoots.delete(root)
      pixelDropRoots.delete(root)
    }
  for (const root of roots) {
    const folder = root === folderGrid.value
    const pixelTarget = !folder && layoutMode.value === 'sparse'
    const id = folder ? 'folder' : root.dataset.dragroot!
    const scroll = root.parentElement!
    // 自由布局把落点范围扩到整个主区，指针落在时钟、搜索或头部时也能放下；文件夹仍用自身滚动区。
    // 每页使用自己的全屏滚动区；共用 main 会让最后一页覆盖前面页面的落点事件。
    const dropRoot = scroll
    const existing = dragInstances.get(root)
    if (existing) {
      if (dragDropRoots.get(root) !== dropRoot || pixelDropRoots.has(root) !== pixelTarget) {
        existing.destroy()
        dragInstances.delete(root)
        dragDropRoots.delete(root)
      } else {
        existing.setLayout(folder ? 'dense' : 'sparse')
        continue
      }
    }
    const instance = new GridDraggable({
      id,
      root,
      scrollContainer: scroll,
      dropRoot,
      // 像素模式桌面仅接收文件夹拖出，不启动网格源拖动。
      selector: pixelTarget ? '.app-pixel-drop-source' : '.app-item',
      layout: folder ? 'dense' : 'sparse',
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
        event.setData({ w: Math.min(span.cols, gridFor(activeGroup.value).columns), h: span.rows })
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
        lastDragPoint = undefined
        pendingFolder = undefined
        menu.value = undefined
      })
      .on('gridstate', (event) => {
        const grid = gridFor(activeGroup.value)
        const store = new GridStore(grid.columns)
        for (const cell of placements(activeGroup.value))
          store.add({ id: cell.entry.id, x: cell.x, y: cell.y, w: cell.w, h: cell.h, fixed: !!cell.entry.pinnedId })
        // 自由布局网格铺满整页，行数至少覆盖当前滚动位置的可视区域，保证页面底部也能落位。
        const visibleRows = Math.ceil((scroll.scrollTop + scroll.clientHeight + grid.rowGap) / (grid.cell + grid.rowGap)) + 2
        event.setData({
          columns: grid.columns,
          rows: folder ? store.getArea().y + 2 : Math.max(store.getArea().y + 2, visibleRows),
          cellWidth: grid.cell,
          cellHeight: grid.cell,
          gapX: grid.gap,
          gapY: grid.rowGap,
          store,
        })
      })
      .on('dragend', (event) => {
        // 像素布局拖出文件夹可直接释放，不依赖悬停一秒后弹层消失。
        if (folder && layoutMode.value === 'sparse' && lastDragPoint) {
          const panel = folderGrid.value?.closest('.icon-folder-dialog')?.getBoundingClientRect()
          if (
            panel &&
            (lastDragPoint.x < panel.left || lastDragPoint.x > panel.right || lastDragPoint.y < panel.top || lastDragPoint.y > panel.bottom)
          ) {
            event.toDraggableId = activeGroup.value
            event.toIndex = groupEntries(local.value, activeGroup.value).length
            event.willFolder = false
            event.folderData = undefined
            event.movedItems = []
            folderHidden.value = true
          }
        }
        sparseGapDrop(event, root, folder)
        finishDrag(event)
      })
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
        lastDragPoint = { x: event.clientX, y: event.clientY }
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
    dragDropRoots.set(root, dropRoot)
    if (pixelTarget) pixelDropRoots.add(root)
    else pixelDropRoots.delete(root)
  }
}
let folderCloseTimer: ReturnType<typeof setTimeout> | undefined
watch([() => groups.value.map((group) => group.id).join('|'), openFolder, layoutMode, viewMode], () => nextTick(bindGrids), {
  flush: 'post',
})
onMounted(bindGrids)
let pixelDrag: ReturnType<typeof installPixelDrag> | undefined
onMounted(() => {
  measure()
  if (!mainElement.value) return
  pixelDrag = installPixelDrag({
    root: mainElement.value,
    enabled: () => layoutMode.value === 'sparse' && viewMode.value === 'widget' && !props.blocked,
    active: () => activeGroup.value,
    start: (id) => {
      const entry = groupEntries(local.value, activeGroup.value).find((entry) => entry.id === id)
      const scroll = document.getElementById('app-grid_' + activeGroup.value)
      if (!entry || entry.pinnedId || !scroll) return
      const grid = gridFor(activeGroup.value),
        span = entrySpan(entry)
      return {
        point: itemCanvasPoint(entry, activeGroup.value),
        canvas: { width: grid.width, height: Math.max(scroll.clientHeight, scroll.scrollHeight) },
        size: {
          width: Math.min(span.cols, grid.columns) * grid.cell + (Math.min(span.cols, grid.columns) - 1) * grid.gap,
          height: span.rows * grid.cell + (span.rows - 1) * grid.rowGap,
        },
      }
    },
    save: (id, point, canvas, size) => commit((desktop) => moveCanvasEntry(desktop, id, point, canvas, size)),
    state: (id, moved) => {
      dragId.value = id
      if (id) menu.value = undefined
      if (moved) suppressOpenUntil = Date.now() + 350
    },
  })
})
watch([activeGroup, layoutMode, viewMode, () => props.blocked], () => pixelDrag?.cancel())
watch([() => local.value.baseConfig.time, () => local.value.baseConfig.search], () => nextTick(measure))
onBeforeUnmount(() => {
  pixelDrag?.dispose()
  cancelDrag()
  navDraggable?.destroy()
  for (const instance of dragInstances.values()) instance.destroy()
  dragDropRoots.clear()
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
        const columns = gridFor(groupId).columns
        for (const cell of placeEntries(groupEntries(desktop, groupId), columns, layoutMode.value === 'sparse')) {
          const node = findEntry(desktop, cell.entry.id)?.node
          if (node) writePosition(node, columns, cell.x, cell.y)
        }
      }),
  })
})
onBeforeUnmount(() => disposeSelection?.())

// ---------- 右键菜单 ----------
/** 搜索框输入节点：右键菜单的剪切/复制/粘贴和光标恢复共用。 */
const searchInput = ref<HTMLInputElement>()
type MenuState =
  | { kind: 'entry'; x: number; y: number; entry: DesktopEntry }
  | { kind: 'group'; x: number; y: number; group: DesktopGroup }
  | { kind: 'engine'; x: number; y: number }
  | { kind: 'search'; x: number; y: number }
  | { kind: 'blank'; x: number; y: number; addId?: string }
const menu = ref<MenuState>()
/** 右键「修改尺寸」激活的条目；固定项用关联标识，保证各页面副本显示同一拖拽框。 */
const resizingId = ref('')
const resizeKey = (entry: DesktopEntry) => entry.pinnedId || entry.id
/**
 * 拖拽中的尺寸预览走响应式状态，不直接写 DOM 内联样式。
 * 桌面每秒重渲染会覆盖内联宽高，只有响应式值才能在重渲染之间保持预览。
 */
const resizePreview = ref<{
  key: string
  cols: number
  rows: number
  width: number
  height: number
  offsetX: number
  offsetY: number
}>()
/** 读取条目对应的预览尺寸，固定项按关联标识匹配各页副本。 */
function previewFor(entry: DesktopEntry) {
  const preview = resizePreview.value
  if (!preview) return undefined
  return preview.key === entry.id || preview.key === entry.pinnedId ? preview : undefined
}
/** 拖动中的格数提示文案，例如「4 × 2」。 */
function previewBadge(entry: DesktopEntry) {
  const preview = previewFor(entry)
  return preview ? `${preview.cols} × ${preview.rows}` : ''
}
const menuItems = computed<DesktopMenuItem[]>(() => {
  const state = menu.value
  if (!state) return []
  if (state.kind === 'engine') return engines.value.map((engine) => ({ key: 'engine:' + engine.key, label: engine.title }))
  // 搜索框右键只提供文本编辑与打开方式，不暴露桌面空白菜单。
  if (state.kind === 'search') {
    const input = searchInput.value
    const hasSelection = !!input && input.selectionStart !== input.selectionEnd
    const hasQuery = !!query.value.trim()
    return [
      { key: 'cut', label: '剪切', disabled: !hasSelection },
      { key: 'copy', label: '复制', disabled: !hasSelection },
      { key: 'paste', label: '粘贴' },
      { key: 'select-all', label: '全选', disabled: !query.value },
      { key: 'clear', label: '清除', disabled: !query.value },
      { key: 'search-new', label: '新窗口打开', icon: 'open', divider: true, disabled: !hasQuery },
      { key: 'search-current', label: '原窗口打开', icon: 'search', disabled: !hasQuery },
    ]
  }
  if (state.kind === 'entry') {
    if (state.entry.type === 'folder')
      return [
        { key: 'resize', label: '修改尺寸' },
        { key: 'remove', label: '删除' },
        { key: 'release', label: '释放' },
      ]
    return [
      { key: 'open', label: '在新标签页打开' },
      { key: 'resize', label: '修改尺寸' },
      { key: 'edit', label: '编辑图标' },
      ...(!findEntry(local.value, state.entry.id)?.folderId
        ? [{ key: 'toggle-pin', label: state.entry.pinnedId ? '取消固定' : '固定位置', icon: state.entry.pinnedId ? 'unpin' : 'pin' }]
        : []),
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

/** 当前可见网格的尺寸容量，图标属性与右下角拖拽共用同一测量口径。 */
function visibleCapacity() {
  const scroll = document.querySelector('.own-desktop .icon-grid-scroll') as HTMLElement | null
  const main = scroll?.querySelector('.app-grid') as HTMLElement | null
  const top = scroll?.getBoundingClientRect().top ?? 0
  const padding = main ? parseFloat(getComputedStyle(main).paddingTop) : 0
  const label = main?.querySelector('.app-item-title')?.getBoundingClientRect().height ?? 0
  const height = Math.min(scroll?.clientHeight ?? innerHeight, innerHeight - Math.max(0, top))
  return {
    cols: gridFor(activeGroup.value).columns,
    rows: Math.max(1, Math.floor((height - padding - label + metrics.value.rowGap) / (metrics.value.cell + metrics.value.rowGap))),
  }
}
/** 尺寸提交统一入口：按条目范围收紧并沿用网格碰撞规则，固定项失败时给出提示。 */
function applyEntrySize(id: string, size: string, shift?: ResizeShift, grid?: ResizeMetrics): boolean {
  const found = findEntry(local.value, id)
  if (!found) return false
  const range = entrySizeRange(found.node, visibleCapacity())
  const columns = gridFor(activeGroup.value).columns
  let resized = false
  commit((desktop) => {
    setCanvasMode(desktop, layoutMode.value === 'dense', layoutMetrics.value, placementCache.value)
    resized = resizeDesktopEntry(
      desktop,
      id,
      size,
      { cols: range.maxCols, rows: range.maxRows },
      columns,
      layoutMode.value === 'dense' ? 'sparse' : 'dense',
    )
    if (resized && shift) shiftResizeAnchor(desktop, id, columns, grid || resizeMetrics(!!found.folderId), shift)
  })
  if (!resized && found.node.pinnedId) showDesktopMessage('此尺寸超出固定位置可用空间，请先取消固定', 'warning')
  return resized
}

/** 四边拖拽会话：只预览宽高与位移，松开时一次性提交，避免每格都保存快照。 */
interface EntryResizeSession {
  id: string
  key: string
  edge: ResizeEdge
  pointer: number
  startX: number
  startY: number
  metrics: ResizeMetrics
  range: { minCols: number; minRows: number; maxCols: number; maxRows: number }
  origin?: { x: number; y: number }
  span: { cols: number; rows: number }
  last: { cols: number; rows: number; shift: ResizeShift }
  moved: boolean
}
let entryResize: EntryResizeSession | undefined

/** 文件夹内的子项按弹层自身间距换算，桌面条目跟随当前网格。 */
function resizeMetrics(folder: boolean): ResizeMetrics {
  const grid = gridFor(activeGroup.value)
  const source = folder ? metrics.value : grid
  return { cell: source.cell, gap: source.gap, rowGap: source.rowGap, columns: grid.columns }
}
/** 右键菜单激活后按下某条边，开始按格吸附的尺寸会话。 */
function startEdgeResize(event: PointerEvent, entry: DesktopEntry, edge: ResizeEdge) {
  if (props.blocked || entryResize || dragId.value || event.button !== 0 || event.isPrimary === false) return
  if (resizeKey(entry) !== resizingId.value) return
  const found = findEntry(local.value, entry.id)
  if (!found) return
  const metrics = resizeMetrics(!!found.folderId)
  const range = entrySizeRange(found.node, visibleCapacity())
  const span = entrySpan(entry)
  const start = {
    cols: Math.max(range.minCols, Math.min(span.cols, range.maxCols, metrics.columns)),
    rows: Math.max(range.minRows, Math.min(span.rows, range.maxRows)),
  }
  const cell = placements(activeGroup.value).find(
    (item) => item.entry.id === entry.id || (!!entry.pinnedId && item.entry.pinnedId === entry.pinnedId),
  )
  entryResize = {
    id: entry.id,
    key: resizeKey(entry),
    edge,
    pointer: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    metrics,
    range,
    origin: cell ? { x: cell.x, y: cell.y } : undefined,
    span: start,
    last: { ...start, shift: { cols: 0, rows: 0 } },
    moved: false,
  }
  // 先给出起始尺寸，拖拽框立即出现当前格数提示。
  resizePreview.value = {
    key: entryResize.key,
    cols: start.cols,
    rows: start.rows,
    width: start.cols * metrics.cell + (start.cols - 1) * metrics.gap,
    height: start.rows * metrics.cell + (start.rows - 1) * metrics.rowGap,
    offsetX: 0,
    offsetY: 0,
  }
  document.addEventListener('pointermove', moveEntryResize, { capture: true, passive: false })
  document.addEventListener('pointerup', upEntryResize, true)
  document.addEventListener('pointercancel', cancelEntryResize, true)
  window.addEventListener('blur', cancelEntryResize)
}
/**
 * 按格吸附并预览宽高；左/上边用位移保持对边视觉固定。
 * 只有格数变化才写响应式预览，指针在同一格内移动不触发重渲染。
 */
function previewEntryResize(sessionState: EntryResizeSession, clientX: number, clientY: number) {
  const dx = clientX - sessionState.startX
  const dy = clientY - sessionState.startY
  if (!sessionState.moved && Math.hypot(dx, dy) < 3) return
  sessionState.moved = true
  const horizontal = sessionState.edge === 'left' || sessionState.edge === 'right'
  const next = edgeResizeSpan(
    sessionState.span,
    sessionState.edge,
    horizontal ? dx : dy,
    sessionState.metrics,
    sessionState.range,
    sessionState.origin,
  )
  const last = sessionState.last
  if (next.cols === last.cols && next.rows === last.rows && next.shift.cols === last.shift.cols && next.shift.rows === last.shift.rows)
    return
  sessionState.last = { cols: next.cols, rows: next.rows, shift: next.shift }
  resizePreview.value = {
    key: sessionState.key,
    cols: next.cols,
    rows: next.rows,
    width: next.width,
    height: next.height,
    offsetX: next.shift.cols * (sessionState.metrics.cell + sessionState.metrics.gap),
    offsetY: next.shift.rows * (sessionState.metrics.cell + sessionState.metrics.rowGap),
  }
}
function moveEntryResize(event: PointerEvent) {
  const sessionState = entryResize
  if (!sessionState || event.pointerId !== sessionState.pointer) return
  event.preventDefault()
  previewEntryResize(sessionState, event.clientX, event.clientY)
}
function upEntryResize(event: PointerEvent) {
  if (entryResize?.pointer === event.pointerId) finishEntryResize(true)
}
function cancelEntryResize() {
  finishEntryResize(false)
}
/** 结束会话时清理帧任务与预览；有实际拖动才把跨度与起点位移写回快照。 */
function finishEntryResize(save: boolean) {
  const sessionState = entryResize
  if (!sessionState) return
  entryResize = undefined
  document.removeEventListener('pointermove', moveEntryResize, true)
  document.removeEventListener('pointerup', upEntryResize, true)
  document.removeEventListener('pointercancel', cancelEntryResize, true)
  window.removeEventListener('blur', cancelEntryResize)
  // 先提交再清空预览：同一轮渲染直接显示最终尺寸，不会闪回旧值。
  if (save && sessionState.moved) {
    suppressOpenUntil = Date.now() + 350
    applyEntrySize(sessionState.id, `${sessionState.last.rows}x${sessionState.last.cols}`, sessionState.last.shift, sessionState.metrics)
  }
  resizePreview.value = undefined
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
/** 搜索框右键：改用文本编辑与打开方式菜单，不再冒泡到桌面空白菜单。 */
function openSearchMenu(event: MouseEvent) {
  event.preventDefault()
  event.stopPropagation()
  menu.value = { kind: 'search', x: event.clientX, y: event.clientY }
}
/** 读取搜索框当前选区，供剪切与复制使用。 */
function searchSelection() {
  const input = searchInput.value
  const start = input?.selectionStart ?? 0
  const end = input?.selectionEnd ?? start
  return { input, start, end, text: input ? input.value.slice(start, end) : '' }
}
/** 写剪贴板：优先 Clipboard API，被拒绝时退回隐藏文本框选中复制。 */
async function writeClipboard(text: string) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    /* 回退到选中复制。 */
  }
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.cssText = 'position:fixed;left:-9999px;top:0'
  document.body.append(area)
  area.select()
  const ok = document.execCommand('copy')
  area.remove()
  return ok
}
/** 替换搜索框选区并同步历史面板，最后把光标放回输入框。 */
function replaceSearchRange(start: number, end: number, text: string) {
  const input = searchInput.value
  if (!input) return
  query.value = input.value.slice(0, start) + text + input.value.slice(end)
  inputSearch()
  void nextTick(() => {
    input.focus()
    input.setSelectionRange(start + text.length, start + text.length)
  })
}
/** 剪切：复制成功后再删除选区，避免剪贴板失败时丢内容。 */
async function cutSearchSelection() {
  const { start, end, text } = searchSelection()
  if (!text) return
  if (!(await writeClipboard(text))) {
    showDesktopMessage('剪切失败，请使用 Ctrl+X', 'warning')
    return
  }
  replaceSearchRange(start, end, '')
}
/** 复制：成功后恢复输入框焦点和原选区。 */
async function copySearchSelection() {
  const { input, start, end, text } = searchSelection()
  if (!input || !text) return
  if (!(await writeClipboard(text))) {
    showDesktopMessage('复制失败，请使用 Ctrl+C', 'warning')
    return
  }
  input.focus()
  input.setSelectionRange(start, end)
}
/** 粘贴：读取剪贴板文本并替换选区；浏览器拒绝读取时给出明确提示。 */
async function pasteSearchClipboard() {
  const input = searchInput.value
  if (!input) return
  const start = input.selectionStart ?? 0
  const end = input.selectionEnd ?? start
  let text: string | null = null
  try {
    text = (await navigator.clipboard?.readText?.()) ?? null
  } catch {
    text = null
  }
  if (text === null) {
    showDesktopMessage('无法读取剪贴板，请使用 Ctrl+V 粘贴', 'warning')
    return
  }
  replaceSearchRange(start, end, text)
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
const engineReady = ref(false)
function openEngineMenu() {
  engineReady.value = true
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
function bindEngineSorting() {
  if (sortingLists.length) return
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
}
onMounted(bindEngineSorting)
watch(engineReady, () => nextTick(bindEngineSorting), { flush: 'post' })
/** 视图切回组件模式后侧栏重新挂载，必须重建它的指针排序绑定。 */
function bindNav() {
  navDraggable?.destroy()
  navDraggable = undefined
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
}
onMounted(bindNav)
watch(viewMode, () => nextTick(bindNav), { flush: 'post' })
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

/** 图标编辑：名称可留空，图标可改网址与背景色；文件夹只改名称。 */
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
/** 图标表单复用原版输入与图片逻辑，保存由本地快照统一管理；尺寸沿用桌面网格的碰撞规则。 */
function saveIcon({ id, groupId, fields }: { id?: string; groupId: string; fields: Record<string, Json> }) {
  let sizeRejected = false
  commit((desktop) => {
    if (id) {
      const found = findEntry(desktop, id)
      if (!found) return
      const { size, ...rest } = fields
      Object.assign(found.node, rest)
      if (typeof size !== 'string') return
      const range = entrySizeRange(found.node, visibleCapacity())
      sizeRejected = !resizeDesktopEntry(
        desktop,
        id,
        size,
        { cols: range.maxCols, rows: range.maxRows },
        gridFor(activeGroup.value).columns,
        layoutMode.value === 'dense' ? 'sparse' : 'dense',
      )
    } else {
      addEntry(desktop, groupId, { ...createEntry(), ...fields })
      setActiveGroup(desktop, groupId)
      activeGroup.value = groupId
    }
  })
  if (sizeRejected && iconDialog.value?.pinnedId) showDesktopMessage('此尺寸超出固定位置可用空间，请先取消固定', 'warning')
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
  // 搜索框菜单只处理文本编辑和打开方式，动作结束后不落入桌面分支。
  if (state.kind === 'search') {
    menu.value = undefined
    if (key === 'cut') void cutSearchSelection()
    else if (key === 'copy') void copySearchSelection()
    else if (key === 'paste') void pasteSearchClipboard()
    else if (key === 'select-all') {
      searchInput.value?.focus()
      searchInput.value?.select()
    } else if (key === 'clear') {
      clearSearch()
      void nextTick(() => searchInput.value?.focus())
    } else if (key === 'search-new') submitSearch(query.value, 'new')
    else if (key === 'search-current') submitSearch(query.value, 'current')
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
    cancelDrag()
    commit((desktop) => setCanvasMode(desktop, layoutMode.value === 'sparse', layoutMetrics.value, placementCache.value))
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
  // 修改尺寸只激活四边拖拽框，不立刻改数据；点击空白或 Esc 退出。
  if (key === 'resize' && state.kind === 'entry') {
    menu.value = undefined
    cancelDrag()
    resizingId.value = resizeKey(state.entry)
    return
  }
  if (key === 'edit' && state.kind === 'entry') return editEntry(state.entry)
  if (key === 'toggle-pin' && state.kind === 'entry') {
    menu.value = undefined
    const cell = placements(activeGroup.value).find(
      (item) => item.entry.id === state.entry.id || (!!state.entry.pinnedId && item.entry.pinnedId === state.entry.pinnedId),
    )
    if (!cell) return
    const scroll = document.getElementById('app-grid_' + activeGroup.value)
    const point = itemCanvasPoint(state.entry, activeGroup.value)
    let changed = false
    commit((desktop) => {
      setCanvasMode(desktop, layoutMode.value === 'dense', layoutMetrics.value, placementCache.value)
      changed = state.entry.pinnedId
        ? unpinEntry(desktop, state.entry.id)
        : pinEntry(
            desktop,
            state.entry.id,
            gridFor(activeGroup.value).columns,
            cell.x,
            cell.y,
            {
              x: scroll?.scrollLeft || 0,
              y: scroll?.scrollTop || 0,
            },
            { x: point.x - (scroll?.scrollLeft || 0), y: point.y - (scroll?.scrollTop || 0) },
          )
    })
    if (!changed) showDesktopMessage('无法固定：请检查其他页面是否已达到 200 项上限', 'warning')
    return
  }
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
// 沙箱中的组件主题跟随桌面手动设置，而不是只依赖系统主题。
provide(
  'xtab-widget-theme',
  computed(() => theme.value.mode),
)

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
  '--img-bg': wallpaperColors.value.bg,
  '--img-text': wallpaperColors.value.text,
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
/** 表单未提交或正在拖动时通知宿主，云端刷新不能卸载当前编辑界面。 */
function reportEditing() {
  emit(
    'editing',
    !!(
      dialog.value ||
      iconDialog.value !== undefined ||
      groupEditor.value !== undefined ||
      openFolder.value ||
      dragId.value ||
      searchEditor.value ||
      settingsOpen.value ||
      wallpaperOpen.value ||
      componentsOpen.value
    ),
  )
}
watch([dialog, iconDialog, groupEditor, openFolder, dragId, searchEditor, settingsOpen, wallpaperOpen, componentsOpen], reportEditing, {
  immediate: true,
  flush: 'sync',
})
</script>
<template>
  <DesktopWallpaper
    v-if="wallpaper"
    :key="namespace"
    :owner="namespace || 'guest'"
    :source="wallpaper"
    :type="Number((local.baseConfig.wallpaper as Record<string, Json>)?.type ?? 1)"
    :thumb="assetPath(String((local.baseConfig.wallpaper as Record<string, Json>)?.thumb || ''))"
    :blur="appearance.blur"
    :mask="mask"
    @colors="applyWallpaperColors"
    @applied="wallpaperRecovery.applied"
    @failure="wallpaperFailed"
    @switch-start="wallpaperSwitchStarted"
    @switch-end="wallpaperSwitchEnded"
  />
  <WallpaperRotation :desktop="local" :namespace="namespace || 'fidelity-fixture'" @change="acceptSnapshot" />
  <div
    v-if="viewMode === 'widget'"
    id="app-sidebar"
    :inert="blocked || undefined"
    class="app-sidebar fixed top-0 bottom-0"
    :class="['is-' + appearance.placement, { 'is-autoHide': appearance.autoHide, active: sidebarActive }]"
    @mouseenter="enterSidebar"
    @mouseleave="leaveSidebar"
    data-xtab-sidebar
    :style="{ width: metrics.sidebar + 'px' }"
  >
    <div class="app-sidebar-body text-center text-xs flex flex-col justify-center size-full" data-xtab-sidebar>
      <div class="app-sidebar-avatar" data-xtab-sidebar @click="openSettings('account')">
        <span data-xtab-sidebar
          ><span class="el-avatar el-avatar--circle" data-xtab-sidebar :style="{ '--el-avatar-size': '30px' }"
            ><img :src="avatarUrl" alt="" /></span
          ><p class="d-elip opacity-60" data-xtab-sidebar>{{ avatarLabel }}</p></span
        >
      </div>
      <div class="app-sidebar-group d-scrollbar-hide" data-xtab-sidebar>
        <ul class="app-sidebar-ul" data-xtab-sidebar>
          <li
            v-for="group in groups"
            :key="group.id"
            class="app-group-item select-none"
            :class="{ active: group.id === activeGroup }"
            :data-dragid="group.id"
            data-xtab-sidebar
            @click="switchGroup(group.id)"
            @contextmenu="openGroupMenu($event, group)"
            @pointerenter="dragId && switchGroup(group.id)"
          >
            <div class="opacity-60" :title="group.name" :id="group.id" data-xtab-sidebar>
              <i class="d-icon f22" data-xtab-sidebar data-xtab-glyph>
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
              <p class="d-elip app-group-item-title select-none" data-xtab-sidebar>{{ group.name }}</p>
            </div>
          </li>
        </ul>
        <li ref="groupAdd" class="app-group-item select-none" data-xtab-sidebar id="appGroupAdd" @click="createGroup">
          <i class="d-icon f20 opacity-60" data-xtab-sidebar data-xtab-glyph>
            <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
              <path d="M12 5v14" />
              <path d="M5 12h14" />
            </svg>
          </i>
        </li>
      </div>
      <div class="app-sidebar-setting d-flex-center opacity-60" data-xtab-sidebar @click="openSettings()">
        <p data-xtab-sidebar>
          <i class="f22 d-icon" data-xtab-sidebar data-xtab-glyph>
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
    ref="mainElement"
    :inert="blocked || undefined"
    class="app-main relative h-full flex flex-col"
    :class="{
      'is-canvas-layout': viewMode === 'widget',
      'is-pixel-layout': viewMode === 'widget' && layoutMode === 'sparse',
      'is-sidebar-right': appearance.placement === 'right',
    }"
    data-xtab-main
    @contextmenu="openBlankMenu"
    @pointerdown="startLongPress"
  >
    <div
      class="app-header relative"
      data-xtab-header
      data-xtab-main
      :style="{ height: viewMode === 'simple' ? '18vh' : undefined, marginTop: appearance.searchVisible || clock.show ? '0vh' : '10vh' }"
    />
    <div v-show="clock.show" class="app-date-box ac xtab-date" data-xtab-clock data-xtab-main style="font-family: auto">
      <div class="app-time" :class="{ 'fontFamily-align': clockFontAlign }" data-xtab-clock @click="toggleLayoutView">
        <time class="hh" data-xtab-clock>{{ parts.hour }}</time><span class="colon" data-xtab-clock>:</span
        ><time class="mm" data-xtab-clock>{{ parts.minute }}</time
        ><span class="colon" data-xtab-clock style="display: var(--time-sec)">:</span
        ><span class="sec" data-xtab-clock>{{ parts.second }}</span>
      </div>
      <div class="app-date" data-xtab-clock @click="toggleLayoutView">
        <span class="time-month" data-xtab-clock>{{ dateLine.monthDay }}</span><span class="time-week" data-xtab-clock>{{
          dateLine.week
        }}</span
        ><span class="time-lunar" data-xtab-clock>{{ dateLine.lunar }}</span>
      </div>
    </div>
    <div
      v-show="appearance.searchVisible"
      id="app-search-wrap"
      class="w-full"
      data-xtab-search
      data-xtab-main
      @contextmenu="openSearchMenu"
    >
      <div class="app-search-box relative" data-xtab-search>
        <form class="se-form relative overflow-hidden flex items-center" :class="{ active: !!query }" data-xtab-search @submit.prevent>
          <div id="searchEngineBtn" class="se-engine-btn" data-xtab-search @click="openEngineMenu">
            <img
              class="se-icon"
              data-xtab-search
              :src="browserSearch ? '/media/offline/cd26d57de65ec6a7.svg' : engineIcon(activeEngine)"
              alt=""
              :style="{ width: '20px', height: '20px' }"
            />
            <i
              class="d-icon select-icon-arrow f12 absolute top-1/2 mt-[-5px] right-0.5"
              data-xtab-search
              :style="{ color: 'rgba(var(--alpha-color), 0.2)' }"
            >
              <svg
                class="tabler-icon tabler-icon-caret-down-filled"
                data-xtab-search
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                width="24"
                height="24"
                fill="currentColor"
                stroke="none"
              >
                <path :d="CARET_PATH" />
              </svg>
            </i>
          </div>
          <input
            id="searchInput"
            ref="searchInput"
            autofocus
            v-model.trim="query"
            type="text"
            class="se-input w-full h-full f14 bg-transparent leading-5"
            data-xtab-search
            autocomplete="off"
            maxlength="220"
            placeholder="输入搜索内容"
            @input="inputSearch"
            @click="openSearchHistory"
            @compositionstart="searchComposing = true"
            @compositionend="searchHistory.compositionEnd"
            @keydown="searchKeydown"
          />
          <div class="se-clear flex cursor-pointer" :class="{ active: !!query }" data-xtab-search @click="clearSearch">
            <i class="d-icon select-icon f20" data-xtab-search>
              <svg
                class="tabler-icon tabler-icon-x"
                data-xtab-search
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                width="24"
                height="24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path v-for="(path, index) in CLEAR_PATHS" :key="index" :d="path" />
              </svg>
            </i>
          </div>
          <button type="button" class="se-submit" data-xtab-search @click="submitSearch()">
            <i class="d-icon select-icon f20" data-xtab-search>
              <svg
                class="tabler-icon tabler-icon-search"
                data-xtab-search
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                width="24"
                height="24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path v-for="(path, index) in SEARCH_PATHS" :key="index" :d="path" />
              </svg>
            </i>
          </button>
        </form>
        <div class="se-dropdown absolute left-0 w-full z-10" data-xtab-search>
          <ul
            v-if="engineReady"
            class="se-engines h-0 overflow-hidden w-full z-0 origin-top flex"
            :class="{ 'is-active': engineOpen }"
            data-xtab-engines
            data-xtab-search
          >
            <div class="contents" animation="200" data-xtab-engines>
              <li
                v-for="engine in engines"
                :key="engine.key"
                class="se-engine"
                :title="engine.title"
                data-xtab-engines
                @click="selectEngine(engine.key)"
              >
                <i class="f12 d-icon se-engine-del" title="删除" data-xtab-engines @click.stop="removeEngine(engine.key)">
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
                <span class="se-engine-icon" :class="{ 'is-active': engine.key === activeEngine }" data-xtab-engines
                  ><img v-if="engineOpen" class="se-icon" :src="engineIcon(engine.key)" loading="lazy" data-xtab-engines
                /></span>
                <p class="d-elip se-engine-title" data-xtab-engines>{{ engine.key === '360' ? '综合搜索' : engine.title }}</p>
              </li>
            </div>
            <li class="se-engine h-[70px]" title="添加" data-xtab-engines @click="addEngine">
              <span class="se-engine-icon" style="color: var(--primary-color)" data-xtab-engines
                ><i class="f18 d-icon" data-xtab-engines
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
              <p class="d-elip se-engine-title" data-xtab-engines>添加</p>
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
    <div id="app-icon-grid-wrap" class="app-icon-grid-wrap flex-1" data-xtab-grid data-xtab-main style="flex: 1 1 0%">
      <!-- 固定层在分页 transform 与滚动容器之外，与搜索框一样保持屏幕位置。 -->
      <div v-if="viewMode === 'widget'" class="app-icon-grid app-pinned-layer" data-xtab-grid>
        <div class="app-grid" :style="{ ...gridStyle(activeGroup), pointerEvents: 'none' }">
          <DesktopItem
            v-for="entry in pinnedEntries(local)"
            :key="entry.pinnedId"
            :entry="entry"
            :cell="gridFor(activeGroup).cell"
            :gap="gridFor(activeGroup).gap"
            :radius="gridFor(activeGroup).radius"
            :name-size="iconConfig.nameSize"
            :name-color="iconConfig.nameColor"
            :style="pinnedItemStyle(entry)"
            :resizing="resizingId === resizeKey(entry)"
            :dragging="!!previewFor(entry)"
            :badge="previewBadge(entry)"
            @open="openEntry"
            @menu="openEntryMenu"
            @resize-edge="startEdgeResize"
          />
        </div>
      </div>
      <div v-if="viewMode === 'widget'" class="app-icon-grid h-full overflow-hidden" data-xtab-grid>
        <ul ref="groupWrap" class="app-icon-wrap relative h-full" data-xtab-grid>
          <li
            v-for="(group, groupIndex) in groups"
            :key="group.id"
            class="app-icon-item"
            data-xtab-grid
            :name="group.id"
            :style="{
              transform: `translateY(${(groupIndex - groups.findIndex((item) => item.id === activeGroup)) * groupHeight}px) scale(1)`,
            }"
          >
            <div
              class="w-full h-full d-scrollbar-hide overflow-hidden overflow-y-auto icon-grid-scroll"
              :id="'app-grid_' + group.id"
              scene="icon"
              :class="{ 'xtab-no-wrap': noWrap }"
              :style="gridStyle(group.id)"
            >
              <main
                class="app-grid"
                :data-layout="layoutMode === 'sparse' ? 'pixel' : 'sparse'"
                :data-dragroot="group.id"
                :style="{
                  minHeight: Math.max(groupHeight, canvasHeight(placements(group.id), gridFor(group.id), layoutMode === 'sparse')) + 'px',
                }"
              >
                <template v-for="entry in group.id === activeGroup || dragId ? groupEntries(local, group.id) : []" :key="entry.id">
                  <!-- 占位保留拖动下标与页面布局；实际固定条目只在外部显示层渲染一次。 -->
                  <section
                    v-if="entry.pinnedId"
                    class="app-item app-pinned-placeholder"
                    :data-dragid="entry.id"
                    :data-pinned-id="entry.pinnedId"
                    data-draggable="false"
                    aria-hidden="true"
                    :style="mainItemStyle(entry, group.id)"
                  />
                  <DesktopItem
                    v-else
                    :entry="entry"
                    :cell="gridFor(group.id).cell"
                    :gap="gridFor(group.id).gap"
                    :radius="gridFor(group.id).radius"
                    :name-size="iconConfig.nameSize"
                    :name-color="iconConfig.nameColor"
                    :style="mainItemStyle(entry, group.id)"
                    :resizing="resizingId === resizeKey(entry)"
                    :dragging="!!previewFor(entry)"
                    :badge="previewBadge(entry)"
                    @open="openEntry"
                    @menu="openEntryMenu"
                    @resize-edge="startEdgeResize"
                  />
                </template>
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
            data-xtab-folder
            type="text"
            maxlength="16"
            :value="openFolder.name"
            style="color: #fff"
            @change="renameFolder"
            @keydown.enter="($event.target as HTMLInputElement).blur()"
          />
        </header>
        <div class="el-dialog__body">
          <div class="p-4 max-h-[60vh] overflow-auto d-scrollbar-hide" data-xtab-folder>
            <ul
              ref="folderGrid"
              class="app-grid p20 pb-[120px] justify-center"
              data-xtab-folder
              :data-dragroot="openFolder.id"
              :style="{ gridTemplateColumns: `repeat(auto-fill, ${metrics.cell}px)`, gridAutoRows: metrics.cell + 'px' }"
            >
              <DesktopItem
                tag="li"
                v-for="child in openFolder.children"
                :key="child.id"
                :entry="child"
                :style="folderItemStyle(child)"
                :resizing="resizingId === resizeKey(child)"
                :dragging="!!previewFor(child)"
                :badge="previewBadge(child)"
                :cell="metrics.cell"
                :gap="metrics.gap"
                :radius="metrics.radius"
                :name-size="iconConfig.nameSize"
                :name-color="iconConfig.nameColor"
                @open="openChild"
                @menu="openEntryMenu"
                @resize-edge="startEdgeResize"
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
    :anchor="groupAdd"
    :group="groupEditor || undefined"
    :placement="appearance.placement"
    @save="saveGroup"
    @close="groupEditor = undefined"
  />
  <DesktopSearchEngines v-if="searchEditor" :engines="engines" @change="saveEngines" @close="searchEditor = false" />
  <DesktopLocalSearch v-if="localSearchOpen" :desktop="local" @close="localSearchOpen = false" @open="openSearchEntry" />
  <DesktopGuide v-if="guideOpen" @close="guideOpen = false" />
  <DesktopLayoutTips v-if="layoutTipsOpen" :time="{ h: parts.hour, mm: parts.minute }" @close="layoutTipsOpen = false" />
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
    :grid="{ size: layoutMetrics.cell, x: layoutMetrics.gap, y: layoutMetrics.rowGap, column: layoutMetrics.columns }"
    :service="service"
    @change="acceptSnapshot"
    @close="closeComponents"
  />
</template>
