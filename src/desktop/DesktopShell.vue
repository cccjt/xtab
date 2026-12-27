<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, provide, reactive, ref, shallowRef, watch } from 'vue'
import type { Desktop, Json } from '../native-model'
import { groupGlyph } from './group-icons'
import DesktopItem from './DesktopItem.vue'
import DesktopMenu, { type DesktopMenuItem } from './DesktopMenu.vue'
import DesktopMessage from './DesktopMessage.vue'
import DesktopDialog, { type DialogField } from './DesktopDialog.vue'
import DesktopShareDialog from './DesktopShareDialog.vue'
import { detailUrl, shareablePluginId } from '../../native/script-share.js'
import { isWebAppEntry, webAppPageUrl } from '../webapp-entry'
import DesktopIconDialog from './DesktopIconDialog.vue'
import DesktopConfirm from './DesktopConfirm.vue'
import DesktopWallpaper from './DesktopWallpaper.vue'
import DesktopGroupEditor from './DesktopGroupEditor.vue'
import DesktopGuide from './DesktopGuide.vue'
import WallpaperSwitch from './wallpaper-switch.vue'
import WallpaperRotation from './wallpaper-rotation.vue'
import { createWallpaperRecovery } from './wallpaper-recovery'
import type { WallpaperColors, WallpaperFailure, WallpaperSwitchEnd } from './wallpaper-lifecycle'
import { THEME_VARIABLES } from './theme-variables'
import { useAiBridgeStore } from '../ai-ui'
import { scriptNetwork } from '../script-network'
import { renderWebsiteIcon } from '../website-icon-client'
import { folderDialogLayout, singleRowMetrics } from '../../native/icon-size.js'
import { cardMenuItems, invokeCardMenu } from '../../native/script-card-menu.js'
import { GridDraggable, gridDraggableState, cancelGridDrag, type DragResult } from './grid-draggable.js'
import { GridStore } from './grid-store.js'
import { applyDrag, applyGroupGridMove, canMergeDrag, pinGroupLayout, pinnedGridPosition, writePosition } from './drag-model'
import {
  edgeResizeSpan,
  entrySizeRange,
  resizeDesktopEntry,
  shiftResizeAnchor,
  type ResizeEdge,
  type ResizeMetrics,
  type ResizeShift,
} from './resize-model'
import { isOfficialWidgetTemplate } from './official-widgets'
import { applyPluginRuntime } from './plugin-runtime'
import { isSubmittedDraftCard, submittedDraftIds } from './draft-status'
import { isLayoutLocked, setLayoutLocked } from './layout-lock'
import { listScriptDrafts } from '../script-draft-store'
import { reconcileCardSnapshots, sweepCardSnapshots, invalidatePackageSnapshots } from '../../native/card-snapshot.js'
import { reconcileIconPreviews, sweepIconPreviews } from './icon-preview'
import { onPluginPackageChange } from '../../native/plugin-package-store.js'
import {
  appendGroupPlacement,
  applyAppendPlacement,
  canvasPlacements,
  canvasPoint,
  canvasViewport,
  setCanvasMode,
  moveCanvasEntry,
} from './canvas-layout'
import { installPixelDrag } from './pixel-drag'
import { installDesktopSelection } from './selection.js'
import { installDesktopGridScroll } from './grid-scroll'
import { adjacentGroupSlots, normalizeGroupSlots, type GroupSlideDirection } from './group-slots'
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
  aloneInRows as isAloneInRows,
  clockConfig,
  desktopGroups,
  entryCardHeight,
  entrySpan,
  flowEntries,
  freeGridMetrics,
  gridMetrics,
  groupEntries,
  MOBILE_BREAKPOINT,
  placeEntries,
  readEntry,
  assetPath,
  searchConfig,
  wallpaperMask,
  wallpaperSource,
  type DesktopEntry,
  type DesktopGroup,
} from './layout'
import { searchComponentConfig } from './component-config'
import './desktop.css'
import './shell.css'
// 常驻提示和弹窗也需要共享主题变量，不能等设置面板打开后才加载。
import './settings-element-theme.css'

// 首屏只加载可见桌面；编辑器、设置和资源选择器在用户打开时再读取本地模块。
const DesktopLocalSearch = defineAsyncComponent(() => import('./DesktopLocalSearch.vue'))
const DesktopSettings = defineAsyncComponent(() => import('./DesktopSettings.vue'))
const DesktopWallpaperPicker = defineAsyncComponent(() => import('./DesktopWallpaperPicker.vue'))
const DesktopAddDialog = defineAsyncComponent(() => import('./DesktopAddDialog.vue'))
const DesktopAiDialog = defineAsyncComponent(() => import('./DesktopAiDialog.vue'))

const props = defineProps<{
  desktop: Desktop
  profile?: { nickname?: string | null; avatar?: string | null } | null
  defaults?: Desktop
  blocked?: boolean
  service?: (name: string, params: Record<string, any>) => Promise<any>
  namespace?: string
}>()
const emit = defineEmits<{
  change: [snapshot: Desktop]
  accountMount: [target: HTMLElement | null]
  backup: []
  history: []
  editing: [value: boolean]
  localChange: []
}>()
// 已提交审核的草稿不算草稿：桌面卡片按草稿库送审标记隐藏草稿角标与边框，再次编辑保存后恢复。
const submittedDraftIdsState = ref<Set<string>>(new Set())
let submittedDraftsRequest = 0
async function refreshSubmittedDrafts() {
  const request = ++submittedDraftsRequest
  try {
    const drafts = await listScriptDrafts()
    if (request !== submittedDraftsRequest) return
    submittedDraftIdsState.value = submittedDraftIds(drafts)
  } catch {
    /* 读取失败保留现有标记，不能把已送审卡片误显示为草稿。 */
  }
}
function isSubmittedDraft(entry: DesktopEntry): boolean {
  return isSubmittedDraftCard(entry, submittedDraftIdsState.value)
}
function onDraftStoreChanged() {
  void refreshSubmittedDrafts()
}
function onLocalDraftChange() {
  void refreshSubmittedDrafts()
  emit('localChange')
}
onMounted(() => {
  window.addEventListener('xtab:local-draft-changed', onDraftStoreChanged)
  void refreshSubmittedDrafts()
})
onBeforeUnmount(() => window.removeEventListener('xtab:local-draft-changed', onDraftStoreChanged))
// 图标和壁纸共用账号分区，跨账号私有媒体不能复用本地对象地址。
provide(
  'xtab-media-owner',
  computed(() => props.namespace || 'guest'),
)
const settingsOpen = ref(false),
  settingsTab = ref('account'),
  wallpaperOpen = ref(false),
  componentsOpen = ref(false),
  aiDialogOpen = ref(false),
  componentEditing = shallowRef<Record<string, Json>>(),
  componentDetail = shallowRef<Record<string, Json>>(),
  guideOpen = ref(false),
  localSearchOpen = ref(false)
/** 宿主和桌面入口共用弹层状态，不能依赖缺席的参考 iframe 消息。 */
function openSettings(tab = 'account') {
  settingsTab.value = tab
  settingsOpen.value = true
  menu.value = undefined
}
/** 登录完成后由宿主收起设置，沿用卸载流程释放账号表单和焦点。 */
function closeSettings() {
  settingsOpen.value = false
}
/** 侧边栏 AI 入口打开独立弹窗，与设置页 AI 连接复用同一组件。 */
function openAiDialog() {
  aiDialogOpen.value = true
  menu.value = undefined
}
// 侧边栏 AI 图标颜色跟随右下角连接状态圆点：等待灰、已连接绿、操作中蓝、配对黄、异常红。
const aiBridge = useAiBridgeStore()
const aiEntryTone = computed(() => {
  if (!aiBridge.settings.value?.enabled) return ''
  const status = aiBridge.state.value?.status
  if (status === 'active') return 'is-active'
  if (status === 'connected') return 'is-online'
  if (status === 'pairing') return 'is-pairing'
  if (status === 'error') return 'is-error'
  return 'is-waiting'
})
function openComponents() {
  componentEditing.value = undefined
  componentDetail.value = undefined
  componentsOpen.value = true
  menu.value = undefined
}
/** 桌面脚本编辑：直接打开独立编辑弹窗，不经过组件商城。 */
function openComponentEditor(source: Record<string, Json>) {
  componentEditing.value = source
  componentDetail.value = undefined
  componentsOpen.value = true
  menu.value = undefined
}
/** 桌面组件「属性」：直接打开独立详情弹窗，不经过组件商城。 */
function openComponentDetail(entry: Record<string, Json>) {
  componentDetail.value = entry
  componentEditing.value = undefined
  componentsOpen.value = true
  menu.value = undefined
}
/** 关闭商城时同时清理本次编辑与属性查看目标。 */
function closeComponents() {
  componentsOpen.value = false
  componentEditing.value = undefined
  componentDetail.value = undefined
}
defineExpose({ openSettings, closeSettings, openComponents, openAiDialog, getItemRect })

/**
 * 本地编辑副本：修改后立即渲染并交给宿主保存，宿主校验回来的快照再覆盖本地，
 * 既有即时反馈，也不会绕过宿主的版本与冲突处理。
 */
const local = shallowRef<Desktop>(props.desktop)
// 以完整桌面为准回收快照，包含未挂载分组和文件夹；定时清理不请求网络。
watch([local, () => props.namespace], () => {
  reconcileCardSnapshots(props.namespace || 'guest', local.value)
  reconcileIconPreviews(props.namespace || 'guest', local.value)
}, { immediate: true, flush: 'sync' })
const stopSnapshotPackages = onPluginPackageChange(invalidatePackageSnapshots)
const snapshotSweep = setInterval(() => { sweepCardSnapshots(); sweepIconPreviews() }, 60_000)
onBeforeUnmount(() => { stopSnapshotPackages(); clearInterval(snapshotSweep) })
watch(
  () => props.desktop,
  (value) => {
    if (value) local.value = value
  },
)

const groups = computed<DesktopGroup[]>(() => desktopGroups(local.value))
/** 简洁模式已移除；旧快照里的 view=simple 也统一按组件视图渲染。 */
const viewMode = computed<string>(() => 'widget')
const activeGroup = ref(activeGroupId(props.desktop) || desktopGroups(props.desktop)[0]?.id || '')
/** 首屏只启动当前分组；访问过的组件常驻，切回时无需重启沙箱。 */
const mountedGroups = reactive(new Set<string>([activeGroup.value]))
watch(activeGroup, (id) => mountedGroups.add(id), { flush: 'sync' })
/** 分组面板在无限纵向轮播条上的槽位，滚轮循环切组时保持同向滑动。 */
const groupSlots = ref<Record<string, number>>(normalizeGroupSlots(groups.value.map((group) => group.id)))
/** 循环换位时需要瞬时跳转的离屏分组，这一帧关闭过渡避免横穿视口。 */
const slotSnapGroup = ref('')
/** 轮播结束后把全部离屏分组瞬时收回常规槽位，保持后续点击切组仍按原方向滑动。 */
const slotSnapAll = ref(false)
let groupSlotTimer: ReturnType<typeof setTimeout> | undefined
function cancelGroupSlotTimer() {
  if (groupSlotTimer !== undefined) clearTimeout(groupSlotTimer)
  groupSlotTimer = undefined
}
watch(
  () => groups.value.map((group) => group.id).join('\u0000'),
  () => {
    cancelGroupSlotTimer()
    groupSlots.value = normalizeGroupSlots(groups.value.map((group) => group.id))
  },
)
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
/** 窄屏把侧栏收成左侧圆形入口，不再占用网格宽度。 */
const isMobile = computed(() => viewportWidth.value <= MOBILE_BREAKPOINT)
const mobileSidebarOpen = ref(false)
watch(isMobile, (value) => {
  if (!value) mobileSidebarOpen.value = false
})
const dragId = ref('')
const desktopRoot = ref<HTMLElement>()
const sidebarEl = ref<HTMLElement>()
const mainElement = ref<HTMLElement>()
const groupAdd = ref<HTMLElement>()
const groupWrap = ref<HTMLElement>()
const groupHeight = ref(0)
/**
 * 分组高度量到之前所有面板都停在 translateY(0)，此时若渲染其他分组会叠在当前分组上。
 * 首帧先只显示当前分组，等高度写入并且不再带过渡后，再显示已访问分组。
 */
const groupsReady = ref(false)
const canvasTop = ref(260)
let groupObserver: ResizeObserver | undefined
let groupsReadyFrame = 0
// 原版按容器 offsetHeight 的整数像素切组，避免百分比保留小数造成位移差。
watch(
  groupWrap,
  (element) => {
    groupObserver?.disconnect()
    if (!element) return
    const measureHeight = () => {
      groupHeight.value = element.offsetHeight
      // 高度为 0 时（容器还没显示）不能揭示其他分组，等下一次尺寸变化再判断。
      if (groupsReady.value || groupsReadyFrame || element.offsetHeight <= 0) return
      // 两次动画帧保证面板先以最终位移、无过渡地绘制一帧，之后才允许显示与过渡。
      groupsReadyFrame = requestAnimationFrame(() => {
        groupsReadyFrame = requestAnimationFrame(() => {
          groupsReadyFrame = 0
          groupsReady.value = true
        })
      })
    }
    measureHeight()
    groupObserver = new ResizeObserver(measureHeight)
    groupObserver.observe(element)
  },
  { flush: 'post' },
)
onBeforeUnmount(() => {
  groupObserver?.disconnect()
  if (groupsReadyFrame) cancelAnimationFrame(groupsReadyFrame)
})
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
    [rootStyle, () => theme.value.mode, () => props.blocked, () => appearance.value.placement],
    () => {
      root.classList.toggle('dark', theme.value.mode === 'dark')
      root.classList.toggle('light', theme.value.mode === 'light')
      // AI 状态条等贴边浮层跟随侧栏所在方向镜像定位。
      root.classList.toggle('is-sidebar-right', appearance.value.placement === 'right')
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
  // 顶部时钟与搜索框已改为桌面组件，自由布局画布从页面顶部留白后开始。
  canvasTop.value = Math.max(0, window.innerHeight * 0.04)
}

let fontLink: HTMLLinkElement | undefined

onMounted(() => {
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
  window.removeEventListener('resize', measure)
  fontLink?.remove()
})

const clock = computed(() => clockConfig(local.value))
const search = computed(() => searchConfig(local.value))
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
/** 卡片沙箱通过该度量读取当前网格，用于 GM_getCard().layout 与实际渲染尺寸对齐。 */
const widgetGrid = computed(() => {
  const grid = gridFor(activeGroup.value)
  return { cell: grid.cell, gap: grid.gap, rowGap: grid.rowGap, columns: grid.columns }
})
provide('xtab-widget-grid', widgetGrid)
provide('xtab-component-config', computed(() => local.value.componentConfig || {}))
/** 不换行模式按每个分组的总跨度计算，复用原版圆整与最小 24px 算法。 */
function gridFor(groupId: string) {
  // 自由布局铺满整页；固定布局按配置宽度收口，交给外层居中，宽屏时网格不再偏左。
  const base = viewMode.value === 'widget' && layoutMode.value === 'sparse' ? layoutMetrics.value : metrics.value
  if (viewMode.value === 'widget' || !noWrap.value) return base
  const spanFor = (id: string) => groupEntries(local.value, id).reduce((sum, item) => sum + entrySpan(item).cols, 0)
  const row = singleRowMetrics({
    columns: spanFor(groupId),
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
/** 高度变化只影响当前分组的展示偏移，不写入固定位置串或自由坐标。 */
function groupCanvasViewport(groupId: string) {
  return canvasViewport(placements(groupId), gridFor(groupId), layoutMode.value === 'sparse', groupHeight.value)
}
/** 平移坐标原点并保留名称空间，网格和像素拖拽仍相对于同一画布定位。 */
function canvasStyle(groupId: string) {
  const { offset, height } = groupCanvasViewport(groupId)
  return { marginTop: -offset + 'px', minHeight: height + 'px', paddingBottom: '28px' }
}
/** 分组面板相对当前分组的槽位偏移；槽位缺失时退回按索引排布。 */
function groupOffset(group: DesktopGroup, groupIndex: number) {
  const slots = groupSlots.value
  const activeSlot = slots[activeGroup.value]
  if (activeSlot === undefined) {
    return groupIndex - groups.value.findIndex((item) => item.id === activeGroup.value)
  }
  return (slots[group.id] ?? groupIndex) - activeSlot
}
function mainItemStyle(entry: DesktopEntry, groupId: string) {
  const grid = gridFor(groupId),
    span = entrySpan(entry),
    cols = Math.min(span.cols, grid.columns),
    preview = previewFor(entry),
    centered = aloneInRows(entry, groupId)
  return {
    gridArea: itemGridArea(entry, groupId, centered),
    justifySelf: centered ? ('center' as const) : undefined,
    width: (preview ? preview.width : cols * grid.cell + (cols - 1) * grid.gap) + 'px',
    height: (preview ? preview.height : entryCardHeight(entry, span.rows, grid.cell, grid.rowGap)) + 'px',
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
/** 读取独立像素坐标；新条目沿用当前网格落点作为起点。 */
function itemCanvasPoint(entry: DesktopEntry, groupId: string) {
  if (layoutMode.value === 'sparse' && entry.freePosition) return entry.freePosition
  const cell = placements(groupId).find((cell) => cell.entry.id === entry.id)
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
watch(groups, syncGroup, { immediate: true })

/** 所有编辑先克隆再改，改完立即通知宿主保存；桌面快照是纯 JSON，用 JSON 深拷贝避开响应式代理。 */
function commit(mutate: (desktop: Desktop) => void) {
  if (props.blocked) return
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
/** 云端组件运行包更新后由脚本组件转发，更新该插件全部桌面实例的版本元数据。 */
function onPluginRuntime(event: Event) {
  const detail = (event as CustomEvent<{ pluginId?: unknown; version?: unknown }>).detail
  if (!detail || typeof detail.pluginId !== 'string') return
  const version = typeof detail.version === 'string' && detail.version ? detail.version : ''
  if (!version) return
  const patch = { pluginId: detail.pluginId, version }
  const probe = JSON.parse(JSON.stringify(local.value)) as Desktop
  if (!applyPluginRuntime(probe, patch)) return
  commit((desktop) => {
    applyPluginRuntime(desktop, patch)
  })
}
onMounted(() => window.addEventListener('xtab:plugin-runtime', onPluginRuntime))
onBeforeUnmount(() => window.removeEventListener('xtab:plugin-runtime', onPluginRuntime))

/** 截图宿主直接调用自有 DOM；切组后等待 Vue 和两帧布局，不再借道 iframe。 */
async function getItemRect(itemId: string, groupId = '') {
  if (props.blocked || !itemId || !desktopRoot.value) return { found: false }
  if (groupId && groups.value.some((group) => group.id === groupId)) switchGroup(groupId)
  await nextTick()
  const elements = [...(desktopRoot.value?.querySelectorAll<HTMLElement>('.app-item') || [])]
  const element = elements.find((node) => node.getAttribute('data-dragid') === itemId)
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

let switchToken = 0
/** 滚轮切组动画结束后把轮播槽位收回索引顺序，避免后续点击跨越视口滑动。 */
function normalizeGroupSlotsLater(token: number) {
  cancelGroupSlotTimer()
  groupSlotTimer = setTimeout(async () => {
    groupSlotTimer = undefined
    if (token !== switchToken) return
    const normalized = normalizeGroupSlots(groups.value.map((group) => group.id))
    if (groups.value.every((group) => groupSlots.value[group.id] === normalized[group.id])) return
    slotSnapAll.value = true
    groupSlots.value = normalized
    await nextTick()
    // 先提交无过渡的离屏归位，再恢复切换动画。
    void groupWrap.value?.offsetHeight
    slotSnapAll.value = false
  }, 320)
}
/**
 * 切换分组时写入 menuActiveId，刷新后停留在同一分组（与原版一致）。
 * 滚轮循环切组先把离屏目标移到相邻槽位，再恢复过渡切换，确保首尾衔接仍按滚动方向进入。
 */
async function switchGroup(groupId: string, direction?: GroupSlideDirection) {
  if (navDragging || Date.now() < suppressOpenUntil) return
  const token = ++switchToken
  cancelGroupSlotTimer()
  if (direction) {
    const slots = adjacentGroupSlots(groupSlots.value, activeGroup.value, groupId, direction)
    if (slots) {
      slotSnapGroup.value = groupId
      groupSlots.value = slots
      await nextTick()
      if (token !== switchToken) {
        if (slotSnapGroup.value === groupId) slotSnapGroup.value = ''
        return
      }
      // 强制提交无过渡的离屏换位，随后恢复过渡，目标分组才会从相邻方向滑入。
      void groupWrap.value?.offsetHeight
      slotSnapGroup.value = ''
    }
  } else {
    // 点击或外部切组前先无过渡地收回轮播槽位，避免离屏面板横穿视口。
    const normalized = normalizeGroupSlots(groups.value.map((group) => group.id))
    if (groups.value.some((group) => groupSlots.value[group.id] !== normalized[group.id])) {
      slotSnapAll.value = true
      groupSlots.value = normalized
      await nextTick()
      if (token !== switchToken) {
        slotSnapAll.value = false
        return
      }
      void groupWrap.value?.offsetHeight
      slotSnapAll.value = false
    }
  }
  if (token !== switchToken) return
  activeGroup.value = groupId
  if (activeGroupId(local.value) !== groupId) commit((desktop) => setActiveGroup(desktop, groupId))
  normalizeGroupSlotsLater(token)
}

/** 静态 Web 应用入口打开整页应用沙箱，不进入组件卡片/详情流程。 */
function openWebApp(entry: DesktopEntry) {
  const uid = String(entry.config?.scriptUid || '')
  const base = globalThis.chrome?.runtime?.getURL
    ? globalThis.chrome.runtime.getURL('app.html')
    : new URL('app.html', location.origin + '/').href
  const url = webAppPageUrl(base, String(entry.id || ''), uid)
  if (globalThis.chrome?.tabs?.create) {
    void globalThis.chrome.tabs.create({ url })
    return
  }
  if (local.value.baseConfig.open && (local.value.baseConfig.open as Record<string, unknown>).iconBlank === false) location.href = url
  else window.open(url, '_blank', 'noopener')
}

/** 图标打开目标网址；文件夹展开浮层，组件卡片暂不响应。 */
function openEntry(entry: DesktopEntry, event?: MouseEvent) {
  if (props.blocked || entryResize || gridDraggableState.dragId || Date.now() < suppressOpenUntil) return
  if (entry.type === 'folder') {
    openFolder.value = entry
    return
  }
  if (isWebAppEntry(entry)) {
    recordEntryOpen(entry.id)
    openWebApp(entry)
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
  if (entryResize || gridDraggableState.dragId || Date.now() < suppressOpenUntil) return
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
    mobileSidebarOpen.value = false
    cancelDrag()
    openFolder.value = undefined
  }
}
/** 扩展外部入口与 Ctrl+F 共用搜索覆盖层，并在卸载时移除监听。 */
function onOverlayMessage(message: { type?: string }) {
  if (message?.type === 'openXtabOverlay' && !props.blocked) localSearchOpen.value = !localSearchOpen.value
  return false
}
onMounted(() => {
  document.addEventListener('keydown', onDesktopKey)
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
      scrollLocked: () => desktopScrollLocked(),
      switchGroup,
    })
})
watch([activeGroup, viewMode], () => desktopScroll?.reset(), { flush: 'post' })
onBeforeUnmount(() => {
  cancelGroupSlotTimer()
  desktopScroll?.dispose()
  document.removeEventListener('keydown', onDesktopKey)
  globalThis.chrome?.runtime?.onMessage?.removeListener(onOverlayMessage)
})

// ---------- 原版指针拖拽 ----------
/** 卸载来源网格前取消指针会话，防止 Escape 留下克隆、自动滚动及全局拖动态。 */
function cancelDrag() {
  cancelGridDrag()
  pixelDrag?.cancel()
  finishEntryResize(false)
  // 取消拖动后让选中框回到卡片真实落点，不跟随已销毁的克隆。
  disposeSelection?.setDragging('')
  navDragging = false
  clearTimeout(folderCloseTimer)
  folderCloseTimer = undefined
  pendingFolder = undefined
  dragId.value = ''
  folderHidden.value = false
}
const layoutMode = computed(() => ((local.value.baseConfig.icon as Record<string, Json>)?.autoSort === false ? 'sparse' : 'dense'))
/** 布局锁定：桌面右键开关，开启后禁止手工移动、改尺寸和合并文件夹。 */
const layoutLocked = computed(() => isLayoutLocked(local.value))
// 切页、切视图或切换布局后目标条目已不在原位，退出尺寸编辑避免悬空拖拽框。
watch([activeGroup, viewMode, layoutMode, layoutLocked], () => cancelEntryResize())
/** 锁定或云端同步锁定状态时立刻结束拖动、改尺寸与选择，避免留下悬空预览。 */
watch(layoutLocked, (locked) => {
  if (!locked) return
  cancelDrag()
  cancelEntryResize()
  disposeSelection?.clear()
  menu.value = undefined
})
/** 两种模式共用全屏画布度量，区别仅为网格吸附或逐像素移动。 */
const layoutMetrics = computed(() => freeGridMetrics(local.value, viewportWidth.value))
/** 分组条目按当前桌面快照读取；脚本组件自行决定是否显示内容。 */
function visibleGroupEntries(desktop: Desktop, groupId: string) {
  return groupEntries(desktop, groupId)
}
// 各页共用一次排布结果，避免每个图标重复计算全页碰撞。
// 固定布局按顺序流式顺排；自由布局沿用保存位置换算整页画布。
const placementCache = computed(
  () =>
    new Map(
      groups.value.map((group) => [
        group.id,
        canvasPlacements(local.value, group.id, gridFor(group.id), metrics.value, canvasTop.value, undefined, layoutMode.value === 'dense'),
      ]),
    ),
)
/** 固定布局按顺序流式顺排，自由布局按当前列数恢复保存位置串。 */
function placements(groupId: string) {
  return placementCache.value.get(groupId) || []
}
/** 独占整行（含跨行卡片占用的全部行）的组件横向居中，网址图标和文件夹保持网格落点。 */
function aloneInRows(entry: DesktopEntry, groupId: string) {
  if (layoutMode.value === 'sparse') return false
  const columns = gridFor(groupId).columns,
    cells = placements(groupId),
    cell = cells.find((item) => item.entry.id === entry.id)
  return !!cell && isAloneInRows(cell, cells, columns)
}
/** 独占一行的卡片把网格区域扩展到整行，再由 justify-self 居中，宽度仍保持卡片尺寸。 */
function itemGridArea(entry: DesktopEntry, groupId: string, centered = false) {
  const grid = gridFor(groupId)
  const cell = placements(groupId).find((item) => item.entry.id === entry.id)
  if (cell) return centered ? `${cell.y} / 1 / span ${cell.h} / span ${grid.columns}` : `${cell.y} / ${cell.x} / span ${cell.h} / span ${cell.w}`
  return `span ${entrySpan(entry).rows} / span ${Math.min(entrySpan(entry).cols, grid.columns)}`
}
/** 落下后等待引擎清理克隆节点，再交给 Vue 更新快照，防止两者同时操作 DOM。 */
function finishDrag(result: DragResult) {
  clearTimeout(folderCloseTimer)
  folderCloseTimer = undefined
  if (result.toDraggableId === 'folder' && !result.folderData) result.folderData = pendingFolder
  pendingFolder = undefined
  suppressOpenUntil = Date.now() + 350
  // 固定布局拖动前记录原格位：行带对齐若把落点拉回原位，需要按拖动方向换到相邻行带。
  const dragGroupId = activeGroup.value
  const dragBefore = layoutMode.value === 'dense' ? placements(dragGroupId).find((cell) => cell.entry.id === result.dragId) : undefined
  queueMicrotask(() => {
    commit((desktop) => {
      // 首次拖动前保存整页初始坐标，碰撞后的其他条目不会跳回旧坐标系。
      setCanvasMode(desktop, layoutMode.value === 'dense', layoutMetrics.value, placementCache.value)
      applyDrag(desktop, result, activeGroup.value, gridFor(activeGroup.value).columns, openFolder.value?.id)
      for (const cell of result.movedItems || []) {
        const found = findEntry(desktop, cell.id)
        if (found && !found.folderId) found.node.gridPosition = found.node.pos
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
      // 固定布局把流式排布写回当前列数坐标，后续重排和刷新读取同一套位置。
      if (layoutMode.value === 'dense') {
        const columns = gridFor(activeGroup.value).columns
        let cells = flowEntries(groupEntries(desktop, activeGroup.value), columns)
        const target = result.movedItems?.find((item) => item.id === result.dragId)
        const placed = cells.find((cell) => cell.entry.id === result.dragId)
        const node = findEntry(desktop, result.dragId)?.node
        // 拖动落点被行带对齐还原回原格位时，按拖动方向换到相邻行带或收拢后的目标列，避免卡片看似无法移动。
        if (
          dragBefore &&
          target &&
          placed &&
          node &&
          placed.x === dragBefore.x &&
          placed.y === dragBefore.y &&
          (target.x !== dragBefore.x || target.y !== dragBefore.y)
        ) {
          const maxX = Math.max(columns - placed.w + 1, 1)
          const targetX = Math.min(Math.max(target.x, 1), maxX)
          const retryY =
            target.y === dragBefore.y
              ? dragBefore.y
              : (() => {
                  // 找到当前行带的底行/顶行，向拖动方向跨过整个行带落到相邻行带。
                  const band = cells.filter(
                    (cell) =>
                      cell.entry.id !== result.dragId &&
                      cell.y <= dragBefore.y + dragBefore.h - 1 &&
                      cell.y + cell.h - 1 >= dragBefore.y,
                  )
                  if (target.y > dragBefore.y) {
                    const bottom = Math.max(dragBefore.y + dragBefore.h - 1, ...band.map((cell) => cell.y + cell.h - 1))
                    return bottom + 1
                  }
                  const top = Math.min(dragBefore.y, ...band.map((cell) => cell.y))
                  return Math.max(1, top - placed.h)
                })()
          if (targetX !== dragBefore.x || retryY !== dragBefore.y) {
            writePosition(node, columns, targetX, retryY)
            const retried = flowEntries(groupEntries(desktop, activeGroup.value), columns)
            const retriedCell = retried.find((cell) => cell.entry.id === result.dragId)
            if (retriedCell && (retriedCell.x !== dragBefore.x || retriedCell.y !== dragBefore.y)) cells = retried
          }
        }
        for (const cell of cells) {
          const found = findEntry(desktop, cell.entry.id)
          if (found && !found.folderId) writePosition(found.node, columns, cell.x, cell.y)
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
  result.movedItems = [{ id: result.dragId, x: column, y: row, w, h: span.rows }]
}
/** 原版引擎负责排序、悬停合并、自动滚动与自由布局碰撞。 */
function bindGrids() {
  // 布局锁定时不创建图标拖拽实例，同时由下方清理循环销毁已存在的实例。
  const roots = layoutLocked.value ? [] : [...(desktopRoot.value?.querySelectorAll<HTMLElement>('.app-grid[data-dragroot]') || [])]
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
        // 单项拖动由原网格引擎移动克隆，选中框改为跟随克隆而不是留在原占位。
        disposeSelection?.setDragging(event.dragId)
        lastDragPoint = undefined
        pendingFolder = undefined
        menu.value = undefined
      })
      .on('gridstate', (event) => {
        const grid = gridFor(activeGroup.value)
        const store = new GridStore(grid.columns)
        for (const cell of placements(activeGroup.value)) store.add({ id: cell.entry.id, x: cell.x, y: cell.y, w: cell.w, h: cell.h })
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
        // 落点已写回快照，下一帧按卡片真实位置重画选中框。
        disposeSelection?.setDragging('')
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
watch([() => groups.value.map((group) => group.id).join('|'), openFolder, layoutMode, layoutLocked, viewMode], () => nextTick(bindGrids), {
  flush: 'post',
})
onMounted(bindGrids)
let pixelDrag: ReturnType<typeof installPixelDrag> | undefined
onMounted(() => {
  measure()
  if (!mainElement.value) return
  pixelDrag = installPixelDrag({
    root: mainElement.value,
    enabled: () => layoutMode.value === 'sparse' && viewMode.value === 'widget' && !layoutLocked.value && !props.blocked,
    active: () => activeGroup.value,
    start: (id) => {
      const entry = groupEntries(local.value, activeGroup.value).find((entry) => entry.id === id)
      const scroll = document.getElementById('app-grid_' + activeGroup.value)
      if (!entry || !scroll) return
      const grid = gridFor(activeGroup.value),
        span = entrySpan(entry)
      return {
        point: itemCanvasPoint(entry, activeGroup.value),
        // 平移后的可见高度小于逻辑画布高度，拖拽边界仍使用原坐标系。
        canvas: { width: grid.width, height: groupCanvasViewport(activeGroup.value).height },
        size: {
          width: Math.min(span.cols, grid.columns) * grid.cell + (Math.min(span.cols, grid.columns) - 1) * grid.gap,
          height: span.rows * grid.cell + (span.rows - 1) * grid.rowGap,
        },
      }
    },
    save: (id, point, canvas, size) => commit((desktop) => moveCanvasEntry(desktop, id, point, canvas, size)),
    state: (id, moved) => {
      dragId.value = id
      // 自由布局直接移动原卡片，选中框随指针帧重画；结束时按新坐标归位。
      disposeSelection?.setDragging(id)
      if (id) menu.value = undefined
      if (moved) suppressOpenUntil = Date.now() + 350
    },
  })
})
watch([activeGroup, layoutMode, viewMode, layoutLocked, () => props.blocked], () => pixelDrag?.cancel())
watch([clock, search], () => nextTick(measure))
onBeforeUnmount(() => {
  pixelDrag?.dispose()
  cancelDrag()
  navDraggable?.destroy()
  for (const instance of dragInstances.values()) instance.destroy()
  dragDropRoots.clear()
})
let disposeSelection: ReturnType<typeof installDesktopSelection> | undefined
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
    // 框选拖动读取当前布局、条目尺寸与网格落点，两种模式共用同一套选择状态。
    context: {
      mode: () => layoutMode.value,
      grid: () => gridFor(activeGroup.value),
      item: (id) => {
        const entry = groupEntries(local.value, activeGroup.value).find((entry) => entry.id === id)
        if (!entry) return undefined
        const grid = gridFor(activeGroup.value),
          span = entrySpan(entry),
          cols = Math.min(span.cols, grid.columns),
          cell = placements(activeGroup.value).find((cell) => cell.entry.id === id),
          scroll = document.getElementById('app-grid_' + activeGroup.value)
        return {
          point: itemCanvasPoint(entry, activeGroup.value),
          size: {
            width: cols * grid.cell + (cols - 1) * grid.gap,
            height: span.rows * grid.cell + (span.rows - 1) * grid.rowGap,
          },
          // 组件画布使用逻辑高度，普通图标视图继续沿用实际滚动区域。
          canvas: {
            width: grid.width,
            height:
              viewMode.value === 'widget'
                ? groupCanvasViewport(activeGroup.value).height
                : Math.max(scroll?.clientHeight || 0, scroll?.scrollHeight || 0),
          },
          cell: cell ? { x: cell.x, y: cell.y, w: cell.w, h: cell.h } : undefined,
        }
      },
    },
    /** 单选框选框四边的尺寸手柄交给宿主开始尺寸会话。 */
    resizeEdge: (event, id, edge) => startEdgeResize(event, id, edge),
    /** 布局锁定时不生成尺寸手柄、不启动整组拖动与合并文件夹。 */
    locked: () => layoutLocked.value,
    /** 整组落下：网格按相对位移提交并让未选中项顺延，自由布局按同一像素位移写入坐标。 */
    dropGroup: (payload) =>
      !layoutLocked.value && commit((desktop) => {
        setCanvasMode(desktop, layoutMode.value === 'dense', layoutMetrics.value, placementCache.value)
        if (payload.mode === 'sparse') {
          for (const move of payload.moves) moveCanvasEntry(desktop, move.id, move.point, move.canvas, move.size)
          return
        }
        const columns = gridFor(payload.groupId).columns
        const cells = placements(payload.groupId).map((cell) => ({
          id: cell.entry.id,
          x: cell.x,
          y: cell.y,
          w: cell.w,
          h: cell.h,
        }))
        const { cells: movedCells } = applyGroupGridMove(cells, payload.targets, columns)
        // 固定布局按顺序流式重排，整组移动通过调整条目顺序落位。
        const group = desktop.navConfig.find((item) => item.id === payload.groupId)
        if (group && Array.isArray(group.children)) {
          const rank = new Map(movedCells.map((cell) => [cell.id, cell.y * (columns + 1) + cell.x]))
          group.children.sort(
            (a, b) => (rank.get(String((a as Record<string, Json>).id)) ?? 0) - (rank.get(String((b as Record<string, Json>).id)) ?? 0),
          )
        }
        for (const cell of movedCells) {
          const found = findEntry(desktop, cell.id)
          if (found && !found.folderId) {
            writePosition(found.node, columns, cell.x, cell.y)
            found.node.gridPosition = found.node.pos
          }
        }
        // 写回流式排布的当前列数坐标，保证下次读取顺序与画面一致。
        for (const cell of flowEntries(groupEntries(desktop, payload.groupId), columns)) {
          const found = findEntry(desktop, cell.entry.id)
          if (found && !found.folderId) {
            writePosition(found.node, columns, cell.x, cell.y)
            found.node.gridPosition = found.node.pos
          }
        }
      }),
  })
})
onBeforeUnmount(() => disposeSelection?.())

// ---------- 右键菜单 ----------
type MenuState =
  | { kind: 'entry'; x: number; y: number; entry: DesktopEntry }
  | { kind: 'group'; x: number; y: number; group: DesktopGroup }
  | { kind: 'blank'; x: number; y: number; addId?: string }
const menu = ref<MenuState>()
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
/** 读取条目对应的预览尺寸。 */
function previewFor(entry: DesktopEntry) {
  const preview = resizePreview.value
  if (!preview) return undefined
  return preview.key === entry.id ? preview : undefined
}
/** 已知优化版组件标识：源码不再进入配置，按插件标识还原原版打开入口。 */
function originalSiteURL(entry: DesktopEntry): string {
  if (entry.type !== 'component') return ''
  const id = entry.config?.pluginId
  if (id === 'p-d91737422ffa4961be3de7f9') return 'https://www.bilibili.com/'
  if (id === 'p-da040551089e4a0a90eb44b9') return 'https://www.douyin.com/jingxuan'
  return ''
}

const menuItems = computed<DesktopMenuItem[]>(() => {
  const state = menu.value
  if (!state) return []
  if (state.kind === 'entry') {
    const lockHint = layoutLocked.value ? '布局已锁定，解锁后可移动或修改尺寸' : undefined
    const move: DesktopMenuItem = { key: 'move', label: '移动', disabled: layoutLocked.value, title: lockHint }
    const resize: DesktopMenuItem = { key: 'resize', label: '修改尺寸', disabled: layoutLocked.value, title: lockHint }
    let base: DesktopMenuItem[]
    if (state.entry.type === 'folder')
      base = [move, resize, { key: 'remove', label: '删除' }, { key: 'release', label: '释放' }]
    // 组件类条目统一提供「属性」查看详情，编辑入口收进属性界面；其余图标保留图标编辑。
    else if (state.entry.type === 'component') {
      base = [
        ...(isOfficialWidgetTemplate(state.entry.template) ? [] : [{ key: 'open', label: '新页面打开' }]),
        move,
        resize,
        { key: 'remove', label: '删除' },
        { key: 'properties', label: '属性' },
      ]
    } else
      base = [
        { key: 'open', label: '新页面打开' },
        move,
        resize,
        { key: 'edit', label: '编辑图标' },
        { key: 'remove', label: '删除' },
      ]
    // 原版打开与脚本组件私有菜单统一放在分隔线下方，和宿主动作分组。
    const privateItems: DesktopMenuItem[] = originalSiteURL(state.entry)
      ? [{ key: 'open-original', label: '原版打开', divider: true }]
      : []
    // 脚本组件通过 GM_getCard().menu 注册的项追加在宿主动作之后。
    return [...base, ...privateItems, ...(cardMenuItems.get(state.entry.id) || [])]
  }
  if (state.kind === 'group')
    return [
      { key: 'rename', label: '编辑', icon: 'edit' },
      { key: 'remove-group', label: '移除', icon: 'remove' },
    ]
  return [
    { key: 'add-entry', label: '添加图标', icon: 'add' },
    ...(state.kind === 'blank' && state.addId ? [{ key: 'remove-add', label: '删除', icon: 'remove' }] : []),
    { key: 'add-components', label: '组件商城', icon: 'components' },
    {
      key: 'toggle-layout',
      label: layoutMode.value === 'dense' ? '自由布局' : '固定布局',
      icon: layoutMode.value === 'dense' ? 'unlock' : 'lock',
    },
    {
      key: 'toggle-lock',
      label: layoutLocked.value ? '解锁布局' : '锁定布局',
      icon: layoutLocked.value ? 'unlock' : 'lock',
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
/** 尺寸提交统一入口：按条目范围收紧并沿用网格碰撞规则。 */
function applyEntrySize(id: string, size: string, shift?: ResizeShift, grid?: ResizeMetrics): boolean {
  if (layoutLocked.value) return false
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
  /** 捕获指针的拖拽边；拖动经过组件 iframe 时仍能收到移动与松开。 */
  capture?: HTMLElement | null
}
let entryResize: EntryResizeSession | undefined

/** 文件夹内的子项按弹层自身间距换算，桌面条目跟随当前网格。 */
function resizeMetrics(folder: boolean): ResizeMetrics {
  const grid = gridFor(activeGroup.value)
  const source = folder ? metrics.value : grid
  return { cell: source.cell, gap: source.gap, rowGap: source.rowGap, columns: grid.columns }
}
/** 框选框四边按下后开始按格吸附的尺寸会话；仅单选卡片提供手柄。 */
function startEdgeResize(event: PointerEvent, id: string, edge: ResizeEdge) {
  if (props.blocked || layoutLocked.value || entryResize || dragId.value || event.button !== 0 || event.isPrimary === false) return
  const chosen = disposeSelection?.selectedIds() || []
  if (chosen.length !== 1 || chosen[0] !== id) return
  const found = findEntry(local.value, id)
  if (!found) return
  const metrics = resizeMetrics(!!found.folderId)
  const range = entrySizeRange(found.node, visibleCapacity())
  const span = entrySpan(readEntry(found.node)!)
  const start = {
    cols: Math.max(range.minCols, Math.min(span.cols, range.maxCols, metrics.columns)),
    rows: Math.max(range.minRows, Math.min(span.rows, range.maxRows)),
  }
  const cell = placements(activeGroup.value).find((item) => item.entry.id === id)
  // 按下边框时捕获指针：拖到组件 iframe 或窗口外后事件仍回到该边框，
  // 保证松开左键就能结算尺寸，而不是等下一次点击才补提交。
  const capture = (event.currentTarget || event.target) as HTMLElement | null
  try {
    capture?.setPointerCapture?.(event.pointerId)
  } catch {
    // 指针已失效时继续走 document 监听器，避免尺寸会话整体中断。
  }
  entryResize = {
    id,
    key: id,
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
    capture,
  }
  // 先给出起始尺寸，框选框立即按当前尺寸显示。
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
  capture?.addEventListener('lostpointercapture', cancelEntryResize)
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
  // 卡片预览尺寸变化后只更新轮廓几何，不重建正在捕获指针的手柄。
  nextTick(() => disposeSelection?.refresh?.())
}
function moveEntryResize(event: PointerEvent) {
  const sessionState = entryResize
  if (!sessionState || event.pointerId !== sessionState.pointer) return
  event.preventDefault()
  previewEntryResize(sessionState, event.clientX, event.clientY)
}
function upEntryResize(event: PointerEvent) {
  const sessionState = entryResize
  if (!sessionState || event.pointerId !== sessionState.pointer) return
  // 以松开位置结算最终跨度，避免最后一次移动与松手点之间漏掉一整格。
  previewEntryResize(sessionState, event.clientX, event.clientY)
  finishEntryResize(true)
}
function cancelEntryResize() {
  finishEntryResize(false)
}
/** 结束会话时清理帧任务、指针捕获与预览；有实际拖动才把跨度与起点位移写回快照。 */
function finishEntryResize(save: boolean) {
  const sessionState = entryResize
  if (!sessionState) return
  entryResize = undefined
  document.removeEventListener('pointermove', moveEntryResize, true)
  document.removeEventListener('pointerup', upEntryResize, true)
  document.removeEventListener('pointercancel', cancelEntryResize, true)
  sessionState.capture?.removeEventListener('lostpointercapture', cancelEntryResize)
  // 取消路径需要主动释放捕获；正常松开时浏览器也会在 pointerup 后自动释放。
  if (sessionState.capture?.hasPointerCapture?.(sessionState.pointer)) sessionState.capture.releasePointerCapture(sessionState.pointer)
  window.removeEventListener('blur', cancelEntryResize)
  // 先提交再清空预览：同一轮渲染直接显示最终尺寸，不会闪回旧值。
  if (save && sessionState.moved) {
    suppressOpenUntil = Date.now() + 350
    applyEntrySize(sessionState.id, `${sessionState.last.rows}x${sessionState.last.cols}`, sessionState.last.shift, sessionState.metrics)
  }
  resizePreview.value = undefined
  // 提交或取消后按最终落点重画轮廓，避免停在预览尺寸。
  nextTick(() => disposeSelection?.refresh?.())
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

// ---------- 弹窗 ----------
interface DialogState {
  title: string
  fields: DialogField[]
  deletable: boolean
  apply: (values: Record<string, string>) => void
  remove?: () => void
}
const dialog = ref<DialogState>()
/** 分享弹窗目标：组件名称、版本和固定官网详情链接；空值表示未打开。 */
const shareTarget = ref<{ name: string; version: string; url: string }>()
const dialogFields = computed(() => dialog.value?.fields ?? [])

/** 图标编辑：名称可留空，图标可改网址与背景色；文件夹只改名称。 */
function editEntry(entry: DesktopEntry) {
  menu.value = undefined
  // 自定义脚本沿用商城源码编辑器，保持条目 id、私有存储与布局位置。
  const source = findEntry(local.value, entry.id)?.node
  if (source?.component === 'xtabScript') {
    openComponentEditor(source)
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
/** 桌面组件右键「属性」：打开组件详情页展示当前实例，编辑入口在详情页内按开源状态控制。 */
function openEntryProperties(entry: DesktopEntry) {
  const source = findEntry(local.value, entry.id)?.node
  if (!source) return
  // 传入纯 JSON 副本，避免弹窗与桌面编辑副本共享同一对象引用。
  const snapshot = JSON.parse(JSON.stringify(source)) as Record<string, Json>
  openComponentDetail(snapshot)
}

/** 详情页分享：已公开发布的组件由宿主生成固定官网详情链接并打开分享弹窗。 */
function shareDetailPlugin(target: { pluginId?: string; name?: string; version?: string }) {
  const pluginId = shareablePluginId(target?.pluginId)
  if (!pluginId) {
    showDesktopMessage('该组件尚未通过审核，审核通过后可分享', 'warning')
    return
  }
  try {
    shareTarget.value = {
      name: target.name || '组件',
      version: target.version || '',
      url: detailUrl({ pluginId }),
    }
  } catch (error) {
    showDesktopMessage(String((error as Error)?.message || '分享链接生成失败'), 'warning')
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
  commit((desktop) => {
    if (id) {
      const found = findEntry(desktop, id)
      if (!found) return
      const { size, ...rest } = fields
      Object.assign(found.node, rest)
      // 布局锁定时编辑已有图标不改尺寸，避免绕过移动/改尺寸限制。
      if (typeof size !== 'string' || layoutLocked.value) return
      const range = entrySizeRange(found.node, visibleCapacity())
      resizeDesktopEntry(
        desktop,
        id,
        size,
        { cols: range.maxCols, rows: range.maxRows },
        gridFor(activeGroup.value).columns,
        layoutMode.value === 'dense' ? 'sparse' : 'dense',
      )
    } else {
      const created: Record<string, Json> = { ...createEntry(), ...fields }
      const parsed = readEntry(created)
      const span = parsed ? entrySpan(parsed) : { rows: 1, cols: 1 }
      const fixed = layoutMode.value === 'dense'
      const placement = appendGroupPlacement(desktop, groupId, span, gridFor(groupId), metrics.value, canvasTop.value, fixed)
      addEntry(desktop, groupId, created)
      applyAppendPlacement(created, placement, fixed)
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
  // 固定布局删除前先记录当前显示位置；其余图标原地固定，不能在删除后重新流式排布。
  const fixedColumns = found && !found.folderId && layoutMode.value === 'dense' ? gridFor(found.groupId).columns : 0
  const cell = fixedColumns ? placements(found!.groupId).find((item) => item.entry.id === id) : undefined
  if (found) {
    const placement =
      fixedColumns && cell
        ? pinnedGridPosition(cell, placements(found.groupId), fixedColumns)
        : undefined
    removedIcon.value = {
      item: JSON.parse(JSON.stringify(found.node)),
      index: found.index,
      groupId: found.groupId,
      folderId: found.folderId,
      ...(placement ? { placement } : {}),
    }
    clearTimeout(undoTimer)
    undoTimer = setTimeout(() => {
      removedIcon.value = undefined
    }, 4500)
  }
  menu.value = undefined
  dialog.value = undefined
  if (openFolder.value?.id === id) openFolder.value = undefined
  commit((desktop) => {
    if (fixedColumns) pinGroupLayout(desktop, found!.groupId, fixedColumns)
    removeEntry(desktop, id)
  })
}
const removedIcon = ref<{
  item: Record<string, Json>
  index: number
  groupId: string
  folderId?: string
  placement?: { columns: number; x: number; y: number }
}>()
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
    // 恢复删除前的固定布局格位，撤销后其余图标也保持原位。
    const restored = findEntry(desktop, String(removed.item.id))
    if (restored && removed.placement && removed.placement.columns === gridFor(removed.groupId).columns)
      writePosition(restored.node, removed.placement.columns, removed.placement.x, removed.placement.y)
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
    const copy: Record<string, Json> = {
      ...(JSON.parse(JSON.stringify(source)) as Record<string, Json>),
      id: newId(),
      name: entry.name + ' 副本',
    }
    group.children.splice(index + 1, 0, copy)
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
  // 脚本自定义菜单项：先关闭菜单，再把点击交给注册该条目的组件。
  if (key.startsWith('card:')) {
    menu.value = undefined
    invokeCardMenu(key)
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
    // 首次自由布局继承当前固定网格的行列位置，并保持整组居中。
    commit((desktop) =>
      setCanvasMode(desktop, layoutMode.value === 'sparse', layoutMetrics.value, placementCache.value, gridFor(activeGroup.value)),
    )
    showDesktopMessage(layoutMode.value === 'sparse' ? '已切换为自由布局' : '已切换为固定布局', 'success')
    return
  }
  if (key === 'toggle-lock') {
    menu.value = undefined
    const locked = !layoutLocked.value
    if (locked) {
      cancelDrag()
      cancelEntryResize()
      disposeSelection?.clear()
    }
    commit((desktop) => setLayoutLocked(desktop, locked))
    showDesktopMessage(locked ? '已锁定布局' : '已解锁布局', 'success')
    return
  }
  if (key === 'add-group') return createGroup()
  if (key === 'open' && state.kind === 'entry') {
    menu.value = undefined
    if (state.entry.type === 'folder') return openEntry(state.entry)
    if (state.entry.url) window.open(state.entry.url, '_blank', 'noopener')
    return
  }
  // 原版打开与优化版入口分离：只打开站点原页面，不改变组件当前实例或配置。
  if (key === 'open-original' && state.kind === 'entry') {
    menu.value = undefined
    const url = originalSiteURL(state.entry)
    if (url) window.open(url, '_blank', 'noopener')
    return
  }
  // 移动与修改尺寸统一为选中该卡片：显示框选框后直接拖动，悬停四边即可改尺寸；布局锁定时不可用。
  if ((key === 'move' || key === 'resize') && state.kind === 'entry') {
    menu.value = undefined
    if (layoutLocked.value) return
    cancelDrag()
    disposeSelection?.select([state.entry.id])
    return
  }
  if (key === 'edit' && state.kind === 'entry') return editEntry(state.entry)
  // 组件属性复用组件商城的详情页展示当前桌面实例。
  if (key === 'properties' && state.kind === 'entry') return openEntryProperties(state.entry)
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
    searchVisible: searchComponentConfig(local.value).show !== false,
  }
})
const sidebarActive = ref(false)
let sidebarHideTimer: ReturnType<typeof setTimeout> | undefined
/** 原版自动隐藏延迟 500ms，编辑分组和菜单展开时保持侧栏可见；窄屏由悬浮按钮控制。 */
function enterSidebar() {
  if (isMobile.value) return
  clearTimeout(sidebarHideTimer)
  sidebarActive.value = true
}
function leaveSidebar() {
  if (isMobile.value) return
  clearTimeout(sidebarHideTimer)
  sidebarHideTimer = setTimeout(() => {
    if (groupEditor.value === undefined && menu.value?.kind !== 'group') sidebarActive.value = false
  }, 500)
}
/** 窄屏左侧圆形入口：显示当前分组图标，点开向右展开的横向图标条。 */
const activeGroupName = computed(() => groups.value.find((group) => group.id === activeGroup.value)?.name || '分组')
const activeGroupGlyph = computed(() => {
  const group = groups.value.find((item) => item.id === activeGroup.value)
  return group ? glyphFor(group) : groupGlyph('home', '主页')
})
function toggleMobileSidebar() {
  hideSidebarTip()
  mobileSidebarOpen.value = !mobileSidebarOpen.value
}
function closeMobileSidebar() {
  if (isMobile.value) mobileSidebarOpen.value = false
}
/** 横向图标条定位：左侧入口 12px + 按钮 44px + 间距 8px，右侧留 12px。 */
const MOBILE_BAR_LEFT = 64
const MOBILE_BAR_RIGHT = 12
/** 商城与 AI 两个可选入口的宽度：56px 项宽 + 左右各 2px 间距。 */
const MOBILE_BAR_OPTIONAL_WIDTH = 120
const mobileBarCompact = ref(false)
/**
 * 横向图标条宽度按桌面实际可用宽度约束；放不下时先隐藏商城与 AI，
 * 分组区仍有溢出则在条内横向滚动。
 */
function updateMobileBarCompact() {
  const body = sidebarEl.value?.querySelector<HTMLElement>('.app-sidebar-body')
  if (!body) return
  if (!isMobile.value) {
    // 回到宽屏时清掉窄屏写入的宽度上限，避免影响可调宽度的桌面侧栏。
    body.style.removeProperty('max-width')
    mobileBarCompact.value = false
    return
  }
  const group = body.querySelector<HTMLElement>('.app-sidebar-group')
  if (!group) return
  const width = desktopRoot.value?.clientWidth || window.innerWidth
  const limit = Math.max(120, width - MOBILE_BAR_LEFT - MOBILE_BAR_RIGHT)
  body.style.maxWidth = limit + 'px'
  // 隐藏后按被隐藏入口的固定宽度补回自然宽度，避免显隐之间反复切换。
  const natural =
    body.clientWidth - group.clientWidth + group.scrollWidth + (mobileBarCompact.value ? MOBILE_BAR_OPTIONAL_WIDTH : 0)
  mobileBarCompact.value = natural > limit
}
watch([mobileSidebarOpen, viewportWidth, () => groups.value.length], async () => {
  await nextTick()
  updateMobileBarCompact()
})
// 收起状态也有布局，挂载后先量一次，展开时不会先闪出商城与 AI 再隐藏。
onMounted(async () => {
  await nextTick()
  updateMobileBarCompact()
})
/** 窄屏选择分组后面板自动收起，桌面端保持原行为。 */
function onGroupClick(groupId: string) {
  hideSidebarTip()
  closeMobileSidebar()
  void switchGroup(groupId)
}
onBeforeUnmount(() => clearTimeout(sidebarHideTimer))
/** 组件商城入口图标沿用右键菜单的九宫格圆点路径。 */
const storeIconPaths = [5, 12, 19].flatMap((y) => [4, 11, 18].map((x) => `M${x} ${y}a1 1 0 1 0 2 0a1 1 0 1 0 -2 0`))
const sidebarTip = ref<{ text: string; left: number; top: number; side: 'left' | 'right' } | null>(null)
/** 侧边栏图标悬停时在图标外侧显示提示，自动避开左右侧边栏方向；窄屏不显示悬停提示。 */
function showSidebarTip(event: MouseEvent, text: string) {
  if (isMobile.value) return
  const target = event.currentTarget as HTMLElement | null
  if (!target || !text) return
  const rect = target.getBoundingClientRect()
  const side = appearance.value.placement === 'right' ? 'right' : 'left'
  sidebarTip.value = {
    text,
    side,
    top: rect.top + rect.height / 2,
    left: side === 'right' ? rect.left - 10 : rect.right + 10,
  }
}
function hideSidebarTip() {
  sidebarTip.value = null
}

/** 搜索框尺寸与透明度，取自桌面配置（原版通过同名 CSS 变量下发）。 */
const searchMetrics = computed(() => {
  const config = searchComponentConfig(local.value)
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

/** 组件卡片的详情/设置弹窗盖住桌面，滚轮会从卡片冒泡到桌面，按 DOM 实时判定。 */
function widgetDetailOpen() {
  return typeof document !== 'undefined' && !!document.querySelector('dialog.xtab-script-surface.is-detail[open]')
}

/** 任一弹窗或浮层打开时锁定桌面滚动：滚轮只作用于弹层自身，不滚动图标也不切组。 */
function desktopScrollLocked() {
  return !!(
    dialog.value ||
    iconDialog.value !== undefined ||
    groupEditor.value !== undefined ||
    openFolder.value ||
    settingsOpen.value ||
    wallpaperOpen.value ||
    componentsOpen.value ||
    localSearchOpen.value ||
    guideOpen.value ||
    deleteFolder.value ||
    deleteGroupTarget.value ||
    menu.value ||
    widgetDetailOpen()
  )
}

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
      settingsOpen.value ||
      wallpaperOpen.value ||
      componentsOpen.value
    ),
  )
}
watch([dialog, iconDialog, groupEditor, openFolder, dragId, settingsOpen, wallpaperOpen, componentsOpen], reportEditing, {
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
    ref="sidebarEl"
    :inert="blocked || undefined"
    class="app-sidebar fixed top-0 bottom-0"
    :class="[
      'is-' + appearance.placement,
      {
        'is-autoHide': appearance.autoHide,
        active: sidebarActive,
        'is-mobile': isMobile,
        'is-mobile-open': isMobile && mobileSidebarOpen,
        'is-mobile-compact': isMobile && mobileBarCompact,
      },
    ]"
    @mouseenter="enterSidebar"
    @mouseleave="leaveSidebar"
    data-xtab-sidebar
    :style="isMobile ? undefined : { width: metrics.sidebar + 'px' }"
  >
    <div class="app-sidebar-body text-center text-xs flex flex-col justify-center size-full" data-xtab-sidebar>
      <div
        class="app-sidebar-avatar"
        data-xtab-sidebar
        aria-label="账号与同步"
        @click="hideSidebarTip(); closeMobileSidebar(); openSettings('account')"
        @mouseenter="showSidebarTip($event, '账号与同步')"
        @mouseleave="hideSidebarTip"
      >
        <span data-xtab-sidebar
          ><span class="el-avatar el-avatar--circle" data-xtab-sidebar :style="{ '--el-avatar-size': '30px' }"
            ><img :src="avatarUrl" alt="" /></span
          ><p class="d-elip opacity-60" data-xtab-sidebar>{{ avatarLabel }}</p></span
        >
      </div>
      <div class="app-sidebar-group d-scrollbar-hide" data-xtab-sidebar @scroll="hideSidebarTip">
        <ul class="app-sidebar-ul" data-xtab-sidebar>
          <li
            v-for="group in groups"
            :key="group.id"
            class="app-group-item select-none"
            :class="{ active: group.id === activeGroup }"
            :data-dragid="group.id"
            data-xtab-sidebar
            @click="onGroupClick(group.id)"
            @contextmenu="openGroupMenu($event, group)"
            @pointerenter="dragId && switchGroup(group.id)"
            @mouseenter="showSidebarTip($event, group.name)"
            @mouseleave="hideSidebarTip"
          >
            <div class="opacity-60" :id="group.id" :aria-label="group.name" data-xtab-sidebar>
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
        <li
          ref="groupAdd"
          class="app-group-item select-none"
          data-xtab-sidebar
          id="appGroupAdd"
          aria-label="添加分组"
          @click="hideSidebarTip(); createGroup()"
          @mouseenter="showSidebarTip($event, '添加分组')"
          @mouseleave="hideSidebarTip"
        >
          <i class="d-icon f20 opacity-60" data-xtab-sidebar data-xtab-glyph>
            <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
              <path d="M12 5v14" />
              <path d="M5 12h14" />
            </svg>
          </i>
          <p class="app-sidebar-entry-label" data-xtab-sidebar>添加</p>
        </li>
      </div>
      <div
        class="app-sidebar-setting app-sidebar-store d-flex-center opacity-60"
        data-xtab-sidebar
        aria-label="组件商城"
        @click="hideSidebarTip(); closeMobileSidebar(); openComponents()"
        @mouseenter="showSidebarTip($event, '组件商城')"
        @mouseleave="hideSidebarTip"
      >
        <p class="app-sidebar-entry-icon" data-xtab-sidebar>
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
              <path v-for="(path, index) in storeIconPaths" :key="index" :d="path" />
            </svg>
          </i>
        </p>
        <p class="app-sidebar-entry-label" data-xtab-sidebar>组件商城</p>
      </div>
      <div
        class="app-sidebar-setting app-sidebar-ai d-flex-center opacity-60"
        :class="aiEntryTone"
        data-xtab-sidebar
        aria-label="AI 连接"
        @click="hideSidebarTip(); closeMobileSidebar(); openAiDialog()"
        @mouseenter="showSidebarTip($event, 'AI 连接')"
        @mouseleave="hideSidebarTip"
      >
        <p class="app-sidebar-entry-icon" data-xtab-sidebar>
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
              <path d="M12 8V4H8" />
              <rect width="16" height="12" x="4" y="8" rx="2" />
              <path d="M2 14h2" />
              <path d="M20 14h2" />
              <path d="M15 13v2" />
              <path d="M9 13v2" />
            </svg>
          </i>
        </p>
        <p class="app-sidebar-entry-label" data-xtab-sidebar>AI 连接</p>
      </div>
      <div
        class="app-sidebar-setting app-sidebar-settings d-flex-center opacity-60"
        data-xtab-sidebar
        aria-label="设置"
        @click="hideSidebarTip(); closeMobileSidebar(); openSettings()"
        @mouseenter="showSidebarTip($event, '设置')"
        @mouseleave="hideSidebarTip"
      >
        <p class="app-sidebar-entry-icon" data-xtab-sidebar>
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
        <p class="app-sidebar-entry-label" data-xtab-sidebar>设置</p>
      </div>
    </div>
  </div>
  <Teleport to="body">
    <div
      v-if="sidebarTip"
      class="xtab-sidebar-tip"
      :class="'is-' + sidebarTip.side"
      role="tooltip"
      :style="{ left: sidebarTip.left + 'px', top: sidebarTip.top + 'px' }"
      >{{ sidebarTip.text }}</div
    >
  </Teleport>
  <!-- 窄屏不占用内容宽度：左侧圆形入口只保留当前分组图标，点击向右展开横向图标条。 -->
  <template v-if="viewMode === 'widget' && isMobile">
    <div v-if="mobileSidebarOpen" class="app-sidebar-backdrop" @click="mobileSidebarOpen = false"></div>
    <button
      type="button"
      class="app-sidebar-fab"
      :class="{ 'is-open': mobileSidebarOpen }"
      :aria-expanded="mobileSidebarOpen"
      :aria-label="'展开侧边栏，当前分组：' + activeGroupName"
      :inert="blocked || undefined"
      data-xtab-sidebar
      @click="toggleMobileSidebar"
    >
      <i class="d-icon app-sidebar-fab-icon" data-xtab-glyph>
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
          <path v-for="(path, index) in activeGroupGlyph.paths" :key="index" :d="path" />
        </svg>
      </i>
    </button>
  </template>
  <div
    id="app-main"
    ref="mainElement"
    :inert="blocked || undefined"
    class="app-main relative h-full flex flex-col"
    :class="{
      'is-canvas-layout': viewMode === 'widget',
      'is-pixel-layout': viewMode === 'widget' && layoutMode === 'sparse',
      'is-sidebar-right': appearance.placement === 'right',
      'is-entry-resizing': !!resizePreview,
      'is-layout-locked': layoutLocked,
      'is-scroll-locked': desktopScrollLocked(),
    }"
    data-xtab-main
    @contextmenu="openBlankMenu"
    @pointerdown="startLongPress"
  >
    <!-- 网格层级沿用原版：外层分配剩余高度，内层独立滚动，避免 flex 压缩头部。 -->
    <div id="app-icon-grid-wrap" class="app-icon-grid-wrap flex-1" data-xtab-grid data-xtab-main style="flex: 1 1 0%">
      <div v-if="viewMode === 'widget'" class="app-icon-grid h-full overflow-hidden" data-xtab-grid>
        <ul ref="groupWrap" class="app-icon-wrap relative h-full" :class="{ 'is-positioning': !groupsReady }" data-xtab-grid>
          <li
            v-for="(group, groupIndex) in groups"
            :key="group.id"
            class="app-icon-item"
            data-xtab-grid
            :name="group.id"
            :inert="group.id !== activeGroup && !dragId ? true : undefined"
            :class="{ 'is-slot-snap': slotSnapAll || slotSnapGroup === group.id }"
            :style="{
              transform: `translateY(${groupOffset(group, groupIndex) * groupHeight}px) scale(1)`,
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
                :style="canvasStyle(group.id)"
              >
                <DesktopItem
                  v-for="entry in group.id === activeGroup || (groupsReady && mountedGroups.has(group.id)) ? visibleGroupEntries(local, group.id) : []"
                  :key="entry.id"
                  :entry="entry"
                  :visible="group.id === activeGroup"
                  :cell="gridFor(group.id).cell"
                  :gap="gridFor(group.id).gap"
                  :radius="gridFor(group.id).radius"
                  :name-size="iconConfig.nameSize"
                  :name-color="iconConfig.nameColor"
                  :style="mainItemStyle(entry, group.id)"
                  :dragging="!!previewFor(entry)"
                  :submitted-draft="isSubmittedDraft(entry)"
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
                :dragging="!!previewFor(child)"
                :submitted-draft="isSubmittedDraft(child)"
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
  <DesktopShareDialog
    v-if="shareTarget"
    :name="shareTarget.name"
    :version="shareTarget.version"
    :url="shareTarget.url"
    @close="shareTarget = undefined"
    @copied="showDesktopMessage('分享链接已复制', 'success')"
  />
  <DesktopIconDialog
    v-if="iconDialog !== undefined"
    :item="iconDialog"
    :groups="local.navConfig"
    :active="activeGroup"
    :save-icon="saveIcon"
    :service="iconService"
    :logged-in="!!profile"
    :size-locked="layoutLocked"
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
  <DesktopLocalSearch v-if="localSearchOpen" :desktop="local" @close="localSearchOpen = false" @open="openSearchEntry" />
  <DesktopGuide v-if="guideOpen" @close="guideOpen = false" />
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
  />
  <DesktopAiDialog v-if="aiDialogOpen" :service="service" @close="aiDialogOpen = false" />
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
    :panel="componentEditing || componentDetail ? '' : 'store'"
    :editing-entry="componentEditing"
    :detail-entry="componentDetail"
    :grid="{ size: layoutMetrics.cell, x: layoutMetrics.gap, y: layoutMetrics.rowGap, column: layoutMetrics.columns }"
    :placement-columns="gridFor(activeGroup).columns"
    :legacy-columns="metrics.columns"
    :canvas-top="canvasTop"
    :service="service"
    :ai-open="aiDialogOpen"
    :share-open="!!shareTarget"
    @change="acceptSnapshot"
    @local-change="onLocalDraftChange"
    @open-ai="openAiDialog"
    @share="shareDetailPlugin"
    @close="closeComponents"
  />
</template>
