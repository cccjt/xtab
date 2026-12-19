<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch, type ObjectDirective } from 'vue'
import { createDesktop, type Desktop, type Json } from '../native-model'
import { listLocalWallpapers, saveLocalWallpaper, removeLocalWallpaper, LOCAL_WALLPAPER_LIMIT } from './wallpaper-local'
import WallpaperIcon from './wallpaper-icon.vue'
import WallpaperConfirm from './wallpaper-confirm.vue'
import { wallpaperGradients } from './wallpaper-gradients'
import { clockConfig, clockParts, lunarText, searchConfig } from './layout'
import { SettingsColor, SettingsSlider } from './settings-controls'
import { useMediaImages } from './media-images'
import { resolveWallpaperItem } from './wallpaper-item-media'
import { hasPersistedRemoteMedia } from '../remote-media-cache'
import {
  applyDesktopWallpaper,
  defaultWallpaperLibraries,
  defaultWallpaperPickerService,
  favoriteWallpaperLibrary,
  loadWallpaperLibraries,
  loadWallpaperPage,
  mergeFavoriteWallpapers,
  normalizeUploadedWallpapers,
  preloadPickerWallpaper,
  type WallpaperCategory,
  type WallpaperItem,
  type WallpaperLibrary,
  type WallpaperPickerService,
} from './wallpaper-picker'

const props = defineProps<{ desktop: Desktop; service?: WallpaperPickerService; namespace?: string }>()
const emit = defineEmits<{ change: [desktop: Desktop]; close: [] }>()
const category = ref<WallpaperCategory>('color')
const dialogElement = ref<HTMLElement>()
const rows = ref<WallpaperItem[]>([]),
  page = ref(1),
  more = ref(false),
  loading = ref(false),
  error = ref(''),
  applying = ref('')
const bingToday = ref<WallpaperItem & { copyright: string; urlbase: string }>()
const fullscreen = ref(false),
  setting = ref(false),
  preview = ref(-1),
  showDesktop = ref(true),
  colorGroup = ref(''),
  customColor = ref(''),
  onlineUrl = ref('')
/** 窄屏（≤720px）强制全屏，左侧壁纸分类收成标题栏按钮打开的抽屉。 */
const narrow = ref(typeof window !== 'undefined' && window.innerWidth <= 720)
const categoryMenuOpen = ref(false)
const expanded = computed(() => fullscreen.value || narrow.value)
const categoryFilter = ref(''),
  random = ref(false),
  fileInput = ref<HTMLInputElement>(),
  uploadBusy = ref(false)
const local = shallowRef(props.desktop)
const namespace = computed(() => props.namespace || 'guest')
const localCount = computed(() => rows.value.filter((item) => item.localPath).length)
const onlineBackup = computed(() => local.value.storage.wallpaperOnlineFromCloud as Record<string, Json> | undefined)
let uploadLocalOnly = false
const service = computed(() => props.service || defaultWallpaperPickerService)
const officialAdmin = ref(false),
  officialUploadBusy = ref(false),
  officialSort = ref('updateTime')
const officialSource = ref<'xtab' | 'douyin'>('xtab')
// 壁纸库左侧菜单由后台动态下发；接口不可用时继续使用内置项。
const libraries = ref<WallpaperLibrary[]>([...defaultWallpaperLibraries])
/** 打开时默认选中左侧菜单第一项，避免初始停在非首项的分类。 */
const activeLibraryId = ref(defaultWallpaperLibraries[0]?.id || '')
/** 实际渲染的左侧菜单：后台菜单 + 固定在最底部的我的收藏。 */
const wallpaperMenu = computed(() => [...libraries.value, favoriteWallpaperLibrary])
/** 当前选中的壁纸库；取图参数与数据源配置都从这里读取。 */
const activeLibrary = computed(() => wallpaperMenu.value.find((item) => item.id === activeLibraryId.value))
const douyinType = ref<'all' | 'static' | 'dynamic'>('all')
const douyinTag = ref('0'),
  douyinCursor = ref(0)
const douyinTags = ref<{ id: string; name: string }[]>([])
const pendingDelete = ref<{ item: WallpaperItem; official: boolean }>()
const deleteMessage = computed(() => {
  const pending = pendingDelete.value
  if (!pending) return ''
  if (pending.official) return `删除后无法恢复，确定删除「${pending.item.name || '官方壁纸'}」？`
  return wall.value.src === (pending.item.localPath || pending.item.src)
    ? '正在使用这张壁纸，删除后会换成其他本地壁纸；没有其他壁纸时恢复默认壁纸。'
    : '删除后无法恢复。'
})
const wall = computed(() => (local.value.baseConfig.wallpaper || {}) as Record<string, Json>)
const rotationIntervals = [1, 2, 4, 16, 24]
const rotationInterval = computed(() => (Number(wall.value.time) > 0 ? Number(wall.value.time) : Number(wall.value.rotationInterval) || 1))
const colorGroups = ['', ...new Set(wallpaperGradients.flatMap((item) => item.group))]
const colors = [
  '#ffffff',
  '#3b78dc',
  '#00afc7',
  '#3b4ba8',
  '#8d24a0',
  '#008b7d',
  '#0f9251',
  '#bbc934',
  '#e2a600',
  '#c83e32',
  '#704f42',
  '#58727f',
]
const filters = [
  { name: '热门', id: '' },
  { name: '4K', id: '4k' },
  { name: '风景', id: 'landscape' },
  { name: '自然', id: 'nature' },
  { name: '日漫', id: 'anime' },
  { name: '极简', id: 'minimal' },
  { name: '图案', id: 'pattern' },
  { name: 'Cosplay', id: 'cosplay' },
]
const cards = computed<WallpaperItem[]>(() =>
  category.value === 'color'
    ? wallpaperGradients
        .filter((item) => !colorGroup.value || item.group.includes(colorGroup.value))
        .map((item) => {
          const src = `linear-gradient(${item.deg}deg,${item.gradient.map((stop) => `${stop.color} ${stop.pos}%`).join(', ')})`
          return { id: item.index, name: item.name, src, thumb: src, type: 3, source: 'color' }
        })
    : rows.value,
)
const previewItems = computed(() => (category.value === 'bing' && bingToday.value ? [bingToday.value, ...cards.value] : cards.value))
const currentPreview = computed(() => previewItems.value[preview.value])
const visibleMedia = ref<string[]>([])
const previewMedia = ref({ src: '', thumb: '', type: 1 })
let previewGeneration = 0
const mediaObservers = new WeakMap<Element, IntersectionObserver>()
/** 卡片接近视口后仅加载封面；无封面视频只在主动预览或选择时下载。 */
function observeMedia(element: Element, path: string) {
  mediaObservers.get(element)?.disconnect()
  if (!path) return
  const load = () => {
    if (!visibleMedia.value.includes(path)) visibleMedia.value = [...visibleMedia.value, path]
    mediaObservers.get(element)?.disconnect()
  }
  if (typeof IntersectionObserver === 'undefined') {
    load()
    return
  }
  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) load()
    },
    { rootMargin: '150px' },
  )
  mediaObservers.set(element, observer)
  observer.observe(element)
}
const vObserveMedia: ObjectDirective<Element, string> = {
  mounted: (element, binding) => observeMedia(element, binding.value),
  updated: (element, binding) => {
    if (binding.value !== binding.oldValue) observeMedia(element, binding.value)
  },
  unmounted: (element) => mediaObservers.get(element)?.disconnect(),
}
/** 大预览解析本地文件和官方签名，显示地址始终与保存的选择分离。 */
watch(currentPreview, async (item) => {
  const generation = ++previewGeneration
  previewMedia.value = { src: '', thumb: '', type: item?.type || 1 }
  if (!item || item.type === 3) return
  try {
    const { media } = await resolveWallpaperItem(item, namespace.value)
    if (generation === previewGeneration) previewMedia.value = media
  } catch (reason) {
    if (generation === previewGeneration) error.value = reason instanceof Error ? reason.message : '壁纸加载失败'
  }
})
const galleryMode = computed(() => ['commons', 'picsum'].includes(category.value))
const now = ref(new Date())
const clock = computed(() => clockParts(now.value, clockConfig(local.value).hour24, false))
const lunar = computed(() => lunarText(now.value))
const previewEngine = computed(
  () =>
    ({ baidu: '/media/offline/71aec2c8a89d44f0.svg', bing: '/media/offline/84f188bef706a074.svg' })[
      searchConfig(local.value).active as 'baidu' | 'bing'
    ] || '/media/offline/cd26d57de65ec6a7.svg',
)
const cardMedia = useMediaImages(() => [...visibleMedia.value, previewEngine.value])
let requestId = 0,
  timer: ReturnType<typeof setInterval> | undefined
let alive = true
let filling = false
let dragStart: { x: number; y: number; left: number; top: number } | undefined
const offset = ref({ x: 0, y: 0 })
const scrollElement = ref<HTMLElement>()
const tabsElement = ref<HTMLElement>()
const tabsIndicator = ref({ top: 0, height: 37 })
/** 原版按真实页签 offsetTop/clientHeight 更新指示条，避免字体行高造成累计漂移。 */
async function updateTabsIndicator() {
  await nextTick()
  const active = tabsElement.value?.querySelector<HTMLElement>('.d-tabs-item.active')
  tabsIndicator.value = { top: active?.offsetTop || 0, height: active?.clientHeight || 37 }
}
watch(
  () => props.desktop,
  (value) => {
    local.value = value
  },
)

/** 快速切分类时只接收最后一次响应；失败保留当前页，可原页重试。 */
async function load(target = 1, append = false) {
  const id = ++requestId
  loading.value = true
  error.value = ''
  try {
    let result
    if (category.value === 'local') {
      // 游客正常展示本机清单；云端列表无权限不阻断本地上传。
      const [device, cloud] = await Promise.allSettled([
        listLocalWallpapers(namespace.value),
        loadWallpaperPage('local', 1, service.value, '', false, 'updateTime', undefined, activeLibrary.value),
      ])
      const localItems = device.status === 'fulfilled' ? device.value : []
      const remoteIds = new Set(localItems.map((item) => item.remoteId).filter(Boolean))
      const cloudItems = cloud.status === 'fulfilled' ? cloud.value.items.filter((item) => !remoteIds.has(item.id)) : []
      if (device.status === 'rejected') throw device.reason
      result = { items: [...localItems, ...cloudItems], hasMore: false }
    } else if (category.value === 'userCollect') {
      // 我的收藏 = 收藏记录 + 本人上传壁纸；仅首屏合并上传项，后续分页继续取收藏。
      const listing = loadWallpaperPage('userCollect', target, service.value, '', false, 'updateTime', undefined, activeLibrary.value)
      if (target !== 1 || append) result = await listing
      else {
        const [favorites, uploads] = await Promise.allSettled([listing, service.value.request({ action: 'mine' })])
        if (favorites.status === 'rejected') throw favorites.reason
        result = {
          ...favorites.value,
          items: mergeFavoriteWallpapers(
            favorites.value.items,
            uploads.status === 'fulfilled' ? normalizeUploadedWallpapers(uploads.value) : [],
          ),
        }
      }
    } else if (category.value === 'bing') {
      const [listing, today] = await Promise.allSettled([
        loadWallpaperPage('bing', target, service.value, '', false, 'updateTime', undefined, activeLibrary.value),
        service.value.request({ action: 'bingToday', ...(activeLibrary.value?.id ? { libraryId: activeLibrary.value.id } : {}) }),
      ])
      if (id !== requestId) return
      if (today.status === 'fulfilled') {
        const value = today.value as Record<string, unknown>
        if (value.fullSrc)
          bingToday.value = {
            id: 'bing-today',
            src: String(value.fullSrc),
            thumb: String(value.fullSrc) + '&w=360&h=202',
            name: String(value.enddate || ''),
            type: 0,
            source: 'bing',
            copyright: String(value.copyright || ''),
            urlbase: String(value.urlbase || ''),
          }
      }
      if (listing.status === 'rejected') throw listing.reason
      result = listing.value
    } else
      result = await loadWallpaperPage(category.value, target, service.value, categoryFilter.value, random.value, officialSort.value, {
        source: officialSource.value,
        cursor: append ? douyinCursor.value : 0,
        tag: douyinTag.value,
        type: douyinType.value,
      }, activeLibrary.value)
    if (id !== requestId) return
    // 热榜更新可能跨页重复，按来源内身份去重且保留当前已显示的条目。
    rows.value = append ? [...new Map([...rows.value, ...result.items].map((item) => [item.id, item])).values()] : result.items
    if (result.cursor !== undefined) douyinCursor.value = result.cursor
    if (result.tags) douyinTags.value = result.tags
    page.value = target
    more.value = result.hasMore
    void fillGallery()
  } catch (reason) {
    if (id === requestId) error.value = reason instanceof Error ? reason.message : '壁纸加载失败'
  } finally {
    if (id === requestId) loading.value = false
  }
}
/** 应用当前壁纸库的默认筛选：Wallhaven 分类/排序与抖音类型/排序，其余数据源保持默认。 */
function applyLibraryConfig() {
  const config = activeLibrary.value?.config || {}
  const configCategory = typeof config.category === 'string' ? config.category : ''
  categoryFilter.value = category.value === 'wallhaven' && filters.some((item) => item.id === configCategory) ? configCategory : ''
  random.value = category.value === 'wallhaven' && config.sort === 'random'
  const douyin = officialSource.value === 'douyin'
  const configType = typeof config.type === 'string' ? config.type : ''
  douyinType.value = douyin && ['all', 'static', 'dynamic'].includes(configType) ? configType as 'all' | 'static' | 'dynamic' : 'all'
  officialSort.value = douyin ? (config.sort === 'latest' ? 'updateTime' : 'useTotal') : 'updateTime'
}
watch(category, () => {
  void updateTabsIndicator()
  rows.value = []
  page.value = 1
  preview.value = -1
  applyLibraryConfig()
  if (category.value === 'video') {
    void checkOfficialPermission()
  }
  void load()
})
/** 管理员入口只由真实权限接口开启，失败按普通用户展示。 */
async function checkOfficialPermission() {
  officialAdmin.value = false
  try {
    const result = (await service.value.request({ action: 'officialPermission' })) as { admin?: boolean }
    if (alive && category.value === 'video') officialAdmin.value = !!result?.admin
  } catch {
    /* 维护权限查询失败不阻断公开列表。 */
  }
}
/** 原版切换最新/最热时从第一页重新加载，参数归图库组件所有。 */
function sortOfficial(value: string) {
  officialSort.value = value
  if (officialSource.value === 'douyin') resetOfficialList()
  else void load()
}
/** 来源或筛选改变即清空旧卡片并使在途响应失效，失败只能重试新条件第一页。 */
function resetOfficialList() {
  rows.value = []
  page.value = 1
  more.value = false
  preview.value = -1
  douyinCursor.value = 0
  void load()
}
/** 后台菜单读取成功后才替换内置项；当前分类被删除或隐藏时切到第一项。 */
async function loadLibraries() {
  try {
    const list = await loadWallpaperLibraries(service.value)
    if (!alive) return
    // 接口成功但为空时只保留固定的我的收藏，不回退内置菜单，尊重后台的隐藏与删除。
    libraries.value = list
    // 当前分组仍存在就保留，否则固定回到左侧菜单第一项。
    const current = wallpaperMenu.value.find((item) => item.id === activeLibraryId.value)
    if (current) {
      chooseLibrary(current)
      return
    }
    chooseLibrary(list[0] || favoriteWallpaperLibrary)
  } catch {
    /* 菜单接口失败不阻断壁纸加载，继续使用内置菜单。 */
  }
}
/** 选择壁纸库：应用该分组的默认筛选；分类或数据源变化时按既有流程重置并加载。 */
function chooseLibrary(item: WallpaperLibrary) {
  categoryMenuOpen.value = false
  const changed = activeLibraryId.value !== item.id
  const sourceChanged = officialSource.value !== item.officialSource
  activeLibraryId.value = item.id
  officialSource.value = item.officialSource
  if (category.value !== item.category) {
    category.value = item.category
    return
  }
  // 重复点击当前分组只更新指示条，保留用户已选的排序/筛选。
  if (!changed && !sourceChanged) {
    void updateTabsIndicator()
    return
  }
  applyLibraryConfig()
  resetOfficialList()
}
/** 官方图片直接上传，MP4 可选封面；取消封面选择也可上传无封面视频。 */
function chooseOfficialUpload() {
  if (officialSource.value !== 'xtab' || !officialAdmin.value || officialUploadBusy.value) return
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'image/jpeg,image/png,image/webp,video/mp4'
  input.onchange = () => {
    const file = input.files?.[0]
    if (!file) return
    if (file.type.startsWith('image/')) {
      void uploadOfficial(file, null)
      return
    }
    const cover = document.createElement('input')
    cover.type = 'file'
    cover.accept = 'image/jpeg,image/png,image/webp'
    cover.onchange = () => {
      void uploadOfficial(file, cover.files?.[0] || null)
    }
    cover.addEventListener(
      'cancel',
      () => {
        void uploadOfficial(file, null)
      },
      { once: true },
    )
    cover.click()
  }
  input.click()
}
/** 上传完成刷新当前官方列表，页面已关闭则不再修改本地状态。 */
async function uploadOfficial(file: File, cover: File | null) {
  if (officialUploadBusy.value) return
  officialUploadBusy.value = true
  try {
    await (service.value.uploadOfficial || defaultWallpaperPickerService.uploadOfficial!)(
      file,
      cover,
      file.name.replace(/\.(mp4|jpe?g|png|webp)$/i, ''),
    )
    if (alive && category.value === 'video') await load()
  } catch (reason) {
    if (alive) error.value = String(reason instanceof Error ? reason.message : reason).slice(0, 120)
  } finally {
    officialUploadBusy.value = false
  }
}

/** 切换分类条件后重新请求，避免模板多语句被格式化成无效表达式。 */
function chooseFilter(id: string) {
  categoryFilter.value = id
  void load()
}
function toggleRandom() {
  random.value = !random.value
  void load()
}
/** 成功选中后交给宿主统一保存，不直接改传入快照。 */
function commit(snapshot: Desktop) {
  if (!alive) return
  local.value = snapshot
  emit('change', snapshot)
}
async function select(item: WallpaperItem) {
  if (applying.value) return
  applying.value = item.id
  error.value = ''
  try {
    const resolved = item.type === 3 ? { item, media: item } : await resolveWallpaperItem(item, namespace.value)
    await preloadPickerWallpaper({ ...resolved.item, ...resolved.media })
    if (item.source === 'douyin' && !(await hasPersistedRemoteMedia(resolved.item.src, namespace.value)))
      throw Error('壁纸未能保存到本机，请检查浏览器存储空间后重试')
    commit(applyDesktopWallpaper(local.value, resolved.item))
    preview.value = -1
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '壁纸加载失败'
  } finally {
    applying.value = ''
  }
}
/** 纯色和渐变与原版使用相同的 type=3 快照。 */
function selectColor(color: string) {
  void select({ id: color, src: color, thumb: color, name: '', type: 3, source: 'color' })
}
/** 在线地址只接受 HTTP(S)，避免将脚本或临时地址写入桌面快照。 */
function selectOnline() {
  try {
    const url = new URL(onlineUrl.value.trim())
    if (!['http:', 'https:'].includes(url.protocol)) throw Error('请输入有效的图片链接')
    void select({ id: url.href, src: url.href, thumb: url.href, name: '', type: 1, source: 'custom' })
  } catch {
    error.value = '请输入有效的 HTTP 或 HTTPS 图片链接'
  }
}
/** 顶部上传按原版优先云端，独立本机添加始终保存 OPFS。 */
function chooseUpload(localOnly = false) {
  uploadLocalOnly = localOnly
  fileInput.value?.click()
}
/** 未登录或云端失败时回落本机；我的收藏上传只入库，不做本机回落也不切换壁纸。 */
async function upload(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file || uploadBusy.value) return
  uploadBusy.value = true
  error.value = ''
  // 收藏页上传必须落到服务器，否则本机文件不会出现在收藏列表。
  const toFavorites = category.value === 'userCollect'
  try {
    let item: WallpaperItem
    if (uploadLocalOnly) item = await saveLocalWallpaper(namespace.value, file)
    else {
      try {
        const result = await service.value.upload(file)
        item = { id: result.id, src: result.url, thumb: result.thumb, name: result.name, type: result.type, source: 'custom' }
      } catch (reason) {
        if (toFavorites) throw reason
        item = await saveLocalWallpaper(namespace.value, file)
      }
    }
    // 我的收藏上传只加入收藏列表，当前桌面壁纸保持不变。
    if (!toFavorites) await select(item)
    await load()
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '上传失败'
  } finally {
    uploadBusy.value = false
    input.value = ''
  }
}
/** 卡片左上角类型图标：视频、纯色渐变或图片。 */
function cardTypeIcon(item: { type?: number }) {
  return item.type === 2 ? 'video' : item.type === 3 ? 'palette' : 'image'
}
/** 收藏身份由来源协议确定，官方视频没有收藏接口，不展示无效操作。 */
function canFavorite(item: WallpaperItem) {
  // 本人上传的壁纸没有收藏记录，取消收藏会报错，不展示收藏操作。
  if (item.mine) return false
  return ['custom', 'bing', 'wallhaven', 'picsum', 'commons', 'color'].includes(item.source)
}
async function favorite(item: WallpaperItem) {
  if (item.mine) return
  try {
    await service.value.request(
      category.value === 'userCollect'
        ? { action: 'unfavorite', id: item.id }
        : { action: 'favorite', id: item.id, raw: item.src, thumb: item.thumb, name: item.name, type: item.type, source: item.source },
    )
    if (category.value === 'userCollect') {
      preview.value = -1
      await load()
    }
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '收藏失败'
  }
}
/** 恢复原版记录的最近在线选择，无记录时恢复默认壁纸。 */
function restoreOnline() {
  const snapshot = JSON.parse(JSON.stringify(local.value)) as Desktop
  snapshot.baseConfig.wallpaper = {
    ...wall.value,
    ...(onlineBackup.value || (createDesktop().baseConfig.wallpaper as Record<string, Json>)),
  }
  commit(snapshot)
}
/** 原版本机删除使用 warning 消息框；确认前不发请求、不修改文件。 */
function remove(item: WallpaperItem, official = false) {
  if (official && (!officialAdmin.value || item.source === 'douyin')) return
  pendingDelete.value = { item, official }
}
/** 删除当前本机壁纸时改选剩余项，最后一张删除后恢复在线选择。 */
async function confirmDeletion() {
  const pending = pendingDelete.value
  pendingDelete.value = undefined
  if (!pending) return
  const item = pending.item
  try {
    if (pending.official) {
      await service.value.request({ action: 'officialDelete', id: item.id })
      if (alive && category.value === 'video') await load()
      return
    }
    const active = wall.value.src === (item.localPath || item.src)
    if (item.localPath) await removeLocalWallpaper(namespace.value, item.id)
    else await service.value.request({ action: 'deleteMine', id: item.id })
    await load()
    if (active) {
      const next = rows.value.find((row) => row.type !== 2) || rows.value[0]
      if (next) await select(next)
      else restoreOnline()
    }
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '删除失败'
  }
}
/** 参数设置与原版一致：遮罩为 0–90%，模糊保存实际像素 0–40。 */
function changeParameter(name: 'mask' | 'blur', value: number) {
  const snapshot = JSON.parse(JSON.stringify(local.value)) as Desktop
  snapshot.baseConfig.wallpaper = { ...wall.value, [name]: name === 'mask' ? value / 100 : value }
  commit(snapshot)
}
/** 保存轮换间隔并保留关闭前的选择，实际调度仍读取 time。 */
function saveRotation(interval: number, enabled: boolean) {
  if (!rotationIntervals.includes(interval)) return
  const snapshot = JSON.parse(JSON.stringify(local.value)) as Desktop
  snapshot.baseConfig.wallpaper = { ...wall.value, time: enabled ? interval : 0, rotationInterval: interval }
  commit(snapshot)
}
/** 开关只控制启停，再次开启沿用上次选择的间隔。 */
function toggleRotation(event: Event) {
  const enabled = (event.target as HTMLInputElement).checked
  saveRotation(rotationIntervals.includes(rotationInterval.value) ? rotationInterval.value : 1, enabled)
}
/** 只接受预设小时数，间隔变化交给现有调度器重新计时。 */
function changeRotationInterval(event: Event) {
  saveRotation(Number((event.target as HTMLSelectElement).value), Number(wall.value.time) > 0)
}
/** 全屏预览支持原版左右键；Esc 按预览、参数面板、图库顺序关闭。 */
function movePreview(delta: number) {
  preview.value = (preview.value + delta + previewItems.value.length) % previewItems.value.length
}
/** 今日必应卡片在预览序列首项，历史卡片使用同一序列导航。 */
function openPreview(index: number) {
  preview.value = index + (category.value === 'bing' && bingToday.value ? 1 : 0)
}
function keydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    if (preview.value >= 0) preview.value = -1
    else if (setting.value) setting.value = false
    else emit('close')
  }
  if (preview.value >= 0 && event.key === 'ArrowLeft') movePreview(-1)
  if (preview.value >= 0 && event.key === 'ArrowRight') movePreview(1)
}
/** 原版弹窗允许拖动头部；全屏（含窄屏强制全屏）时锁定位置。 */
function startDrag(event: PointerEvent) {
  if (expanded.value || (event.target as HTMLElement).closest('.d-dialog-tool')) return
  dragStart = { x: event.clientX, y: event.clientY, left: offset.value.x, top: offset.value.y }
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
}
function drag(event: PointerEvent) {
  if (dragStart) constrainOffset({ x: dragStart.left + event.clientX - dragStart.x, y: dragStart.top + event.clientY - dragStart.y })
}
/** 拖动和缩窗后按实际外框收回偏移，关闭按钮始终留在当前视口。 */
function constrainOffset(next = offset.value) {
  const rect = dialogElement.value?.getBoundingClientRect()
  if (!rect || expanded.value) return
  const left = rect.left - offset.value.x,
    top = rect.top - offset.value.y
  offset.value = {
    x: Math.max(-left, Math.min(next.x, window.innerWidth - left - rect.width)),
    y: Math.max(-top, Math.min(next.y, window.innerHeight - top - rect.height)),
  }
}
function resizeDialog() {
  dragStart = undefined
  // 视口跨过窄屏断点时切换强制全屏，并收起分类抽屉。
  const next = typeof window !== 'undefined' && window.innerWidth <= 720
  if (next !== narrow.value) {
    narrow.value = next
    if (!next) categoryMenuOpen.value = false
  }
  void nextTick(() => constrainOffset())
}
watch(fullscreen, resizeDialog)
/** 滚动列表距底部 80px 内继续加载；图库同样用无限滚动，不再提供上下页。 */
function scroll(event: Event) {
  const element = event.target as HTMLElement
  if (more.value && !loading.value && element.scrollHeight - element.scrollTop - element.clientHeight < 80) void load(page.value + 1, true)
}
/** 列表首屏或追加后不足一屏时自动补页，直到可以滚动或没有更多，避免无限滚动停住。 */
async function fillGallery() {
  if (filling) return
  filling = true
  try {
    for (let guard = 0; guard < 3 && alive; guard++) {
      await nextTick()
      const element = scrollElement.value
      // 元素尚未完成布局（高度为 0）时跳过，避免测试环境或隐藏面板误触发补页。
      if (!element || !element.clientHeight || !more.value || loading.value) return
      if (element.scrollHeight - element.clientHeight >= 80) return
      const before = rows.value.length
      await load(page.value + 1, true)
      if (!alive || rows.value.length === before) return
    }
  } finally {
    filling = false
  }
}
onMounted(() => {
  void updateTabsIndicator()
  void load()
  void loadLibraries()
  document.addEventListener('keydown', keydown)
  if (typeof window !== 'undefined') window.addEventListener('resize', resizeDialog)
  timer = setInterval(() => {
    now.value = new Date()
  }, 1000)
})
onBeforeUnmount(() => {
  if (typeof window !== 'undefined') window.removeEventListener('resize', resizeDialog)
  alive = false
  previewGeneration++
  requestId++
  document.removeEventListener('keydown', keydown)
  clearInterval(timer)
})
</script>

<template>
  <!-- 原版 d-dialog / d-layout 外壳与静态作用域属性，运行时仅使用自有 Vue。 -->
  <div class="own-wallpaper-picker el-overlay d-dialog-model app-wallpaper" :class="{ 'hide-app-wallpaper': setting }">
    <div class="el-overlay-dialog" @click.self="emit('close')">
      <div
        ref="dialogElement"
        class="el-dialog is-draggable el-dialog--center d-dialog glass"
        :class="{ 'is-fullscreen': expanded }"
        role="dialog"
        aria-modal="true"
        aria-label="壁纸库"
        :style="{ transform: expanded ? '' : `translate(${offset.x}px,${offset.y}px)` }"
      >
        <header class="el-dialog__header" />
        <div class="el-dialog__body">
          <div class="d-dialog-header" @pointerdown="startDrag" @pointermove="drag" @pointerup="dragStart = undefined">
            <div class="d-dialog-tool is-win">
              <span
                v-if="!narrow"
                class="toggle-fullscreen"
                title="放大/缩小"
                role="button"
                tabindex="0"
                @click="fullscreen = !fullscreen"
                @keydown.enter="fullscreen = !fullscreen"
                ><i class="d-icon f14"><WallpaperIcon :name="fullscreen ? 'minimize' : 'maximize'" :stroke-width="3" /></i
              ></span>
              <span class="close-window" title="关闭" role="button" tabindex="0" @click="emit('close')" @keydown.enter="emit('close')"
                ><i class="d-icon f14"><WallpaperIcon name="close" :stroke-width="3" /></i
              ></span>
            </div>
            <!-- 标题固定在窗体左上角，与右上角窗口按钮同一行；窄屏用汉堡按钮打开分类抽屉。 -->
            <div class="d-dialog-title d-flex-y wallpaper-title" data-xtab-wallpaper>
              <button
                v-if="narrow"
                type="button"
                class="wallpaper-menu-toggle"
                :aria-expanded="categoryMenuOpen"
                aria-label="壁纸分类菜单"
                @click="categoryMenuOpen = !categoryMenuOpen"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path d="M4 6h16" />
                  <path d="M4 12h16" />
                  <path d="M4 18h16" />
                </svg>
              </button>
              <i class="d-icon" data-xtab-wallpaper><WallpaperIcon name="image" :size="18" data-xtab-wallpaper /></i>
              <span data-xtab-wallpaper>{{ narrow ? activeLibrary?.name || '壁纸库' : '壁纸库' }}</span>
            </div>
          </div>
          <div class="d-dialog-body">
            <div class="d-layout h-full wallpaper-tabs" data-xtab-wallpaper>
              <!-- 窄屏分类抽屉打开时用遮罩接管点击，避免误触壁纸网格。 -->
              <div
                v-if="narrow && categoryMenuOpen"
                class="wallpaper-tabs-backdrop"
                @click="categoryMenuOpen = false"
              ></div>
              <div
                class="d-layout-aside paper-tabs d-left-tabs px-3 !overflow-x-hidden"
                :class="{ 'is-drawer-open': narrow && categoryMenuOpen }"
                width="14%"
                style="min-width: 160px"
                data-xtab-wallpaper
              >
                <div class="d-auto-y d-scrollbar-hide" style="height: calc(100% - 48px)" data-xtab-wallpaper>
                  <ul
                    ref="tabsElement"
                    class="d-tabs relative"
                    data-xtab-tabs
                    :style="{
                      '--padding': '8px 16px',
                      '--target-top': `${tabsIndicator.top}px`,
                      '--height': `${tabsIndicator.height}px`,
                    }"
                  >
                    <span class="d-tabs-active" data-xtab-tabs />
                    <li
                      v-for="item in wallpaperMenu"
                      :key="item.id"
                      class="d-tabs-item"
                      :class="{ active: activeLibraryId === item.id }"
                      :name="item.name"
                      data-xtab-tabs
                      @click="chooseLibrary(item)"
                    >
                      <!-- 动态菜单不绑定图标，只保留文字 -->
                      <div class="flex items-center d-main opacity-85" data-xtab-wallpaper>{{ item.name }}</div>
                    </li>
                  </ul>
                </div>
                <i class="d-icon paper-setting" data-xtab-wallpaper @click="categoryMenuOpen = false; setting = true"
                  ><WallpaperIcon name="settings" /><span class="f14" data-xtab-wallpaper>参数设置</span></i
                >
              </div>
              <div class="d-layout-content h-full p10 app-wallpeper bg-[rgba(255,255,255,0.1)]" data-xtab-wallpaper>
                <!-- 纯色页逐层保留原版 layout / scrollbar / ul，卡片直接作为网格子节点。 -->
                <div v-if="category === 'color'" class="d-layout w-full h-full" data-xtab-gradient data-xtab-wallpaper>
                  <div class="d-layout-content overflow-hidden" data-xtab-gradient>
                    <SettingsColor
                      v-model="customColor"
                      :colors="colors"
                      title="自定义颜色"
                      style="width: 500px; height: 30px"
                      data-xtab-gradient
                      @change="selectColor"
                    />
                    <ul class="webGradients-group pt-1 flex flex-wrap items-center" data-xtab-gradient>
                      <li
                        v-for="color in colorGroups"
                        :key="color"
                        :class="{ active: color === colorGroup }"
                        data-xtab-gradient
                        @click="colorGroup = color"
                        ><span :style="{ backgroundColor: color }" data-xtab-gradient
                      /></li>
                    </ul>
                    <div class="el-scrollbar d-scrollbar overflow-y-auto mt-2" data-xtab-gradient>
                      <div class="el-scrollbar__wrap el-scrollbar__wrap--hidden-default" style="height: calc(100% - 80px)">
                        <div class="el-scrollbar__view">
                          <ul class="d-paper-ul" data-xtab-gradient>
                            <div
                              v-for="(item, index) in cards"
                              :key="item.id"
                              class="d-figure cursor-pointer d-paper-image"
                              data-xtab-wallpaper-card
                              data-xtab-gradient
                            >
                              <i
                                class="paper-down flex items-center justify-center"
                                title="预览"
                                data-xtab-wallpaper-card
                                @click.stop="openPreview(index)"
                                ><i class="el-icon" style="font-size: 16px" data-xtab-wallpaper-card
                                  ><WallpaperIcon name="eye" data-xtab-wallpaper-card /></i
                              ></i>
                              <span data-xtab-wallpaper-card />
                              <!-- 左上角类型图标与底部名称浮层，与后台预览保持一致 -->
                              <i class="wallpaper-card-badge" data-xtab-wallpaper-card
                                ><WallpaperIcon :name="cardTypeIcon(item)" :size="14" /></i
                              ><span class="wallpaper-card-name" data-xtab-wallpaper-card :title="item.name">{{ item.name }}</span>
                              <div
                                class="el-image"
                                :style="{ background: item.src }"
                                data-xtab-wallpaper-card
                                @click.stop="openPreview(index)"
                              />
                              <!-- 悬停操作使用文字按钮，去掉原生 title 气泡 -->
                              <div class="d-image-select" data-xtab-wallpaper-card @click.stop="select(item)"
                                ><button class="d-image-select-btn d-flex-center" data-xtab-wallpaper-card :disabled="!!applying"
                                  >设为壁纸</button
                                ></div
                              >
                            </div>
                          </ul>
                        </div>
                      </div>
                      <div class="el-scrollbar__bar is-horizontal" style="display: none"
                        ><div class="el-scrollbar__thumb" style="transform: translateX(0%)"
                      /></div>
                      <div class="el-scrollbar__bar is-vertical" style="display: none"
                        ><div class="el-scrollbar__thumb" style="transform: translateY(0%)"
                      /></div>
                    </div>
                  </div>
                </div>
                <section v-else :class="galleryMode ? 'picsum-gallery' : 'wallpaper-category'" aria-label="壁纸图库">
                  <!-- 上传入口由本地壁纸与我的收藏共用，去向由当前分类决定。 -->
                  <input
                    ref="fileInput"
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif,image/avif,image/bmp,video/mp4"
                    hidden
                    @change="upload"
                  />
                  <div v-if="error" class="picsum-gallery-error" role="alert"
                    ><span>{{ error }}</span
                    ><button type="button" @click="load()">重试</button></div
                  >
                  <!-- 抖音来源与现有官方图库共用卡片、预览和应用，不开放维护按钮。 -->
                  <div v-if="category === 'video' && officialSource === 'douyin'" class="wallpaper-douyin-filters">
                    <select v-model="douyinTag" aria-label="抖音壁纸分类" @change="resetOfficialList">
                      <option value="0">全部分类</option>
                      <option v-for="tag in douyinTags" :key="tag.id" :value="tag.id">{{ tag.name }}</option>
                    </select>
                    <select v-model="douyinType" aria-label="抖音壁纸类型" @change="resetOfficialList">
                      <option value="all">全部类型</option
                      ><option value="static">静态壁纸</option
                      ><option value="dynamic">动态壁纸</option>
                    </select>
                    <a href="https://www.douyin.com/wallpaper/" target="_blank" rel="noopener noreferrer">来源：抖音壁纸</a>
                  </div>
                  <p
                    v-if="category === 'video'"
                    class="f13 d-elip mb5 d-pointer sort-ul"
                    style="width: 80%; line-height: 16px"
                    data-xtab-wallpaper-sort
                  >
                    <span
                      class="mr10"
                      data-xtab-wallpaper-sort
                      :class="{ active: officialSort === 'updateTime' }"
                      @click="sortOfficial('updateTime')"
                      >最新</span
                    >
                    <span data-xtab-wallpaper-sort :class="{ active: officialSort === 'useTotal' }" @click="sortOfficial('useTotal')"
                      >最热</span
                    >
                    <span
                      v-if="officialAdmin && officialSource === 'xtab'"
                      style="float: right; cursor: pointer; color: var(--primary-color)"
                      @click="chooseOfficialUpload"
                      >上传壁纸</span
                    >
                  </p>
                  <p v-if="category === 'bing'" class="f12 d-sub mb10" data-xtab-bing>必应每日壁纸 可以使用快捷键Ctrl+G打开壁纸应用</p
                  ><!-- 文件上传直连自有服务，地址输入使用同一选图事务。 -->
                  <div v-if="category === 'local'" class="wallpaper-upload d-row">
                    <div class="d-col-12 pl-2"
                      ><p>使用在线图片链接</p><p class="f12 mt10 d-sub">输入图片地址后点击确定即可设为桌面壁纸。</p
                      ><input v-model="onlineUrl" class="wallpaper-url" placeholder="请输入图片链接" @keydown.enter="selectOnline" /><button
                        class="wallpaper-primary"
                        :disabled="!onlineUrl"
                        @click="selectOnline"
                        >确定</button
                      ></div
                    >
                    <div class="d-col-12 pl10"
                      ><p>上传壁纸</p
                      ><button class="local-img d-flex-center" data-xtab-local-wallpaper :disabled="uploadBusy" @click="chooseUpload()"
                        ><WallpaperIcon name="upload" :size="40" /><span>{{ uploadBusy ? '上传中…' : '选择图片或视频' }}</span></button
                      ><p class="f12 d-sub">支持 jpg/png/bmp/gif/webp 图片和 MP4 视频；登录后自动同步云端，未登录仅保存在本机</p></div
                    >
                  </div>
                  <div v-if="category === 'local'" class="local-media-hint f12" data-xtab-local-wallpaper
                    ><p>本地壁纸</p
                    ><p class="d-sub"
                      >本机最多 {{ LOCAL_WALLPAPER_LIMIT }} 个，已保存 {{ localCount }} 个<button
                        v-if="onlineBackup &amp;&amp; String(wall.src).startsWith('opfs:')"
                        class="local-online-switch"
                        data-xtab-local-wallpaper
                        @click="restoreOnline"
                        >恢复在线壁纸</button
                      ></p
                    ></div
                  ><div v-if="category === 'wallhaven'" class="wallpaper-filter"
                    ><ul class="wall-ul" data-xtab-wallpaper-categories
                      ><li
                        v-for="filter in filters"
                        :key="filter.id"
                        :class="{ active: categoryFilter === filter.id }"
                        data-xtab-wallpaper-categories
                        @click="chooseFilter(filter.id)"
                        >{{ filter.name }}</li
                      ></ul
                    ><button class="wall-random" :class="{ active: random }" data-xtab-wallpaper-categories @click="toggleRandom"
                      >随机</button
                    ></div
                  >
                  <div
                    ref="scrollElement"
                    :class="galleryMode ? 'picsum-gallery-grid' : 'wallScroll d-paper-warp d-scrollbar'"
                    :aria-busy="loading"
                    @scroll="scroll"
                  >
                    <div :class="galleryMode ? 'wallpaper-gallery-contents' : 'd-paper-ul'">
                      <div v-if="category === 'bing' && bingToday" class="paper-bing d-sub" data-xtab-bing>
                        <div class="d-figure cursor-pointer paper-figure" data-xtab-wallpaper-card data-xtab-bing>
                          <i
                            title="预览"
                            class="paper-down flex items-center justify-center"
                            data-xtab-wallpaper-card
                            @click.stop="preview = 0"
                            ><WallpaperIcon name="eye" :size="16" /></i
                          ><span data-xtab-wallpaper-card />
                          <div class="d-figure-preview" data-xtab-wallpaper-card @click.stop="preview = 0"
                            ><div class="el-image" v-observe-media="bingToday.thumb"
                              ><div v-if="!cardMedia[bingToday.thumb]" class="wallpaper-media-placeholder" aria-hidden="true"
                                ><WallpaperIcon name="image" :size="26" /></div
                              ><img
                                v-show="!!cardMedia[bingToday.thumb]"
                                class="el-image__inner"
                                :src="cardMedia[bingToday.thumb] || undefined"
                                :alt="bingToday.name"
                                style="object-fit: cover" /></div
                          ></div>
                          <!-- 左上角类型图标与底部名称浮层，与后台预览保持一致 -->
                          <i class="wallpaper-card-badge" data-xtab-wallpaper-card
                            ><WallpaperIcon :name="cardTypeIcon(bingToday)" :size="14" /></i
                          ><span class="wallpaper-card-name" data-xtab-wallpaper-card :title="bingToday.copyright || bingToday.name">{{
                            bingToday.copyright || bingToday.name
                          }}</span>
                          <div class="d-image-select" data-xtab-wallpaper-card @click.stop="select(bingToday)"
                            ><button class="d-image-select-btn d-flex-center" data-xtab-wallpaper-card :disabled="!!applying"
                              >设为壁纸</button
                            ></div
                          >
                        </div>
                        <div class="d-hidden" data-xtab-bing
                          ><p class="f12 d-elip mb10" :title="bingToday.copyright" data-xtab-bing>{{ bingToday.copyright }}</p
                          ><p class="f12" data-xtab-bing>选中此图像每天会自动更新壁纸</p
                          ><p class="f12" data-xtab-wallpaper-filter data-xtab-bing
                            >图像来源:
                            <a href="https://bing.com/" target="_blank" rel="noopener" style="color: var(--primary-color)">必应</a
                            ><a
                              :href="`https://www4.bing.com/${bingToday.urlbase}_UHD.jpg`"
                              download="bing"
                              target="_blank"
                              rel="noopener"
                              class="ml10"
                              style="color: var(--primary-color)"
                              >点此下载4k高清壁纸</a
                            ></p
                          ></div
                        >
                      </div>
                      <!-- 我的收藏首个虚线卡片直接上传壁纸，上传成功即属于收藏且不切换当前壁纸。 -->
                      <button
                        v-if="category === 'userCollect'"
                        class="local-upload-cell"
                        data-xtab-favorites
                        :disabled="uploadBusy"
                        @click="chooseUpload()"
                        ><WallpaperIcon name="upload" :size="28" data-xtab-favorites />{{ uploadBusy ? '上传中…' : '上传壁纸' }}</button
                      ><button
                        v-if="category === 'local'"
                        class="local-upload-cell"
                        data-xtab-local-wallpaper
                        :disabled="uploadBusy || localCount >= LOCAL_WALLPAPER_LIMIT"
                        @click="chooseUpload(true)"
                        ><WallpaperIcon name="upload" :size="28" />添加本地壁纸</button
                      ><div
                        v-for="(item, index) in cards"
                        :key="item.id"
                        :class="galleryMode ? 'picsum-gallery-item' : category === 'video' ? 'official-cell' : 'local-media-card'"
                        :style="category === 'video' ? { position: 'relative' } : undefined"
                      >
                        <div class="d-figure cursor-pointer d-paper-image" data-xtab-wallpaper-card>
                          <i
                            title="预览"
                            class="paper-down flex items-center justify-center"
                            data-xtab-wallpaper-card
                            @click.stop="openPreview(index)"
                            ><WallpaperIcon name="eye" :size="16" /></i
                          ><span data-xtab-wallpaper-card />
                          <div
                            v-if="item.type === 3"
                            class="el-image"
                            :style="{ background: item.src }"
                            data-xtab-wallpaper-card
                            @click.stop="openPreview(index)"
                          />
                          <div v-else class="d-figure-preview" data-xtab-wallpaper-card @click.stop="openPreview(index)"
                            ><div v-if="item.type === 2 && (!item.thumb || item.src === item.thumb)" class="el-image"
                              ><div
                                class="wallpaper-media-placeholder"
                                data-xtab-wallpaper-card
                                role="img"
                                :aria-label="item.name + '，点击预览视频'"
                                ><WallpaperIcon name="image" :size="26" /></div></div
                            ><div v-else class="el-image" v-observe-media="item.thumb"
                              ><div
                                v-if="!cardMedia[item.thumb]"
                                class="wallpaper-media-placeholder"
                                data-xtab-wallpaper-card
                                aria-hidden="true"
                                ><WallpaperIcon name="image" :size="26" /></div
                              ><img
                                v-show="!!cardMedia[item.thumb]"
                                class="el-image__inner"
                                :src="cardMedia[item.thumb] || undefined"
                                :alt="item.name"
                                loading="lazy"
                                style="object-fit: cover" /></div
                          ></div>
                          <div class="d-image-select" data-xtab-wallpaper-card @click.stop="select(item)"
                            ><button class="d-image-select-btn d-flex-center" data-xtab-wallpaper-card :disabled="!!applying"
                              >设为壁纸</button
                            ></div
                          >
                          <!-- 左上角类型图标与底部名称浮层，与后台预览保持一致 -->
                          <i class="wallpaper-card-badge" data-xtab-wallpaper-card
                            ><WallpaperIcon :name="cardTypeIcon(item)" :size="14" /></i
                          ><span v-if="item.name" class="wallpaper-card-name" data-xtab-wallpaper-card :title="item.name">{{
                            item.name
                          }}</span>
                        </div>
                        <span
                          v-if="category === 'video' && officialAdmin && item.source !== 'douyin'"
                          style="
                            position: absolute;
                            top: 4px;
                            right: 4px;
                            z-index: 10;
                            cursor: pointer;
                            background: rgba(0, 0, 0, 0.55);
                            color: #fff;
                            border-radius: 4px;
                            padding: 0 6px;
                            font-size: 12px;
                            line-height: 18px;
                          "
                          @click.stop="remove(item, true)"
                          >删除</span
                        >
                        <button v-if="category === 'local'" class="local-del" data-xtab-local-wallpaper title="删除" @click="remove(item)"
                          ><WallpaperIcon name="close" :size="16"
                        /></button>
                        <i
                          v-if="category === 'userCollect' && !item.mine"
                          class="d-icon collect-btn"
                          data-xtab-favorites
                          title="取消收藏"
                          @click="favorite(item)"
                          ><WallpaperIcon name="heart" :size="20"
                        /></i>
                      </div>
                    </div>
                    <p v-if="!cards.length" class="d-sub" role="status">{{ loading ? '正在加载壁纸…' : error ? '' : '没有更多图片' }}</p>
                    <p v-else-if="loading || !more" class="picsum-gallery-status" role="status">{{
                      loading ? '正在加载更多…' : '没有更多图片'
                    }}</p>
                  </div>
                </section>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
  <!-- 原版参数抽屉隐藏图库，露出真实桌面即时预览。 -->
  <div v-if="setting" class="own-wallpaper-picker el-overlay is-drawer paper-setting-modal el-modal-drawer wallpaper-setting-overlay"
    ><div class="el-drawer btt open" role="dialog" aria-label="壁纸参数" style="--el-drawer-bg-color: none"
      ><div class="el-drawer__body">
        <div class="paper-setting-wrap" data-xtab-wallpaper-detail
          ><h1 class="b d-flex-between" data-xtab-wallpaper-detail
            ><span class="d-pointer" data-xtab-wallpaper-detail @click="setting = false"
              ><i class="d-icon paper-back text-xl" data-xtab-wallpaper-detail><WallpaperIcon name="left" :size="18" /></i> 壁纸</span
            ><span class="d-flex-y paper-setting-close d-pointer" data-xtab-wallpaper-detail @click="emit('close')"
              >完成 <WallpaperIcon name="right" /></span></h1
          ><div class="paper-setting-item mt10" data-xtab-wallpaper-detail
            ><SettingsSlider
              async
              title="遮罩浓度"
              :min="0"
              :max="90"
              :step="1"
              unit="%"
              :value="Number(wall.mask || 0) * 100"
              :model-value="Number(wall.mask || 0) * 100"
              @update:model-value="changeParameter('mask', $event)" /></div
          ><div class="paper-setting-item mt10" data-xtab-wallpaper-detail
            ><SettingsSlider
              async
              title="模糊度"
              :min="0"
              :max="40"
              unit="%"
              :value="Number(wall.blur || 0) * 2.5"
              :model-value="Number(wall.blur || 0)"
              @update:model-value="changeParameter('blur', $event)"
          /></div>
          <!-- 自动轮换与遮罩、模糊统一在壁纸参数中配置。 -->
          <div class="wallpaper-rotation">
            <label><span>自动轮换壁纸</span><input type="checkbox" :checked="Number(wall.time) > 0" @change="toggleRotation" /></label>
            <select
              aria-label="轮换时间"
              :value="rotationIntervals.includes(rotationInterval) ? rotationInterval : ''"
              :disabled="!(Number(wall.time) > 0)"
              @change="changeRotationInterval"
            >
              <option v-if="!rotationIntervals.includes(rotationInterval)" value="" disabled>请选择轮换时间</option>
              <option v-for="hours in rotationIntervals" :key="hours" :value="hours">{{ hours }}小时</option>
            </select>
          </div>
        </div>
      </div>
    </div></div
  ><!-- 全屏预览与桌面效果切换，仍然只在确认选图时更新快照。 -->
  <div
    v-if="currentPreview"
    class="own-wallpaper-picker d-video-wallpaper-preview-modal wallpaper-preview"
    role="dialog"
    aria-modal="true"
    aria-label="壁纸预览"
  >
    <div class="el-dialog d-video-wallpaper-preview-dialog"
      ><header class="el-dialog__header"
        ><button class="el-dialog__headerbtn" title="关闭" @click="preview = -1"><WallpaperIcon name="close" /></button></header
      ><div class="el-dialog__body"
        ><div v-if="currentPreview.type === 3" class="wallpaper-preview-media" :style="{ background: currentPreview.src }" /><video
          v-else-if="previewMedia.type === 2"
          class="wallpaper-preview-media"
          :src="previewMedia.src || undefined"
          :poster="previewMedia.thumb || undefined"
          autoplay
          loop
          muted
          playsinline
        /><img v-else-if="previewMedia.src" class="wallpaper-preview-media" :src="previewMedia.src" :alt="currentPreview.name" /><div
          v-else
          class="wallpaper-preview-media wallpaper-media-placeholder"
          aria-hidden="true"
          ><WallpaperIcon name="image" :size="56"
        /></div>
        <button class="wallpaper-preview-left" title="上一个" @click="movePreview(-1)"><WallpaperIcon name="left" :size="28" /></button
        ><button class="wallpaper-preview-right" title="下一个" @click="movePreview(1)"><WallpaperIcon name="right" :size="28" /></button>
        <div class="d-wallpaper-preview-actions"
          ><a
            v-if="previewMedia.type !== 2 && currentPreview.type !== 3"
            :href="previewMedia.src || undefined"
            :download="currentPreview.name"
            target="_blank"
            rel="noopener"
            title="下载壁纸"
            ><WallpaperIcon name="download" :size="20" /></a
          ><i title="上一张" @click="movePreview(-1)"><WallpaperIcon name="left" :size="22" /></i
          ><i title="下一张" @click="movePreview(1)"><WallpaperIcon name="right" :size="22" /></i
          ><i title="设为壁纸" @click="select(currentPreview)"><WallpaperIcon name="photo" :size="20" /></i
          ><i
            v-if="category === 'userCollect' ? !currentPreview.mine : canFavorite(currentPreview)"
            :title="category === 'userCollect' ? '取消收藏' : '收藏壁纸'"
            @click="favorite(currentPreview)"
            ><WallpaperIcon name="heart" :size="20" /></i
          ><i :title="showDesktop ? '关闭预览效果' : '预览效果'" @click="showDesktop = !showDesktop"
            ><WallpaperIcon name="eye" :size="20" /></i
        ></div>
        <div v-if="showDesktop" class="d-wallpaper-desktop-preview"
          ><div class="d-wallpaper-desktop-preview__time"
            ><div class="d-wallpaper-desktop-preview__clock"
              ><time>{{ clock.hour }}</time
              ><span>:</span><time>{{ clock.minute }}</time></div
            ><div class="d-wallpaper-desktop-preview__date"
              ><span>{{ now.getMonth() + 1 }}月{{ now.getDate() }}日</span><span>星期{{ '日一二三四五六'[now.getDay()] }}</span
              ><span v-if="lunar">{{ lunar }}</span></div
            ></div
          ><div class="d-wallpaper-desktop-preview__search"
            ><img class="d-wallpaper-desktop-preview__engine" :src="cardMedia[previewEngine] || undefined" alt="" /><span
              class="d-wallpaper-desktop-preview__placeholder"
              >输入搜索内容</span
            ><i class="d-icon d-wallpaper-desktop-preview__submit"><WallpaperIcon name="search" :size="20" /></i></div
        ></div>
        <p v-if="error" class="wallpaper-preview-error" role="alert">{{ error }}</p>
      </div></div
    >
  </div>
  <WallpaperConfirm
    v-if="pendingDelete"
    :title="pendingDelete.official ? '提示' : '删除本地壁纸？'"
    :message="deleteMessage"
    :confirm-text="pendingDelete.official ? '确定' : '删除'"
    :danger="!pendingDelete.official"
    @cancel="pendingDelete = undefined"
    @confirm="confirmDeletion"
  />
</template>

<style scoped src="./wallpaper-picker.css"></style>
