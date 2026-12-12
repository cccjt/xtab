<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { Folder } from 'lucide-vue-next'
import type { Desktop, Json } from '../native-model'
import { groupGlyph } from './group-icons'
import DesktopItem from './DesktopItem.vue'
import DesktopMenu, { type DesktopMenuItem } from './DesktopMenu.vue'
import DesktopDialog, { type DialogField } from './DesktopDialog.vue'
import {
  activeGroupId,
  addEntry,
  addGroup,
  createEntry,
  mergeIntoFolder,
  moveEntry,
  moveIntoFolder,
  newId,
  removeEntry,
  removeGroup,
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
const viewportWidth = ref(typeof window === 'undefined' ? 1440 : window.innerWidth)
const dragId = ref('')
const dropTarget = ref('')

/** 视口变化时重新计算列数与格子尺寸，与参考实现同一套 resize 逻辑。 */
function measure() {
  viewportWidth.value = window.innerWidth
}

let timer: ReturnType<typeof setInterval> | undefined,
  fontLink: HTMLLinkElement | undefined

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
  if (entry.type !== 'icon' || !entry.url) return
  if (local.value.baseConfig.open && (local.value.baseConfig.open as Record<string, unknown>).iconBlank === false)
    location.href = entry.url
  else window.open(entry.url, '_blank', 'noopener')
}
/** 文件夹里的子项按普通图标处理，点击后关闭浮层。 */
function openChild(entry: DesktopEntry) {
  openFolder.value = undefined
  openEntry(entry)
}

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
  if (state.kind === 'engine')
    return engines.value.map((engine) => ({ key: 'engine:' + engine.key, label: engine.title }))
  if (state.kind === 'entry')
    return [
      { key: 'open', label: '打开' },
      { key: 'edit', label: '编辑' },
      { key: 'copy', label: '复制' },
      { key: 'remove', label: '删除', danger: true, divider: true },
    ]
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
  if ((event.target as HTMLElement).closest('.own-entry, .own-group')) return
  event.preventDefault()
  menu.value = { kind: 'blank', x: event.clientX, y: event.clientY }
}
/** 搜索引擎下拉：点引擎按钮展开，选中即切换。 */
function openEngineMenu(event: MouseEvent) {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  menu.value = { kind: 'engine', x: rect.left, y: rect.bottom + 6 }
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
  dialog.value = {
    title: '添加图标',
    fields: [
      { key: 'name', label: '名称', value: '', placeholder: '名称' },
      { key: 'url', label: '网址', value: '', placeholder: 'https://' },
    ],
    deletable: false,
    apply: (values) =>
      commit((desktop) => {
        addEntry(desktop, activeGroup.value, createEntry(values.name, values.url))
      }),
  }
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
    return openEntry(state.entry)
  }
  if (key === 'edit' && state.kind === 'entry') return editEntry(state.entry)
  if (key === 'copy' && state.kind === 'entry') return copyEntry(state.entry)
  if (key === 'remove' && state.kind === 'entry') return removeById(state.entry.id)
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
  '--icon-gap-x': metrics.value.gap + 'px',
  '--icon-gap-y': metrics.value.gap + 'px',
  '--icon-max-width': metrics.value.maxWidth + 'px',
  '--icon-name': 'block',
  '--icon-nameColor': iconConfig.value.nameColor,
  '--icon-nameSize': iconConfig.value.nameSize + 'px',
  '--icon-opacity': '1',
  '--time-size': clock.value.size + 'px',
  '--time-font': 'HarmonyOS_Sans',
  '--time-color': clock.value.color,
  '--time-fontWeight': '400',
  '--time-month': 'inline',
  '--time-week': 'inline',
  '--time-lunar': 'inline',
  '--time-sec': clock.value.second ? 'inline' : 'none',
  '--alpha-color': '0, 0, 0',
  '--alpha-bg': '255, 255, 255',
  '--d-main': '#222',
  '--img-bg': '0, 0, 0',
  '--img-text': '#fff',
  '--sidebar-opacity': '0.4',
  '--d-label': theme.value.label,
  '--d-bg-panel': theme.value.panel,
  '--d-label-3': 'rgba(60, 60, 67, .3)',
  '--primary-color': '#1890ff',
  '--search-height': searchMetrics.value.height + 'px',
  '--search-radius': searchMetrics.value.radius + 'px',
  '--search-bgColor': `rgba(var(--alpha-bg), ${searchMetrics.value.alpha})`,
  '--wall-blur': '0px',
  '--wall-mask': String(mask.value),
  '--own-panel': theme.value.panel,
  '--own-label': theme.value.label,
}))

/** 搜索引擎图标：使用参考资源里的同名图标（离线资源映射里的 search/*.svg）。 */
const ENGINE_ICONS: Record<string, string> = {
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
      class="app-sidebar fixed top-0 bottom-0 is-left"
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
                <svg
                  viewBox="0 0 24 24"
                  width="24"
                  height="24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                >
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
                  d="M10.325 4.317c.426 -1.756 2.924 -1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543 -.94 3.31 .826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756 .426 1.756 2.924 0 3.35a1.724 1.724 0 0 0 -1.066 2.573c.94 1.543 -.826 3.31 -2.37 2.37a1.724 1.724 0 0 0 -2.572 1.065c-.426 1.756 -2.924 1.756 -3.35 0a1.724 1.724 0 0 0 -2.573 -1.066c-1.543 .94 -3.31 -.826 -2.37 -2.37a1.724 1.724 0 0 0 -1.065 -2.572c-1.756 -.426 -1.756 -2.924 0 -3.35a1.724 1.724 0 0 0 1.066 -2.573c-.94 -1.543 .826 -3.31 2.37 -2.37c1 .608 2.296 .07 2.572 -1.065"
                />
                <path d="M9 12a3 3 0 1 0 6 0a3 3 0 1 0 -6 0" />
              </svg>
            </i>
          </p>
        </div>
      </div>
    </div>
    <div class="app-main relative h-full flex flex-col" data-v-2dc54a20>
      <div class="app-header relative" data-v-13f94160 data-v-2dc54a20 style="margin-top: 0vh" />
      <div class="app-date-box ac xtab-date" data-v-8a8d9430 data-v-2dc54a20 style="font-family: auto">
        <div class="app-time" data-v-8a8d9430 :style="{ color: clock.color }">
          <time class="hh" data-v-8a8d9430>{{ parts.hour }}</time
          ><span class="colon" data-v-8a8d9430>:</span><time class="mm" data-v-8a8d9430>{{ parts.minute }}</time
          ><span class="colon" data-v-8a8d9430 :style="{ display: clock.second ? 'inline' : 'none' }">:</span
          ><span class="sec" data-v-8a8d9430>{{ parts.second }}</span>
        </div>
        <div class="app-date" data-v-8a8d9430>
          <span class="time-month" data-v-8a8d9430>{{ dateLine.monthDay }}</span
          ><span class="time-week" data-v-8a8d9430>{{ dateLine.week }}</span
          ><span class="time-lunar" data-v-8a8d9430>{{ dateLine.lunar }}</span>
        </div>
      </div>
      <div id="app-search-wrap" class="w-full" data-v-e4fcc6ab data-v-2dc54a20>
        <div class="app-search-box relative" data-v-e4fcc6ab>
          <form class="se-form relative overflow-hidden flex items-center" data-v-e4fcc6ab @submit.prevent="submitSearch">
            <div id="searchEngineBtn" class="se-engine-btn" data-v-e4fcc6ab @click="openEngineMenu">
              <img
                class="se-icon"
                data-v-e4fcc6ab
                :src="engineIcon(activeEngine)"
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
              v-model="query"
              type="text"
              class="se-input w-full h-full f14 bg-transparent leading-5"
              data-v-e4fcc6ab
              autocomplete="off"
              maxlength="220"
              placeholder="输入搜索内容"
            />
            <div
              class="se-clear flex cursor-pointer"
              :class="{ active: !!query }"
              data-v-e4fcc6ab
              @click="query = ''"
            >
              <i class="d-icon select-icon f20" data-v-e4fcc6ab data-v-761339c4>
                <svg
                  viewBox="0 0 24 24"
                  width="24"
                  height="24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                >
                  <path v-for="(path, index) in CLEAR_PATHS" :key="index" :d="path" />
                </svg>
              </i>
            </div>
            <button type="submit" class="se-submit" data-v-e4fcc6ab>
              <i class="d-icon select-icon f20" data-v-e4fcc6ab data-v-761339c4>
                <svg
                  viewBox="0 0 24 24"
                  width="24"
                  height="24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                >
                  <path v-for="(path, index) in SEARCH_PATHS" :key="index" :d="path" />
                </svg>
              </i>
            </button>
          </form>
        </div>
      </div>
      <div
        class="own-grid-wrap"
        :style="{ width: `min(100vw, ${metrics.maxWidth}px)`, padding: `0 ${metrics.sidebar}px` }"
      >
        <div
          class="own-grid"
          :style="{
            width: metrics.width + 'px',
            gridTemplateColumns: `repeat(${metrics.columns}, ${metrics.cell}px)`,
            gridAutoRows: `${metrics.cell}px`,
            gap: `${metrics.gap}px`,
          }"
          @dragover.prevent
          @drop="onDropBlank"
        >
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
            :style="{ gridColumn: `span ${entrySpan(entry).cols}`, gridRow: `span ${entrySpan(entry).rows}` }"
            @open="openEntry"
            @menu="openEntryMenu"
            @dragstart="onDragStart"
            @dragend="onDragEnd"
            @drop="onDropEntry"
            @dragover.prevent="dropTarget = entry.id"
            @dragleave="dropTarget = ''"
          />
          <p v-if="!entries.length" class="own-empty">这个分组还是空的，右键添加图标。</p>
        </div>
      </div>
    </div>
    <div v-if="openFolder" class="own-folder-overlay" @click.self="openFolder = undefined">
      <section class="own-folder" role="dialog" aria-modal="true" :aria-label="openFolder.name">
        <header>
          <span><Folder :size="16" aria-hidden="true" />{{ openFolder.name }}</span>
          <button aria-label="关闭文件夹" @click="openFolder = undefined">×</button>
        </header>
        <div class="own-folder-list" @dragover.prevent @drop="onDropBlank">
          <DesktopItem
            v-for="child in openFolder.children"
            :key="child.id"
            :entry="child"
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
        </div>
      </section>
    </div>
    <DesktopMenu
      v-if="menu"
      :x="menu.x"
      :y="menu.y"
      :items="menuItems"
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
  </section>
</template>
