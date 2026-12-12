<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { Desktop, Json } from '../native-model'
import { groupGlyph } from './group-icons'
import DesktopItem from './DesktopItem.vue'
import DesktopMenu, { type DesktopMenuItem } from './DesktopMenu.vue'
import DesktopDialog, { type DialogField } from './DesktopDialog.vue'
import DesktopIconDialog from './DesktopIconDialog.vue'
import DesktopConfirm from './DesktopConfirm.vue'
import { scriptNetwork } from '../script-network'
import { renderWebsiteIcon } from '../website-icon-client'
import { folderDialogLayout } from '../../native/icon-size.js'
import {
  activeGroupId,
  addEntry,
  addGroup,
  createEntry,
  findEntry,
  mergeIntoFolder,
  moveEntry,
  moveIntoFolder,
  newId,
  removeEntry,
  removeGroup,
  releaseFolder,
  renameGroup,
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
}>()
const emit = defineEmits<{ change: [snapshot: Desktop] }>()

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
const query = ref('')
const openFolder = ref<DesktopEntry>()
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
const dropTarget = ref('')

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
const entries = computed(() => groupEntries(local.value, activeGroup.value))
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

/** 切换分组时写入 menuActiveId，刷新后停留在同一分组（与原版一致）。 */
function switchGroup(groupId: string) {
  activeGroup.value = groupId
  if (activeGroupId(local.value) !== groupId) commit((desktop) => setActiveGroup(desktop, groupId))
}

/** 提交搜索：按配置决定新标签页还是当前页打开。 */
function submitSearch() {
  const url = searchUrl(engines.value, activeEngine.value, query.value)
  if (!url) return
  if (search.value.blank) window.open(url, '_blank', 'noopener')
  else location.href = url
}
/** 图标打开目标网址；文件夹展开浮层，组件卡片暂不响应。 */
function openEntry(entry: DesktopEntry) {
  if (entry.type === 'folder') {
    openFolder.value = entry
    return
  }
  if (!['icon', 'text'].includes(entry.type) || !entry.url) return
  if (local.value.baseConfig.open && (local.value.baseConfig.open as Record<string, unknown>).iconBlank === false) location.href = entry.url
  else window.open(entry.url, '_blank', 'noopener')
}
/** 文件夹里的子项按普通图标处理，点击后关闭浮层。 */
function openChild(entry: DesktopEntry) {
  openFolder.value = undefined
  openEntry(entry)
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
  if (event.key === 'Escape') {
    openFolder.value = undefined
    engineOpen.value = false
  }
}
function onDesktopPointer(event: MouseEvent) {
  if (!(event.target as HTMLElement).closest('.app-search-box')) engineOpen.value = false
}
onMounted(() => {
  document.addEventListener('keydown', onDesktopKey)
  document.addEventListener('mousedown', onDesktopPointer)
})
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onDesktopKey)
  document.removeEventListener('mousedown', onDesktopPointer)
})

// ---------- 拖拽 ----------
/** 拖拽开始：记录被拖条目，网格与分组都据此接收。 */
function onDragStart(_event: DragEvent, entry: DesktopEntry) {
  dragId.value = entry.id
  dropTarget.value = ''
}
/** 结束拖拽时清空高亮；取消拖拽（Esc）也会触发。 */
function onDragEnd() {
  dragId.value = ''
  dropTarget.value = ''
}
/** 拖到图标上：拖到文件夹则移入，按住 Shift 合并成文件夹，否则插到该条目前。 */
function onDropEntry(event: DragEvent, target: DesktopEntry) {
  const id = dragId.value
  dragId.value = ''
  dropTarget.value = ''
  if (!id || id === target.id) return
  if (target.type === 'folder') commit((desktop) => moveIntoFolder(desktop, id, target.id))
  else if (event.shiftKey) commit((desktop) => mergeIntoFolder(desktop, id, target.id))
  else commit((desktop) => moveEntry(desktop, id, activeGroup.value, target.id))
}
/** 拖到网格空白处：放到当前分组末尾，文件夹里的条目会移出到分组。 */
function onDropBlank(event: DragEvent) {
  event.preventDefault()
  const id = dragId.value
  dragId.value = ''
  dropTarget.value = ''
  if (!id) return
  commit((desktop) => moveEntry(desktop, id, activeGroup.value))
}
/** 拖到侧栏分组：跨分组移动。 */
function onDropGroup(event: DragEvent, group: DesktopGroup) {
  event.preventDefault()
  event.stopPropagation()
  const id = dragId.value
  dragId.value = ''
  dropTarget.value = ''
  if (!id) return
  commit((desktop) => moveEntry(desktop, id, group.id))
}

// ---------- 右键菜单 ----------
type MenuState =
  | { kind: 'entry'; x: number; y: number; entry: DesktopEntry }
  | { kind: 'group'; x: number; y: number; group: DesktopGroup }
  | { kind: 'engine'; x: number; y: number }
  | { kind: 'blank'; x: number; y: number }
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
      { key: 'add-entry', label: '添加图标' },
      { key: 'rename', label: '重命名分组' },
      { key: 'remove-group', label: '删除分组', danger: true, divider: true },
    ]
  return [
    { key: 'add-entry', label: '添加图标' },
    { key: 'add-group', label: '新建分组' },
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
  menu.value = { kind: 'entry', x: event.clientX, y: event.clientY, entry }
}
/** 分组右键：添加图标、重命名、删除。 */
function openGroupMenu(event: MouseEvent, group: DesktopGroup) {
  event.preventDefault()
  menu.value = { kind: 'group', x: event.clientX, y: event.clientY, group }
}
/** 空白处右键：添加图标或新建分组。 */
function openBlankMenu(event: MouseEvent) {
  if ((event.target as HTMLElement).closest('.app-item, .app-group-item')) return
  event.preventDefault()
  menu.value = { kind: 'blank', x: event.clientX, y: event.clientY }
}
/** 搜索引擎下拉：点引擎按钮展开，选中即切换。 */
const engineOpen = ref(false)
function openEngineMenu() {
  engineOpen.value = !engineOpen.value
}
/** 切换引擎同步保存，刷新后保留选择，与参考页一致。 */
function selectEngine(key: string) {
  activeEngine.value = key
  commit((desktop) => {
    desktop.baseConfig.useSearch = key
  })
  engineOpen.value = false
}
/** 引擎管理仍走自有快照，避免只改变本次渲染。 */
function removeEngine(key: string) {
  commit((desktop) => {
    desktop.baseConfig.searchEngine = (desktop.baseConfig.searchEngine as Record<string, Json>[]).filter((engine) => engine.key !== key)
  })
}
function addEngine() {
  engineOpen.value = false
  dialog.value = {
    title: '添加搜索引擎',
    deletable: false,
    fields: [
      { key: 'name', label: '名称', value: '' },
      { key: 'href', label: '搜索地址', value: '', placeholder: 'https://example.com/search?q=' },
    ],
    apply: (values) =>
      commit((desktop) => {
        const list = desktop.baseConfig.searchEngine as Json[]
        list.push({ key: newId(), title: values.name, href: values.href })
      }),
  }
}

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
  if (entry.type === 'icon' || entry.type === 'text') {
    const source = findEntry(local.value, entry.id)?.node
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
  dialog.value = {
    title: '新建分组',
    fields: [{ key: 'name', label: '名称', value: '', placeholder: '分组名称' }],
    deletable: false,
    apply: (values) =>
      commit((desktop) => {
        const id = addGroup(desktop, values.name)
        setActiveGroup(desktop, id)
        activeGroup.value = id
      }),
  }
}
/** 重命名分组。 */
function editGroupName(group: DesktopGroup) {
  menu.value = undefined
  dialog.value = {
    title: '重命名分组',
    fields: [{ key: 'name', label: '名称', value: group.name }],
    deletable: false,
    apply: (values) => commit((desktop) => renameGroup(desktop, group.id, values.name)),
  }
}
/** 删除条目并关闭可能打开的文件夹浮层。 */
function removeById(id: string) {
  menu.value = undefined
  dialog.value = undefined
  if (openFolder.value?.id === id) openFolder.value = undefined
  commit((desktop) => removeEntry(desktop, id))
}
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
  if (key === 'remove-group' && state.kind === 'group') return deleteGroup(state.group)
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

/** 主题面板色：亮色 #ffffff、暗色 #1c1c1e，取自参考样式变量 --d-bg-panel。 */
const theme = computed(() => {
  const config = local.value.baseConfig.theme as Record<string, unknown> | undefined
  const mode = typeof config?.mode === 'string' ? config.mode : 'light'
  return mode === 'dark' ? { panel: '#1c1c1e', label: '#fff' } : { panel: '#ffffff', label: '#1c1c1e' }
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
  '--alpha-color': '0, 0, 0',
  '--alpha-bg': '255, 255, 255',
  '--d-main': '#222',
  '--img-bg': '0, 0, 0',
  '--img-text': '#fff',
  '--sidebar-opacity': String(appearance.value.sidebarOpacity),
  '--d-label': theme.value.label,
  '--d-bg-panel': theme.value.panel,
  '--d-label-3': 'rgba(60, 60, 67, .3)',
  '--primary-color': '#1890ff',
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
  <section class="own-desktop" :style="rootStyle" @contextmenu="openBlankMenu">
    <img v-if="wallpaper" class="own-wallpaper" :src="wallpaper" alt="" aria-hidden="true" />
    <div class="own-mask" :style="{ background: `rgba(0,0,0,${mask})` }" aria-hidden="true" />
    <div
      id="app-sidebar"
      class="app-sidebar fixed top-0 bottom-0"
      :class="['is-' + appearance.placement, { 'is-autoHide': appearance.autoHide, active: sidebarActive }]"
      @mouseenter="sidebarActive = true"
      @mouseleave="sidebarActive = false"
      data-v-4f9cb841
      :style="{ width: metrics.sidebar + 'px' }"
    >
      <div class="app-sidebar-body text-center text-xs flex flex-col justify-center size-full" data-v-4f9cb841>
        <div class="app-sidebar-avatar" data-v-4f9cb841>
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
              @dragover.prevent
              @drop="onDropGroup($event, group)"
            >
              <div class="opacity-60" :title="group.name" data-v-4f9cb841>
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
            <li class="app-group-item select-none" data-v-4f9cb841 id="appGroupAdd" @click="createGroup">
              <i class="d-icon f20 opacity-60" data-v-4f9cb841 data-v-761339c4>
                <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                  <path d="M12 5v14" />
                  <path d="M5 12h14" />
                </svg>
              </i>
            </li>
          </ul>
        </div>
        <div class="app-sidebar-setting d-flex-center opacity-60" data-v-4f9cb841>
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
    <div id="app-main" class="app-main relative h-full flex flex-col" data-v-2dc54a20>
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
          <form class="se-form relative overflow-hidden flex items-center" data-v-e4fcc6ab @submit.prevent="submitSearch">
            <div id="searchEngineBtn" class="se-engine-btn" data-v-e4fcc6ab @click="openEngineMenu">
              <img class="se-icon" data-v-e4fcc6ab :src="engineIcon(activeEngine)" alt="" :style="{ width: '20px', height: '20px' }" />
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
              v-model="query"
              type="text"
              class="se-input w-full h-full f14 bg-transparent leading-5"
              data-v-e4fcc6ab
              autocomplete="off"
              maxlength="220"
              placeholder="输入搜索内容"
            />
            <div class="se-clear flex cursor-pointer" :class="{ active: !!query }" data-v-e4fcc6ab @click="query = ''">
              <i class="d-icon select-icon f20" data-v-e4fcc6ab data-v-761339c4>
                <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                  <path v-for="(path, index) in CLEAR_PATHS" :key="index" :d="path" />
                </svg>
              </i>
            </div>
            <button type="submit" class="se-submit" data-v-e4fcc6ab>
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
          </div>
        </div>
      </div>
      <!-- 网格层级沿用原版：外层分配剩余高度，内层独立滚动，避免 flex 压缩头部。 -->
      <div id="app-icon-grid-wrap" class="app-icon-grid-wrap flex-1" data-v-8a77cb07 data-v-2dc54a20 style="flex: 1 1 0%">
        <div class="app-icon-grid h-full overflow-hidden" data-v-8a77cb07>
          <ul class="app-icon-wrap relative h-full" data-v-8a77cb07>
            <li class="app-icon-item" data-v-8a77cb07 :name="activeGroup" style="transform: translateY(0px) scale(1)">
              <div
                class="w-full h-full d-scrollbar-hide overflow-hidden overflow-y-auto icon-grid-scroll"
                :id="'app-grid_' + activeGroup"
                scene="icon"
                :style="{
                  '--app-grid-width': metrics.width + 'px',
                  '--app-grid-template-columns': `repeat(${metrics.columns}, ${metrics.cell}px)`,
                  '--app-grid-auto-rows': metrics.cell + 'px',
                  pointerEvents: 'auto',
                }"
              >
                <main class="app-grid" data-layout="dense" :data-dragroot="activeGroup" @dragover.prevent @drop="onDropBlank">
                  <DesktopItem
                    v-for="entry in entries"
                    :key="entry.id"
                    :entry="entry"
                    :cell="metrics.cell"
                    :gap="metrics.gap"
                    :radius="metrics.radius"
                    :name-size="iconConfig.nameSize"
                    :name-color="iconConfig.nameColor"
                    :class="{ 'is-dragging': dragId === entry.id, 'is-drop-target': dropTarget === entry.id }"
                    :style="{
                      gridArea: `span ${entrySpan(entry).rows} / span ${Math.min(entrySpan(entry).cols, metrics.columns)}`,
                      width:
                        Math.min(entrySpan(entry).cols, metrics.columns) * metrics.cell +
                        (Math.min(entrySpan(entry).cols, metrics.columns) - 1) * metrics.gap +
                        'px',
                      height: entrySpan(entry).rows * metrics.cell + (entrySpan(entry).rows - 1) * metrics.rowGap + 'px',
                    }"
                    @open="openEntry"
                    @menu="openEntryMenu"
                    @dragstart="onDragStart"
                    @dragend="onDragEnd"
                    @drop="onDropEntry"
                    @dragover.prevent="dropTarget = entry.id"
                    @dragleave="dropTarget = ''"
                  />
                </main>
              </div>
            </li>
          </ul>
        </div>
      </div>
    </div>
    <!-- 原版文件夹弹层：透明标题、磨砂遮罩和自适应子项网格。 -->
    <div v-if="openFolder" class="el-overlay icon-dialog-model el-modal-dialog" style="z-index: 2004">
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
                @dragover.prevent
                @drop="onDropBlank"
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
                  @dragstart="onDragStart"
                  @dragend="onDragEnd"
                  @drop="onDropEntry"
                  @dragover.prevent="dropTarget = child.id"
                  @dragleave="dropTarget = ''"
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
  </section>
</template>
