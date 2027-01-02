<script>
import { h, Teleport, ref, computed, watch, nextTick, onMounted, onBeforeUnmount as unmounted, reactive, toRef, withDirectives } from 'vue'
import { findEntry, newId, removeEntry } from './model'
import { pinGroupLayout } from './drag-model'
import { scriptCopyName } from '../script-copy-name'
import { componentIdentity, mergeComponentRecords } from '../component-identity'
import { entrySpan, readEntry } from './layout'
import { appendGroupPlacement, applyAppendPlacement } from './canvas-layout'
import { resizeDesktopEntry } from './resize-model'
import { isLayoutLocked } from './layout-lock'
import './add-dialog-style.css'
import { parseSize, layoutBounds, fitLayout, measureSizeLimits } from '../../native/icon-size.js'
import {
  scriptSource,
  scriptMetadata,
  scriptPageCapable,
  scriptHeaderFields,
  scriptSizes,
  updateScriptHeader,
  SCRIPT_CATEGORIES,
  SCRIPT_EXAMPLE,
  SCRIPT_AI_PROMPT,
  SCRIPT_DOC_URL,
} from '../../native/script-model.js'
import { newScriptUid, pageHash, shareablePluginId } from '../../native/script-share.js'
import { entrySharePluginId } from './share-link'
import { createDebugSession, scriptDebugPrompt } from './add-dialog-debug.js'
import { aiPromptTarget, copyAiPromptText } from '../../native/ai-prompt.js'
import { attachCodeScrollbars } from '../../native/code-scrollbars.js'
import { javascriptTokens } from '../../native/script-highlight.js'
import { readPluginPackage, sha256Hex } from '../../native/plugin-package.js'
import {
  chooseLocalBackupDirectory,
  localBackupDirectoryStatus,
  localBackupSupported,
  requestLocalBackupPermission,
  writeLocalComponentBackup,
} from '../local-component-backup'
import { savePluginPackage, deletePluginPackage, readPluginPackageRecord } from '../../native/plugin-package-store.js'
import ScriptWidget from '../../native/script-widget.js'
import './script-widget.css'
import { OFFICIAL_WIDGETS, createOfficialWidgetEntry, officialWidgetById } from './official-widgets'
import { OFFICIAL_CLOUD_PLUGIN_IDS, OFFICIAL_CLOUD_PLUGIN_META, officialCloudPluginKind } from './official-cloud-plugin-ids'
import { officialWidgetLimit } from './official-widget-limits'
import { buildPluginPackageZip } from './plugin-package-export'
import { buildStaticWebAppPackage, buildWebAppStub, buildWebAppZipFromDirectory, readStaticWebAppPackage } from './static-webapp-package'
import { webAppPageUrl } from '../webapp-entry'
import {
  listScriptResources,
  saveScriptResource,
  deleteScriptResource,
  deleteScriptResources,
  readScriptResourceFiles,
  migrateScriptResources,
} from '../script-resource-store'
import { listScriptDrafts, readScriptDraft, saveScriptDraft, deleteScriptDraft } from '../script-draft-store'
import { assertComponentPackageSize, utf8ByteLength } from '../component-package-limit'
import DesktopMenu from './DesktopMenu.vue'
import DesktopConfirm from './DesktopConfirm.vue'
import DesktopMessage from './DesktopMessage.vue'
import PluginIntroduction from './PluginIntroduction'
import PluginCardPreview from './PluginCardPreview'
import { vFitPreview } from './preview-fit'
import { captureElementPreview, canCapturePreview, PLUGIN_PREVIEW_PATH } from '../plugin-preview'
import {
  collectIntroductionFiles,
  fetchAuthorIntroductionPackage,
  introductionPackageEntries,
  loadIntroductionImage,
  persistIntroductionAssets,
  readPackageIntroduction,
} from '../plugin-introduction-assets'

// 组件商城展示官方内置组件与上架的外置组件；旧内置目录只用于兼容已安装实例。
const UNIT = 58
// 网页版没有扩展能力，带匹配规则的组件只能查看，安装入口改为扩展引导。
const EXTENSION_INSTALL_URL = 'https://xtab.ycwlsoft.com/site/'
const IS_EXTENSION = !!globalThis.chrome?.runtime?.id
/** 服务端字段优先，旧记录按源码里的 @match 兜底。 */
function extensionOnly(item) {
  return item?.extensionOnly === true || scriptPageCapable(item?.source || '')
}
/** 网页版拦截安装：仍可打开详情，但不能加入桌面。 */
function webBlocked(item) {
  return !IS_EXTENSION && extensionOnly(item)
}
function openExtension() {
  if (typeof window.open === 'function') window.open(EXTENSION_INSTALL_URL, '_blank', 'noopener,noreferrer')
}
/** 卡片与详情共用的「仅扩展可用」标记。 */
function webBadge(item) {
  return webBlocked(item) ? h('span', { class: 'xtab-web-only' }, '仅扩展可用') : null
}
/** 仅支持扩展端的组件在卡片预览区右上角标注；两端通用的组件不显示。 */
function pluginOnlyBadge(item) {
  return extensionOnly(item) ? h('span', { class: 'xtab-plugin-only' }, '只支持插件') : null
}
/** 声明 @background 的组件可在关闭 xTab 标签页后继续运行；云端列表使用服务端字段，本机与已安装记录按源码兜底。 */
function backgroundCapable(item) {
  if (item?.background === true) return true
  const text = item?.source || item?.previewSource || ''
  if (!text) return false
  try {
    return scriptMetadata(text).background === true
  } catch {
    return false
  }
}
function backgroundBadge(item) {
  return backgroundCapable(item) ? h('span', { class: 'xtab-background-only' }, '后台运行') : null
}
/** 官方开源内置组件标记；项目内置组件与普通组件不显示。 */
function officialBadge(item) {
  return item?.official && item?.openSource !== false ? h('span', { class: 'xtab-official-open' }, '官方开源') : null
}
/** 时钟与搜索随扩展交付，不属于商店草稿与版本发布体系。 */
function isOfficialBuiltin(item) {
  if (!item) return false
  return OFFICIAL_WIDGETS.some(
    (entry) =>
      entry.id === item.official ||
      entry.id === item.builtin ||
      (!!item.scriptUid && entry.scriptUid === item.scriptUid),
  )
}
/** 列表仅标明是否开源，不突出作者身份。 */
function cardOpenBadge(item) {
  return item?.openSource !== false ? h('span', { class: 'xtab-card-open-source' }, '开源') : null
}
/** 图标按钮保留读屏名称与悬停提示，文字不占用卡片空间。 */
function cardActionIcon(name, label) {
  return [icon(name, 16), h('span', { class: 'xtab-action-label' }, label)]
}
// 尺寸协议是「行x列」，界面按宽×高展示；固定提供 1×1、2×1、1×2，再追加推荐尺寸。
const PREVIEW_VALUES = ['1x1', '1x2', '2x1']
// 排序项集中定义，自定义下拉与列表排序共用同一套取值。
const SORT_OPTIONS = [
  ['hot', '最热'],
  ['new', '最新'],
  ['rating', '高分'],
]
const CATEGORIES = SCRIPT_CATEGORIES
const ICONS = {
  back: '<path d="M19 12H5m6-7-7 7 7 7"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/>',
  // AI 连接入口与侧边栏使用同一机器人造型，避免同一功能出现两种图标。
  bot: '<path d="M12 8V4H8"/><rect x="4" y="8" width="16" height="12" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  // 最大化/还原与壁纸弹窗共用 Tabler 四角图标，避免同一桌面上出现两种最大化样式。
  maximize:
    '<path d="M4 8v-2a2 2 0 0 1 2 -2h2"/><path d="M4 16v2a2 2 0 0 0 2 2h2"/><path d="M16 4h2a2 2 0 0 1 2 2v2"/><path d="M16 20h2a2 2 0 0 0 2 -2v-2"/>',
  minimize: '<path d="M5 9h4v-4"/><path d="M5 15h4v4"/><path d="M19 9h-4v-4"/><path d="M19 15h-4v4"/>',
  link: '<path d="M10 13.5a4 4 0 0 0 5.7 0l2.8-2.8a4 4 0 0 0-5.7-5.7l-1.6 1.6"/><path d="M14 10.5a4 4 0 0 0-5.7 0l-2.8 2.8a4 4 0 0 0 5.7 5.7l1.6-1.6"/>',
  box: '<path d="m12 3 8 4.3v9.4L12 21l-8-4.3V7.3L12 3Z"/><path d="m4.4 7.6 7.6 4.2 7.6-4.2M12 11.8V21"/>',
  grid: '<rect x="3" y="3" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="2"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-6M22 20H2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  arrow: '<path d="M5 12h14m-6-7 7 7-7 7"/>',
  star: '<path d="m12 3.6 2.5 5.2 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8L12 3.6Z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 1.8"/>',
  upload: '<path d="M12 16V4m-5 5 5-5 5 5M5 20h14"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7"/>',
  shield: '<path d="M12 3 5.5 5.8v5.4c0 4.4 2.8 7.5 6.5 9 3.7-1.5 6.5-4.6 6.5-9V5.8L12 3Z"/><path d="m9.2 11.8 2 2 3.6-3.8"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z"/><path d="M14 3v5h5"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6.5A2.5 2.5 0 0 0 13.5 4H6.5A2.5 2.5 0 0 0 4 6.5v7A2.5 2.5 0 0 0 6.5 16H8"/>',
  play: '<path d="m9 6 9 6-9 6V6Z"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.7-4M4 13a8 8 0 0 0 14.7 4"/><path d="M20 4v7h-7M4 20v-7h7"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/>',
  external:
    '<path d="M14 4h6v6M20 4l-8 8"/><path d="M18 14v4.5A1.5 1.5 0 0 1 16.5 20h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="m16 8-2.2 5.8L8 16l2.2-5.8L16 8Z"/>',
  share: '<circle cx="6" cy="12" r="3"/><circle cx="18" cy="6" r="3"/><circle cx="18" cy="18" r="3"/><path d="m8.7 10.7 6.6-3.4M8.7 13.3l6.6 3.4"/>',
  edit: '<path d="M4 20h4l10-10-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/>',
  trash: '<path d="M3 6h18M9 6V4h6v2M5 6l1 14h12l1-14M10 10v6M14 10v6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  download: '<path d="M12 4v12m-5-5 5 5 5-5M5 20h14"/>',
}

/** 用统一的内联图标，避免引入额外的图标资源；SVG 内容在挂载后写入。 */
function icon(name, size = 16) {
  const body = ICONS[name] || ''
  return h('svg', {
    viewBox: '0 0 24 24',
    width: size,
    height: size,
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 1.8,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    ref: (node) => {
      if (node && node.innerHTML !== body) node.innerHTML = body
    },
  })
}
/** 尺寸协议转界面展示：2x4（行x列）显示为 4×2。 */
function sizeLabel(value) {
  const size = parseSize(value)
  return size.w + '×' + size.h
}
/** 尺寸拆成宽、高两个输入值，和桌面协议的「行x列」互换。 */
function sizeFields(value) {
  const size = parseSize(value)
  return { sizeW: String(Math.max(1, Math.min(9, size.w))), sizeH: String(Math.max(1, Math.min(9, size.h))) }
}
/** 读取宽、高两个输入框，返回桌面协议尺寸；不合法时返回空串。 */
function readSizeInput(state) {
  const w = Number(state.sizeW),
    h = Number(state.sizeH)
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || w > 9 || h < 1 || h > 9) return ''
  state.size = h + 'x' + w
  return state.size
}
/** 预览卡按桌面格子比例缩放，1×1 与 4×2 都能完整落在灰色底板上。 */
function tileStyle(value, scale = 1) {
  const size = parseSize(value)
  return { width: size.w * UNIT * scale + 'px', height: size.h * UNIT * scale + 'px' }
}
/** 详情预览按可用宽度收缩，避免宽卡片在窄弹窗里被裁切。 */
function fitTileStyle(value, scale = 2) {
  const size = parseSize(value)
  return { width: size.w * UNIT * scale + 'px', maxWidth: '100%', aspectRatio: size.w + ' / ' + size.h }
}
/** 安装量短文案，保持卡片信息一行内可读。 */
function formatInstalls(value) {
  const count = Number(value) || 0
  return count >= 10000 ? (count / 10000).toFixed(1).replace('.0', '') + ' 万' : count.toLocaleString('en-US')
}
/** 修改时间统一显示为本地时区的「年-月-日 时:分:秒」，便于区分刚编辑的副本与原件。 */
function formatDate(value) {
  if (value === null || value === undefined || value === '') return ''
  // 服务端纯日期串按本地日期解释，避免 UTC 解析造成时分秒整体偏移。
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value + ' 00:00:00'
  const date = value instanceof Date ? value : new Date(typeof value === 'number' ? value : String(value))
  if (Number.isNaN(date.getTime())) return ''
  const pad = (part) => String(part).padStart(2, '0')
  return (
    date.getFullYear() +
    '-' +
    pad(date.getMonth() + 1) +
    '-' +
    pad(date.getDate()) +
    ' ' +
    pad(date.getHours()) +
    ':' +
    pad(date.getMinutes()) +
    ':' +
    pad(date.getSeconds())
  )
}
/** 修改时间戳（毫秒），兼容草稿数字时间与服务端 ISO 字符串，无法解析时排到最后。 */
function modifiedTime(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const time = Date.parse(String(value || ''))
  return Number.isFinite(time) ? time : 0
}
/** 官方作者用「官」作为头像，其他作者取名称首字。 */
function authorInitial(value) {
  return /^xTab/i.test(String(value || '')) ? '官' : (String(value || '') || '匿').slice(0, 1)
}
/** 审核状态兼容旧接口的 published 字段，本机副本与 local-* 本机云端草稿始终保持草稿。 */
function publication(item) {
  const linkedId = String(item?.pluginId || item?.desktop?.config?.pluginId || item?.id || '')
  const status =
    item?.local || item?.draft || linkedId.startsWith('local-')
      ? 0
      : [0, 1, 2, 3, 4, 5].includes(item?.status)
        ? item.status
        : item?.published
          ? 1
          : 0
  return {
    status,
    label: ['草稿', '已发布', '已提交待审核', '审核被驳回', '下架审核中', '待上架'][status],
    kind: ['draft', 'published', 'pending', 'rejected', 'pending-offline', 'offline'][status],
  }
}
/** 发布入口统一命名，审核状态由状态标签与确认说明展示。 */
function submitLabel() {
  return '发布到商店'
}
/** 组件属性与编辑页的主按钮统一为提交/取消审核发布。 */
const AUDIT_SUBMIT_LABEL = '提交审核发布'
const AUDIT_CANCEL_LABEL = '取消审核发布'

/** 组件商城和脚本编辑器；普通网址仍交给独立弹窗。 */
export default {
  name: 'DesktopAddDialog',
  props: {
    desktop: { type: Object, required: true },
    active: String,
    grid: { type: Object, default: () => ({ size: 60, x: 20, y: 20, column: 12 }) },
    // 宿主当前布局的列数与自由布局换算参数；缺省时回落到 grid 与零偏移。
    placementColumns: { type: Number, default: 0 },
    legacyColumns: { type: Number, default: 0 },
    canvasTop: { type: Number, default: 0 },
    service: Function,
    panel: { type: String, default: 'store' },
    // AI 弹窗叠加在商城之上时，商城不再接管 Esc 与焦点按键。
    aiOpen: Boolean,
    // 详情页分享弹窗叠加在商城之上时，键盘与焦点交给分享弹窗独占。
    shareOpen: Boolean,
    editingEntry: Object,
    detailEntry: Object,
  },
  emits: ['change', 'close', 'local-change', 'open-ai', 'share'],
  setup(props, { emit, slots }) {
    // 宿主快照为唯一持久化出口；异步动作完成时克隆最新桌面。
    const snapshot = ref(props.desktop)
    watch(
      () => props.desktop,
      (value) => {
        snapshot.value = value
      },
    )
    const groups = computed(() => snapshot.value.navConfig || []),
      grid = toRef(props, 'grid'),
      capacity = ref({ w: 2, h: 2 })
    // 已外置的四个旧内置模板仅用于展示旧桌面实例，不再依赖服务端组件目录。
    const LEGACY_BUILTIN_TEMPLATES = [
      {
        id: 'calendar',
        component: 'calendar',
        name: '日历',
        description: '日期、农历与月历，一眼可见',
        category: '生活',
        size: '2x4',
        kind: 'calendar',
      },
      {
        id: 'weather',
        component: 'weather',
        name: '天气',
        description: '查看城市天气，数据经自有服务转接',
        category: '生活',
        size: '2x4',
        kind: 'weather',
      },
      {
        id: 'topsearch',
        component: 'topsearch',
        name: '话题热榜',
        description: '浏览平台热榜，数据经自有服务转接',
        category: '工具',
        size: '2x4',
        kind: 'news',
      },
      {
        id: 'notes',
        component: 'notes',
        name: '备忘录',
        description: '随手记下灵感与重要的小事',
        category: '效率',
        size: '2x2',
        kind: 'notes',
      },
    ]
    const BUILTIN_TEMPLATES = [...OFFICIAL_WIDGETS, ...LEGACY_BUILTIN_TEMPLATES]
    // 官方内置组件不依赖服务端目录，固定展示在「全部组件」最前；社区精选继续只显示外置组件。
    const OFFICIAL_ITEMS = OFFICIAL_WIDGETS.map((item) => ({
      ...item,
      author: 'xTab 官方',
      installs: 0,
      rating: 0,
      published: false,
      status: 0,
      updatedAt: '',
      builtin: item.id,
      official: item.id,
      openSource: item.openSource !== false,
    }))
    // 组件商城/我的组件是底层弹窗；详情、编辑器与上传组件包各自独立成模态弹窗叠在上方。
    // 桌面编辑/属性入口直接显示对应弹窗，不显示商城底层；普通入口先打开商城再按需叠加。
    const baseOpen = ref(
      !props.editingEntry && !props.detailEntry && (props.panel === 'store' || props.panel === 'library' || !props.panel),
    )
    const detailOpen = ref(false),
      editorOpen = ref(false),
      uploadOpen = ref(false)
    let disposed = false,
      listRequest = 0,
      detailRequest = 0
    // 编辑器与桌面共用尺寸下限：普通脚本从单格起调，官方组件保留专用下限。
    function componentSizeBounds(bounds, limits, scriptUid = '') {
      const official = officialWidgetLimit(scriptUid)
      const floorCols = official ? official.cols : 1
      const floorRows = official ? official.rows : 1
      const cap = { w: Math.max(floorCols, limits.w), h: Math.max(floorRows, limits.h) }
      const range = layoutBounds(bounds, cap)
      range.min.w = Math.max(floorCols, range.min.w)
      range.min.h = Math.max(floorRows, range.min.h)
      range.max.w = Math.max(range.min.w, range.max.w)
      range.max.h = Math.max(range.min.h, range.max.h)
      return range
    }

    function measure() {
      const limits = measureSizeLimits(grid.value),
        floor = 1
      capacity.value = { w: Math.max(floor, limits.w), h: Math.max(floor, limits.h) }
    }
    /** 服务必须由当前宿主提供，退出后拒绝迟到回执，避免账号切换后继续保存。 */
    async function hostService(name, params) {
      if (disposed) throw Error('组件商城已关闭')
      if (typeof props.service !== 'function') throw Error('组件服务暂不可用，请刷新后重试')
      const result = await props.service(name, params)
      if (disposed) throw Error('组件商城已关闭')
      return result
    }
    /** 所有桌面改动都发出完整快照，不直接改动宿主属性。 */
    function publish(next) {
      if (disposed) return
      emit('change', next)
      snapshot.value = next
    }
    /** 旧原生内置目录只转换安装配置；官方开源内置组件直接生成脚本条目。 */
    function createBuiltin(id) {
      const template = BUILTIN_TEMPLATES.find((item) => item.id === id)
      if (!template) throw Error('组件目录已失效，请重新打开商城')
      const open = OFFICIAL_WIDGETS.find((item) => item.id === id)
      if (open) return createOfficialWidgetEntry(open.id)
      return {
        type: 'component',
        component: 'xtabBuiltin',
        customIcon: true,
        name: template.name,
        size: template.size,
        config: { builtinTemplate: id, templateVersion: 7 },
      }
    }
    // 编辑器与右键菜单共享最小跨度，缩窄页面也不把普通脚本保存成一格。
    function currentBounds(value, scriptUid = '') {
      return componentSizeBounds(value, capacity.value, scriptUid)
    }
    window.addEventListener('resize', measure)
    watch(grid, measure, { deep: true })

    const mode = ref(props.panel === 'library' ? 'library' : 'store'),
      full = reactive({ base: false, detail: false, editor: false, upload: false }),
      query = ref(''),
      category = ref('全部'),
      sourceFilter = ref('all'),
      libraryStatus = ref('all'),
      sort = ref('hot'),
      sortMenuOpen = ref(false),
      sortButton = ref()
    const community = ref([]),
      mine = ref([]),
      loading = ref(false),
      // 操作失败走顶部浮层；表单校验错误单独保存在 formError，留在当前页面内。
      error = ref(''),
      formError = ref(''),
      current = ref(null),
      introductionEditor = ref(null),
      detailFrom = ref('store')
    const chosenSize = ref({}),
      notice = ref(null),
      busy = ref(false),
      // 提交审核期间的居中遮罩状态；阻止误关弹窗导致请求中断。
      submitting = ref(false),
      dialog = ref(),
      detailDialog = ref(),
      uploadDialog = ref(),
      editorDialog = ref(),
      // 商城卡片右键菜单与删除确认的上下文；只作用于卡片列表，不影响编辑器。
      storeMenu = ref(null),
      deleteTarget = ref(null),
      publicationConfirm = ref(null),
      publicationConfirmLabel = ref('发布到商店'),
      publicationConfirmMessage = ref('提交后进入审核，审核期间不能继续编辑，可取消审核后修改；审核通过后默认为待上架，仅可通过分享链接使用，点击「上架」后才会在组件商城展示。'),
      editorWorkingCopy = ref(false),
      // 本次编辑页刚提交成功：不再显示审核中只读提示，避免新组件首次送审被误认为报错。
      justSubmitted = ref(false)

    /** 所有发布/下架入口共用一次确认；取消、关闭与重复点击均不发送。 */
    function confirmPublication(label = '发布到商店', message = '提交后进入审核，审核期间不能继续编辑，可取消审核后修改；审核通过后上架。') {
      if (busy.value || publicationConfirm.value || disposed) return Promise.resolve(false)
      publicationConfirmLabel.value = label
      publicationConfirmMessage.value = message
      return new Promise((resolve) => {
        publicationConfirm.value = resolve
      })
    }
    function finishPublicationConfirmation(accepted) {
      const resolve = publicationConfirm.value
      publicationConfirm.value = null
      resolve?.(accepted && !disposed)
    }
    // 支持嵌套送审入口共用同一层遮罩，最外层结束后才解除锁定。
    let submittingDepth = 0
    async function withSubmitting(run) {
      submittingDepth++
      submitting.value = true
      try {
        return await run()
      } finally {
        submittingDepth = Math.max(0, submittingDepth - 1)
        submitting.value = submittingDepth > 0
      }
    }
    function ownedComponent(item) {
      if (!item || item.builtin || item.shared || item.desktop?.config?.scriptShared) return false
      if (item.owned || item.draft || item.local) return true
      const linkedId = String(item.pluginId || item.desktop?.config?.pluginId || item.id || '')
      // local-* 本机云端草稿与桌面本机草稿只可能属于当前用户，不依赖「我的组件」列表是否已加载。
      if (linkedId.startsWith('local-') || item.desktop?.config?.localDraft === true) return true
      if (mine.value.some((plugin) => plugin.id === item.id || (!!linkedId && plugin.id === linkedId))) return true
      return !!(item.custom && !item.desktop?.config?.pluginId)
    }
    /** 查找与服务端作品关联且尚未提交的本机工作副本；存在即表示已发布内容有未提交改动。 */
    function localWorkingDraft(item) {
      if (!item) return null
      const linked = String(
        item.pluginId || item.desktop?.config?.pluginId || (!item.local && !item.draft && !item.custom ? item.id : '') || '',
      )
      if (!linked || linked.startsWith('local-')) return null
      // 脚本草稿的 pluginId 可能指向云端作品，也可能指向同作品的本机工作副本。
      const linkedIds = new Set([linked])
      for (const plugin of mine.value) {
        if (plugin.local === true && plugin.pluginId === linked && plugin.id) linkedIds.add(String(plugin.id))
      }
      return (
        drafts.value.find(
          (draft) =>
            draft.submitted !== true && (linkedIds.has(String(draft.pluginId || '')) || draft.id === localEditorKey(linked)),
        ) || null
      )
    }
    /** 已发布且没有未提交改动时禁止重复提交，按钮保持灰色禁用。 */
    function propertyPublishedUnmodified(item) {
      return publication(item).status === 1 && !localWorkingDraft(item)
    }
    /** 作者本人已发布组件可直接进入工作副本编辑（保存后成为草稿）；审核中的版本仍须先取消审核。 */
    function authorPublishedEditable(item) {
      if (!item || item.local || item.submitted || item.openSource === false || !item.id || String(item.id).startsWith('local-'))
        return false
      if (publication(item).status !== 1) return false
      return item.owned === true || mine.value.some((plugin) => plugin.id === item.id)
    }
    /** 静态 Web 应用只有元信息占位源码，不开放脚本编辑器与源码导出。 */
    function isWebAppItem(item) {
      if (!item) return false
      if (item.desktop?.config?.webApp === true || item.config?.webApp === true) return true
      try {
        return scriptMetadata(item.source || '').runtime === 'webapp'
      } catch {
        return false
      }
    }
    function publicationLocked(item) {
      if (!item) return false
      const backup = drafts.value.find((draft) => draft.id === item.id)
      if (item.submitted || backup?.submitted) {
        const linked = mine.value.find((plugin) => plugin.id === (item.pluginId || backup?.pluginId))
        return !linked || [1, 2, 4].includes(publication(linked).status)
      }
      return [1, 2, 4].includes(publication(item).status)
    }
    // 网页组件记录只用于把独立安装的本机组件并入「我的组件」，不再提供独立管理列表。
    const pagePlugins = ref([])
    let noticeTimer,
      previousFocus,
      bodyOverflow = ''

    // 脚本编辑器状态：发布信息与桌面实例分开保存，保存草稿和更新组件是两条路径。
    const source = ref(SCRIPT_EXAMPLE),
      editorIntroduction = ref(undefined),
      preview = ref(null),
      previewError = ref(''),
      previewSize = ref('1x1')
    // 脚本资源按组件隔离，存在浏览器缓存；提交审核前不发送服务端，可随时导出 zip。
    const scriptResources = ref([]),
      resourceUploading = ref(false),
      resourceError = ref(''),
      resourceInput = ref(null),
      resourceDialogOpen = ref(false),
      resourcePendingDelete = ref(''),
      // 草稿键同时作为 scriptUid 与资源归属键，保证预览、桌面实例和打包使用同一份资源。
      draftKey = ref(''),
      drafts = ref([])
    // 配色只依赖源码，其他表单和预览变化复用缓存。
    const highlighted = computed(() => javascriptTokens(source.value))
    const form = ref({ name: '', description: '', category: '效率', size: '1x2', sizeW: '2', sizeH: '1', openSource: false })
    let updatingHeader = false
    /** 源码输入（含调试器）立即更新表单；未闭合头部暂保留表单，不改写正在输入的源码。 */
    function readEditorHeader() {
      if (updatingHeader) return
      const fields = scriptHeaderFields(source.value)
      if (!fields) return
      form.value.name = fields.name ?? ''
      form.value.description = fields.description ?? ''
      // 旧版脚本可省略分类和尺寸；显式空值才清空表单，缺失沿用当前设置。
      if (Object.hasOwn(fields, 'category')) form.value.category = fields.category
      if (Object.hasOwn(fields, 'size')) {
        const size = fields.size,
          parts = size.split('x')
        form.value.sizeH = parts[0] || ''
        form.value.sizeW = parts[1] || ''
        if (/^[1-9]x[1-9]$/.test(size)) form.value.size = size
      }
    }
    watch(source, readEditorHeader, { flush: 'sync' })
    /** 表单更新只写指定字段；同步标记避免回读时覆盖另一个正在输入的字段。 */
    function writeEditorHeader(changes) {
      updatingHeader = true
      try {
        source.value = updateScriptHeader(source.value, changes)
      } finally {
        updatingHeader = false
      }
    }
    /** 文本和分类输入共用同一回写入口。 */
    function updateFormField(key, value) {
      if (busy.value || editorLocked()) return
      form.value[key] = value
      writeEditorHeader({ [key]: value })
    }
    /** 编辑器的开源设置随本机草稿保存，主动提交时才上传。 */
    function toggleOpenSource(value) {
      if (busy.value || editorLocked()) return
      form.value.openSource = value
      if (upload.value) upload.value.openSource = value
    }
    /** 审核中的版本只读；作者本人已发布组件可直接编辑，保存后成为草稿并可再次提交审核。 */
    function editorLocked() {
      if (uploadOpen.value) return publicationLocked(uploadPlugin.value)
      const info = publishedInfo.value
      // 上架或下架审核中的版本始终只读，必须先取消审核；作者已发布组件可直接修改为草稿后再次送审。
      if (info && !info.local && [2, 4].includes(publication(info).status)) return true
      if (editorWorkingCopy.value || authorPublishedEditable(info)) return false
      return publicationLocked(info)
    }
    /** 提交或试用旧脚本时补齐可选配置，输入过程中不主动重写文本或移动光标。 */
    function completeEditorHeader() {
      const fields = scriptHeaderFields(source.value)
      if (!fields) return
      writeEditorHeader({
        ...(!Object.hasOwn(fields, 'category') ? { category: form.value.category } : {}),
        ...(!Object.hasOwn(fields, 'size') ? { size: form.value.sizeH + 'x' + form.value.sizeW } : {}),
      })
    }
    const editorItem = ref(null),
      publishedInfo = ref(null)
    // 编辑器打开时的内容基线：已发布组件未做任何修改时禁止重复提交。
    const editorBaseline = ref(''),
      editorBaselineReady = ref(false)
    function editorContentSnapshot() {
      const resources = scriptResources.value
        .map((item) => item.path + ':' + item.size)
        .sort()
        .join('|')
      return [source.value, form.value.openSource !== false ? '1' : '0', resources].join('\u0000')
    }
    const editorDirty = computed(() => editorBaselineReady.value && editorContentSnapshot() !== editorBaseline.value)
    function resetEditorBaseline() {
      editorBaseline.value = editorContentSnapshot()
      editorBaselineReady.value = true
    }
    /** 已发布组件在编辑器中尚无未提交改动时，提交按钮保持灰色禁用。 */
    function editorPublishedUnmodified() {
      const info = publishedInfo.value
      return !!info && !info.local && publication(info).status === 1 && !editorDirty.value
    }
    const upload = ref(null),
      uploadPlugin = ref(null)
    let directoryInput = null
    let previewTimer, specTimer, copyTimer
    // AI 调试结束后自动保存：记录最近一次落盘内容，只保存真正有改动且可写的草稿。
    let savedSource = '',
      draftWritable = true,
      // AI 桥接创建或更新的草稿由 AI 自行保留源码，保存时不再要求本机备份目录。
      draftManagedByAi = false
    let resourcePreparation = Promise.resolve()

    const spec = ref({ open: false, left: 0, top: 0, width: 420, maxHeight: 420 }),
      copied = ref(false)
    const debugStatus = ref({ status: 'closed' }),
      previewHost = ref(),
      previewBox = ref(),
      detailPreviewHost = ref(),
      detailPreviewBox = ref(),
      previewLayout = ref({})
    let debugSession = null,
      debugEverConnected = false,
      previewRequest = 0,
      sourceVersion = 0
    // 调试已连接时关闭只把弹窗收成右下角迷你窗，草稿、预览与本机调试会话全部保留。
    const minimized = ref(false)
    let codeInput = null,
      codeScrollbars = null
    // 编辑区挂载时创建覆盖滚动条，误关弹窗时释放，恢复后重新绑定。
    function bindCodeInput(node) {
      if (node === codeInput) return
      codeScrollbars?.destroy()
      codeInput = node
      codeScrollbars = node ? attachCodeScrollbars(node) : null
    }
    watch(source, async () => {
      await nextTick()
      codeScrollbars?.update()
    })

    // 误关仅隐藏编辑器；取消、保存或切换编辑目标才销毁会话。
    function stopDebug() {
      previewRequest++
      debugSession?.stop()
      debugSession = null
      minimized.value = false
    }
    // 父组件保留本实例接收本机命令，旧会话回调不能访问新草稿。
    function startDebug() {
      if (debugSession || editorLocked()) return
      debugEverConnected = false
      debugStatus.value = { status: 'waiting' }
      const session = createDebugSession({
        onCommand: (command, signal) => debugCommand(command, signal, session),
        onState: (value) => {
          if (debugSession === session) updateDebugStatus(value)
        },
      })
      debugSession = session
      session.start()
    }
    /** 只在连接状态跨越时通知；等待重试与重复握手不刷新提醒。 */
    function updateDebugStatus(value) {
      const wasConnected = debugStatus.value.status === 'connected',
        connected = value.status === 'connected'
      debugStatus.value = value
      if (connected && !wasConnected) {
        toast(debugEverConnected ? '调试连接已恢复' : '调试连接成功')
        debugEverConnected = true
      } else if (!connected && wasConnected) {
        toast(value.status === 'closed' ? '调试连接已断开' : '调试连接已断开，正在重连', 'warning')
        // 只处理 AI 结束或断线：主动离开编辑器（closed）不在这里落盘，避免覆盖新草稿的保存回执。
        if (value.status !== 'closed') void autoSaveDraft()
      }
    }
    /** AI 编辑结束（连接断开）后把改动落盘，避免用户忘记点保存导致编辑丢失。 */
    async function autoSaveDraft() {
      if (!editorOpen.value || busy.value || !draftWritable || source.value === savedSource) return
      await saveCurrent(false, true)
    }
    function prompt() {
      return debugSession ? scriptDebugPrompt(debugSession, location.origin) : SCRIPT_AI_PROMPT
    }
    // 展示层将文档地址渲染为链接，复制始终使用原始纯文本，避免带入 HTML 标签。
    function promptContent() {
      const content = prompt(),
        index = content.indexOf(SCRIPT_DOC_URL)
      if (index < 0) return content
      return [
        content.slice(0, index),
        h('a', { href: SCRIPT_DOC_URL, target: '_blank', rel: 'noopener noreferrer', onKeydown: linkKeyboard }, SCRIPT_DOC_URL),
        content.slice(index + SCRIPT_DOC_URL.length),
      ]
    }
    // 悬停或键盘聚焦时即时显示说明，避免原生 title 延迟且无法控制展示位置。
    function debugIndicator() {
      const connected = debugStatus.value.status === 'connected',
        disconnected = !connected && debugEverConnected
      const label = connected ? '调试已连接' : disconnected ? '调试已断开' : '调试等待连接'
      const transport = ['HTTP', 'WebSocket'].includes(debugStatus.value.message) ? '（' + debugStatus.value.message + '）' : ''
      const detail = connected
        ? '已连接到本地调试服务' + transport + '，可同步代码并调试。'
        : disconnected
          ? debugStatus.value.status === 'closed'
            ? '调试会话已结束。'
            : '正在自动重连，请检查 AI IDE 的本地调试服务。'
          : '等待 AI IDE 启动本地服务，连接后可同步代码并调试。'
      return h('span', { class: 'xtab-debug-indicator' }, [
        h('span', {
          class: ['xtab-debug-status', connected ? 'is-connected' : '', disconnected ? 'is-disconnected' : ''],
          role: 'img',
          tabindex: 0,
          'aria-label': label,
          'aria-describedby': 'xtab-debug-tooltip',
        }),
        h('span', { id: 'xtab-debug-tooltip', class: 'xtab-debug-tooltip', role: 'tooltip' }, [
          h('strong', null, label),
          h('span', null, detail),
        ]),
      ])
    }
    function debugReceiver(id) {
      return (event) => {
        if (preview.value?.id === id) debugSession?.publish({ ...event, preview: id, version: sourceVersion })
      }
    }
    // AI 调试命令只作用于创建页；查询与停止不弹窗，开发操作恢复原草稿。
    async function debugCommand(command, signal, session) {
      await nextTick()
      const valid = () => !signal.aborted && debugSession === session && editorOpen.value
      if (!valid()) throw Error('调试会话已结束，请重新复制帮助中的会话参数')
      const params = command.params || {}
      // 最小化只是界面形态：编辑器、预览与草稿仍在运行，命令照常执行且不主动恢复窗口。
      const open = editorOpen.value
      if (command.method === 'status')
        return {
          editorOpen: open,
          kind: 'script',
          version: sourceVersion,
          preview: open ? previewHost.value?.status?.() || null : null,
          error: error.value,
        }
      if (!['editor.open', 'source.get', 'source.set', 'run', 'stop', 'view', 'resize'].includes(command.method))
        throw Error('不支持的调试方法')
      if (command.method !== 'stop' && !open) {
        editorOpen.value = true
        await nextTick()
        if (!valid() || !editorOpen.value) throw Error('调试会话已结束')
      }
      if (command.method === 'editor.open') return { editorOpen: true }
      if (command.method === 'source.get') return { code: source.value, version: sourceVersion }
      if (command.method === 'source.set') {
        if (busy.value || editorLocked()) throw Error('审核中的版本不能继续编辑，请先取消审核后再修改')
        if (typeof params.code !== 'string') throw Error('code 必须为字符串')
        source.value = params.code
        measure()
        if (!(await runPreview())) throw Error(previewError.value || '预览已取消')
        return { version: sourceVersion, preview: preview.value?.id }
      }
      if (command.method === 'run') {
        if (!(await runPreview())) throw Error(previewError.value || '预览已取消')
        return { version: sourceVersion, preview: preview.value?.id }
      }
      if (command.method === 'stop') {
        previewRequest++
        await previewHost.value?.stop?.()
        if (!signal.aborted) preview.value = null
        return { stopped: true }
      }
      if (command.method === 'view') {
        if (!previewHost.value) throw Error('请先运行预览')
        await previewHost.value.changeView(params.view)
        return { view: params.view }
      }
      if (command.method === 'resize') {
        if (!preview.value || ![params.width, params.height].every((value) => Number.isFinite(value) && value >= 80 && value <= 4096))
          throw Error('请先运行预览，宽高须在 80–4096 像素之间')
        previewLayout.value = { width: params.width + 'px', height: params.height + 'px', maxWidth: 'none' }
        await nextTick()
        return { width: previewBox.value?.clientWidth, height: previewBox.value?.clientHeight }
      }
      throw Error('不支持的调试方法')
    }

    /** 顶部短暂提示，安装、复制、保存都走同一出口。 */
    function toast(text, kind = 'ok') {
      if (disposed) return
      notice.value = { text, kind }
      clearTimeout(noticeTimer)
      noticeTimer = setTimeout(() => (notice.value = null), 2200)
    }

    // 只合并实际上架组件与作者草稿；初始化缓存中的旧内置目录不再作为商城货架。
    const storeItems = computed(() => {
      const plugins = new Map(community.value.map((item) => [item.id, { ...item, builtin: '' }]))
      for (const item of ownedItems.value) plugins.set(item.id, item)
      return [...plugins.values()]
    })
    const filtered = computed(() => {
      const keyword = query.value.trim().toLowerCase()
      /** 关键字与分类条件对内置和外置组件保持一致。 */
      const match = (item) => {
        if (category.value !== '全部' && item.category !== category.value) return false
        if (keyword && !`${item.name}${item.description}${item.author}`.toLowerCase().includes(keyword)) return false
        return true
      }
      // 已安装筛选只展示桌面已有实例的组件，不参与商城排序。
      if (sourceFilter.value === 'installed') return installedStoreItems.value.filter(match)
      const list = storeItems.value.filter((item) => {
        if (sourceFilter.value === 'community' && item.builtin) return false
        return match(item)
      })
      // 官方内置组件与云端官方插件固定排在货架最前，社区与作者组件继续按当前排序展示。
      const builtins = sourceFilter.value === 'community' ? [] : OFFICIAL_ITEMS.filter(match)
      const officialCloud = sourceFilter.value === 'community' ? [] : list.filter((item) => item.official)
      return [
        ...builtins,
        ...officialCloud,
        ...list
          .filter((item) => !item.official)
          .sort((a, b) => {
            if (sort.value === 'new') return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
            if (sort.value === 'rating') return (b.rating || 0) - (a.rating || 0) || (b.installs || 0) - (a.installs || 0)
            return (b.installs || 0) - (a.installs || 0) || String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
          }),
      ]
    })
    const communityCount = computed(() => storeItems.value.filter((item) => !item.builtin && !item.official).length)
    /** 「全部组件」计数包含固定提供的两个官方内置组件。 */
    const storeCount = computed(() => storeItems.value.length + OFFICIAL_ITEMS.length)

    /**
     * 桌面条目归属的商城键：
     * - 旧内置组件按 builtinTemplate；
     * - 本机草稿/工作副本按 scriptUid 对齐草稿库，同草稿的多个桌面实例归并到同一张卡片；
     * - 市场与本机插件按 pluginId；
     * - 官方内置组件没有 pluginId，按固定 scriptUid 对齐目录，便于「我的组件」统计实例数量；
     * - 其余未关联市场的自定义脚本用实例标识，保证可单独卸载。
     */
    function installedKey(item) {
      if (item.component === 'xtabBuiltin') return item.config?.builtinTemplate || ''
      if (item.component !== 'xtabScript') return ''
      const official = OFFICIAL_WIDGETS.find((entry) => entry.scriptUid === item.config?.scriptUid)
      // 本机工作副本的插件标识与脚本草稿键可能不同，实例数量必须按桌面实例实际引用的 scriptUid 统计。
      if (item.config?.localDraft === true && item.config?.scriptUid) return String(item.config.scriptUid)
      if (item.config?.pluginId) return item.config.pluginId
      if (official) return official.id
      return 'script:' + item.id
    }
    /** 单个桌面组件实例转换成商城/详情记录；非组件条目或缺少标识时返回 null。 */
    function installedEntry(item) {
      const key = installedKey(item)
      if (!key) return null
      // 时钟/搜索是官方脚本组件，但归属官方内置目录。
      const official =
        OFFICIAL_WIDGETS.find((entry) => entry.scriptUid === item.config?.scriptUid) ||
        OFFICIAL_WIDGETS.find((entry) => entry.id === key) ||
        null
      const builtin = item.component === 'xtabBuiltin' || !!official
      const template = BUILTIN_TEMPLATES.find((entry) => entry.id === key) || official || null
      // 云端官方组件没有内置目录记录，名称与说明由固定标识补齐。
      const cloudKind = officialCloudPluginKind(item.config?.pluginId)
      const cloud = cloudKind ? OFFICIAL_CLOUD_PLUGIN_META[cloudKind] : null
      let description = template?.description || cloud?.description || item.description || ''
      // 本机组件源码只在草稿库中保存，已加载的草稿可补齐名称与简介，缺失时保留桌面元信息。
      const localDraft = drafts.value.find(
        (draft) => draft.id === item.config?.scriptUid || (item.config?.pluginId && draft.id === item.config.pluginId),
      )
      if (!builtin && !description && localDraft?.source) {
        try {
          description = scriptMetadata(localDraft.source).description
        } catch {
          /* 保留桌面名称即可 */
        }
      }      return {
        key,
        builtin,
        official: official?.id || (cloudKind ? OFFICIAL_CLOUD_PLUGIN_IDS[cloudKind] : ''),
        custom: !builtin && !item.config?.pluginId,
        desktop: item,
        source: official ? official.source : builtin ? '' : localDraft?.source || '',
        openSource: official ? official.openSource !== false : item.config?.pluginOpenSource !== false,
        shared: item.config?.scriptShared === true,
        name: template?.name || cloud?.name || item.name || '',
        description,
        size: item.size || template?.size || cloud?.size || '1x1',
        version: official ? official.version : builtin ? '1.0.0' : item.config?.pluginVersion || '1.0.0',
        hasPackage: item.config?.pluginPackage === true,
        count: 1,
      }
    }
    // 桌面上的已添加实例：内置按模板、脚本按组件标识归并。
    const installedMap = computed(() => {
      const map = new Map()
      const visit = (items) => {
        for (const item of items || []) {
          if (!item) continue
          if (item.type === 'folder') {
            visit(item.children)
            continue
          }
          const entry = installedEntry(item)
          if (!entry) continue
          const existing = map.get(entry.key)
          if (existing) {
            existing.count++
            continue
          }
          map.set(entry.key, entry)
        }
      }
      for (const group of groups.value || []) visit(group.children)
      return map
    })
    const installedKeys = computed(() => new Set(installedMap.value.keys()))
    const installedItems = computed(() => [...installedMap.value.values()])
    // 本机草稿与云端记录分开保存：草稿优先展示，避免同一条组件出现两份。
    const draftItems = computed(() =>
      drafts.value.map((draft) => ({
        id: draft.id,
        name: draft.name,
        description: draft.description,
        introduction: draft.introduction,
        category: draft.category || '工具',
        author: '我',
        version: draft.version || '1.0.0',
        size: draft.size || '1x2',
        sizes: Array.isArray(draft.sizes) ? draft.sizes : scriptSizes(scriptHeaderFields(draft.source)?.sizes || ''),
        installs: 0,
        rating: 0,
        published: false,
        status: 0,
        updatedAt: new Date(draft.updatedAt || Date.now()).toISOString(),
        source: draft.source,
        builtin: '',
        owned: true,
        draft: true,
        scriptUid: draft.id,
        pluginId: draft.pluginId || '',
        openSource: draft.openSource !== false,
        hasPackage: draft.hasPackage === true,
        packageSha256: draft.packageSha256 || '',
        packageSize: 0,
        aiManaged: draft.aiManaged === true,
        submitted: draft.submitted === true,
      })),
    )
    // 独立安装的本机网页组件没有桌面实例与草稿文件，按本机组件并入「我创建的」。
    const pageOnlyItems = computed(() => {
      const represented = new Set()
      for (const draft of drafts.value) {
        if (draft.id) represented.add(draft.id)
        if (draft.pluginId) represented.add(draft.pluginId)
      }
      for (const plugin of mine.value) if (plugin.id) represented.add(plugin.id)
      for (const entry of installedItems.value) {
        if (entry.key) represented.add(entry.key)
        const config = entry.desktop?.config
        if (config?.scriptUid) represented.add(config.scriptUid)
        if (config?.pluginId) represented.add(config.pluginId)
      }
      return pagePlugins.value
        .filter((plugin) => plugin?.id && !represented.has(plugin.id))
        .map((plugin) => {
          const fields = plugin.source ? scriptHeaderFields(plugin.source) : null
          return {
            id: plugin.id,
            name: plugin.name || '未命名组件',
            description: fields?.description || '本机网页组件',
            category: fields?.category || '工具',
            author: '我',
            version: plugin.version || '1.0.0',
            size: '1x2',
            installs: 0,
            rating: 0,
            published: false,
            status: 0,
            updatedAt: '',
            source: plugin.source || '',
            builtin: '',
            owned: true,
            draft: true,
            pageOnly: true,
            openSource: true,
            hasPackage: false,
            packageSize: 0,
          }
        })
    })
    // 我创建的包含本机草稿、已保存草稿和未关联市场的桌面脚本，不因卸载桌面实例而隐藏作者草稿。
    const ownedItems = computed(() => {
      // 先收集所有记录，再按作品关联统一决策；不再按存储来源分别隐藏，避免漏合并或丢审核入口。
      const items = [
        ...pageOnlyItems.value,
        ...draftItems.value,
        ...mine.value.map((item) => ({ ...item, builtin: '', owned: true })),
        ...installedItems.value
          .filter((entry) => entry.custom && !entry.shared)
          .filter((entry) => !drafts.value.some((draft) => draft.id === entry.key || (draft.pluginId && draft.pluginId === entry.key)))
          .map((entry) => ({
            id: entry.key,
            name: entry.name,
            description: entry.description,
            category: scriptHeaderFields(entry.source)?.category || '工具',
            author: '我',
            version: entry.version,
            size: entry.size,
            sizes: scriptSizes(scriptHeaderFields(entry.source)?.sizes || ''),
            installs: 0,
            rating: 0,
            published: false,
            status: 0,
            updatedAt: '',
            source: entry.source,
            builtin: '',
            owned: true,
            custom: true,
            local: true,
            openSource: entry.desktop?.config?.pluginOpenSource !== false,
            hasPackage: !!entry.desktop?.config?.pluginPackage,
            packageSize: 0,
            desktop: entry.desktop,
          })),
      ]
      // 「我创建的」按修改时间倒序展示，最近修改的排在最前；缺少时间的旧记录保持原顺序排在末尾。
      const records = [...mine.value, ...draftItems.value]
      const identity = componentIdentity(records)
      return mergeComponentRecords(items, records)
        .map((item) => ({
          ...item,
          // 云端作品和本机工作稿共享管理入口，实例仍按原 scriptUid 计数，不修改存储身份。
          instanceCount: installedItems.value.reduce(
            (count, entry) => count + (
              identity(entry.key) === item.componentId || identity(entry.desktop?.config?.pluginId || '') === item.componentId
                ? entry.count : 0
            ),
            0,
          ),
        }))
        .map((item, index) => ({ item, index, time: modifiedTime(item.updatedAt) }))
        .sort((a, b) => b.time - a.time || a.index - b.index)
        .map((entry) => entry.item)
    })
    // 「已安装」筛选：桌面已有实例的组件，排除官方内置；与「我的组件」共用已安装卡片样式。
    const installedStoreItems = computed(() =>
      installedItems.value
        .filter((entry) => !entry.builtin)
        .map((entry) => {
          const item = libraryItem(entry)
          return { ...item, category: item.category || scriptHeaderFields(entry.source)?.category || '工具' }
        }),
    )
    const installedCount = computed(() => installedStoreItems.value.length)
    const libraryCount = computed(() => new Set(ownedItems.value.map((item) => item.id)).size)
    /** 「我的组件」筛选归类：下架审核中归入审核中，已下架归入草稿/未上架。 */
    const libraryStatusOf = (item) => ['draft', 'published', 'pending', 'rejected', 'pending', 'draft'][publication(item).status]
    // 「我的组件」按发布状态统计，与商城筛选栏共用胶囊样式；被驳回作品单独显示标签。
    const libraryStatusCounts = computed(() => {
      const counts = { all: libraryCount.value, published: 0, pending: 0, draft: 0, rejected: 0 }
      for (const item of ownedItems.value) counts[libraryStatusOf(item)]++
      return counts
    })
    const filteredOwnedItems = computed(() => {
      const status = libraryStatus.value
      if (status === 'all') return ownedItems.value
      return ownedItems.value.filter((item) => libraryStatusOf(item) === status)
    })

    // 详情页使用当前组件；自己的未发布草稿可以在两个列表中打开。
    const detailCode = computed(() => {
      const item = current.value
      if (!item) return ''
      // 闭源只提供运行预览，不在代码面板返回任何源码文本。
      if (item.openSource === false) return ''
      if (item.official) return officialWidgetById(item.official)?.source || item.source || ''
      if (item.builtin) return legacyBuiltinCode(item)
      return item.source || ''
    })
    // 商城底层只保留商城与「我的组件」两个视图；其余页面各自拥有独立弹窗标题。
    const baseTitle = computed(() =>
      mode.value === 'library'
        ? ['我的组件', '管理我创建的组件与本地数据']
        : ['组件商城', '发现好用的新标签页组件'],
    )
    const detailTitle = computed(() => ['组件详情', `${current.value?.name || ''} · ${current.value?.category || ''}`])
    const editorTitle = ['创建组件', '从一段脚本开始，或打包 zip 组件包']
    const uploadTitle = ['上传组件包', '支持 zip 包与单文件脚本']

    /** 旧版原生内置组件没有脚本源码，详情仍给出只读说明。 */
    function legacyBuiltinCode(item) {
      return [
        '// ==UserScript==',
        '// @name ' + (item.name || ''),
        '// @description ' + (item.description || ''),
        '// @version 1.0.0',
        '// @author xTab 官方',
        '// ==/UserScript==',
        '',
        '// ' + (item.name || '该组件') + ' 是旧版内置组件，由 xTab 原生实现。',
      ].join('\n')
    }

    /** 通过可信宿主代理访问组件商城接口。 */
    async function service(action, params = {}) {
      return hostService('plugin', { action, ...params })
    }

    async function loadCommunity() {
      const request = ++listRequest
      loading.value = true
      try {
        const result = await service('list', { sort: sort.value })
        if (!disposed && request === listRequest) community.value = Array.isArray(result?.list) ? result.list : []
      } catch (reason) {
        if (!disposed && request === listRequest) error.value = reason?.message || '组件市场加载失败'
      } finally {
        if (!disposed && request === listRequest) loading.value = false
      }
    }
    async function loadMine() {
      try {
        const result = await service('mine')
        if (!disposed) mine.value = Array.isArray(result?.list) ? result.list : []
      } catch {}
    }

    /** 网页能力恢复与独立本机组件读取走同一宿主通道；组件库只在网格中展示组件。 */
    async function pageService(params = {}) {
      return hostService('pagePlugin', params)
    }
    async function loadPagePlugins() {
      try {
        const result = await pageService({ action: 'list' })
        if (disposed) return
        pagePlugins.value = Array.isArray(result?.plugins) ? result.plugins : []
      } catch {}
    }

    /** 添加组件到当前分组；内置与社区脚本共用同一个落点，统一追加到最后一个图标/卡片之后。 */
    function addData(data) {
      const next = JSON.parse(JSON.stringify(snapshot.value))
      const group = next.navConfig.find((item) => item.id === props.active) || next.navConfig[0]
      if (!group) throw Error('请先创建一个分组')
      if (!Array.isArray(group.children)) group.children = []
      if (group.children.length >= 200) throw Error('此分组最多添加 200 个图标')
      // 网页能力恢复用全新实例确认落盘；普通内置组件保留既有身份规则。
      const fresh = data.component === 'xtabScript' && (data.config?.localDraft === true || data.config?.scriptShared === true)
      const entry = { ...data, id: !fresh && data.id && !findEntry(next, data.id) ? data.id : newId() }
      const parsedEntry = readEntry(entry)
      const span = parsedEntry ? entrySpan(parsedEntry) : { rows: 1, cols: 1 }
      const fixed = next.baseConfig?.icon?.autoSort !== false
      const columns = Math.max(1, Number(props.placementColumns) || Number(props.grid?.column) || 1)
      const cell = Number(props.grid?.size) || 60
      const gap = Number(props.grid?.x) || 20
      const rowGap = Number(props.grid?.y) || 20
      const grid = { columns, cell, gap, rowGap, width: columns * cell + (columns - 1) * gap }
      const legacyColumns = Math.max(1, Number(props.legacyColumns) || columns)
      const legacy = {
        ...grid,
        columns: legacyColumns,
        width: legacyColumns * cell + (legacyColumns - 1) * gap,
      }
      const placement = appendGroupPlacement(next, group.id, span, grid, legacy, Number(props.canvasTop) || 0, fixed)
      group.children.push(entry)
      applyAppendPlacement(entry, placement, fixed)
      publish(next)
      // 恢复只针对本次新增实例，宿主等待其落盘后才撤销此前的移除标记。
      if (entry.component === 'xtabScript') {
        const config = entry.config
        const local = config.localDraft || config.scriptShared || !config.pluginId || config.pluginId.startsWith('local-')
        void pageService({
          action: 'restoreDesktop',
          id: (local ? config.scriptUid : config.pluginId) || config.pluginId,
          instanceId: entry.id,
        }).catch((reason) => {
          error.value = reason?.message || '网页能力恢复失败'
        })
      }
      return group
    }

    /** 商城只负责添加：同一组件每点一次生成一个新实例，移除请在桌面图标右键菜单操作。 */
    async function install(item) {
      if (disposed || busy.value) return
      // 网页版无法注入网页，带匹配规则的组件只引导安装扩展。
      if (webBlocked(item)) {
        openExtension()
        return
      }
      busy.value = true
      error.value = ''
      try {
        let text = item.source,
          runtime = null
        // 市场组件按服务端运行包安装：闭源源码不在详情中返回，开源包也需要整包缓存资源。
        const market =
          !item.builtin && !item.shared && item.draft !== true && item.local !== true && /^[A-Za-z0-9_-]{8,40}$/.test(String(item.id || ''))
        if (market && (item.hasPackage || !text)) {
          try {
            runtime = await ensureRuntime(item)
          } catch (reason) {
            if (!text) throw reason
          }
          if (runtime?.source) text = runtime.source
        }
        if (!text && !item.builtin) throw Error('组件代码不可用')
        measure()
        const range = layoutBounds(null, capacity.value),
          size = fitLayout(parseSize(item.size), range, capacity.value)
        let data
        let webApp = false
        // 分享链接与自建组件源码写入本地草稿库，桌面配置只保存引用与元数据。
        if (item.builtin) data = createBuiltin(item.builtin)
        else {
          const metadata = scriptMetadata(text)
          webApp = metadata.runtime === 'webapp'
          const shared = item.shared === true,
            // 本机上传的组件包以本机组件包标识作为草稿/实例身份，保证离线启动时能按同一键读到 IndexedDB 中的包。
            localPackageKey =
              !market &&
              (item.hasPackage === true || item.desktop?.config?.pluginPackage === true) &&
              typeof item.id === 'string' &&
              item.id.startsWith('local-')
          const localId =
            !market && item.local === true && typeof item.id === 'string' && item.id && !item.id.startsWith('script:')
              ? item.id
              : ''
          const uid =
            item.scriptUid ||
            item.desktop?.config?.scriptUid ||
            (item.draft ? item.id : '') ||
            (localPackageKey ? item.id : '') ||
            // 本机插件记录已有稳定标识，添加桌面时复用同一草稿键，避免每次生成新草稿。
            localId ||
            newScriptUid()
          if (!market) {
            await saveScriptDraft({
              id: uid,
              name: metadata.name,
              description: metadata.description,
              category: item.category || '工具',
              size: webApp ? '1x1' : item.size || '1x2',
              sizes: webApp ? [] : Array.isArray(item.sizes) ? [...item.sizes] : scriptSizes(scriptHeaderFields(text)?.sizes || ''),
              source: text,
              version: item.version || metadata.version || '1.0.0',
              openSource: item.openSource !== false,
              // 已提交审核的本机草稿添加到桌面时保留送审标记，不能把卡片重新变回草稿。
              ...(item.draft === true && item.submitted === true ? { submitted: true } : {}),
              pluginId: shared ? '' : item.pluginId || item.desktop?.config?.pluginId || '',
              ...(item.hasPackage === true ? { hasPackage: true } : {}),
            })
            await loadDrafts()
            emit('local-change')
          }
          data = {
            type: 'component',
            component: 'xtabScript',
            customIcon: true,
            name: metadata.name,
            description: metadata.description,
            size: webApp ? '1x1' : size.h + 'x' + size.w,
            config: {
              scriptEnabled: true,
              scriptUid: uid,
              pluginPackage: !!item.hasPackage,
              pluginOpenSource: item.openSource !== false,
              ...(webApp ? { webApp: true, ...(metadata.webBase ? { webBase: metadata.webBase } : {}) } : {}),
              ...(shared ? { scriptShared: true } : market ? { pluginId: item.id, pluginVersion: item.version } : { localDraft: true }),
            },
          }
        }
        // Web 应用以图标入口呈现，固定单格，不参与卡片尺寸计算。
        data.size = webApp ? '1x1' : size.h + 'x' + size.w
        if (item.local && item.desktop?.id) data.id = item.desktop.id
        const group = await addData(data)
        // 市场只统计安装量，网页能力统一由宿主在桌面成功落盘后准备。
        if (market) {
          void service('install', { id: item.id }).catch(() => undefined)
        }
        toast('已添加到「' + group.name + '」')
      } catch (reason) {
        error.value = reason?.message || '添加到桌面失败'
      } finally {
        busy.value = false
      }
    }
    /** 通过宿主读取市场运行包；闭源由宿主解密并缓存，源码只在内存用于安装。 */
    async function ensureRuntime(item) {
      return hostService('pluginPackage', {
        action: 'runtime',
        id: item.id,
        version: item.version || '',
        openSource: item.openSource !== false,
      })
    }

    /** 列出添加到桌面的同款实例（含其他分组与文件夹），兼容云端、本机草稿和旧脚本标识。 */
    function desktopInstanceIds(item) {
      const keys = new Set(
        [item.id, item.pluginId, item.scriptUid, item.desktop?.config?.pluginId, item.desktop?.config?.scriptUid].filter(Boolean),
      )
      const ids = []
      const visit = (items) => {
        for (const entry of items || []) {
          if (!entry) continue
          if (entry.type === 'folder') {
            visit(entry.children)
            continue
          }
          const key = installedKey(entry)
          if (key && (keys.has(key) || keys.has(entry.config?.pluginId) || keys.has(entry.config?.scriptUid))) ids.push(String(entry.id))
        }
      }
      for (const group of groups.value) visit(group.children)
      return [...new Set(ids)]
    }

    /** 从桌面快照移除指定实例；成功返回实际移除数量，并通知宿主落盘。 */
    function removeDesktopInstances(ids) {
      if (!ids.length) return 0
      const next = JSON.parse(JSON.stringify(snapshot.value))
      // 固定布局先固定当前显示位置，移除实例后其余图标不能整片重排。
      if (next.baseConfig?.icon?.autoSort !== false) {
        const columns = Math.max(1, Number(props.placementColumns) || Number(props.grid?.column) || 1)
        const groupIds = new Set()
        for (const id of ids) {
          const found = findEntry(next, id)
          if (found && !found.folderId) groupIds.add(found.groupId)
        }
        for (const groupId of groupIds) pinGroupLayout(next, groupId, columns)
      }
      let removed = 0
      for (const id of ids) if (removeEntry(next, id)) removed++
      if (removed) publish(next)
      return removed
    }

    /** 确认框与实际执行之间桌面实例必须保持一致，避免未提示就移除新出现的实例。 */
    function sameIds(left, right) {
      if (left.length !== right.length) return false
      const set = new Set(left)
      return right.every((id) => set.has(id))
    }

    /** 删除提示根据是否已添加到桌面区分文案与确认按钮。 */
    const deletePrompt = computed(() => {
      const target = deleteTarget.value
      if (!target) return null
      const count = target.desktopIds.length
      return {
        title: count ? '移除并删除组件' : '删除组件',
        message: count
          ? '组件「' + target.item.name + '」已添加到桌面（共 ' + count + ' 个实例），是否从桌面移除并删除组件？删除后无法恢复。'
          : '是否删除组件「' + target.item.name + '」？删除后无法恢复。',
        confirmText: count ? '移除并删除' : '确认删除',
      }
    })

    /** 卡片和详情统一走添加；已安装的组件照样可以再添加一个实例。 */
    function addToDesktop(item) {
      if (!item) return
      if (webBlocked(item)) {
        openExtension()
        return
      }
      return install(item)
    }
    /** 卡片右键菜单按所有权与审核状态裁剪，避免出现当前卡片上无效的操作。 */
    const storeMenuItems = computed(() => {
      const item = storeMenu.value?.item
      if (!item) return []
      const items = []
      if (item.owned && !isWebAppItem(item)) {
        items.push({ key: 'edit', label: '编辑', icon: 'edit' })
        // 已提交审核的组件不允许删除，菜单里也不再展示删除入口。
        if (deletableOwned(item)) items.push({ key: 'delete', label: '删除', icon: 'remove', danger: true })
      } else if (item.owned) {
        if (deletableOwned(item)) items.push({ key: 'delete', label: '删除', icon: 'remove', danger: true })
      }
      items.push({ key: 'detail', label: '详情', icon: 'open' })
      const pubStatus = publication(item).status
      if (item.owned && [2, 4].includes(pubStatus)) items.push({ key: 'cancelAudit', label: '取消审核', icon: 'lock' })
      else if (item.owned && pubStatus === 1) items.push({ key: 'applyUnpublish', label: '申请下架', icon: 'lock' })
      else if (item.owned && pubStatus === 5) items.push({ key: 'applyPublish', label: '上架', icon: 'release' })
      else if (item.owned && !publicationLocked(item))
        items.push({ key: 'submitAudit', label: submitLabel(item), icon: 'release' })
      return items
    })

    /** 右键菜单与桌面共用菜单组件，坐标直接取鼠标视口位置。 */
    function openStoreMenu(event, item) {
      if (busy.value) return
      storeMenu.value = { x: event.clientX, y: event.clientY, item }
    }

    /** 右键动作复用卡片与编辑器的既有入口，菜单选完立即关闭。 */
    function onStoreMenuSelect(key) {
      const target = storeMenu.value?.item
      storeMenu.value = null
      if (!target) return
      if (key === 'detail') void openDetail(target)
      else if (key === 'edit') void openOwnedEditor(target)
      else if (key === 'delete') requestDeleteOwned(target)
      else if (key === 'submitAudit') void submitAudit(target)
      else if (key === 'cancelAudit') void cancelOwnAudit(target)
      else if (key === 'applyPublish') void applyPublish(target)
      else if (key === 'applyUnpublish') void applyUnpublish(target)
    }

    /** 详情/属性提交成功后把当前展示记录同步为服务端回执，保留桌面实例与本地说明。 */
    function syncDetailPublished(item, plugin) {
      const shown = current.value
      if (!shown || !plugin || plugin.local) return
      const linked = String(item?.pluginId || item?.desktop?.config?.pluginId || '')
      const matched =
        shown === item ||
        (!!item?.id && shown.id === item.id) ||
        (!!plugin.id && (String(shown.id) === String(plugin.id) || String(shown.pluginId || '') === String(plugin.id))) ||
        (!!linked && String(shown.id) === linked)
      if (!matched) return
      current.value = { ...shown, ...plugin, pluginId: plugin.id, local: false, draft: false, owned: true }
    }

    /** 详情内直接提交本机草稿或工作副本：落盘、打包与回执同步与编辑器送审一致，但不打开编辑页。 */
    async function submitDraftInPlace(item, previewImage = null) {
      const owner = introductionKey(item)
      const stored = await readLocalIntroductionDraft(owner, item.pluginId || item.desktop?.config?.pluginId || item.id)
      const code = item.source || stored?.source || ''
      if (!code) throw Error('组件源码不可用，无法提交审核')
      const header = scriptHeaderFields(code) || {}
      const name = String(item.name || stored?.name || header.name || '').trim()
      const description = String(item.description || stored?.description || header.description || '').trim()
      const category =
        header.category ||
        (CATEGORIES.includes(item.category) ? item.category : '') ||
        (CATEGORIES.includes(stored?.category) ? stored.category : '') ||
        '工具'
      const rawSize = header.size || item.size || stored?.size || '1x2'
      if (!/^[1-9]x[1-9]$/.test(rawSize)) throw Error('卡片尺寸请填写 1-9 之间的宽和高')
      const size = rawSize
      const openSource = item.draft ? item.openSource !== false && stored?.openSource !== false : item.openSource !== false
      const source = updateScriptHeader(code, { name, description, category, size, ...header })
      const metadata = scriptMetadata(source)
      const sizes = Array.isArray(metadata.sizes) ? metadata.sizes : []
      // 草稿是否关联云端或本机组件与编辑器一致：本机草稿优先取 pluginId，桌面实例取 config.pluginId。
      const linked = String(item.draft ? item.pluginId || stored?.pluginId || '' : item.desktop?.config?.pluginId || item.pluginId || '')
      const cloudId = linked && !linked.startsWith('local-') ? linked : ''
      const cloudPlugin = cloudId ? mine.value.find((plugin) => plugin.id === cloudId) : null
      const publishVersion = linked ? cloudPlugin?.version || item.version || stored?.version || '1.0.0' : ''
      const hasPackage = (cloudPlugin?.hasPackage ?? item.hasPackage ?? stored?.hasPackage) === true
      const packageSha256 = cloudPlugin?.packageSha256 || item.packageSha256 || stored?.packageSha256 || ''
      const original =
        cloudId && hasPackage ? { sha256: packageSha256, download: () => fetchAuthorIntroductionPackage(cloudId) } : undefined
      const aiManaged =
        stored?.aiManaged === true ||
        item.aiManaged === true ||
        cloudPlugin?.aiManaged === true ||
        (!!cloudId &&
          mine.value.some((plugin) => plugin.aiManaged === true && (plugin.id === cloudId || plugin.pluginId === cloudId)))
      let introduction = item.introduction !== undefined ? item.introduction : stored?.introduction
      if (introduction !== undefined) {
        introduction = await persistIntroductionAssets(owner, introduction)
        if (current.value === item) current.value = { ...item, introduction }
      }
      assertComponentPackageSize(
        source,
        (await listScriptResources(owner)).reduce((sum, entry) => sum + (Number(entry.size) || 0), 0),
      )
      const draft = {
        ...(stored || {}),
        id: owner,
        name,
        description,
        ...(introduction !== undefined ? { introduction } : {}),
        hasPackage,
        packageSha256,
        category,
        size,
        sizes,
        source,
        version: publishVersion || '1.0.0',
        openSource,
        pluginId: linked,
        submitted: false,
        ...(aiManaged ? { aiManaged: true } : {}),
      }
      const submittedDraft = await saveScriptDraft(draft)
      if (linked && linked !== owner) await deleteScriptDraft(linked)
      await loadDrafts()
      emit('local-change')
      const files = await collectIntroductionFiles(owner, introduction, original)
      if (previewImage) files.set(PLUGIN_PREVIEW_PATH, previewImage)
      const introductionEntries = introductionPackageEntries(introduction)
      const buffer =
        files.size || introductionEntries.length
          ? buildPluginPackageZip([
              { path: 'main.js', content: source },
              ...introductionEntries,
              ...[...files].map(([path, content]) => ({ path, content })),
            ])
          : null
      const result = await service('publish', {
        ...(buffer ? { packageFile: new Blob([buffer], { type: 'application/zip' }) } : {}),
        ...(linked ? { id: linked } : {}),
        ...(publishVersion ? { version: publishVersion } : {}),
        name,
        description,
        introduction,
        category,
        size,
        sizes,
        source,
        openSource,
      })
      const plugin = result.plugin
      if (!plugin) throw Error('发布未返回组件状态，请重试')
      if (!plugin.local) syncDetailPublished(item, plugin)
      await saveScriptDraft({
        ...draft,
        id: owner,
        pluginId: plugin.local ? linked : plugin.id,
        submitted: !plugin.local,
        version: plugin.version || draft.version,
        hasPackage: plugin.hasPackage === true,
        packageSha256: plugin.packageSha256 || '',
      }, submittedDraft)
      // 回执不清理其他键，避免删除提交期间由另一页面保存的新工作内容。
      await Promise.all([loadCommunity(), loadMine()])
      await loadDrafts()
      emit('local-change')
      savedNotice(plugin, true)
    }

    /** 右键提交审核补齐源码后直接送审，不打开编辑器，避免把只读卡片当成草稿改写。 */
    async function submitAudit(item, confirmed = false, direct = false) {
      if (busy.value || !ownedComponent(item) || publicationLocked(item)) return
      if (!confirmed && !(await confirmPublication())) return
      const fromCurrent = current.value === item
      const localDraft = item.draft === true || (item.desktop?.component === 'xtabScript' && !item.desktop.config?.pluginId)
      // 送审遮罩出现前先截取详情预览卡，避免把 loading 遮罩截进组件包卡片图。
      let previewImage = null
      if (localDraft && direct) {
        busy.value = true
        try {
          previewImage = await captureDetailPreview()
        } finally {
          busy.value = false
        }
        if (disposed) return
      }
      await withSubmitting(async () => {
        // 本机图文草稿复用完整提交流程，脚本资源与说明同时送审。
        if (localDraft && !direct) {
          await openOwnedEditor(item)
          await submitCurrent(true)
          return
        }
        busy.value = true
        error.value = ''
        try {
          if (localDraft) {
            await submitDraftInPlace(item, previewImage)
            return
          }
          let target = item
          if (!target.source && !target.local && !target.builtin) {
            const result = await service('detail', { id: item.id })
            target = { ...item, ...result.plugin }
          }
          if (!target.source) throw Error('组件源码不可用，无法提交审核')
          const packageRecord = target.local && target.hasPackage ? await readPluginPackageRecord(target.id) : null
          if (target.local && target.hasPackage && !packageRecord?.blob) throw Error('本机组件包缺失，无法完整提交')
          const submittedDraft = await readScriptDraft(item.id)
          const result = await service('publish', {
            ...(packageRecord?.blob ? { packageFile: packageRecord.blob } : {}),
            id: item.id,
            name: target.name,
            description: target.description,
            introduction: target.introduction,
            category: CATEGORIES.includes(target.category) ? target.category : '工具',
            size: target.size || '1x1',
            source: target.source,
            ...(target.version ? { version: target.version } : {}),
            openSource: target.openSource !== false,
          })
          if (result.plugin && !result.plugin.local) {
            // 属性页中的 local-* 草稿提交后会返回云端记录，需同步清除本机草稿标记并更新当前详情。
            if (fromCurrent || current.value?.id === item.id)
              current.value = {
                ...(fromCurrent ? current.value : item),
                ...result.plugin,
                pluginId: result.plugin.id,
                local: false,
                draft: false,
                owned: true,
              }
            await saveScriptDraft({ ...target, id: item.id, pluginId: result.plugin.id, submitted: true }, submittedDraft)
          }
          await Promise.all([loadCommunity(), loadMine()])
          savedNotice(result.plugin, true)
        } catch (reason) {
          error.value = reason?.message || '提交审核失败'
        } finally {
          busy.value = false
        }
      })
    }

    /** 只有本人待审核作品可撤回；编辑器与上传页刚收到的提交回执也属于本人。 */
    function canCancelAudit(item) {
      return (
        !!item?.id &&
        [2, 4].includes(publication(item).status) &&
        (ownedComponent(item) ||
          (item === publishedInfo.value && draftWritable) ||
          item === uploadPlugin.value)
      )
    }

    /** 详情、编辑器和上传页复用可见按钮，请求中禁用。 */
    function cancelAuditButton(item) {
      if (!canCancelAudit(item)) return null
      return h(
        'button',
        {
          class: 'xtab-store-ghost',
          type: 'button',
          disabled: busy.value,
          onClick: (event) => {
            event?.stopPropagation()
            void cancelOwnAudit(item)
          },
        },
        '取消审核',
      )
    }

    /** 收到取消回执后同步当前页面与列表状态，不覆盖编辑器尚未保存的源码。 */
    async function cancelOwnAudit(item) {
      if (busy.value || !canCancelAudit(item)) return
      busy.value = true
      error.value = ''
      try {
        // 下架审核撤回不涉及内容编辑与本机草稿备份，直接按服务端回执恢复已发布。
        if (publication(item).status === 4) {
          const result = await service('cancelAudit', { id: item.id })
          const plugin = result?.plugin
          if (!plugin || plugin.id !== item.id || publication(plugin).status !== 1)
            throw Error('取消下架申请未成功，请刷新状态后重试')
          mine.value = mine.value.map((entry) => (entry.id === item.id ? { ...entry, ...plugin } : entry))
          for (const state of [current, publishedInfo, uploadPlugin])
            if (state.value?.id === item.id) state.value = { ...state.value, ...plugin }
          await Promise.all([loadCommunity(), loadMine()])
          toast('已取消下架申请')
          return
        }
        // 云端撤回可能删除首次提交记录，先完整落盘源码与包，任何失败都不撤回。
        const target = item.source ? item : { ...item, ...(await service('detail', { id: item.id })).plugin }
        if (!target.source) throw Error('组件源码不可用，暂不能取消审核')
        const previousDraft = drafts.value.find((draft) => draft.pluginId === item.id && draft.submitted)
        const preferredKey = previousDraft?.id && previousDraft.id !== item.id ? previousDraft.id : localEditorKey(item.id)
        // 已有独立工作副本可能包含更新的编辑；撤回备份必须使用另一份资源键。
        const key = drafts.value.some((draft) => draft.id === preferredKey && draft !== previousDraft) ? newScriptUid() : preferredKey
        let digest = ''
        if (target.hasPackage) {
          const buffer = await fetchAuthorIntroductionPackage(item.id)
          digest = await sha256Hex(buffer)
          await savePluginPackage(key, buffer, {
            version: target.version || '1.0.0',
            entry: 'main.js',
            openSource: target.openSource !== false,
            digest,
          })
        }
        const backup = await saveScriptDraft({
          id: key,
          pluginId: item.id,
          submitted: true,
          name: target.name,
          description: target.description,
          introduction: target.introduction,
          category: target.category || '工具',
          size: target.size || '1x1',
          sizes: target.sizes || scriptSizes(scriptHeaderFields(target.source)?.sizes || ''),
          source: target.source,
          version: target.version || '1.0.0',
          openSource: target.openSource !== false,
          hasPackage: !!target.hasPackage,
          packageSha256: digest,
          ...(previousDraft?.aiManaged === true || item.aiManaged === true ? { aiManaged: true } : {}),
        })
        const result = await service('cancelAudit', { id: item.id })
        const plugin = result?.plugin
        if (!result?.removed && (!plugin || plugin.id !== item.id || [2, 4].includes(publication(plugin).status)))
          throw Error('取消审核未成功，请刷新状态后重试')
        const record = await saveScriptDraft({ ...backup, pluginId: result.removed ? '' : item.id, submitted: false })
        if (previousDraft && previousDraft.id !== key) await deleteScriptDraft(previousDraft.id)
        mine.value = result.removed
          ? mine.value.filter((entry) => entry.id !== item.id)
          : mine.value.map((entry) => (entry.id === item.id ? { ...entry, ...plugin } : entry))
        for (const state of [current, publishedInfo, uploadPlugin]) {
          if (state.value?.id === item.id)
            state.value = result.removed
              ? { ...record, id: '', local: true, status: 0, published: false }
              : { ...state.value, ...plugin, hasPackage: record.hasPackage, packageSha256: record.packageSha256 }
        }
        justSubmitted.value = false
        if (editorOpen.value) {
          editorWorkingCopy.value = true
          draftKey.value = key
          startDebug()
        }
        await Promise.all([loadCommunity(), loadMine(), loadDrafts()])
        toast('已取消审核')
      } catch (reason) {
        error.value = reason?.message || '取消审核失败'
      } finally {
        busy.value = false
      }
    }

    /** 作者上架：审核通过但未上架的组件无需再次审核，直接展示到组件商城。 */
    async function applyPublish(item) {
      if (busy.value || !ownedComponent(item) || publication(item).status !== 5) return
      busy.value = true
      error.value = ''
      try {
        const result = await service('applyPublish', { id: item.id })
        const plugin = result?.plugin
        if (!plugin || plugin.id !== item.id || publication(plugin).status !== 1)
          throw Error('上架未成功，请刷新状态后重试')
        mine.value = mine.value.map((entry) => (entry.id === item.id ? { ...entry, ...plugin } : entry))
        for (const state of [current, publishedInfo, uploadPlugin])
          if (state.value?.id === item.id) state.value = { ...state.value, ...plugin }
        await Promise.all([loadCommunity(), loadMine()])
        toast('已上架，组件现在展示在组件商城')
      } catch (reason) {
        error.value = reason?.message || '上架失败'
      } finally {
        busy.value = false
      }
    }

    /** 作者申请下架：已发布组件进入下架审核，审核期间仍公开，回执同步状态。 */
    async function applyUnpublish(item) {
      if (busy.value || !ownedComponent(item) || publication(item).status !== 1) return
      if (!(await confirmPublication('申请下架', '提交后进入下架审核，审核期间组件仍公开；审核通过后从商城移除，可取消申请。'))) return
      busy.value = true
      error.value = ''
      try {
        const result = await service('applyUnpublish', { id: item.id })
        const plugin = result?.plugin
        if (!plugin || plugin.id !== item.id || publication(plugin).status !== 4)
          throw Error('申请下架未成功，请刷新状态后重试')
        mine.value = mine.value.map((entry) => (entry.id === item.id ? { ...entry, ...plugin } : entry))
        for (const state of [current, publishedInfo, uploadPlugin])
          if (state.value?.id === item.id) state.value = { ...state.value, ...plugin }
        await Promise.all([loadCommunity(), loadMine()])
        toast('已提交下架申请，等待审核')
      } catch (reason) {
        error.value = reason?.message || '申请下架失败'
      } finally {
        busy.value = false
      }
    }

    /**
     * 本机草稿、桌面自建脚本和旧云端未发布草稿可以删除；
     * 云端归属与最终审核状态仍由服务端校验，避免并发提交后误删。
     */
    function deletableOwned(item) {
      if (!item?.owned) return false
      if (item.draft) return true
      if (item.local === true) return true
      return String(item.id || '').startsWith('script:') || publication(item).status === 0
    }

    /** 所有可删除组件都先进入确认框；已添加到桌面的会在确认后一并移除实例。 */
    function requestDeleteOwned(item) {
      if (busy.value) return
      if (!deletableOwned(item)) {
        const status = publication(item).status
        error.value =
          status === 2
            ? '已提交审核的组件不能删除，请先取消审核'
            : status === 1
              ? '已发布的组件不能删除'
              : status === 3
                ? '已提交过审核的组件不能删除'
                : '该组件已保存在云端，暂不支持删除'
        return
      }
      error.value = ''
      deleteTarget.value = { item, desktopIds: desktopInstanceIds(item) }
    }

    /** 删除组件本身：确认后先删除组件，成功后再移除已提示的桌面实例，失败时保留桌面布局。 */
    async function removeOwned(item, expectedDesktopIds = []) {
      if (busy.value) return
      // 确认框打开期间桌面可能变化：实例集合与提示时不一致时中止，让用户重新确认。
      const currentDesktopIds = desktopInstanceIds(item)
      if (!sameIds(currentDesktopIds, expectedDesktopIds)) {
        error.value = '桌面上的组件实例已变化，请重新确认删除'
        return
      }
      if (!deletableOwned(item)) {
        error.value = '已提交审核的组件不能删除'
        return
      }
      busy.value = true
      error.value = ''
      const removedSuffix = (removed) => (removed ? '，并从桌面移除 ' + removed + ' 个实例' : '')
      try {
        // 独立网页组件没有草稿文件，删除时直接撤回本机网页记录。
        if (item.pageOnly) {
          await pageService({ action: 'uninstall', id: item.id })
          const removed = removeDesktopInstances(currentDesktopIds)
          await loadPagePlugins()
          emit('local-change')
          if (detailOpen.value && current.value?.id === item.id) leaveDetailAfterDelete()
          toast('已删除本机组件「' + item.name + '」' + removedSuffix(removed))
          return
        }
        // 本机草稿只存在于当前浏览器，删除时连同资源一起清理，不请求服务端。
        if (item.draft) {
          await deleteScriptDraft(item.id)
          // 同标识的本机插件记录已由脚本草稿代表，删除草稿时一并清理，避免残留记录重新出现。
          if (
            String(item.id || '').startsWith('local-') &&
            mine.value.some((plugin) => plugin.id === item.id && plugin.local === true)
          )
            await service('delete', { id: item.id }).catch(() => undefined)
          await deleteScriptResources(item.id).catch(() => undefined)
          await deletePluginPackage(item.id).catch(() => undefined)
          const removed = removeDesktopInstances(currentDesktopIds)
          await loadDrafts()
          await loadMine()
          emit('local-change')
          if (detailOpen.value && current.value?.id === item.id) leaveDetailAfterDelete()
          toast('已删除本机草稿「' + item.name + '」' + removedSuffix(removed))
          return
        }
        // 服务层区分 local-* 与旧云端草稿；桌面自建脚本和本机草稿预览没有服务端记录。
        if (!item.custom && !String(item.id || '').startsWith('script:')) await service('delete', { id: item.id })
        await deleteScriptResources(item.id).catch(() => undefined)
        const removed = removeDesktopInstances(currentDesktopIds)
        await Promise.all([loadCommunity(), loadMine()])
        // 从详情底栏删除后返回列表，避免停留在已删除组件的详情视图。
        if (detailOpen.value && current.value?.id === item.id) leaveDetailAfterDelete()
        toast('已删除「' + item.name + '」' + removedSuffix(removed))
      } catch (reason) {
        error.value = reason?.message || '删除失败'
      } finally {
        busy.value = false
      }
    }

    /** 商城底层切回商城首页；详情、编辑器与上传弹窗各自独立，不在这里关闭。 */
    function openStore() {
      mode.value = 'store'
      error.value = ''
      sortMenuOpen.value = false
      storeMenu.value = null
    }
    /** 商城底层切到「我的组件」；独立弹窗保持各自层级。 */
    function openLibrary() {
      mode.value = 'library'
      libraryStatus.value = 'all'
      error.value = ''
      void loadMine()
      void loadDrafts()
      void loadPagePlugins()
    }
    // 进入编辑器不再要求先设置备份目录；只在本机保存时提示，AI 托管的草稿由 AI 自行备份。
    let backupGate
    /** 手动保存前确认本机备份目录；返回 true 表示本次新选择或重新授权了目录。取消不影响保存。 */
    async function promptSaveBackupDirectory() {
      if (!localBackupSupported()) return false
      if (backupGate) return backupGate
      backupGate = (async () => {
        try {
          const status = await localBackupDirectoryStatus()
          if (!status.configured) {
            try {
              await chooseLocalBackupDirectory()
            } catch (reason) {
              toast(
                reason?.name === 'AbortError'
                  ? '未设置本地保存目录，组件仍只保存在浏览器存储'
                  : reason?.message || '选择本机组件备份文件夹失败',
                'warning',
              )
              return false
            }
            return true
          }
          if (status.permission !== 'granted') {
            const permission = await requestLocalBackupPermission().catch(() => 'denied')
            if (permission !== 'granted') {
              toast('备份文件夹权限未授予，组件仍只保存在浏览器存储', 'warning')
              return false
            }
            return true
          }
          return false
        } catch (reason) {
          toast(reason?.message || '检查本机组件备份文件夹失败', 'warning')
          return false
        }
      })().finally(() => {
        backupGate = undefined
      })
      return backupGate
    }
    /** 上传组件包作为独立弹窗叠在商城上方，关闭后回到原商城视图。 */
    function enterUpload() {
      uploadOpen.value = true
      error.value = ''
      formError.value = ''
      upload.value = null
      uploadPlugin.value = null
      justSubmitted.value = false
      sortMenuOpen.value = false
      storeMenu.value = null
      void loadMine()
    }

    /** 云端作品的编辑副本使用独立本机键，运行包和 assets 都不能覆盖公开身份。 */
    function localEditorKey(id) {
      return 'local-editor-' + id
    }
    /** 本机工作副本（local-*）沿用插件自身标识，修正历史误加编辑前缀的草稿键。 */
    function localDraftKey(id, pluginId) {
      const linked = String(pluginId || '')
      return linked.startsWith('local-') && id === localEditorKey(linked) ? linked : id
    }
    /** 恢复旧本机编辑资源并复制预览包，始终只写独立草稿键。 */
    async function prepareDraftResources(id, key, replacePackage = false) {
      await migrateScriptResources(id, key)
      if (!replacePackage && await readPluginPackageRecord(key).catch(() => null)) return
      const original = await readPluginPackageRecord(id).catch(() => null)
      if (!original?.blob) return
      await savePluginPackage(key, await original.blob.arrayBuffer(), {
        version: original.version || '',
        entry: original.entry || 'main.js',
        openSource: original.openSource !== false,
        digest: original.digest || '',
      })
    }
    function introductionKey(item) {
      const linked =
        item.desktop?.config?.pluginId || item.pluginId || (!item.desktop && !item.local && !item.custom && !item.builtin ? item.id : '')
      if (item.draft && item.id !== linked) return item.id
      return linked && !linked.startsWith('local-') ? localEditorKey(linked) : item.scriptUid || item.desktop?.config?.scriptUid || item.id
    }
    /** 旧草稿只做本机恢复，后续保存进入独立编辑键。 */
    async function readLocalIntroductionDraft(key, legacyId) {
      return (await readScriptDraft(key)) || (legacyId && legacyId !== key ? await readScriptDraft(legacyId) : null)
    }

    async function openDetail(item, from) {
      const request = ++detailRequest
      detailFrom.value = from || (baseOpen.value ? (mode.value === 'library' ? 'library' : 'store') : 'desktop')
      sortMenuOpen.value = false
      storeMenu.value = null
      let localDraft = drafts.value.find((draft) => draft.id === introductionKey(item) || (draft.pluginId && draft.pluginId === item.id))
      current.value = { ...item, ...(localDraft?.introduction === undefined ? {} : { introduction: localDraft.introduction }) }
      detailOpen.value = true
      error.value = ''
      if (item.builtin) return
      try {
        // 本机桌面组件草稿键与 scriptUid 一致；云端工作副本仍沿用作品/编辑键。
        const desktopConfig = item.desktop?.config || {}
        const localDesktopKey =
          item.desktop &&
          (desktopConfig.localDraft === true ||
            desktopConfig.scriptShared === true ||
            !desktopConfig.pluginId ||
            String(desktopConfig.pluginId).startsWith('local-'))
            ? String(desktopConfig.scriptUid || '')
            : ''
        // 直接从桌面打开时草稿列表可能尚未加载，按稳定键恢复本机说明。
        localDraft ||= await readLocalIntroductionDraft(
          localDesktopKey || introductionKey(item),
          item.pluginId || item.desktop?.config?.pluginId || item.id,
        )
        if (disposed || request !== detailRequest) return
        if (localDraft?.introduction !== undefined) current.value = { ...current.value, introduction: localDraft.introduction }
        // 本机桌面组件源码只存在草稿库中，详情页按 scriptUid 读取后展示源码与编辑入口。
        if (item.desktop && !item.source && !item.builtin && !item.official && localDesktopKey) {
          const sourceDraft = localDraft?.source ? localDraft : await readScriptDraft(localDesktopKey).catch(() => null)
          if (disposed || request !== detailRequest) return
          if (sourceDraft?.source)
            current.value = {
              ...current.value,
              source: sourceDraft.source,
              ...(sourceDraft.name ? { name: sourceDraft.name } : {}),
              ...(sourceDraft.description ? { description: sourceDraft.description } : {}),
            }
        }
        if (item.draft || item.local || (item.owned && item.source)) return
        const result = await service('detail', { id: item.id })
        if (!disposed && request === detailRequest)
          current.value = {
            ...item,
            ...result.plugin,
            ...(localDraft?.introduction === undefined ? {} : { introduction: localDraft.introduction }),
          }
      } catch (reason) {
        if (!disposed && request === detailRequest) error.value = reason?.message || '组件详情加载失败'
      }
    }

    /** 桌面组件右键「属性」：用当前实例构造详情记录，开源状态以实例配置为准。 */
    function openEntryProperties(item) {
      if (!item) return
      const descriptor = installedEntry(item) || {
        key: installedKey(item) || 'script:' + item.id,
        builtin: item.component === 'xtabBuiltin',
        official: '',
        custom: true,
        desktop: item,
        source: drafts.value.find((draft) => draft.id === (item.config?.scriptUid || item.config?.pluginId))?.source || '',
        openSource: item.config?.pluginOpenSource !== false,
        shared: item.config?.scriptShared === true,
        name: item.name || '',
        description: item.description || '',
        size: item.size || '1x1',
        version: item.config?.pluginVersion || '1.0.0',
        count: 1,
      }
      const detail = libraryItem(descriptor)
      detail.openSource = descriptor.openSource
      detail.desktop = item
      // 云端组件先识别作者，开源源码可编辑并不代表可以编辑原作者说明。
      const pluginId = item.config?.pluginId || ''
      void loadDrafts()
      if (pluginId && !pluginId.startsWith('local-') && !mine.value.some((plugin) => plugin.id === pluginId)) void loadMine()
      void openDetail(detail, 'desktop')
    }

    /** 当前最上层的弹窗元素；用于键盘焦点与 Tab 循环。 */
    function activeDialog() {
      if (minimized.value) return null
      if (editorOpen.value) return editorDialog.value
      if (uploadOpen.value) return uploadDialog.value
      if (detailOpen.value) return detailDialog.value
      if (baseOpen.value) return dialog.value
      return null
    }
    /** 关闭全部弹窗层：提交审核中禁止关闭，恢复页面滚动与焦点并通知宿主卸载。 */
    function dismiss() {
      if (submitting.value) return
      baseOpen.value = false
      detailOpen.value = false
      editorOpen.value = false
      uploadOpen.value = false
      detailRequest++
      stopDebug()
      previewRequest++
      preview.value = null
      previewError.value = ''
      spec.value = { ...spec.value, open: false }
      copied.value = false
      sortMenuOpen.value = false
      storeMenu.value = null
      clearTimeout(specTimer)
      clearTimeout(copyTimer)
      clearTimeout(previewTimer)
      finishPublicationConfirmation(false)
      disposed = true
      document.body.style.overflow = bodyOverflow
      if (previousFocus?.isConnected) previousFocus.focus()
      emit('close')
    }
    /** 关闭详情弹窗：有底层商城时回到原列表，从桌面属性独立打开时回到桌面。 */
    function closeDetail() {
      if (busy.value || submitting.value) return
      detailRequest++
      detailOpen.value = false
      current.value = null
      error.value = ''
      if (!baseOpen.value && !editorOpen.value && !uploadOpen.value) dismiss()
    }
    /** 删除详情中的组件后离开详情：有底层商城时回到「我的组件」，独立打开时回到桌面。 */
    function leaveDetailAfterDelete() {
      detailRequest++
      detailOpen.value = false
      current.value = null
      if (baseOpen.value) openLibrary()
      else if (!editorOpen.value && !uploadOpen.value) dismiss()
    }
    /** 编辑弹窗关闭后回到详情时，用已保存的本机草稿同步当前详情显示。 */
    function syncDetailAfterEdit() {
      const item = current.value
      if (!item || !detailOpen.value) return
      const draft = drafts.value.find(
        (entry) =>
          entry.id === item.id ||
          entry.id === item.scriptUid ||
          (!!entry.pluginId && (entry.pluginId === item.id || entry.pluginId === item.pluginId)),
      )
      if (!draft) return
      current.value = {
        ...item,
        name: draft.name ?? item.name,
        description: draft.description ?? item.description,
        category: draft.category ?? item.category,
        size: draft.size ?? item.size,
        source: draft.source ?? item.source,
        introduction: draft.introduction !== undefined ? draft.introduction : item.introduction,
        openSource: draft.openSource !== false,
      }
    }
    /** 关闭编辑弹窗：从详情进入时回到详情，从商城或桌面进入时回到下层；AI 已连接时只最小化。 */
    function closeEditor() {
      if (submitting.value) return
      if (editorOpen.value && debugStatus.value.status === 'connected') {
        minimize()
        return
      }
      editorOpen.value = false
      stopDebug()
      previewRequest++
      preview.value = null
      previewError.value = ''
      spec.value = { ...spec.value, open: false }
      copied.value = false
      formError.value = ''
      error.value = ''
      closeResourceDialog()
      clearTimeout(specTimer)
      clearTimeout(copyTimer)
      clearTimeout(previewTimer)
      if (detailOpen.value) syncDetailAfterEdit()
      if (!baseOpen.value && !detailOpen.value && !uploadOpen.value) dismiss()
    }
    /** 关闭上传组件包弹窗：回到下层组件商城。 */
    function closeUpload() {
      if (submitting.value) return
      uploadOpen.value = false
      error.value = ''
      formError.value = ''
      justSubmitted.value = false
      if (!baseOpen.value && !detailOpen.value && !editorOpen.value) dismiss()
    }
    /** 最小化：只收起所有弹窗层，草稿、预览与调试会话都保留，AI 仍可继续同步源码并运行预览。 */
    function minimize() {
      if (submitting.value) return
      minimized.value = true
      spec.value = { ...spec.value, open: false }
      copied.value = false
      sortMenuOpen.value = false
      clearTimeout(specTimer)
      clearTimeout(copyTimer)
      clearTimeout(previewTimer)
      document.body.style.overflow = bodyOverflow
      toast('当前 AI 正在编辑组件，已最小化到右下角，点击可恢复')
    }
    /** 恢复完整编辑窗口：重新显示弹窗层并锁定页面滚动，焦点回到顶层弹窗。 */
    function restore() {
      if (!minimized.value) return
      minimized.value = false
      document.body.style.overflow = 'hidden'
      void nextTick(() => activeDialog()?.focus())
    }

    function schedulePreview() {
      clearTimeout(previewTimer)
      previewTimer = setTimeout(() => {
        void runPreview()
      }, 550)
    }
    /** 运行创建页预览；源码必须带完整头部，失败只影响预览不覆盖草稿。 */
    async function runPreview() {
      const request = ++previewRequest
      sourceVersion++
      previewError.value = ''
      try {
        await resourcePreparation
        if (request !== previewRequest) return false
        const code = scriptSource(source.value),
          metadata = scriptMetadata(code)
        preview.value = {
          id: 'xtab-draft',
          size: previewSize.value || form.value.size,
          name: metadata.name,
          description: metadata.description,
          type: 'component',
          component: 'xtabScript',
          // 预览源码通过独立 prop 传入，不写进桌面配置结构。
          source: code,
          // 编辑 ZIP 组件时沿用资源包键，但不复制实例的私有存储与数据。
          config: {
            scriptEnabled: true,
            scriptUid: draftKey.value,
          },
        }
        await nextTick()
        return request === previewRequest
      } catch (reason) {
        if (request === previewRequest) {
          preview.value = null
          previewError.value = reason.message
        }
        return false
      }
    }

    let editorOpenRequest = 0
    /** 初始化创建或编辑草稿，异步归属与草稿读取不能覆盖后来打开的编辑器。 */
    async function openCreate(item) {
      const opening = ++editorOpenRequest
      editorWorkingCopy.value = false
      // 先清空上一个组件的发布状态，避免异步读取新草稿期间沿用旧的审核中只读提示。
      publishedInfo.value = null
      justSubmitted.value = false
      editorBaselineReady.value = false
      editorBaseline.value = ''
      // 官方闭源组件只展示详情，不进入源码编辑器。
      if (item && OFFICIAL_WIDGETS.some((entry) => entry.openSource === false && entry.scriptUid === item.config?.scriptUid)) {
        openEntryProperties(item)
        return
      }
      // 闭源分享及未确认作者身份的市场组件先进入详情，不能经桌面右键暴露源码。
      const marketId = item?.config?.pluginId || ''
      let workingDraft = null
      // 所有源码入口（包括 AI 调试）先确认归属；他人作品先建独立副本才进入编辑器。
      if (marketId && !marketId.startsWith('local-') && !item.config?.saveAsDraft) {
        try {
          const result = await service('mine')
          if (disposed || opening !== editorOpenRequest) return
          if (!Array.isArray(result?.list)) throw Error('无法确认组件归属，请重试')
          // 离线时 mine 可能仅返回本机记录；已有关联工作稿仍证明这是本人作品，不能再次复制。
          const owned = result.list.some((plugin) => plugin.id === marketId || (plugin.local && plugin.pluginId === marketId))
          if (!owned) {
            mine.value = result.list
            openEntryProperties(item)
            if (item.config?.pluginOpenSource !== false) {
              await nextTick()
              await copyDetail()
            }
            return
          }
          // 重新编辑原作品时优先恢复本机工作副本；已发布作品也沿用已送审后的工作副本，保存后重新变为草稿。
          const localDrafts = await listScriptDrafts()
          const cloudRecord = result.list.find((plugin) => plugin.id === marketId)
          const resumeSubmitted = !!cloudRecord && publication(cloudRecord).status === 1
          const submittedIds = new Set(localDrafts.filter((draft) => draft.submitted).map((draft) => draft.id))
          // 脚本草稿可能直接关联云端作品，也可能关联同作品的本机工作副本。
          const workingIds = new Set([marketId])
          for (const plugin of result.list) {
            if (plugin.local === true && plugin.pluginId === marketId && plugin.id) workingIds.add(String(plugin.id))
          }
          const matches = (draft) =>
            workingIds.has(String(draft.pluginId || '')) && (resumeSubmitted || (!draft.submitted && !submittedIds.has(draft.id)))
          const scriptCandidates = localDrafts.filter(matches)
          const pluginCandidates = result.list.filter((draft) => draft.local === true && matches(draft))
          // 内容按修改时间选择，键仍复用已有脚本草稿；旧脚本记录不能盖过较新的 AI 工作稿。
          const candidates = [...scriptCandidates, ...pluginCandidates]
          workingDraft =
            candidates.sort(
              (a, b) =>
                (typeof b.updatedAt === 'number' ? b.updatedAt : Date.parse(b.updatedAt) || 0) -
                (typeof a.updatedAt === 'number' ? a.updatedAt : Date.parse(a.updatedAt) || 0),
            )[0] || null
          if (workingDraft?.local && scriptCandidates.length) {
            const script = scriptCandidates.sort((a, b) => b.updatedAt - a.updatedAt)[0]
            workingDraft = { ...workingDraft, id: script.id, pluginId: script.pluginId, resourceSource: workingDraft.id }
          }
          if (disposed || opening !== editorOpenRequest) return
          mine.value = result.list
          editorWorkingCopy.value = !!workingDraft
        } catch (cause) {
          error.value = cause?.message || '无法读取组件归属或本机草稿，请重试'
          // 独立编辑弹窗尚未显示时用详情兜底，避免桌面编辑入口失败后没有任何可关闭的界面。
          if (!baseOpen.value && !detailOpen.value && !editorOpen.value && !uploadOpen.value && item) openEntryProperties(item)
          return
        }
      }
      const needsOwner = marketId && !marketId.startsWith('local-') &&
        !mine.value.some((plugin) => plugin.id === marketId || (plugin.local && plugin.pluginId === marketId))
      if (item?.config?.pluginOpenSource === false && (item.config.scriptShared === true || needsOwner)) {
        void openDetail(
          libraryItem({
            key: marketId || 'script:' + item.id,
            desktop: item,
            name: item.name,
            description: item.description,
            size: item.size,
            source: '',
            openSource: false,
            shared: item.config.scriptShared === true,
            custom: !marketId,
          }),
        )
        // 作者列表可能还未加载；确认是本人作品后才进入编辑器，切页或关闭后不再跳转。
        const request = detailRequest
        if (needsOwner && !item.config.scriptShared)
          void loadMine().then(() => {
            if (!disposed && detailOpen.value && detailRequest === request && mine.value.some((plugin) => plugin.id === marketId))
              void openCreate(item)
          })
        return
      }
      measure()
      editorIntroduction.value =
        item?.introduction ??
        drafts.value.find((draft) => draft.id === (item?.config?.pluginId || item?.config?.scriptUid))?.introduction ??
        mine.value.find((plugin) => plugin.id === item?.config?.pluginId)?.introduction
      editorOpen.value = true
      sortMenuOpen.value = false
      storeMenu.value = null
      error.value = ''
      formError.value = ''
      stopDebug()
      if (item) {
        const id = item.config?.pluginId || '',
          known = id ? mine.value.find((plugin) => plugin.id === id) : null
        // 资源归属键与实例一致：云端组件沿用 pluginId，本机脚本优先沿用桌面实例实际引用的 scriptUid。
        draftKey.value = localDraftKey(
          workingDraft?.id ||
            (id && !id.startsWith('local-')
              ? localEditorKey(id)
              : item.config?.scriptUid || id || (item.id ? installedKey(item) : '') || newScriptUid()),
          id,
        )
        // 源码与工作稿按修改时间对齐，已有脚本键不因内容来源改变。
        const storedDraft = await readScriptDraft(draftKey.value)
        const newerLocal = known?.local && (!storedDraft || modifiedTime(known.updatedAt) > modifiedTime(storedDraft.updatedAt))
        let code = workingDraft?.source || ''
        if (!code)
          code =
            (newerLocal ? known.source : '') ||
            storedDraft?.source ||
            (item.config?.scriptUid && item.config.scriptUid !== draftKey.value ? (await readScriptDraft(item.config.scriptUid))?.source : '') ||
            // 仅保存工作稿（未同步桌面）时可能尚无脚本草稿，继续读取本机记录，不能落入示例源码。
            (known?.local ? known.source : '') ||
            ''
        if (
          !code &&
          id &&
          !id.startsWith('local-') &&
          item.config?.localDraft !== true &&
          item.config?.scriptShared !== true
        ) {
          try {
            code =
              (await ensureRuntime({
                id,
                version: item.config?.pluginVersion || '',
                openSource: item.config?.pluginOpenSource !== false,
              }))?.source || ''
          } catch {
            /* 离线且没有本地草稿时给出明确错误，不能用示例源码覆盖原组件 */
          }
        }
        if (!code) {
          error.value = '组件源码尚未可用，请联网后重试或从本机草稿重新打开'
          return
        }
        if (disposed || opening !== editorOpenRequest) return
        const fields = scriptHeaderFields(code) || {},
          size = fields.size || item.size || '1x2'
        form.value = {
          name: item.name || fields.name || '自定义组件',
          description: item.description || fields.description || '',
          category: fields.category || item.category || '效率',
          size,
          ...sizeFields(size),
          openSource: item.openSource !== false && item.config?.pluginOpenSource !== false,
        }
        // 旧脚本进入编辑器时补齐表单配置，已有头部参数优先于桌面缩放尺寸。
        source.value = updateScriptHeader(code, {
          name: form.value.name,
          description: form.value.description,
          category: form.value.category,
          size,
          ...fields,
        })
        editorItem.value = item
        // AI 桥接创建或更新过的组件由 AI 自行保留源码，保存时不再要求本机备份目录。
        draftManagedByAi =
          workingDraft?.aiManaged === true ||
          item.aiManaged === true ||
          item.config?.aiManaged === true ||
          known?.aiManaged === true ||
          (!!id && mine.value.some((plugin) => plugin.aiManaged === true && (plugin.id === id || plugin.pluginId === id))) ||
          drafts.value.some((draft) => draft.id === draftKey.value && draft.aiManaged === true)
        // 旧编辑资源从公开键迁走；只迁移作者本机 assets，不触碰公开运行 ZIP。
        const resourceSource = workingDraft?.resourceSource || (newerLocal && id !== draftKey.value ? id : '')
        resourcePreparation = resourceSource
          ? prepareDraftResources(resourceSource, draftKey.value, true)
          : id && !id.startsWith('local-') ? prepareDraftResources(id, draftKey.value) : Promise.resolve()
        publishedInfo.value = id
          ? {
              ...known,
              id,
              version: known?.version || item.config?.pluginVersion || '1.0.0',
              published: known ? !!known.published : !id.startsWith('local-'),
              local: known?.local || id.startsWith('local-'),
              hasPackage: known?.hasPackage ?? item.hasPackage ?? item.config?.pluginPackage,
              packageSha256: known?.packageSha256 || item.packageSha256 || '',
            }
          : null
        if (item.config?.saveAsDraft) {
          editorWorkingCopy.value = !item.submitted || !publicationLocked({ submitted: true, pluginId: id })
          if (item.submitted) publishedInfo.value = { ...publishedInfo.value, submitted: true, pluginId: id }
          else if (publishedInfo.value && !publishedInfo.value.local)
            publishedInfo.value = { ...publishedInfo.value, status: 0, published: false }
        } else if (
          publishedInfo.value &&
          !publishedInfo.value.local &&
          workingDraft &&
          workingDraft.submitted !== true &&
          publication(publishedInfo.value).status === 1
        ) {
          // 已发布组件存在未提交的本机工作副本时按草稿展示，再次送审沿用云端 ID 升版。
          publishedInfo.value = { ...publishedInfo.value, status: 0, published: false }
        }
        // 只有新建草稿、本机草稿与本人组件可以落盘；别人的社区组件只读，不做自动保存。
        draftWritable = !id || !!known || !!workingDraft || id.startsWith('local-')
        // 直接从桌面编辑时作者列表可能尚未加载；只补当前记录状态，不覆盖后续保存回执。
        if (id && !known) {
          const initial = publishedInfo.value
          void loadMine().then(() => {
            const found = mine.value.find((plugin) => plugin.id === id)
            if (found && publishedInfo.value === initial) {
              publishedInfo.value = { ...found }
              draftWritable = true
              if (found.aiManaged === true) draftManagedByAi = true
            }
          })
        }
      } else {
        const metadata = scriptMetadata(SCRIPT_EXAMPLE)
        form.value = {
          name: metadata.name,
          description: metadata.description,
          category: '效率',
          size: '1x2',
          sizeW: '2',
          sizeH: '1',
          openSource: false,
        }
        source.value = updateScriptHeader(SCRIPT_EXAMPLE, { category: '效率', size: '1x2' })
        editorItem.value = null
        publishedInfo.value = null
        draftKey.value = newScriptUid()
        resourcePreparation = Promise.resolve()
        draftWritable = true
        draftManagedByAi = false
      }
      previewSize.value = form.value.size
      preview.value = null
      previewError.value = ''
      previewLayout.value = {}
      savedSource = source.value
      resourceDialogOpen.value = false
      resourcePendingDelete.value = ''
      resourceError.value = ''
      await reloadScriptResources()
      if (disposed || opening !== editorOpenRequest) return
      resetEditorBaseline()
      void loadDrafts()
      startDebug()
      schedulePreview()
    }

    /** 内容保存不改位置；只有尺寸实际变化时才按当前布局处理目标及碰撞项。 */
    async function writeBack(metadata, plugin) {
      if (disposed) return
      const next = JSON.parse(JSON.stringify(snapshot.value)),
        found = findEntry(next, editorItem.value?.id)
      if (!found) return
      const item = found.node
      measure()
      const range = currentBounds(undefined, editorItem.value?.config?.scriptUid || ''),
        fit = fitLayout(parseSize(form.value.size), range, range.max)
      const uid = item.config?.scriptUid || draftKey.value || newScriptUid()
      draftKey.value = uid
      Object.assign(item, {
        name: metadata.name,
        description: metadata.description,
        config: {
          ...(item.config || {}),
          scriptEnabled: true,
          scriptUid: uid,
          pluginOpenSource: form.value.openSource,
          ...(plugin ? { pluginId: plugin.id, pluginVersion: plugin.version } : {}),
        },
      })
      delete item.layoutBounds
      const size = fit.h + 'x' + fit.w
      // 布局锁定时编辑组件脚本不改变桌面卡片尺寸，避免绕过锁定限制。
      if (item.size !== size && !isLayoutLocked(next)) {
        // 固定布局必须使用宿主实际列数，不能用全屏列数清空并重排整组位置。
        const columns = Math.max(1, Number(props.placementColumns) || Number(props.grid.column) || 1)
        resizeDesktopEntry(
          next,
          item.id,
          size,
          { cols: range.max.w, rows: range.max.h },
          columns,
          next.baseConfig?.icon?.autoSort === false ? 'dense' : 'sparse',
        )
      }
      publish(next)
      editorItem.value = item
    }

    /** 校验编辑器表单并读取 UserScript 元信息，失败时写入表单内错误并返回 null。 */
    function readEditorDraft() {
      formError.value = ''
      let metadata
      try {
        completeEditorHeader()
        metadata = scriptMetadata(source.value)
      } catch (reason) {
        formError.value = reason.message
        return null
      }
      const name = (form.value.name || metadata.name).trim(),
        description = (form.value.description || metadata.description).trim()
      const size = readSizeInput(form.value)
      if (!size) {
        formError.value = '卡片尺寸请填写 1-9 之间的宽和高'
        return null
      }
      form.value.size = size
      const sizes = Array.isArray(metadata.sizes) ? metadata.sizes : []
      return { metadata, name, description, size, sizes }
    }

    /** 等待一段短时间，让预览沙箱完成首帧渲染后再截图。 */
    function waitPreview(ms) {
      return new Promise((resolve) => setTimeout(resolve, ms))
    }

    /** 详情内直接送审时截取详情预览卡作为商城卡片图；不可见、截图失败或超时返回 null，不阻断送审。 */
    async function captureDetailPreview() {
      if (!canCapturePreview() || !detailOpen.value || !detailPreviewBox.value) return null
      try {
        const rect = detailPreviewBox.value.getBoundingClientRect?.()
        const viewportWidth = Number(globalThis.innerWidth) || 0,
          viewportHeight = Number(globalThis.innerHeight) || 0
        if (
          rect &&
          (rect.width < 8 ||
            rect.height < 8 ||
            viewportWidth < 1 ||
            viewportHeight < 1 ||
            rect.left < -0.5 ||
            rect.top < -0.5 ||
            rect.right > viewportWidth + 0.5 ||
            rect.bottom > viewportHeight + 0.5)
        )
          return null
        const deadline = Date.now() + 1800
        let status = detailPreviewHost.value?.status?.()
        while (status && !status.ready && !status.error && Date.now() < deadline) {
          await waitPreview(50)
          status = detailPreviewHost.value?.status?.()
        }
        if (status && (!status.ready || status.error)) return null
        await waitPreview(60)
        if (typeof requestAnimationFrame === 'function') await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)))
        return await captureElementPreview(detailPreviewBox.value)
      } catch {
        return null
      }
    }

    /**
     * 提交审核前按推荐尺寸截取编辑器实时预览，作为组件包内的商城卡片图；
     * 网页版、未显示预览、截图失败或超时都返回 null，不阻断送审。
     */
    async function captureCardPreview(targetSize) {
      if (!canCapturePreview() || !editorOpen.value) return null
      const previousSize = previewSize.value
      try {
        if (previewSize.value !== targetSize) {
          previewSize.value = targetSize
          await nextTick()
        }
        const code = scriptSource(source.value)
        if (!preview.value || preview.value.source !== code || preview.value.size !== targetSize) {
          if (!(await runPreview())) return null
          await nextTick()
        }
        // 新建页首次送审时预览可能尚未挂载，先触发运行并等待沙箱就绪。
        if (!previewHost.value) {
          if (!(await runPreview())) return null
          await nextTick()
        }
        const deadline = Date.now() + 1800
        let status = previewHost.value?.status?.()
        while (!status?.ready && !status?.error && Date.now() < deadline) {
          await waitPreview(50)
          status = previewHost.value?.status?.()
        }
        if (!status?.ready || status.error || !previewBox.value) return null
        // 留出一次绘制时间，避免截到脚本就绪前的空白卡片。
        await waitPreview(60)
        if (typeof requestAnimationFrame === 'function') await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)))
        return await captureElementPreview(previewBox.value)
      } catch {
        return null
      } finally {
        if (previewSize.value !== previousSize) {
          previewSize.value = previousSize
          try {
            await nextTick()
          } catch {
            /* 页面可能已关闭，恢复尺寸失败不影响已完成的提交。 */
          }
          void runPreview().catch(() => undefined)
        }
      }
    }

    /**
     * 「保存」只写本机草稿与本机桌面实例，不产生云端记录；
     * 「提交审核」才请求服务端，并把脚本 + 资源打包成 zip 一起上传。
     * 返回 { ok, plugin }；plugin 为空表示本次只写了本机。
     */
    async function persistCurrent(publish, auto = false, quiet = false) {
      if (busy.value || editorLocked()) return { ok: false, plugin: null }
      const draft = readEditorDraft()
      if (!draft) return { ok: false, plugin: null }
      busy.value = true
      try {
        // 直接从桌面编辑时列表可能未加载，送审前恢复同一草稿的图文说明。
        await resourcePreparation
        const localIntroduction = (await readLocalIntroductionDraft(draftKey.value, publishedInfo.value?.id))?.introduction
        if (localIntroduction !== undefined) editorIntroduction.value = localIntroduction
        const submittedDraft = await saveLocalDraft(draft)
        if (!publish) {
          // 作者直接编辑已发布组件并保存后，本机工作副本立即转为草稿；仍保留云端 ID 供再次提交审核。
          if (publishedInfo.value && !publishedInfo.value.local && !editorLocked()) {
            editorWorkingCopy.value = true
            publishedInfo.value = { ...publishedInfo.value, status: 0, published: false }
          }
          // 公开实例始终运行已发布版本，本机草稿不能覆盖其源码。
          if (editorItem.value && (!editorItem.value.config?.pluginId || editorItem.value.config.pluginId.startsWith('local-')))
            await writeBack(draft.metadata)
          savedSource = source.value
          if (!quiet) toast(auto ? 'AI 编辑已自动保存到本机' : '已保存到本机')
          return { ok: true, plugin: null }
        }
        const owner = resourceOwner()
        const previewImage = await captureCardPreview(draft.size)
        const files = await collectIntroductionFiles(owner, editorIntroduction.value, originalIntroductionPackage())
        // 本次截图优先覆盖旧包同名文件；失败时保留原包已有截图。
        if (previewImage) files.set(PLUGIN_PREVIEW_PATH, previewImage)
        const introductionEntries = introductionPackageEntries(editorIntroduction.value)
        // 在提交前完整打包，元信息和 ZIP 一次送审，失败时保留本机资源。
        const buffer =
          files.size || introductionEntries.length
            ? buildPluginPackageZip([
                { path: 'main.js', content: source.value },
                ...introductionEntries,
                ...[...files].map(([path, content]) => ({ path, content })),
              ])
            : null
        const result = await service('publish', {
          ...(buffer ? { packageFile: new Blob([buffer], { type: 'application/zip' }) } : {}),
          ...(publishedInfo.value?.id ? { id: publishedInfo.value.id } : {}),
          ...(publishedInfo.value?.version ? { version: publishedInfo.value.version } : {}),
          name: draft.name,
          description: draft.description,
          introduction: editorIntroduction.value,
          category: form.value.category,
          size: draft.size,
          sizes: draft.sizes,
          source: source.value,
          openSource: form.value.openSource,
        })
        const plugin = result.plugin
        if (!plugin) throw Error('发布未返回组件状态，请重试')
        publishedInfo.value = { ...plugin }
        if (!plugin.local) {
          editorWorkingCopy.value = false
          justSubmitted.value = true
        }
        // 待审核内容不写入公开运行缓存与桌面实例；保留本机草稿用于撤回后继续编辑。
        await saveLocalDraft(draft, submittedDraft)
        if (!plugin.local) {
          stopDebug()
          closeResourceDialog()
        }
        await Promise.all([loadCommunity(), loadMine()])
        savedSource = source.value
        return { ok: true, plugin }
      } catch (reason) {
        error.value = reason?.message || '提交失败'
        return { ok: false, plugin: null }
      } finally {
        busy.value = false
      }
    }

    /** 保存按钮：只落盘，不提交审核；auto 表示 AI 调试结束后的自动保存。 */
    async function saveCurrent(publish, auto = false) {
      // 只有手动保存才提示本机目录；AI 托管的草稿由 AI 自行备份，自动保存也不打扰用户。
      const backupChanged = !publish && !auto && !draftManagedByAi ? await promptSaveBackupDirectory() : false
      const result = await persistCurrent(publish, auto)
      if (result.ok && backupChanged) {
        try {
          await writeLocalComponentBackup(snapshot.value)
        } catch (reason) {
          toast(reason?.message || '本机组件备份失败', 'warning')
        }
      }
      if (result.ok && result.plugin) savedNotice(result.plugin, publish, auto)
    }

    /** 提交审核：先按保存逻辑静默落盘，确保本机有这条记录，再送审。 */
    async function submitCurrent(confirmed = false) {
      if (busy.value || editorLocked() || editorPublishedUnmodified()) return
      if (!confirmed && !(await confirmPublication(AUDIT_SUBMIT_LABEL))) return
      await withSubmitting(async () => {
        const saved = await persistCurrent(false, false, true)
        if (!saved.ok) return
        const result = await persistCurrent(true)
        if (result.ok && result.plugin) savedNotice(result.plugin, true)
      })
    }

    /** 离线回退只说明已保存在本机，绝不把未抵达服务端的提交标成待审核。 */
    function savedNotice(plugin, publish, auto = false) {
      const status = publication(plugin).status
      if (auto) {
        toast(plugin.local ? 'AI 编辑已自动保存到本机' : 'AI 编辑已自动保存', plugin.local ? 'warning' : 'ok')
        return
      }
      toast(
        publish
          ? plugin.local
            ? '已保存为本机草稿，尚未提交；请登录并联网后重试'
            : status === 2
              ? '已提交待审核'
              : status === 1
                ? '已发布到市场'
                : '已保存为未发布草稿'
          : plugin.local
            ? '已保存到本地'
            : '草稿已保存',
        publish && plugin.local ? 'warning' : 'ok',
      )
    }
    /** 校验 ZIP 文件并解析为脚本组件包或静态 Web 应用包，所有校验都在本机完成。 */
    async function parsePackageFile(file, originName = '') {
      let result
      let webApp = false
      try {
        result = await readPluginPackage(file)
      } catch (scriptError) {
        try {
          result = await readStaticWebAppPackage(file)
          webApp = true
        } catch (staticError) {
          throw staticError || scriptError
        }
      }
      const introduction = await readPackageIntroduction(file)
      upload.value = {
        file,
        ...result,
        webApp,
        introduction,
        ...sizeFields(result.size),
        openSource: false,
        ...(webApp ? { baseUrl: '' } : {}),
        ...(originName ? { originName } : {}),
      }
    }

    /** 选择 zip 包后解析 manifest 与入口脚本，所有校验都在本机完成。 */
    async function choosePackage(event) {
      if (busy.value || editorLocked()) return
      const file = event.target?.files?.[0]
      event.target.value = ''
      if (!file) return
      error.value = ''
      formError.value = ''
      uploadPlugin.value = null
      if (!/\.zip$/i.test(file.name)) {
        formError.value = '请选择 .zip 组件包'
        return
      }
      if (file.size > 20 * 1024 * 1024) {
        formError.value = '组件包不能超过 20 MB'
        return
      }
      busy.value = true
      try {
        await parsePackageFile(file)
      } catch (reason) {
        upload.value = null
        formError.value = reason?.message || '组件包解析失败'
      } finally {
        busy.value = false
      }
    }

    /** 选择解压后的目录：在本地打成内存 ZIP 后复用 ZIP 导入链路，不读取或上传目录以外文件。 */
    async function chooseDirectory(event) {
      if (busy.value || editorLocked()) return
      const files = Array.from(event.target?.files || [])
      event.target.value = ''
      if (!files.length) return
      error.value = ''
      formError.value = ''
      uploadPlugin.value = null
      busy.value = true
      try {
        const { buffer, rootName } = await buildWebAppZipFromDirectory(files)
        const zipped = new File([buffer], rootName + '.zip', { type: 'application/zip' })
        await parsePackageFile(zipped, rootName + '/')
      } catch (reason) {
        upload.value = null
        formError.value = reason?.message || '目录解析失败'
      } finally {
        busy.value = false
      }
    }

    async function saveUpload(publish) {
      if (!upload.value || busy.value || editorLocked()) return false
      if (publish && !(await confirmPublication())) return false
      formError.value = ''
      const isWebApp = upload.value.webApp === true
      if (!isWebApp) {
        const parsed = readSizeInput(upload.value)
        if (!parsed) {
          formError.value = '推荐尺寸请填写 1-9 之间的宽和高'
          return false
        }
        upload.value.size = parsed
      } else {
        upload.value.size = '1x1'
      }
      busy.value = true
      error.value = ''
      try {
        const state = upload.value
        let source = state.source
        let packageBuffer = null
        let packageBlob = null
        if (isWebApp) {
          // 静态 Web 应用：用最新表单元信息生成占位 main.js，并把原始构建产物与占位入口一起重打包。
          source = buildWebAppStub({
            name: state.name,
            description: state.description,
            category: state.category,
            version: uploadPlugin.value?.version || state.version || '1.0.0',
            baseUrl: state.baseUrl || '',
          })
          packageBuffer = await buildStaticWebAppPackage(await state.file.arrayBuffer(), source)
          packageBlob = new Blob([packageBuffer], { type: 'application/zip' })
          state.source = source
        }
        const fields = {
          ...(uploadPlugin.value?.id ? { id: uploadPlugin.value.id } : {}),
          ...(uploadPlugin.value?.version ? { version: uploadPlugin.value.version } : {}),
          name: state.name,
          description: state.description,
          introduction: state.introduction,
          category: state.category,
          size: isWebApp ? '1x1' : state.size,
          sizes: isWebApp ? [] : Array.isArray(state.sizes) ? state.sizes : scriptSizes(scriptHeaderFields(state.source)?.sizes || ''),
          source,
          openSource: state.openSource !== false,
        }
        // 先完整保存本机草稿和 ZIP；上传失败或业务拒绝仍可重新打开重试。
        const saved = await service('save', fields)
        let plugin = saved.plugin
        uploadPlugin.value = plugin
        if (state.file && plugin.id && plugin.local) {
          const buffer = isWebApp ? packageBuffer : await state.file.arrayBuffer()
          await savePluginPackage(plugin.id, buffer, {
            version: plugin.version || state.version || '',
            entry: isWebApp ? 'main.js' : state.entry || 'main.js',
            openSource: plugin.openSource !== false,
            digest: await sha256Hex(buffer),
          })
        }
        if (publish) {
          const packageFile = isWebApp ? packageBlob : state.file
          const submittedDraft = await readScriptDraft(plugin.id)
          const submitted = await service('publish', { ...fields, id: plugin.id, ...(packageFile ? { packageFile } : {}) })
          plugin = submitted.plugin
          uploadPlugin.value = plugin
          if (!plugin.local) justSubmitted.value = true
          if (!plugin.local)
            await saveScriptDraft({
              ...fields,
              id: saved.plugin.id,
              pluginId: plugin.id,
              submitted: true,
              version: plugin.version,
              hasPackage: !!packageFile || plugin.hasPackage === true,
              packageSha256: plugin.packageSha256 || '',
            }, submittedDraft)
        }
        await Promise.all([loadCommunity(), loadMine()])
        savedNotice(plugin, publish)
        return true
      } catch (reason) {
        error.value = reason?.message || '保存失败'
        return false
      } finally {
        busy.value = false
      }
    }

    /** 上传静态 Web 应用后先保存本机包，再生成桌面图标入口（与普通组件一样可复用本机包离线启动）。 */
    async function addUploadToDesktop() {
      if (!upload.value || busy.value || editorLocked()) return
      const state = upload.value
      const saved = await saveUpload(false)
      if (!saved || !uploadPlugin.value) return
      await install({ ...uploadPlugin.value, source: state.source, hasPackage: true, draft: true })
    }

    /** 复制文本；剪贴板被拒绝时退回隐藏文本框选中复制。 */
    async function copyText(text, label = '已复制') {
      try {
        await navigator.clipboard.writeText(text)
      } catch {
        const area = document.createElement('textarea')
        area.value = text
        area.setAttribute('readonly', '')
        area.style.cssText = 'position:fixed;left:-9999px;top:0'
        document.body.append(area)
        area.select()
        const ok = document.execCommand('copy')
        area.remove()
        if (!ok) {
          error.value = '复制失败，请手动选择文本复制'
          return
        }
      }
      toast(label)
    }

    /** 当前编辑器的本机资源归属键；待审包不覆盖公开运行缓存。 */
    function resourceOwner() {
      return draftKey.value
    }

    /** 重打包前补齐云端原包；缺包或下载失败必须保留本机草稿，不能上传残缺资源。 */
    function originalIntroductionPackage() {
      const plugin = publishedInfo.value
      if (!plugin?.id || plugin.local || !plugin.hasPackage) return undefined
      return { sha256: plugin.packageSha256, download: () => fetchAuthorIntroductionPackage(plugin.id) }
    }

    /** 读取当前组件的资源列表。 */
    async function reloadScriptResources() {
      try {
        await resourcePreparation
        scriptResources.value = await listScriptResources(resourceOwner())
      } catch (cause) {
        resourceError.value = '读取资源缓存失败：' + String(cause?.message || cause)
      }
    }

    /** 读取本机草稿列表；读取失败不影响编辑器本身。 */
    async function loadDrafts() {
      try {
        drafts.value = await listScriptDrafts()
      } catch {
        drafts.value = []
      }
    }

    function openResourceDialog() {
      if (editorLocked()) return
      resourceError.value = ''
      resourcePendingDelete.value = ''
      resourceDialogOpen.value = true
      void reloadScriptResources()
    }

    function closeResourceDialog() {
      resourceDialogOpen.value = false
      resourcePendingDelete.value = ''
    }

    /**
     * 多选资源后逐个存入当前组件；
     * 单个 5 MB、合计 20 MB 与插件包解析器保持一致，超出时提示并保留已成功的文件。
     */
    async function uploadResources(event) {
      if (editorLocked()) return
      const files = [...(event.target?.files || [])]
      event.target.value = ''
      if (!files.length) return
      resourceUploading.value = true
      resourceError.value = ''
      let saved = 0
      try {
        await resourcePreparation
        const sourceBytes = utf8ByteLength(source.value)
        for (const file of files) {
          await saveScriptResource(resourceOwner(), file, sourceBytes)
          saved += 1
        }
        await reloadScriptResources()
        toast(saved > 1 ? `已添加 ${saved} 个资源` : '资源已存入本机')
      } catch (cause) {
        resourceError.value = cause?.message || '资源读取失败'
        if (saved) await reloadScriptResources()
      } finally {
        resourceUploading.value = false
      }
    }

    /** 删除资源需要二次确认，避免误删脚本正在引用的文件。 */
    async function removeResource(resource) {
      if (editorLocked()) return
      if (resourcePendingDelete.value !== resource.id) {
        resourcePendingDelete.value = resource.id
        return
      }
      resourcePendingDelete.value = ''
      try {
        await deleteScriptResource(resourceOwner(), resource.id)
        await reloadScriptResources()
        toast('资源已删除')
      } catch (cause) {
        resourceError.value = cause?.message || '删除资源失败'
      }
    }

    function downloadResource(resource) {
      const anchor = document.createElement('a')
      anchor.href = resource.url
      anchor.download = resource.name
      anchor.rel = 'noopener'
      document.body.append(anchor)
      anchor.click()
      anchor.remove()
    }

    /** 脚本里写相对路径（assets/xxx）即可，复制后直接贴进 src 或 GM_readFile。 */
    function copyResourcePath(resource) {
      void copyText(resource.path, '资源路径已复制')
    }

    /** 资源弹窗：展示、上传、下载、复制路径/data URL 与删除，全部只在本机完成。 */
    function resourceDialog() {
      if (!resourceDialogOpen.value) return null
      return h(
        'div',
        {
          class: 'xtab-resource-mask',
          role: 'presentation',
          onClick: (event) => {
            if (event.target === event.currentTarget) closeResourceDialog()
          },
        },
        [
          h('section', { class: 'xtab-resource-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': '资源文件' }, [
            h('header', { class: 'xtab-resource-head' }, [
              h('div', null, [h('h3', null, '资源文件'), h('p', null, '仅存本机；脚本里写 assets/文件名，或复制 data URL 直接使用')]),
              h(
                'button',
                { type: 'button', class: 'xtab-resource-close', 'aria-label': '关闭资源文件', onClick: closeResourceDialog },
                '×',
              ),
            ]),
            h('input', {
              ref: resourceInput,
              type: 'file',
              multiple: true,
              class: 'xtab-resource-input',
              onChange: uploadResources,
              'aria-label': '选择脚本资源文件',
            }),
            h('div', { class: 'xtab-resource-toolbar' }, [
              h(
                'button',
                {
                  type: 'button',
                  class: 'xtab-store-primary',
                  disabled: resourceUploading.value,
                  onClick: () => resourceInput.value?.click(),
                },
                resourceUploading.value ? '读取中…' : '上传资源',
              ),
              h('span', { class: 'xtab-resource-hint' }, '共 ' + scriptResources.value.length + ' 个 · 单个 ≤5 MB · 源码 + 资源合计 ≤20 MB'),
            ]),
            resourceError.value ? h('div', { class: 'xtab-resource-error', role: 'alert' }, resourceError.value) : null,
            h(
              'div',
              { class: 'xtab-resource-list' },
              scriptResources.value.length
                ? scriptResources.value.map((resource) =>
                    h('div', { class: 'xtab-resource-item', key: resource.id }, [
                      h('div', { class: 'xtab-resource-info' }, [
                        h('strong', { title: resource.name }, resource.name),
                        h('span', null, resource.path + ' · ' + resourceSize(resource.size)),
                      ]),
                      h('div', { class: 'xtab-resource-actions' }, [
                        h('button', { type: 'button', onClick: () => copyResourcePath(resource) }, '复制路径'),
                        h('button', { type: 'button', onClick: () => void copyText(resource.url, '资源 URL 已复制') }, '复制 URL'),
                        h('button', { type: 'button', onClick: () => downloadResource(resource) }, '下载'),
                        h(
                          'button',
                          { type: 'button', class: 'is-danger', onClick: () => void removeResource(resource) },
                          resourcePendingDelete.value === resource.id ? '确认删除' : '删除',
                        ),
                      ]),
                    ]),
                  )
                : h('div', { class: 'xtab-resource-empty' }, '暂无资源，点击「上传资源」选择文件'),
            ),
            h('footer', { class: 'xtab-resource-foot' }, [
              h('span', { class: 'xtab-resource-hint' }, '提交审核时自动打包为 zip；平时不同步服务端'),
              h('button', { type: 'button', class: 'xtab-store-ghost', onClick: closeResourceDialog }, '关闭'),
            ]),
          ]),
        ],
      )
    }

    /** 保存按钮只写本机草稿；公开组件实例继续使用已发布内容。 */
    async function saveLocalDraft(draft, expected) {
      if (editorIntroduction.value !== undefined)
        editorIntroduction.value = await persistIntroductionAssets(draftKey.value, editorIntroduction.value)
      // 组件包上限按入口源码与全部内置资源文件的字节合计计算。
      const resourceBytes = (await listScriptResources(draftKey.value)).reduce((sum, item) => sum + (Number(item.size) || 0), 0)
      assertComponentPackageSize(source.value, resourceBytes)
      const cloudLinked =
        publishedInfo.value?.pluginId && !String(publishedInfo.value.pluginId).startsWith('local-')
          ? String(publishedInfo.value.pluginId)
          : publishedInfo.value && !publishedInfo.value.local
            ? String(publishedInfo.value.id || '')
            : ''
      const existingDraft = await readScriptDraft(draftKey.value)
      // 本机工作副本的脚本草稿必须关联到 local-* 工作副本；云端编辑备份键仍关联云端作品。
      const editorBackupKey = cloudLinked ? localEditorKey(cloudLinked) : ''
      const localLinked =
        (publishedInfo.value?.id && String(publishedInfo.value.id).startsWith('local-') ? String(publishedInfo.value.id) : '') ||
        (publishedInfo.value?.pluginId && String(publishedInfo.value.pluginId).startsWith('local-')
          ? String(publishedInfo.value.pluginId)
          : '') ||
        (editorItem.value?.config?.pluginId && String(editorItem.value.config.pluginId).startsWith('local-')
          ? String(editorItem.value.config.pluginId)
          : '') ||
        (existingDraft?.pluginId && String(existingDraft.pluginId).startsWith('local-') ? String(existingDraft.pluginId) : '') ||
        (draftKey.value && draftKey.value !== editorBackupKey
          ? mine.value.find(
              (plugin) =>
                plugin.local === true &&
                (plugin.id === draftKey.value || (cloudLinked && plugin.pluginId === cloudLinked)),
            )?.id || ''
          : '')
      const linked = localLinked || cloudLinked || editorItem.value?.config?.pluginId || ''
      // AI 桥接标记随草稿保留，避免后续手动保存再次要求本机备份目录。
      const aiManaged =
        draftManagedByAi ||
        publishedInfo.value?.aiManaged === true ||
        editorItem.value?.config?.aiManaged === true ||
        existingDraft?.aiManaged === true
      if (aiManaged) draftManagedByAi = true
      const input = {
        id: draftKey.value,
        name: draft.name,
        description: draft.description,
        introduction: editorIntroduction.value,
        hasPackage: publishedInfo.value?.hasPackage === true,
        packageSha256: publishedInfo.value?.packageSha256 || '',
        category: form.value.category,
        size: draft.size,
        sizes: draft.sizes,
        source: source.value,
        version: publishedInfo.value?.version || '1.0.0',
        openSource: form.value.openSource,
        pluginId: linked || '',
        submitted: editorLocked(),
        ...(aiManaged ? { aiManaged: true } : {}),
      }
      const saved = expected === undefined ? await saveScriptDraft(input) : await saveScriptDraft(input, expected)
      if (expected === undefined && linked && linked !== draftKey.value) await deleteScriptDraft(linked)
      await loadDrafts()
      emit('local-change')
      return saved
    }

    /** 导出条件：本人作品且开源；本机草稿与未提交组件都属于本人。 */
    function canExportComponent() {
      if (form.value.openSource === false) return false
      const item = publishedInfo.value
      if (!item?.id || item.local) return true
      return mine.value.some((plugin) => plugin.id === item.id)
    }

    /** 未提交审核也能导出：main.js + assets/，元信息在脚本头部，不生成 manifest。 */
    async function exportComponent() {
      if (busy.value) return
      const draft = readEditorDraft()
      if (!draft) return
      busy.value = true
      try {
        const owner = resourceOwner()
        const localIntroduction = (await readScriptDraft(owner))?.introduction ?? editorIntroduction.value
        const introduction = localIntroduction === undefined ? undefined : await persistIntroductionAssets(owner, localIntroduction)
        const files = await collectIntroductionFiles(owner, introduction, originalIntroductionPackage())
        const buffer = buildPluginPackageZip([
          { path: 'main.js', content: source.value },
          ...introductionPackageEntries(introduction),
          ...[...files].map(([path, content]) => ({ path, content })),
        ])
        const url = URL.createObjectURL(new Blob([buffer], { type: 'application/zip' }))
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = draft.name.replace(/[\\/:*?"<>|]/g, '-') + '.zip'
        anchor.rel = 'noopener'
        document.body.append(anchor)
        anchor.click()
        anchor.remove()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
        toast('已导出组件包')
      } catch (cause) {
        formError.value = cause?.message || '导出失败'
      } finally {
        busy.value = false
      }
    }

    /** 资源体积展示，统一用 B/KB/MB 三档，避免长数字挤占编辑器。 */
    function resourceSize(size) {
      if (size < 1024) return size + ' B'
      if (size < 1024 * 1024) return (size / 1024).toFixed(1) + ' KB'
      return (size / 1024 / 1024).toFixed(1) + ' MB'
    }

    /** 官方开源内置组件在客户端生成与商城导入格式一致的 zip。 */
    function downloadOfficialWidgetZip(item) {
      const widget = officialWidgetById(item.official)
      if (!widget) throw Error('官方组件源码不可用')
      if (widget.openSource === false) throw Error('闭源组件不提供 zip 下载')
      // manifest 的尺寸协议是「宽x高」，桌面目录是「行x列」，导出时翻转。
      const [rows, cols] = widget.size.split('x')
      const buffer = buildPluginPackageZip([
        {
          path: 'manifest.json',
          content: JSON.stringify(
            {
              name: widget.name,
              description: widget.description,
              category: widget.category,
              size: `${cols}x${rows}`,
              version: widget.version,
              author: 'xTab 官方',
              entry: 'main.js',
              openSource: widget.openSource !== false,
            },
            null,
            2,
          ),
        },
        { path: 'main.js', content: widget.source },
      ])
      const url = URL.createObjectURL(new Blob([buffer], { type: 'application/zip' }))
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = (widget.name || 'widget').replace(/[\\/:*?"<>|\r\n]/g, '_').slice(0, 60) + '.zip'
      anchor.rel = 'noopener'
      document.body.append(anchor)
      anchor.click()
      anchor.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10000)
    }

    /** 开源组件下载原始 zip；闭源不显示入口，也不在客户端生成可分享包。 */
    async function downloadPackage(item) {
      const target = item || current.value
      if (!target) return
      if (target.openSource === false) {
        error.value = '闭源组件不提供 zip 下载'
        return
      }
      if (target.official) {
        try {
          downloadOfficialWidgetZip(target)
          toast('zip 下载已开始')
        } catch (reason) {
          error.value = reason?.message || '下载组件包失败'
        }
        return
      }
      if (target.builtin || target.local || target.published !== true) {
        error.value = '只有已发布的开源组件可以下载 zip'
        return
      }
      try {
        await hostService('pluginPackage', { action: 'download', id: target.id, name: target.name || 'widget' })
        toast('zip 下载已开始')
      } catch (reason) {
        error.value = reason?.message || '下载组件包失败'
      }
    }

    /** 已安装的自定义脚本/Web 应用可以直接在独立标签页打开。 */
    function openScriptPage(item) {
      try {
        const uid = item?.config?.scriptUid || item?.id
        if (!uid) throw Error('组件标识无效')
        const url = item?.config?.webApp
          ? new URL(
              webAppPageUrl(
                globalThis.chrome?.runtime?.getURL ? globalThis.chrome.runtime.getURL('app.html') : new URL('app.html', location.origin + '/').href,
                item.id || '',
                uid,
              ),
            )
          : new URL('plugin.html', location.origin + '/')
        if (!item?.config?.webApp) {
          if (item?.id) url.searchParams.set('i', item.id)
          url.hash = pageHash(uid).slice(1)
        }
        if (globalThis.chrome?.tabs?.create) void globalThis.chrome.tabs.create({ url: url.href })
        else window.open(url.href, '_blank', 'noopener,noreferrer')
      } catch (reason) {
        error.value = reason?.message || '打开组件页面失败'
      }
    }

    /** 挂载时加载脚本资源清单；编辑器与商城共用同一份缓存。 */
    onMounted(async () => {
      await reloadScriptResources()
    })

    // 提示词浮层跟随按钮定位，便于查看和复制开发文档地址。
    function showSpec(event) {
      clearTimeout(specTimer)
      const rect = event.currentTarget.getBoundingClientRect(),
        width = Math.min(440, innerWidth - 24)
      let top = rect.bottom + 8,
        maxHeight = Math.min(420, innerHeight - top - 16)
      if (maxHeight < 220) {
        maxHeight = Math.min(420, rect.top - 24)
        top = Math.max(12, rect.top - maxHeight - 8)
      }
      spec.value = { open: true, width, maxHeight, left: Math.max(12, Math.min(rect.right - width, innerWidth - width - 12)), top }
    }
    async function focusSpec(event) {
      showSpec(event)
      await nextTick()
      document.querySelector('.xtab-prompt-copy')?.focus()
    }
    function helpKeyboard(event) {
      if (event.key === 'Tab' && !event.shiftKey && spec.value.open) {
        event.preventDefault()
        event.stopPropagation()
        void focusSpec(event)
      }
    }
    function copyKeyboard(event) {
      if (event.key !== 'Tab') return
      event.preventDefault()
      event.stopPropagation()
      document.querySelector(event.shiftKey ? '.xtab-script-help button' : '.xtab-prompt-popover a')?.focus()
    }
    function linkKeyboard(event) {
      if (event.key !== 'Tab') return
      event.preventDefault()
      event.stopPropagation()
      document.querySelector(event.shiftKey ? '.xtab-prompt-copy' : '.xtab-debug-status')?.focus()
    }
    function hideSpec() {
      clearTimeout(specTimer)
      specTimer = setTimeout(() => {
        if (document.activeElement?.closest?.('.xtab-prompt-popover')) return
        spec.value = { ...spec.value, open: false }
      }, 250)
    }
    function keepSpec() {
      clearTimeout(specTimer)
    }
    /** 组件开发提示词保留调试会话，并绑定当前宿主的 xTab 识别码。 */
    async function copyPrompt() {
      copied.value = false
      try {
        const target = aiPromptTarget(await hostService('aiBridge.get', {}))
        await copyAiPromptText(prompt() + '\n' + target)
        error.value = ''
      } catch (reason) {
        error.value = reason?.message || '复制失败，请刷新后重试'
        return
      }
      copied.value = true
      clearTimeout(copyTimer)
      copyTimer = setTimeout(() => {
        copied.value = false
      }, 2200)
    }

    /** 顶层弹窗获得焦点；关闭上层后焦点回到新的顶层弹窗。 */
    function focusTopDialog() {
      void nextTick(() => activeDialog()?.focus())
    }
    watch([baseOpen, detailOpen, uploadOpen, editorOpen], focusTopDialog)
    // 初始化入口：桌面编辑/属性直接打开对应独立弹窗，其余入口先打开商城底层（或「我的组件」）。
    bodyOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    previousFocus = document.activeElement
    if (props.editingEntry) {
      void openCreate(props.editingEntry)
    } else if (props.detailEntry) {
      openEntryProperties(props.detailEntry)
    } else if (baseOpen.value) {
      if (mode.value === 'library') {
        openLibrary()
      } else {
        openStore()
        query.value = ''
        category.value = '全部'
        sourceFilter.value = 'all'
        sort.value = 'hot'
        chosenSize.value = {}
        void Promise.all([loadCommunity(), loadMine(), loadPagePlugins()])
      }
    }
    focusTopDialog()

    // 创建页代码变化后延迟运行，连续输入不会反复重启沙箱。
    watch(source, () => {
      previewLayout.value = {}
      schedulePreview()
    })
    watch(
      () => form.value.size,
      (value) => {
        if (!PREVIEW_VALUES.includes(previewSize.value)) previewSize.value = value
      },
    )

    // 编辑器禁止 Esc 关闭；上传、详情与商城按层级返回或关闭；最小化时不接管键盘。
    function keyboard(event) {
      // AI 或分享弹窗打开时由它独占 Escape 与 Tab，避免连带关闭或返回下层弹窗。
      if (props.aiOpen || props.shareOpen) return
      // 提交审核中吞掉 Esc 与 Tab，防止误关弹窗或切走焦点导致送审中断。
      if (submitting.value) {
        if (event.key === 'Escape' || event.key === 'Tab') {
          event.preventDefault()
          event.stopPropagation()
        }
        return
      }
      // 删除确认框独占 Escape 与 Tab，避免按取消键时连上层弹窗一起关闭。
      if (minimized.value || deleteTarget.value || publicationConfirm.value) return
      if (!baseOpen.value && !detailOpen.value && !editorOpen.value && !uploadOpen.value) return
      if (event.key === 'Escape') {
        if (sortMenuOpen.value && baseOpen.value && !detailOpen.value && !editorOpen.value && !uploadOpen.value) {
          event.preventDefault()
          event.stopPropagation()
          sortMenuOpen.value = false
          sortButton.value?.focus()
          return
        }
        event.preventDefault()
        event.stopPropagation()
        if (editorOpen.value) return
        if (uploadOpen.value) closeUpload()
        else if (detailOpen.value) closeDetail()
        else dismiss()
        return
      }
      if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === 'k' &&
        baseOpen.value &&
        !detailOpen.value &&
        !editorOpen.value &&
        !uploadOpen.value &&
        mode.value === 'store'
      ) {
        event.preventDefault()
        dialog.value?.querySelector('.xtab-store-search input')?.focus()
        return
      }
      const top = activeDialog()
      if (event.key === 'Tab' && top) {
        const nodes = [
          ...top.querySelectorAll('button,input,select,textarea,[tabindex="0"]'),
          ...document.querySelectorAll('.xtab-prompt-popover button,.xtab-prompt-popover a'),
        ].filter((el) => !el.disabled && el.getClientRects().length)
        const first = nodes[0],
          last = nodes.at(-1)
        if (event.shiftKey && (document.activeElement === first || document.activeElement === top)) {
          event.preventDefault()
          last?.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          first?.focus()
        }
      }
    }
    window.addEventListener('keydown', keyboard, true)
    // 点击排序下拉以外的区域时收起菜单。
    function outsideSort(event) {
      if (sortMenuOpen.value && !event.target.closest?.('.xtab-sort')) sortMenuOpen.value = false
    }
    document.addEventListener('pointerdown', outsideSort)
    unmounted(() => {
      disposed = true
      finishPublicationConfirmation(false)
      detailRequest++
      listRequest++
      stopDebug()
      window.removeEventListener('keydown', keyboard, true)
      window.removeEventListener('resize', measure)
      document.removeEventListener('pointerdown', outsideSort)
      document.body.style.overflow = bodyOverflow
      clearTimeout(noticeTimer)
      clearTimeout(specTimer)
      clearTimeout(copyTimer)
      clearTimeout(previewTimer)
      bindCodeInput(null)
    })

    /** 当前卡片选中的预览尺寸；推荐尺寸本身也参与切换。 */
    function sizeOf(item) {
      return chosenSize.value[item.id] || item.size
    }
    function sizeOptions(item) {
      const values = [...PREVIEW_VALUES]
      if (!values.includes(item.size)) values.push(item.size)
      for (const size of Array.isArray(item.sizes) ? item.sizes : []) {
        if (!values.includes(size)) values.push(size)
      }
      return values
    }

    // 两个列表共用隔离预览，不向预览暴露桌面实例的私有存储。
    function tileContent(item, size, hostRef) {
      const custom = slots.preview?.({ item, size })
      if (custom) return custom
      // 网页入口组件没有可预览的卡片界面，显示名称而不是在卡片里运行页面脚本。
      if (item?.pageOnly)
        return h('div', { class: 'xtab-tile-placeholder' }, [h('b', null, item?.name || ''), h('small', null, '网页组件')])
      const code = item?.source || item?.previewSource || ''
      // 列表接口不带源码，云端组件仍进入沙箱，由运行包加载流程下载源码与资源。
      const cloud =
        !item?.builtin && !item?.local && !item?.shared && /^[A-Za-z0-9_-]{1,40}$/.test(item?.id || '') && !item.id.startsWith('local-')
      if (!code && !cloud)
        return h('div', { class: 'xtab-tile-placeholder' }, [
          h('b', null, item?.name || ''),
          h(
            'small',
            null,
            item?.official
              ? item?.openSource === false
                ? '闭源组件'
                : '开源'
              : item?.builtin
                ? '内置组件'
                : item?.openSource === false
                  ? '闭源组件'
                  : '脚本组件',
          ),
        ])
      // 只带资源包标识，预览存储使用空副本，不能读取桌面实例私有内容。
      return h(ScriptWidget, {
        ...(hostRef ? { ref: hostRef } : {}),
        key: 'market-' + item.id,
        preview: true,
        source: code,
        data: {
          id: 'market-' + item.id,
          size: typeof size === 'string' ? size : size.h + 'x' + size.w,
          name: item.name,
          config: {
            scriptEnabled: true,
            pluginId: cloud ? item.id : '',
            localDraft: !cloud,
            pluginPackage: !!item.hasPackage,
            pluginOpenSource: item.openSource !== false,
            pluginVersion: item.version || '',
          },
        },
      })
    }

    function sizeSwitch(item) {
      const size = sizeOf(item)
      return h(
        'div',
        { class: 'xtab-size-switch', onClick: (event) => event.stopPropagation() },
        sizeOptions(item).map((value) =>
          h(
            'button',
            {
              type: 'button',
              class: { 'is-active': value === size },
              'data-rec': value === item.size ? 'true' : undefined,
              'data-support': value !== item.size && Array.isArray(item.sizes) && item.sizes.includes(value) ? 'true' : undefined,
              'aria-label': sizeLabel(value),
              title: value === item.size ? '推荐尺寸' : Array.isArray(item.sizes) && item.sizes.includes(value) ? '声明支持' : undefined,
              onClick: (event) => {
                event.stopPropagation()
                chosenSize.value = { ...chosenSize.value, [item.id]: value }
              },
            },
            sizeLabel(value),
          ),
        ),
      )
    }

    /** 只保留审核状态标记并贴预览区左上角；作者身份已由管理页标题表达，不再重复贴标签。 */
    function ownerBadges(item) {
      const state = publication(item)
      const changed = state.status === 0 && item.componentId && !item.componentId.startsWith('local-') && item.componentId !== item.id
      const label = changed ? '未提交修改' : state.label
      return item.owned
        ? h('div', { class: 'xtab-owner-state' }, [
            h('span', { class: ['xtab-publication', 'is-' + state.kind] }, label),
            [2, 4].includes(state.status) && item.hasLocalChanges ? h('span', { class: 'xtab-publication is-draft' }, '有未提交修改') : null,
          ])
        : null
    }

    /** 工作稿沿用组件名称；只有显式复制时才在创建环节设置副本名称。 */
    function componentDisplayName(item) {
      return item.name
    }

    /** 商城和我的组件使用同一张预览卡，管理页补充实例数量；我的组件也保留添加到桌面入口。 */
    function card(item, library = false, showAdd = !library) {
      const entry = installedMap.value.get(item.id)
      // 列表保留作者名称，去掉官方身份后缀与专属头像标记。
      const author = (item.author || '').replace(/\s*官方$/, '').trim() || '匿名作者'
      return h(
        'article',
        {
          class: library ? 'xtab-store-card xtab-lib-card' : 'xtab-store-card',
          key: item.id,
          tabindex: 0,
          onClick: () => void openDetail(item),
          onContextmenu: (event) => {
            event.preventDefault()
            openStoreMenu(event, item)
          },
          onKeydown: (event) => {
            if (event.key === 'Enter' && event.target === event.currentTarget) void openDetail(item)
          },
        },
        [
          withDirectives(h('div', { class: 'xtab-store-art' }, [
            ownerBadges(item),
            pluginOnlyBadge(item),
            h('div', { class: 'xtab-tile', style: tileStyle(sizeOf(item)) }, [
              h(PluginCardPreview, {
                key: 'market-preview-' + item.id,
                item,
                size: sizeOf(item),
                fallback: () => tileContent(item, sizeOf(item)),
              }),
            ]),
          ]), [[vFitPreview]]),
          h('div', { class: 'xtab-card-body' }, [
            h('div', { class: 'xtab-store-name' }, [
              h('h3', null, [
                h('span', { class: 'xtab-store-title' }, componentDisplayName(item)),
                backgroundBadge(item),
                cardOpenBadge(item),
              ]),
              sizeSwitch(item),
            ]),
            h('p', { class: 'xtab-store-desc' }, item.description),
            h('div', { class: 'xtab-store-meta' }, [
              // 左上角审核状态标记已显示「草稿」，信息行不再重复「本机草稿」；独立本机网页组件仍保留「本机组件」说明。
              item.pageOnly ? h('span', { class: 'draft' }, '本机组件') : null,
              library && (item.instanceCount || entry?.count)
                ? h('span', { class: 'xtab-meta-instances' }, (item.instanceCount || entry.count) + ' 个实例') : null,
              // 我的组件的修改时间放到操作栏左侧，信息行只留实例数与安装量，避免元信息拥挤折行。
              !library && formatDate(item.updatedAt)
                ? h('span', { class: 'xtab-card-updated' }, [icon('clock', 12), '修改 ' + formatDate(item.updatedAt)])
                : null,
              item.installs ? h('span', { class: 'xtab-meta-installs' }, formatInstalls(item.installs) + ' 安装') : null,
              isOfficialBuiltin(item) ? null : h('span', { class: 'xtab-meta-version' }, 'v' + item.version),
            ]),
            item.owned && publication(item).status === 3 && item.reviewReason
              ? h('p', { class: 'xtab-review-reason' }, '驳回原因：' + item.reviewReason)
              : null,
          ]),
          h('div', { class: 'xtab-store-foot' }, [
            library
              ? null
              : h('span', { class: 'xtab-store-author', title: author }, [
                  h('i', { 'aria-hidden': 'true' }, author.slice(0, 1)),
                  h('span', { class: 'xtab-store-author-name' }, author),
                ]),
            library && formatDate(item.updatedAt)
              ? h(
                  'span',
                  { class: 'xtab-card-updated xtab-lib-updated', title: '修改 ' + formatDate(item.updatedAt) },
                  [icon('clock', 12), h('span', { class: 'xtab-lib-updated-text' }, '修改 ' + formatDate(item.updatedAt))],
                )
              : null,
            // 编辑与删除统一放在详情底栏，卡片只保留添加到桌面入口。
            // 商城与我的组件都提供添加入口，同一组件可重复添加；已安装筛选不重复给添加按钮。
            !showAdd
              ? null
              : webBlocked(item)
                ? h(
                    'button',
                    {
                      class: 'xtab-store-install is-locked xtab-card-action',
                      type: 'button',
                      title: '安装扩展后可用',
                      'aria-label': '安装扩展后可用',
                      onClick: (event) => {
                        event?.stopPropagation()
                        openExtension()
                      },
                    },
                    cardActionIcon('external', '安装扩展后可用'),
                  )
                : h(
                    'button',
                    {
                      class: 'xtab-store-install xtab-card-action',
                      type: 'button',
                      title: '添加到桌面',
                      'aria-label': '添加到桌面',
                      disabled: busy.value,
                      onClick: (event) => {
                        event?.stopPropagation()
                        void addToDesktop(item)
                      },
                    },
                    cardActionIcon('plus', '添加到桌面'),
                  ),
          ]),
        ],
      )
    }

    function storePage() {
      const installed = sourceFilter.value === 'installed'
      // 已安装筛选不依赖商城请求，直接按桌面实例展示。
      if (installed && !filtered.value.length)
        return h('div', { class: 'xtab-store-empty' }, [
          h('span', { class: 'xtab-store-empty-icon' }, [icon('box', 26)]),
          h('h3', null, '还没有已安装的组件'),
          h('p', null, '去商城挑一个，添加到桌面后会出现在这里。'),
          h(
            'button',
            {
              class: 'xtab-store-primary',
              type: 'button',
              onClick: () => {
                sourceFilter.value = 'all'
                category.value = '全部'
              },
            },
            [icon('compass', 15), '查看全部组件'],
          ),
        ])
      if (loading.value)
        return h('div', { class: 'xtab-store-state' }, [
          h('span', { class: 'xtab-spinner', 'aria-hidden': 'true' }),
          h('p', null, '正在加载组件市场…'),
        ])
      if (!filtered.value.length)
        return h('div', { class: 'xtab-store-empty' }, [
          h('span', { class: 'xtab-store-empty-icon' }, [icon('search', 26)]),
          h('h3', null, '没有找到相关组件'),
          h('p', null, '换个关键词试试，或者创建一个属于你的组件。'),
          h('button', { class: 'xtab-store-primary', type: 'button', onClick: () => openCreate() }, [icon('plus', 15), '创建组件']),
        ])
      return h(
        'div',
        { class: 'xtab-plugin-grid' },
        filtered.value.map((item) => card(item, installed)),
      )
    }

    /** 「我创建的」筛选条与商城筛选栏同结构：状态胶囊筛选，右侧「全部组件」返回商城。 */
    function libraryHead() {
      const counts = libraryStatusCounts.value
      const chip = (key, label, count) =>
        h(
          'button',
          {
            type: 'button',
            class: ['xtab-fchip', libraryStatus.value === key ? 'is-active' : ''],
            'aria-pressed': libraryStatus.value === key ? 'true' : 'false',
            onClick: () => (libraryStatus.value = key),
          },
          [label, h('em', null, count)],
        )
      return h('div', { class: 'xtab-store-filters' }, [
        h('div', { class: 'xtab-fchips', role: 'tablist', 'aria-label': '我的组件筛选' }, [
          chip('all', '我的组件', counts.all),
          chip('published', '已发布', counts.published),
          chip('pending', '审核中', counts.pending),
          chip('draft', '草稿', counts.draft),
          counts.rejected ? chip('rejected', '已驳回', counts.rejected) : null,
        ]),
        h('div', { class: 'xtab-filter-right' }, [
          h('button', { class: 'xtab-fchip action', type: 'button', onClick: openStore }, [icon('compass', 14), '全部组件']),
        ]),
      ])
    }

    function libraryPage() {
      const own = ownedItems.value
      const items = filteredOwnedItems.value
      if (!own.length)
        return h('div', { class: 'xtab-store-empty' }, [
          h('span', { class: 'xtab-store-empty-icon' }, [icon('box', 26)]),
          h('h3', null, '还没有创建组件'),
          h('p', null, '从一段脚本开始，或者上传自己的组件包。'),
          h('button', { class: 'xtab-store-primary', type: 'button', onClick: () => openCreate() }, [icon('plus', 15), '创建组件']),
        ])
      if (!items.length)
        return h('div', { class: 'xtab-store-empty' }, [
          h('span', { class: 'xtab-store-empty-icon' }, [icon('box', 26)]),
          h('h3', null, '该状态下暂无组件'),
          h('p', null, '切换到其他状态，或查看全部我创建的组件。'),
          h('button', { class: 'xtab-store-primary', type: 'button', onClick: () => (libraryStatus.value = 'all') }, [
            icon('compass', 14),
            '查看我的全部组件',
          ]),
        ])
      return h('div', { class: 'xtab-library-page' }, [
        h('section', { class: 'xtab-owned-section' }, [
          h(
            'div',
            { class: 'xtab-plugin-grid' },
            items.map((item) => card(item, true, true)),
          ),
        ]),
      ])
    }

    /** 我的组件条目转换成详情可用的记录；社区组件补上已拉取的源码。 */
    function libraryItem(entry) {
      const known = [...OFFICIAL_ITEMS, ...storeItems.value].find((item) => item.id === entry.key)
      if (known) return { ...known, source: known.source || entry.source, desktop: entry.desktop }
      return {
        id: entry.key,
        name: entry.name,
        description: entry.description,
        category: '',
        author: '',
        version: entry.version,
        size: entry.size,
        installs: 0,
        rating: 0,
        published: !entry.custom,
        updatedAt: '',
        builtin: entry.builtin ? entry.key : '',
        official: entry.official || '',
        source: entry.source || '',
        desktop: entry.desktop,
        custom: entry.custom,
        local: entry.custom || entry.shared,
        shared: entry.shared,
        scriptUid: entry.desktop?.config?.scriptUid,
        openSource: entry.openSource !== false,
        hasPackage: entry.hasPackage === true,
        packageSize: entry.packageSize || 0,
      }
    }

    /** 作者草稿直接进入编辑器；只有真实桌面脚本才走实例写回，避免修改虚拟对象。 */
    async function openOwnedEditor(item) {
      // 本机草稿只存在于浏览器，打开时按 scriptUid 复用同一份资源。
      if (item.draft) {
        const draftKeyForItem = localDraftKey(item.id, item.pluginId)
        await openCreate({
          submitted: item.submitted === true,
          name: item.name,
          description: item.description,
          introduction: item.introduction,
          hasPackage: item.hasPackage,
          packageSha256: item.packageSha256,
          category: item.category,
          size: item.size,
          openSource: item.openSource !== false,
          config: {
            scriptUid: draftKeyForItem,
            pluginId: item.pluginId || undefined,
            pluginVersion: item.version,
            pluginOpenSource: item.openSource !== false,
            saveAsDraft: true,
          },
        })
        // 云端关联不改变失败上传前的本机资源归属，成功上传后才迁移；本机草稿（local-*）沿用原 scriptUid。
        draftKey.value =
          item.pluginId && !String(item.pluginId).startsWith('local-') && item.id === item.pluginId
            ? localEditorKey(item.pluginId)
            : draftKeyForItem
        editorItem.value = null
        return
      }
      if (item.desktop) {
        await openCreate(item.desktop)
        if (item.introduction !== undefined) editorIntroduction.value = item.introduction
        return
      }
      await openCreate({
        name: item.name,
        description: item.description,
        introduction: item.introduction,
        category: item.category,
        size: item.size,
        openSource: item.openSource !== false,
        config: {
          pluginId: item.id,
          scriptUid: item.scriptUid,
          pluginVersion: item.version,
          pluginOpenSource: item.openSource !== false,
          pluginPackage: item.hasPackage === true,
        },
      })
      editorItem.value = null
      // 保留 openCreate 读取到的工作副本草稿状态，仅在尚未确定发布状态时用列表记录补齐。
      if (!publishedInfo.value) publishedInfo.value = { ...item }
    }

    /** 详情底栏的源码操作只面向开源组件，与作者身份及是否安装无关。 */
    function detailEditable(item) {
      return !!item && !item.builtin && !isWebAppItem(item) && item.openSource !== false && item.desktop?.config?.pluginOpenSource !== false
    }

    /** 点击前再次检查开源状态，列表没有源码时先读取详情。 */
    async function editableDetail(item) {
      if (!detailEditable(item)) throw Error('闭源组件不能编辑或复制')
      const target = item.source ? item : { ...item, ...(await service('detail', { id: item.id })).plugin }
      if (!detailEditable(target)) throw Error('作者已关闭源码，不能编辑或复制')
      if (!target.source) throw Error('组件源码尚未加载，请稍后重试')
      return target
    }

    /** 复制完整资源到新键；不继承云端 ID、桌面实例或私有运行数据。 */
    async function copyDetail() {
      if (busy.value || !detailEditable(current.value)) return
      const item = current.value
      const id = newScriptUid()
      let saved = false
      busy.value = true
      error.value = ''
      try {
        const target = await editableDetail(item)
        const owner = introductionKey(target)
        const cloudId =
          target.pluginId || target.desktop?.config?.pluginId || (!target.draft && !target.local && !target.custom ? target.id : '')
        // 云端组件优先保留原包全部 assets；作者读当前包，其他用户只读公开包。
        const original =
          target.hasPackage && cloudId
            ? {
                sha256: target.packageSha256,
                download: async () => {
                  // 已发布详情必须读取公开包，不能混入作者尚未审核的新资源。
                  if (target.draft || (target.owned && publication(target).status !== 1)) return fetchAuthorIntroductionPackage(cloudId)
                  await hostService('pluginPackage', { action: 'runtime', id: cloudId, version: target.version, openSource: true })
                  const record = await readPluginPackageRecord(cloudId)
                  if (!record?.blob) throw Error('组件资源包尚未下载，无法完整复制')
                  return record.blob.arrayBuffer()
                },
              }
            : undefined
        const files = await collectIntroductionFiles(owner, target.introduction, original)
        const introduction = target.introduction === undefined ? undefined : await persistIntroductionAssets(id, target.introduction)
        for (const [path, bytes] of await readScriptResourceFiles(id)) files.set(path, bytes)
        // 名称上限 60 字符，为固定后缀预留长度，副本才能继续提交。
        const name = scriptCopyName(target.name)
        const copiedSource = updateScriptHeader(target.source, { name })
        const hasPackage = files.size > 0
        if (hasPackage) {
          const buffer = buildPluginPackageZip([
            { path: 'main.js', content: copiedSource },
            ...introductionPackageEntries(introduction),
            ...[...files].map(([path, content]) => ({ path, content })),
          ])
          await savePluginPackage(id, buffer, {
            version: target.version || '1.0.0',
            entry: 'main.js',
            openSource: true,
            digest: await sha256Hex(buffer),
          })
        }
        const record = await saveScriptDraft({
          id,
          name,
          description: target.description || '',
          introduction,
          category: target.category || '工具',
          size: target.size || '1x1',
          sizes: target.sizes || scriptSizes(scriptHeaderFields(target.source)?.sizes || ''),
          source: copiedSource,
          version: target.version || '1.0.0',
          openSource: true,
          pluginId: '',
          hasPackage,
        })
        saved = true
        drafts.value = [record, ...drafts.value.filter((draft) => draft.id !== id)]
        emit('local-change')
        if (!disposed && current.value === item && detailOpen.value)
          await openOwnedEditor({ ...record, draft: true, owned: true, local: true })
        toast('已创建独立副本「' + name + '」')
      } catch (reason) {
        // 只回收本次新建且尚未保存的副本，原组件及其资源不做任何修改。
        if (!saved) {
          await deletePluginPackage(id).catch(() => undefined)
          await deleteScriptResources(id).catch(() => undefined)
        }
        error.value = reason?.message || '复制组件失败'
      } finally {
        busy.value = false
      }
    }

    /** 说明编辑只授权作者，开源代码可编辑并不代表可以修改原作者介绍。 */
    function introductionEditable(item) {
      if (!item || (publicationLocked(item) && !authorPublishedEditable(item)) || item.shared || item.desktop?.config?.scriptShared || item.builtin) return false
      return !!(item.owned || mine.value.some((plugin) => plugin.id === item.id) || (item.custom && !item.desktop?.config?.pluginId))
    }

    /** 作者缺图时读取当前私有包；访客只读取已审核公开运行包。 */
    function detailIntroductionImage(item, path) {
      const id = item.pluginId || item.desktop?.config?.pluginId || (!item.draft && !item.local && !item.custom ? item.id : '')
      return loadIntroductionImage(
        introductionKey(item),
        path,
        !id
          ? undefined
          : introductionEditable(item)
            ? () => fetchAuthorIntroductionPackage(id)
            : () => hostService('pluginPackage', { action: 'runtime', id, version: item.version, openSource: item.openSource !== false }),
        id ? { sha256: item.packageSha256, version: item.version } : undefined,
      )
    }

    /** 保存完整本机副本，说明和代码在下一次审核中使用同一草稿。 */
    async function saveDetailIntroduction(item, introduction) {
      if (!introductionEditable(item)) throw Error('只能编辑自己创建的组件说明')
      let target = item
      if (!target.source && !target.local && !target.draft) {
        const result = await service('detail', { id: target.id })
        target = { ...target, ...result.plugin }
      }
      if (!target.source) throw Error('组件源码尚未加载，请稍后重试')
      const key = introductionKey(target)
      const legacyId = target.pluginId || target.desktop?.config?.pluginId || target.id
      if (key !== legacyId) await migrateScriptResources(legacyId, key)
      introduction = await persistIntroductionAssets(key, introduction)
      // 说明编辑不能覆盖此前保存的较新源码、版本、分类和资源归属。
      const previous = await readLocalIntroductionDraft(key, legacyId)
      const record = await saveScriptDraft({
        name: target.name,
        description: target.description,
        category: target.category || '工具',
        size: target.size || '1x1',
        sizes: target.sizes || scriptSizes(scriptHeaderFields(target.source)?.sizes || ''),
        source: target.source,
        hasPackage: target.hasPackage === true,
        packageSha256: target.packageSha256 || '',
        version: target.version || '1.0.0',
        openSource: target.openSource !== false,
        pluginId: target.draft
          ? target.pluginId || ''
          : target.desktop
            ? target.desktop.config?.pluginId || ''
            : target.local || target.custom
              ? ''
              : target.id,
        ...previous,
        id: key,
        // 编辑已发布组件的说明后立即回到草稿状态，等待再次提交审核。
        submitted: false,
        introduction,
      })
      if (previous && previous.id !== key) await deleteScriptDraft(previous.id)
      drafts.value = [record, ...drafts.value.filter((draft) => draft.id !== key && draft.id !== previous?.id)]
      if (current.value?.id === item.id) {
        detailRequest++
        current.value = { ...target, ...record, draft: true, scriptUid: key, owned: true }
      }
      toast('说明已保存到本机，提交审核时一并上传')
    }

    /** 作者一行放入详情底栏，替换沙箱提示。 */
    function detailAuthor(item) {
      if (!item) return null
      return h('div', { class: 'xtab-detail-meta' }, [
        h('span', { class: 'author' }, [
          h('i', null, authorInitial(item.author)),
          h('b', null, item.author || (introductionEditable(item) ? '我' : '匿名作者')),
        ]),
        formatDate(item.updatedAt) ? h('span', { class: 'xtab-detail-updated' }, '修改时间 ' + formatDate(item.updatedAt)) : null,
        item.installs ? h('span', null, formatInstalls(item.installs) + ' 安装') : null,
      ])
    }

    /** 版本记录：优先使用服务端返回的历史记录，旧接口或本机草稿用当前记录合成一行。 */
    function versionRows(item) {
      if (Array.isArray(item?.versions) && item.versions.length) return item.versions
      if (!item?.version) return []
      const status = publication(item).status
      return [
        {
          version: item.version,
          modifiedAt: item.updatedAt || '',
          published: status === 1,
          publishedAt: status === 1 ? item.updatedAt || '' : '',
          reviewStatus: status === 1 ? 1 : status === 3 ? 2 : 0,
          reviewTime: status === 1 || status === 3 ? item.updatedAt || '' : '',
          reviewReason: status === 3 ? item.reviewReason || '' : '',
        },
      ]
    }
    /** 审核列文案：通过/驳回带时间，驳回补充原因，待审核不伪造时间。 */
    function versionReviewText(row) {
      if (row.reviewStatus === 1) return '审核通过' + (formatDate(row.reviewTime) ? ' ' + formatDate(row.reviewTime) : '')
      if (row.reviewStatus === 2)
        return '审核驳回' + (formatDate(row.reviewTime) ? ' ' + formatDate(row.reviewTime) : '') + (row.reviewReason ? '：' + row.reviewReason : '')
      return '待审核'
    }
    /** 发布列文案：记录实际发布时间，未发布或已下架明确显示未发布。 */
    function versionPublishText(row) {
      if (!row.published) return '未发布'
      return '已发布' + (formatDate(row.publishedAt) ? ' ' + formatDate(row.publishedAt) : '')
    }
    /** 详情底部版本记录：版本、修改时间、发布、审核四列。 */
    function detailVersions(item) {
      const rows = versionRows(item)
      return h('div', { class: 'xtab-detail-versions' }, [
        h('h3', null, '版本记录'),
        rows.length
          ? h('div', { class: 'xtab-version-table-wrap' }, [
              h('table', { class: 'xtab-version-table' }, [
                h('thead', null, h('tr', null, ['版本', '修改时间', '发布', '审核'].map((label) => h('th', { scope: 'col' }, label)))),
                h(
                  'tbody',
                  null,
                  rows.map((row) =>
                    h('tr', null, [
                      h('td', null, 'v' + row.version),
                      h('td', null, formatDate(row.modifiedAt) || '—'),
                      h('td', null, versionPublishText(row)),
                      h('td', null, versionReviewText(row)),
                    ]),
                  ),
                ),
              ]),
            ])
          : h('p', { class: 'xtab-version-empty' }, '暂无版本记录'),
      ])
    }

    /** 详情页可分享标识：已审核通过（含待上架仅分享）的组件显示顶栏分享入口；桌面组件沿用实例发布判定。 */
    function detailSharePluginId(item) {
      if (!item) return ''
      if (item.desktop) return entrySharePluginId(item.desktop.config)
      if (item.local || item.draft || item.custom || item.scriptUid) return ''
      const status = publication(item).status
      return [1, 4, 5].includes(status) || item.shareable === true ? shareablePluginId(item.id) : ''
    }

    /** 详情页顶栏分享：把公开标识交给宿主统一生成固定官网链接并打开分享弹窗。 */
    function shareDetail(item) {
      const pluginId = detailSharePluginId(item)
      if (!pluginId) return
      emit('share', { pluginId, name: componentDisplayName(item), version: item.version || '' })
    }

    /** 详情提交包含当前尚未手动保存的图文文稿。 */
    async function submitDetail() {
      const item = current.value
      if (busy.value || !ownedComponent(item) || publicationLocked(item) || !(await confirmPublication())) return
      if (current.value !== item || !(await introductionEditor.value?.savePending())) return
      await submitAudit(current.value, true, true)
    }

    /** 属性页提交：已发布但有未提交改动时直接提交本机工作副本，其余复用详情提交流程。 */
    async function submitProperty(item) {
      if (busy.value || !ownedComponent(item) || publication(item).status === 2 || propertyPublishedUnmodified(item)) return
      if (!(await confirmPublication(AUDIT_SUBMIT_LABEL))) return
      // 确认期间详情可能已完成异步加载，按同一标识取最新当前项继续提交。
      if (!current.value || current.value.id !== item.id) return
      if (!(await introductionEditor.value?.savePending())) return
      const target = current.value
      if (publication(target).status === 1) {
        const draft = localWorkingDraft(target)
        if (!draft) return
        await submitAudit({ ...draft, draft: true, owned: true, local: true }, true, true)
        return
      }
      await submitAudit(target, true, true)
    }

    /** 属性页主按钮：草稿/驳回/已发布有改动时提交审核发布，待审核时取消审核发布，已下架时申请上架。 */
    function propertyPrimaryButton(item) {
      const status = publication(item).status
      if ([2, 4].includes(status))
        return h(
          'button',
          {
            class: 'xtab-store-primary xtab-detail-install',
            type: 'button',
            disabled: busy.value || !canCancelAudit(item),
            onClick: (event) => {
              event?.stopPropagation()
              void cancelOwnAudit(item)
            },
          },
          AUDIT_CANCEL_LABEL,
        )
      if (status === 5)
        return h(
          'button',
          {
            class: 'xtab-store-primary xtab-detail-install',
            type: 'button',
            disabled: busy.value || !ownedComponent(item),
            onClick: (event) => {
              event?.stopPropagation()
              void applyPublish(item)
            },
          },
          '上架',
        )
      // 已发布且没有未提交改动时保持置灰，避免重复提交相同内容。
      const unchanged = propertyPublishedUnmodified(item)
      return h(
        'button',
        {
          class: 'xtab-store-primary xtab-detail-install',
          type: 'button',
          disabled: busy.value || unchanged,
          onClick: () => void submitProperty(item),
        },
        AUDIT_SUBMIT_LABEL,
      )
    }

    /** 详情底栏主按钮：同一位置按状态切换「提交审核 / 取消审核 / 申请下架 / 申请上架」。 */
    function detailPrimaryButton(item) {
      const status = publication(item).status
      const cls = 'xtab-store-primary xtab-detail-install'
      if ([2, 4].includes(status))
        return h(
          'button',
          {
            class: cls,
            type: 'button',
            disabled: busy.value || !canCancelAudit(item),
            onClick: (event) => {
              event?.stopPropagation()
              void cancelOwnAudit(item)
            },
          },
          '取消审核',
        )
      if (status === 1)
        return h(
          'button',
          {
            class: cls,
            type: 'button',
            disabled: busy.value || !ownedComponent(item),
            onClick: (event) => {
              event?.stopPropagation()
              void applyUnpublish(item)
            },
          },
          '申请下架',
        )
      if (status === 5)
        return h(
          'button',
          {
            class: cls,
            type: 'button',
            disabled: busy.value || !ownedComponent(item),
            onClick: (event) => {
              event?.stopPropagation()
              void applyPublish(item)
            },
          },
          '上架',
        )
      return h(
        'button',
        {
          class: cls,
          type: 'button',
          disabled: busy.value || publicationLocked(item),
          onClick: () => void submitDetail(),
        },
        '提交审核',
      )
    }

    function detailPage() {
      const item = current.value
      if (!item) return null
      const code = detailCode.value,
        open = item.openSource !== false,
        official = !!item.official,
        builtin = isOfficialBuiltin(item)
      const canDownload = open && !item.local && (official || (!item.builtin && (item.published === true || item.shareable === true)))
      const size = sizeOf(item),
        supportSizes = (Array.isArray(item.sizes) ? item.sizes : []).filter((value) => value !== item.size)
      return h('div', { class: 'xtab-detail-page' }, [
        h('div', { class: 'xtab-detail-hero' }, [
          h('div', null, [
            h('h2', null, [
              componentDisplayName(item),
              // 内置组件不显示「草稿」等审核状态标记。
              builtin ? null : h('span', { class: ['xtab-publication', 'is-' + publication(item).kind] }, publication(item).label),
              backgroundBadge(item),
              officialBadge(item),
              webBadge(item),
            ]),
            webBlocked(item)
              ? h('p', { class: 'xtab-web-note' }, '该组件需要安装 xTab 扩展后才能使用，网页版暂不支持网页操作能力。')
              : extensionOnly(item)
                ? h('p', { class: 'xtab-page-note' }, '该组件会在匹配的网页上运行，安装后可通过扩展图标展开面板查看与停用。')
                : null,
            item.owned && publication(item).status === 3 && item.reviewReason
              ? h('p', { class: 'xtab-review-reason' }, '驳回原因：' + item.reviewReason)
              : null,
            publication(item).status === 5
              ? h('p', { class: 'xtab-page-note' }, '审核已通过，尚未在组件商城展示；可通过分享链接给他人使用，点击「上架」后在商城公开。')
              : null,
            h('div', { class: 'xtab-detail-spec' }, [
              // 内置组件随宿主交付，不展示版本号与版本记录。
              builtin ? null : h('span', null, ['版本 ', h('b', null, item.version)]),
              h('span', null, ['推荐尺寸 ', h('b', null, sizeLabel(item.size))]),
              supportSizes.length ? h('span', null, ['支持尺寸 ', h('b', null, supportSizes.map(sizeLabel).join('、'))]) : null,
              h('span', null, ['分类 ', h('b', null, item.category || '—')]),
              h('span', null, ['开源状态 ', h('b', null, open ? '开源' : '闭源')]),
              h('span', null, ['兼容 ', h('b', null, 'xTab 1.1.18+')]),
            ]),
            h(PluginIntroduction, {
              ref: introductionEditor,
              key: item.id,
              value: item.introduction,
              fallback: item.description,
              editable: introductionEditable(item),
              imageSource: (path) => detailIntroductionImage(item, path),
              save: (value) => saveDetailIntroduction(item, value),
            }),
          ]),
        ]),
        h('div', { class: 'xtab-detail-viewer' }, [
          h('div', { class: 'xtab-viewer-bar' }, [
            h('span', null, '预览'),
            sizeSwitch(item),
            h(
              'span',
              { class: 'xtab-size-tag' },
              size === item.size ? '推荐 ' + sizeLabel(size) : supportSizes.includes(size) ? '支持 ' + sizeLabel(size) : sizeLabel(size),
            ),
          ]),
          h('div', { class: 'xtab-detail-stage' }, [
            h('div', { ref: detailPreviewBox, class: 'xtab-tile has-shadow', style: fitTileStyle(size, 1.25) }, [
              tileContent(item, size, detailPreviewHost),
            ]),
          ]),
          open
            ? h('div', { class: 'xtab-detail-code' }, [
                h('div', { class: 'xtab-detail-code-bar' }, [
                  h('span', null, '代码'),
                  h('span', { class: 'xtab-file-tab' }, [icon('file', 13), item.packageEntry || 'main.js']),
                  canDownload
                    ? h('button', { class: 'xtab-code-copy', type: 'button', onClick: () => void downloadPackage(item) }, [
                        icon('down', 13),
                        '下载 zip',
                      ])
                    : null,
                ]),
                h('div', { class: 'xtab-detail-code-body' }, [
                  h(
                    'pre',
                    { class: 'xtab-code-gutter' },
                    code
                      .split('\n')
                      .map((_, index) => index + 1)
                      .join('\n'),
                  ),
                  h('pre', { class: 'xtab-code-text' }, code),
                ]),
              ])
            : h('div', { class: 'xtab-detail-code is-closed' }, [
                h('div', { class: 'xtab-detail-code-bar' }, [
                  h('span', null, '代码'),
                  h('span', { class: 'xtab-file-tab' }, [icon('shield', 13), '闭源组件']),
                ]),
                h('div', { class: 'xtab-closed-note' }, [
                  h('strong', null, '作者未开放源码'),
                  h('p', null, '该组件可以正常使用和分享，但不提供源码查看与 zip 下载。'),
                ]),
              ]),
        ]),
        builtin ? null : detailVersions(item),
      ])
    }

    function formField(label, node) {
      return h('label', { class: 'xtab-field' }, [h('span', null, label), node])
    }

    /** 开源开关与上方字段左对齐；勾选紧跟标签，状态说明用灰色小字。 */
    function openSourceField(state, onChange) {
      const open = state.openSource !== false
      return h(
        'label',
        { class: 'xtab-open-source', title: open ? '允许使用、分享、查看源码和下载 zip' : '允许使用和分享，不提供源码查看与 zip 下载' },
        [
          h('span', { class: 'xtab-open-source-label' }, '开源'),
          h('input', { type: 'checkbox', checked: open, 'aria-label': '开源', onChange: (event) => onChange(event.target.checked) }),
          h('span', { class: 'xtab-open-source-note' }, open ? '其他人可以查看源码、下载 zip' : '其他人只能使用，不能查看源码'),
        ],
      )
    }

    /** 卡片尺寸用宽、高两个输入框，中间以 × 连接；输入时同步桌面协议尺寸。 */
    function sizeInputs(state, label = '卡片尺寸') {
      // 即使清空或输入越界，也同步原始宽高到头部；失焦后统一规范为 1-9。
      const sync = () => {
        readSizeInput(state)
        if (state === form.value) writeEditorHeader({ size: state.sizeH + 'x' + state.sizeW })
      }
      const part = (key, name, placeholder) =>
        h('input', {
          type: 'text',
          inputmode: 'numeric',
          maxlength: 2,
          value: state[key],
          'aria-label': name,
          placeholder,
          onInput: (event) => {
            state[key] = String(event.target.value || '')
              .replace(/\D/g, '')
              .slice(0, 2)
            sync()
          },
          onBlur: () => {
            const value = Math.max(1, Math.min(9, Number(state[key]) || 1))
            state[key] = String(value)
            sync()
          },
        })
      return h('div', { class: 'xtab-size-pair' }, [
        part('sizeW', label + '宽', '宽'),
        h('span', { class: 'xtab-size-x', 'aria-hidden': 'true' }, '×'),
        part('sizeH', label + '高', '高'),
      ])
    }

    /** 审核中只读提示：与居中送审 loading 共用同一居中位置，显示在其正下方。 */
    function lockedNotice() {
      const offline = publication(publishedInfo.value).status === 4
      return h(
        'p',
        { class: 'xtab-review-reason xtab-submit-reason' },
        offline ? '下架审核中的版本不能继续编辑，请先取消下架审核后再修改。' : '审核中的版本不能继续编辑，请先取消审核后再修改。',
      )
    }

    function createPage() {
      const locked = editorLocked()
      const lines = source.value.split('\n')
      const rec = form.value.size
      const declared = scriptSizes(scriptHeaderFields(source.value)?.sizes || '')
      const options = [...PREVIEW_VALUES]
      if (!options.includes(rec)) options.push(rec)
      for (const value of declared) if (!options.includes(value)) options.push(value)
      return h('div', { class: 'xtab-create-page' }, [
        publishedInfo.value && publication(publishedInfo.value).status === 3 && publishedInfo.value.reviewReason
          ? h('p', { class: 'xtab-review-reason' }, '驳回原因：' + publishedInfo.value.reviewReason)
          : null,
        formErrorNode(),
        h('div', { class: 'xtab-create-grid' }, [
          h('div', { class: 'xtab-create-left' }, [
            h('fieldset', { class: 'xtab-form-pane', disabled: locked || busy.value, style: { border: 'none', margin: 0, minWidth: 0 } }, [
              // 发布状态占用原「5 项」的位置，创建页不再单独占一行步骤条。
              h('div', { class: 'xtab-pane-head' }, [
                h('h3', null, '基本信息'),
                h('span', { class: ['xtab-create-state', publishedInfo.value?.published ? 'is-published' : ''] }, [
                  h('i'),
                  publication(publishedInfo.value).label + (publishedInfo.value?.version ? ' v' + publishedInfo.value.version : ''),
                ]),
              ]),
              formField(
                '组件名称',
                h('input', {
                  value: form.value.name,
                  onInput: (event) => updateFormField('name', event.target.value),
                  placeholder: '例如：喝水提醒',
                }),
              ),
              formField(
                '一句话简介',
                h('input', {
                  value: form.value.description,
                  onInput: (event) => updateFormField('description', event.target.value),
                  placeholder: '说明它能做什么',
                }),
              ),
              formField(
                '分类',
                h('select', { value: form.value.category, onChange: (event) => updateFormField('category', event.target.value) }, [
                  ...(!CATEGORIES.includes(form.value.category)
                    ? [h('option', { value: form.value.category }, form.value.category || '请选择分类')]
                    : []),
                  ...CATEGORIES.map((value) => h('option', { value }, value)),
                ]),
              ),
              formField('卡片尺寸', sizeInputs(form.value)),
              openSourceField(form.value, toggleOpenSource),
            ]),
            h('aside', { class: 'xtab-preview-pane' }, [
              h('div', { class: 'xtab-pane-head' }, [
                h('h3', null, ['实时预览 ', h('em', { class: 'xtab-rec-hint' }, '推荐 ' + sizeLabel(rec))]),
                h(
                  'div',
                  { class: 'xtab-size-switch is-create' },
                  options.map((value) =>
                    h(
                      'button',
                      {
                        type: 'button',
                        class: { 'is-active': previewSize.value === value },
                        'data-rec': value === rec ? 'true' : undefined,
                        'data-support': value !== rec && declared.includes(value) ? 'true' : undefined,
                        title: value === rec ? '推荐尺寸' : declared.includes(value) ? '声明支持' : undefined,
                        onClick: () => {
                          previewSize.value = value
                        },
                      },
                      sizeLabel(value),
                    ),
                  ),
                ),
              ]),
              h('div', { class: 'xtab-preview-stage' }, [
                previewError.value
                  ? h('div', { class: 'xtab-preview-message is-error' }, [
                      h('strong', null, '预览暂不可用'),
                      h('span', null, previewError.value),
                    ])
                  : null,
                preview.value
                  ? h(
                      'div',
                      {
                        ref: previewBox,
                        class: 'xtab-create-frame',
                        style: previewLayout.value.width
                          ? previewLayout.value
                          : {
                              width: parseSize(previewSize.value).w * UNIT * 1.7 + 'px',
                              height: parseSize(previewSize.value).h * UNIT * 1.7 + 'px',
                              maxWidth: '100%',
                            },
                      },
                      [
                        h(ScriptWidget, {
                          ref: previewHost,
                          key: 'draft-preview',
                          data: { ...preview.value, size: previewSize.value || form.value.size },
                          source: preview.value.source || source.value,
                          preview: true,
                          debug: !!debugSession,
                          onDebug: debugReceiver(preview.value.id),
                        }),
                      ],
                    )
                  : !previewError.value
                    ? h('div', { class: 'xtab-preview-message' }, [icon('play', 22), h('span', null, '正在运行预览…')])
                    : null,
              ]),
            ]),
          ]),
          h('section', { class: 'xtab-code-pane' }, [
            h('div', { class: 'xtab-pane-head dark' }, [
              h('div', { class: 'xtab-file-tab' }, [icon('file', 13), 'main.js']),
              h('div', { class: 'xtab-code-actions' }, [
                h(
                  'button',
                  {
                    type: 'button',
                    title: '管理脚本资源文件（仅存本机，提交审核时打包）',
                    onClick: openResourceDialog,
                  },
                  '资源文件' + (scriptResources.value.length ? ' (' + scriptResources.value.length + ')' : ''),
                ),
                h('div', { class: 'xtab-script-help' }, [
                  h(
                    'button',
                    {
                      type: 'button',
                      title: '查看自定义组件帮助',
                      'aria-expanded': spec.value.open,
                      'aria-controls': 'xtab-script-help-content',
                      onMouseenter: showSpec,
                      onMouseleave: hideSpec,
                      onFocus: showSpec,
                      onBlur: hideSpec,
                      onClick: focusSpec,
                      onKeydown: helpKeyboard,
                    },
                    '帮助',
                  ),
                  debugIndicator(),
                ]),
              ]),
            ]),
            h('div', { class: 'xtab-code-editor', title: '拖动右下角调整代码输入区高度' }, [
              h('div', { class: 'xtab-code-gutter', 'aria-hidden': 'true' }, [
                h('pre', null, lines.map((_, index) => index + 1).join('\n')),
              ]),
              h('div', { class: 'xtab-code-colors', 'aria-hidden': 'true' }, [
                h('pre', { class: 'xtab-code-highlight' }, [
                  ...highlighted.value.map((token) => h('span', { class: 'xtab-js-' + token.kind }, token.text)),
                  '\n',
                ]),
              ]),
              h('textarea', {
                ref: bindCodeInput,
                id: 'xtab-script-code',
                'aria-label': '组件脚本代码',
                readOnly: locked || busy.value,
                spellcheck: false,
                autocapitalize: 'off',
                autocomplete: 'off',
                wrap: 'off',
                value: source.value,
                onInput: (event) => {
                  if (!editorLocked() && !busy.value) source.value = event.target.value
                },
                onKeydown: (event) => {
                  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                    event.preventDefault()
                    void runPreview()
                  }
                },
              }),
            ]),
            resourceDialog(),
          ]),
        ]),
      ])
    }

    function uploadPage() {
      const state = upload.value
      const webApp = state?.webApp === true
      return h(
        'fieldset',
        { class: 'xtab-upload-page', disabled: editorLocked() || busy.value, style: { border: 'none', margin: 0, minWidth: 0 } },
        [
          h('div', { class: 'xtab-upload-top' }, [
            h('span', { class: 'xtab-top-hint' }, [icon('shield', 14), webApp ? '静态制品在本机沙箱离线运行，无需本地服务' : '代码在沙箱运行，审核通过后公开上架']),
            h('span', { class: ['xtab-create-state', uploadPlugin.value?.published ? 'is-published' : ''] }, [
              h('i'),
              publication(uploadPlugin.value).label + (uploadPlugin.value?.version ? ' v' + uploadPlugin.value.version : ''),
            ]),
          ]),
          formErrorNode(),
          h('label', { class: 'xtab-dropzone' }, [
            h('span', { class: 'xtab-dz-icon' }, [icon('upload', 26)]),
            h('h3', null, '拖入组件包，或点击选择文件'),
            h('p', null, '支持 .zip 文件或解压后的目录（不超过 20 MB）；支持脚本组件包（main.js）或 Vite 等构建产物（index.html）'),
            h('span', { class: 'xtab-store-soft' }, '选择 zip 文件'),
            // 分行说明两类组件包的入口约定，静态产物无需改造成脚本组件。
            h('small', null, [
              '脚本组件：包根目录 main.js（含 UserScript 头部）+ assets/ 资源。',
              h('br'),
              '静态 Web 应用：Vite 等构建产物根目录或单层 dist 目录内含 index.html + assets/ 资源，无需本地服务。',
              h('br'),
              '详情说明可使用 readme.html 或 introduction.json，放在产物根目录。',
            ]),
            h('input', { type: 'file', accept: '.zip,application/zip', onChange: choosePackage, 'aria-label': '选择组件包' }),
          ]),
          h(
            'button',
            {
              class: 'xtab-store-ghost',
              type: 'button',
              style: { alignSelf: 'center', height: '30px', padding: '0 14px', font: 'inherit', fontSize: '12px', cursor: 'pointer' },
              disabled: editorLocked(),
              onClick: () => directoryInput?.click(),
            },
            '选择解压后的目录（含 index.html）',
          ),
          h('input', {
            type: 'file',
            multiple: true,
            webkitdirectory: '',
            directory: '',
            style: { display: 'none' },
            ref: (node) => {
              directoryInput = node
            },
            onChange: chooseDirectory,
            'aria-label': '选择解压后的目录',
          }),
          state
            ? h('div', { class: 'xtab-file-card' }, [
                h('span', { class: 'xtab-file-icon' }, [icon('file', 20)]),
                h('div', { class: 'xtab-file-info' }, [
                  h('b', null, state.originName ? String(state.originName).replace(/\/$/, '') + '（解压后的目录）' : state.file.name),
                  h(
                    'span',
                    null,
                    (state.file.size / 1024 / 1024).toFixed(1) +
                      ' MB · ' +
                      (webApp ? '静态 Web 应用 · ' : '') +
                      state.files +
                      ' 个文件' +
                      (state.assets?.length ? ' · ' + state.assets.length + ' 个资源' : '') +
                      ' · 校验通过',
                  ),
                ]),
                h('span', { class: 'xtab-file-ok' }, [icon('check', 13), '校验通过']),
                h(
                  'button',
                  {
                    class: 'xtab-icon-btn',
                    type: 'button',
                    title: '移除',
                    'aria-label': '移除组件包',
                    onClick: () => {
                      upload.value = null
                      uploadPlugin.value = null
                    },
                  },
                  [icon('close', 14)],
                ),
              ])
            : null,
          state
            ? h('div', { class: 'xtab-check-card' }, webApp
                ? [
                    checkRow('静态 Web 应用已识别', '将离线保存在组件包中并由本机沙箱运行'),
                    checkRow('入口文件存在', 'index.html'),
                    checkRow(
                      '资源路径安全',
                      state.files + ' 个文件' + (state.assets?.length ? '，' + state.assets.length + ' 个资源' : '') + '，无路径穿越',
                    ),
                    h('div', { class: 'xtab-check-row warn' }, [
                      h('span', { class: 'ck' }, [icon('eye', 13)]),
                      h('b', null, '本地保存待确认'),
                      h('em', null, '保存后添加桌面图标即可离线打开；提交审核通过后才会公开上架'),
                    ]),
                  ]
                : [
                    checkRow('manifest.json 可解析', '名称、版本、入口均完整'),
                    checkRow('入口文件存在', state.entry),
                    checkRow(
                      '资源路径安全',
                      state.files + ' 个文件' + (state.assets?.length ? '，' + state.assets.length + ' 个资源可离线使用' : '') + '，无路径穿越',
                    ),
                    h('div', { class: 'xtab-check-row warn' }, [
                      h('span', { class: 'ck' }, [icon('eye', 13)]),
                      h('b', null, '本地保存待确认'),
                      h('em', null, '保存为草稿，提交审核通过后才会公开上架'),
                    ]),
                  ])
            : null,
          state
            ? h('div', { class: 'xtab-upload-form' }, [
                h('div', { class: 'xtab-form-line' }, [
                  formField('组件名称', h('input', { value: state.name, onInput: (event) => (state.name = event.target.value) })),
                  formField(
                    '一句话简介',
                    h('input', { value: state.description, onInput: (event) => (state.description = event.target.value) }),
                  ),
                ]),
                h('div', { class: 'xtab-form-line' }, [
                  formField(
                    '分类',
                    h(
                      'select',
                      { value: state.category, onChange: (event) => (state.category = event.target.value) },
                      CATEGORIES.map((value) => h('option', { value }, value)),
                    ),
                  ),
                  webApp
                    ? formField(
                        '原站点地址（可选）',
                        h('input', {
                          value: state.baseUrl || '',
                          placeholder: 'https://example.com/，用于相对接口路径',
                          onInput: (event) => (state.baseUrl = event.target.value),
                        }),
                      )
                    : formField('推荐尺寸', sizeInputs(state, '推荐尺寸')),
                ]),
                openSourceField(state, toggleOpenSource),
              ])
            : null,
          mine.value.length
            ? h('div', { class: 'xtab-upload-recent' }, [
                h('span', { class: 'recent-label' }, '最近上传'),
                ...mine.value
                  .slice(0, 3)
                  .map((item) =>
                    h('span', { class: 'recent-item', key: item.id }, [
                      item.name,
                      h('em', { class: ['chip', item.published ? 'ok' : 'wait'] }, publication(item).label),
                    ]),
                  ),
              ])
            : null,
        ],
      )
    }

    function checkRow(title, detail) {
      return h('div', { class: 'xtab-check-row' }, [
        h('span', { class: 'ck' }, [icon('check', 13)]),
        h('b', null, title),
        h('em', null, detail),
      ])
    }

    /** 排序使用自定义下拉，避免原生 select 的系统菜单样式。 */
    function sortSelect() {
      const current = SORT_OPTIONS.find(([value]) => value === sort.value) || SORT_OPTIONS[0]
      const optionNodes = () => [...(dialog.value?.querySelectorAll('.xtab-sort-option') || [])]
      const focusOption = (index) => {
        const nodes = optionNodes()
        if (!nodes.length) return
        nodes[(index + nodes.length) % nodes.length].focus()
      }
      const openMenu = () => {
        sortMenuOpen.value = true
        const index = Math.max(
          0,
          SORT_OPTIONS.findIndex(([value]) => value === sort.value),
        )
        nextTick(() => focusOption(index))
      }
      const choose = (value) => {
        sortMenuOpen.value = false
        sortButton.value?.focus()
        if (sort.value === value) return
        sort.value = value
        void loadCommunity()
      }
      // 菜单内键盘导航与原生 select 保持一致：上下移动、Home/End 跳转、Esc 收起。
      const move = (event) => {
        const nodes = optionNodes(),
          index = nodes.indexOf(document.activeElement)
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          focusOption(index + (event.key === 'ArrowDown' ? 1 : -1))
        } else if (event.key === 'Home' || event.key === 'End') {
          event.preventDefault()
          focusOption(event.key === 'Home' ? 0 : nodes.length - 1)
        } else if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          sortMenuOpen.value = false
          sortButton.value?.focus()
        }
      }
      return h(
        'div',
        {
          class: ['xtab-sort', sortMenuOpen.value ? 'is-open' : ''],
          onFocusout: (event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) sortMenuOpen.value = false
          },
        },
        [
          h(
            'button',
            {
              type: 'button',
              ref: sortButton,
              class: 'xtab-sort-trigger',
              'aria-label': '排序：' + current[1],
              'aria-haspopup': 'listbox',
              'aria-expanded': sortMenuOpen.value ? 'true' : 'false',
              onClick: () => {
                sortMenuOpen.value = !sortMenuOpen.value
              },
              onKeydown: (event) => {
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  event.preventDefault()
                  openMenu()
                } else if (event.key === 'Escape' && sortMenuOpen.value) {
                  event.preventDefault()
                  event.stopPropagation()
                  sortMenuOpen.value = false
                }
              },
            },
            [icon('chart', 14), current[1], icon('down', 12)],
          ),
          sortMenuOpen.value
            ? h(
                'div',
                { class: 'xtab-sort-menu', role: 'listbox', 'aria-label': '排序', onKeydown: move },
                SORT_OPTIONS.map(([value, label]) =>
                  h(
                    'button',
                    {
                      type: 'button',
                      role: 'option',
                      class: ['xtab-sort-option', value === sort.value ? 'is-active' : ''],
                      'aria-selected': value === sort.value ? 'true' : 'false',
                      tabindex: value === sort.value ? '0' : '-1',
                      onClick: () => choose(value),
                    },
                    [h('span', null, label), value === sort.value ? icon('check', 12) : null],
                  ),
                ),
              )
            : null,
        ],
      )
    }

    /** 顶部筛选固定放一条，来源与分类互斥，右侧是「我的组件」和排序。 */
    function filters() {
      const chip = (label, active, count, onClick) =>
        h(
          'button',
          { type: 'button', class: ['xtab-fchip', active ? 'is-active' : ''], 'aria-pressed': active ? 'true' : 'false', onClick },
          [label, count === undefined ? null : h('em', null, count)],
        )
      return h('div', { class: 'xtab-store-filters' }, [
        h('div', { class: 'xtab-fchips', role: 'tablist', 'aria-label': '组件筛选' }, [
          chip('全部组件', sourceFilter.value === 'all' && category.value === '全部', storeCount.value, () => {
            sourceFilter.value = 'all'
            category.value = '全部'
          }),
          chip('已安装', sourceFilter.value === 'installed', installedCount.value, () => {
            sourceFilter.value = 'installed'
            category.value = '全部'
          }),
          chip('社区精选', sourceFilter.value === 'community' && category.value === '全部', communityCount.value, () => {
            sourceFilter.value = 'community'
            category.value = '全部'
          }),
          ...CATEGORIES.map((value) =>
            chip(value, sourceFilter.value === 'all' && category.value === value, undefined, () => {
              sourceFilter.value = 'all'
              category.value = value
            }),
          ),
        ]),
        h('div', { class: 'xtab-filter-right' }, [
          h('button', { class: 'xtab-fchip action', type: 'button', onClick: openLibrary }, [
            icon('box', 14),
            '我的组件',
            h('em', null, libraryCount.value),
          ]),
          sortSelect(),
        ]),
      ])
    }

    /** 每个独立弹窗拥有自己的底栏；商城底层在商城与「我的组件」之间共用底栏。 */
    function footer(kind) {
      let lead = null,
        actions = []
      if (kind === 'base') {
        const library = mode.value === 'library'
        lead = h('span', { class: 'xtab-store-note' }, [
          icon('shield', 14),
          library ? '组件数据保存在本机；要删除桌面图标，请在桌面右键选择「删除」。' : '组件代码在独立沙箱中运行，安装前会校验来源',
        ])
        actions = library
          ? [
              h('button', { class: 'xtab-store-ghost', type: 'button', onClick: openStore }, [icon('compass', 14), '返回商城']),
              h('button', { class: 'xtab-store-primary', type: 'button', onClick: () => openCreate() }, [icon('plus', 14), '创建组件']),
            ]
          : [
              h('button', { class: 'xtab-store-ghost', type: 'button', onClick: () => enterUpload() }, [icon('upload', 14), '上传组件包']),
              h('button', { class: 'xtab-store-primary', type: 'button', onClick: () => openCreate() }, [icon('plus', 14), '创建组件']),
            ]
      } else if (kind === 'detail') {
        const item = current.value,
          desktop = item?.desktop,
          installed = !!item && installedKeys.value.has(item.id)
        // 桌面右键「属性」沿用提交/取消审核发布，商城与我的组件详情按四态切换主按钮。
        const propertyView = detailFrom.value === 'desktop'
        const next = []
        // 编辑与删除从卡片移入详情底栏；闭源组件不提供编辑，删除复用归属校验与二次确认。
        if (item?.owned && detailEditable(item))
          next.push(
            h('button', { class: 'xtab-store-ghost', type: 'button', disabled: busy.value, onClick: () => void openOwnedEditor(item) }, [
              icon('edit', 14),
              '编辑',
            ]),
          )
        if (item?.owned)
          next.push(
            h(
              'button',
              {
                class: 'xtab-store-ghost is-danger',
                type: 'button',
                disabled: busy.value,
                onClick: () => requestDeleteOwned(item),
              },
              [icon('trash', 14), '删除'],
            ),
          )
        if (detailEditable(item))
          next.push(
            h('button', { class: 'xtab-store-ghost', type: 'button', disabled: busy.value, onClick: () => void copyDetail() }, [
              icon('copy', 14),
              '复制为副本',
            ]),
          )
        if (installed && desktop?.component === 'xtabScript')
          next.push(
            h('button', { class: 'xtab-store-ghost', type: 'button', onClick: () => openScriptPage(desktop) }, desktop?.config?.webApp ? '打开应用' : '打开页面'),
          )
        next.push(
          ownedComponent(item)
            ? propertyView
              ? propertyPrimaryButton(item)
              : detailPrimaryButton(item)
            : webBlocked(item)
              ? h(
                  'button',
                  { class: 'xtab-store-primary xtab-detail-install is-locked', type: 'button', onClick: openExtension },
                  '安装扩展后可用',
                )
              : h(
                  'button',
                  {
                    class: ['xtab-store-primary', 'xtab-detail-install'],
                    type: 'button',
                    disabled: busy.value || !item,
                    onClick: () => void addToDesktop(item),
                  },
                  '添加到桌面',
                ),
        )
        lead = detailAuthor(item)
        actions = next
      } else if (kind === 'editor') {
        const info = publishedInfo.value
        const pendingAudit = canCancelAudit(info)
        lead = h('span', { class: 'xtab-store-note' }, [icon('shield', 14), '保存后仅自己可见；提交审核通过后公开上架'])
        actions = [
          h(
            'button',
            { class: 'xtab-store-ghost', type: 'button', disabled: busy.value || editorLocked(), onClick: () => void saveCurrent(false) },
            '保存',
          ),
          // 未提交审核也能导出：本人且开源的组件直接下载 zip（main.js + assets/）。
          canExportComponent()
            ? h('button', { class: 'xtab-store-ghost', type: 'button', disabled: busy.value, onClick: () => void exportComponent() }, [
                icon('download', 14),
                '导出',
              ])
            : null,
          pendingAudit
            ? h(
                'button',
                { class: 'xtab-store-primary', type: 'button', disabled: busy.value, onClick: () => void cancelOwnAudit(info) },
                AUDIT_CANCEL_LABEL,
              )
            : h(
                'button',
                {
                  class: 'xtab-store-primary',
                  type: 'button',
                  disabled: busy.value || editorLocked() || editorPublishedUnmodified(),
                  onClick: () => void submitCurrent(),
                },
                [AUDIT_SUBMIT_LABEL, icon('arrow', 13)],
              ),
        ]
      } else if (kind === 'upload') {
        lead = h('span', { class: 'xtab-store-note' }, [icon('shield', 14), '保存后仅自己可见；提交审核通过后公开上架'])
        actions = [
          cancelAuditButton(uploadPlugin.value),
          upload.value?.webApp
            ? h(
                'button',
                {
                  class: 'xtab-store-ghost',
                  type: 'button',
                  disabled: busy.value || editorLocked() || !upload.value,
                  onClick: () => void addUploadToDesktop(),
                },
                [icon('plus', 14), '添加到桌面'],
              )
            : null,
          h(
            'button',
            {
              class: 'xtab-store-ghost',
              type: 'button',
              disabled: busy.value || editorLocked() || !upload.value,
              onClick: () => void saveUpload(false),
            },
            '保存',
          ),
          h(
            'button',
            {
              class: 'xtab-store-primary',
              type: 'button',
              disabled: busy.value || editorLocked() || !upload.value,
              onClick: () => void saveUpload(true),
            },
            [submitLabel(uploadPlugin.value), icon('arrow', 13)],
          ),
        ]
      }
      return h('footer', { class: 'xtab-store-footer' }, [lead, h('div', { class: 'xtab-store-footer-actions' }, actions)])
    }

    function helpPopover() {
      if (!spec.value.open) return null
      return h(
        'div',
        {
          id: 'xtab-script-help-content',
          class: 'xtab-prompt-popover',
          role: 'region',
          'aria-label': '自定义组件帮助',
          style: {
            left: spec.value.left + 'px',
            top: spec.value.top + 'px',
            width: spec.value.width + 'px',
            maxHeight: spec.value.maxHeight + 'px',
          },
          onMouseenter: keepSpec,
          onMouseleave: hideSpec,
          onFocusin: keepSpec,
          onFocusout: hideSpec,
        },
        [
          h('div', { class: 'xtab-prompt-heading' }, [
            h('span', null, '将这段内容复制给 AI，让 AI 帮助开发。'),
            h(
              'button',
              {
                type: 'button',
                class: 'xtab-prompt-copy',
                title: copied.value ? '已复制' : '复制 AI 提示词',
                'aria-label': copied.value ? '已复制' : '复制 AI 提示词',
                onClick: copyPrompt,
                onKeydown: copyKeyboard,
              },
              [
                h('svg', {
                  viewBox: '0 0 24 24',
                  width: 16,
                  height: 16,
                  fill: 'none',
                  stroke: 'currentColor',
                  'stroke-width': 1.8,
                  innerHTML: ICONS.copy,
                }),
              ],
            ),
          ]),
          h('p', null, promptContent()),
        ],
      )
    }

    /** 操作错误复用项目统一的 Element 消息样式：顶部居中、自动消失，不挤占弹窗布局。 */
    function errorToast() {
      return error.value
        ? h(DesktopMessage, {
            message: error.value,
            type: 'error',
            duration: 3200,
            zIndex: 4400,
            onClose: () => (error.value = ''),
          })
        : null
    }

    /** 表单校验错误留在当前页面内，随下一次校验或切换页面清除。 */
    function formErrorNode() {
      return formError.value ? h('p', { class: 'xtab-form-alert', role: 'alert' }, formError.value) : null
    }

    /** 顶部短暂提示；最小化时也用它说明当前状态。 */
    function toastNode() {
      return notice.value ? h('div', { class: ['xtab-store-toast', notice.value.kind], role: 'status' }, notice.value.text) : null
    }

    /** 右下角迷你窗：显示组件名与 AI 编辑状态，点击（或回车、空格）恢复完整编辑窗口。 */
    function miniDock() {
      const name = (form.value.name || '').trim()
      return h(
        'div',
        {
          class: 'xtab-store-mini',
          role: 'button',
          tabindex: 0,
          'aria-label': 'AI 正在编辑组件，点击恢复编辑窗口',
          onClick: restore,
          onKeydown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              event.stopPropagation()
              restore()
            }
          },
        },
        [
          h('span', { class: 'xtab-store-mini-icon', 'aria-hidden': 'true' }, [icon('edit', 16)]),
          h('div', { class: 'xtab-store-mini-info' }, [
            h('strong', null, name),
            h('small', null, 'AI 正在编辑组件'),
            h('span', null, '点击恢复编辑窗口'),
          ]),
        ],
      )
    }

    /** 独立弹窗共用顶栏样式：标题 + 最大化/还原 + 关闭，不显示返回箭头。 */
    function dialogHeader({ kind, title, back = false, middle = [], share = null, closeLabel, maximizeLabel, onClose }) {
      return h('header', { class: 'xtab-store-head' }, [
        back
          ? h(
              'button',
              { class: 'xtab-icon-btn xtab-store-back', type: 'button', title: '返回', 'aria-label': '返回', onClick: openStore },
              [icon('back', 18)],
            )
          : null,
        h('div', { class: 'xtab-store-brand' }, [
          h('span', { class: 'xtab-store-logo' }, [icon('grid', 18)]),
          h('div', { class: 'xtab-store-title' }, [h('h1', null, title[0]), h('p', null, title[1])]),
        ]),
        ...middle,
        h('div', { class: 'xtab-store-actions' }, [
          share,
          h(
            'button',
            {
              class: 'xtab-icon-btn',
              type: 'button',
              title: full[kind] ? '还原' : '最大化',
              'aria-label': full[kind] ? '还原' + maximizeLabel : '最大化' + maximizeLabel,
              onClick: () => {
                full[kind] = !full[kind]
              },
            },
            [icon(full[kind] ? 'minimize' : 'maximize', 16)],
          ),
          h(
            'button',
            {
              class: 'xtab-icon-btn xtab-store-close',
              type: 'button',
              title: '关闭',
              'aria-label': closeLabel,
              onClick: onClose,
            },
            [icon('close', 18)],
          ),
        ]),
      ])
    }

    function baseHeader() {
      const store = mode.value === 'store'
      return dialogHeader({
        kind: 'base',
        title: baseTitle.value,
        back: !store,
        middle: [
          store
            ? h('label', { class: 'xtab-store-search' }, [
                icon('search', 16),
                h('input', {
                  value: query.value,
                  'aria-label': '搜索组件',
                  placeholder: '搜索组件、作者或功能',
                  autocomplete: 'off',
                  onInput: (event) => (query.value = event.target.value),
                }),
                h('kbd', { 'aria-hidden': 'true' }, '⌘ K'),
              ])
            : null,
          // AI 入口紧跟搜索框，保留商城弹窗并叠加打开 AI 连接弹窗。
          store
            ? h(
                'button',
                {
                  class: 'xtab-store-ai',
                  type: 'button',
                  'aria-label': '开启 AI 客户端连接，使用 AI 实现组件',
                  onClick: () => emit('open-ai'),
                },
                [
                  icon('bot', 16),
                  h('span', { class: 'xtab-store-ai-label' }, 'AI 连接'),
                  h('span', { class: 'xtab-store-ai-tip', role: 'tooltip' }, '开启 AI 客户端连接，使用 AI 实现组件'),
                ],
              )
            : null,
        ],
        closeLabel: '关闭组件商城',
        maximizeLabel: '组件商城',
        onClose: dismiss,
      })
    }

    function detailHeader() {
      return dialogHeader({
        kind: 'detail',
        title: detailTitle.value,
        // 详情页分享入口位于顶栏右侧图标区；不可公开分享的组件不显示。
        share:
          detailOpen.value && detailSharePluginId(current.value)
            ? h(
                'button',
                {
                  class: 'xtab-icon-btn xtab-store-share',
                  type: 'button',
                  title: '分享',
                  'aria-label': '分享组件',
                  onClick: () => shareDetail(current.value),
                },
                [icon('share', 16)],
              )
            : null,
        closeLabel: '关闭组件详情',
        maximizeLabel: '组件详情',
        onClose: closeDetail,
      })
    }

    function editorHeader() {
      return dialogHeader({
        kind: 'editor',
        title: editorTitle,
        closeLabel: '关闭组件编辑',
        maximizeLabel: '组件编辑',
        onClose: closeEditor,
      })
    }

    function uploadHeader() {
      return dialogHeader({
        kind: 'upload',
        title: uploadTitle,
        closeLabel: '关闭上传组件包',
        maximizeLabel: '上传组件包',
        onClose: closeUpload,
      })
    }

    /** 通用弹窗层：每层自带遮罩、最大化与关闭，底层弹窗在上层打开时标记 inert。 */
    function dialogLayer({
      kind,
      overlayClass,
      dialogClass,
      dialogRef,
      title,
      header,
      filters = null,
      body,
      footerNode,
      inert = false,
      onBackdrop = null,
    }) {
      return h(
        'div',
        {
          class: [
            'xtab-library-overlay',
            'xtab-store-overlay',
            overlayClass,
            minimized.value ? 'is-minimized' : '',
            // 全屏时由遮罩自己去掉内边距，弹窗才能真正铺满视口。
            full[kind] ? 'is-fullscreen' : '',
          ],
          inert: inert ? true : undefined,
          onClick: onBackdrop
            ? (event) => {
                if (event.target === event.currentTarget) onBackdrop()
              }
            : undefined,
        },
        [
          h(
            'section',
            {
              ref: dialogRef,
              class: ['xtab-library', 'xtab-store-dialog', dialogClass, full[kind] ? 'is-fullscreen' : ''],
              role: 'dialog',
              'aria-modal': 'true',
              'aria-label': title[0],
              tabindex: -1,
            },
            [header, filters, h('div', { class: 'xtab-store-body' }, [body]), footerNode],
          ),
        ],
      )
    }

    function editorLayer() {
      if (!editorOpen.value) return null
      return dialogLayer({
        kind: 'editor',
        overlayClass: 'xtab-editor-overlay',
        dialogClass: 'xtab-editor-dialog',
        dialogRef: editorDialog,
        title: editorTitle,
        header: editorHeader(),
        body: createPage(),
        footerNode: footer('editor'),
      })
    }

    function uploadLayer() {
      if (!uploadOpen.value) return null
      return dialogLayer({
        kind: 'upload',
        overlayClass: 'xtab-upload-overlay',
        dialogClass: 'xtab-upload-dialog',
        dialogRef: uploadDialog,
        title: uploadTitle,
        header: uploadHeader(),
        body: uploadPage(),
        footerNode: footer('upload'),
        inert: editorOpen.value,
        onBackdrop: closeUpload,
      })
    }

    function detailLayer() {
      if (!detailOpen.value) return null
      return dialogLayer({
        kind: 'detail',
        overlayClass: 'xtab-detail-overlay',
        dialogClass: 'xtab-detail-dialog',
        dialogRef: detailDialog,
        title: detailTitle.value,
        header: detailHeader(),
        body: detailPage(),
        footerNode: footer('detail'),
        inert: editorOpen.value || uploadOpen.value,
        onBackdrop: closeDetail,
      })
    }

    function baseLayer() {
      if (!baseOpen.value) return null
      return dialogLayer({
        kind: 'base',
        overlayClass: '',
        dialogClass: '',
        dialogRef: dialog,
        title: baseTitle.value,
        header: baseHeader(),
        filters: mode.value === 'store' ? filters() : libraryHead(),
        body: mode.value === 'store' ? storePage() : libraryPage(),
        footerNode: footer('base'),
        inert: detailOpen.value || uploadOpen.value || editorOpen.value,
        onBackdrop: dismiss,
      })
    }

    // 弹窗沿用原版磨砂壁纸，各层独立控制顶部、内容与底栏；顶层先渲染，z-index 负责视觉叠放。
    return () =>
      baseOpen.value || detailOpen.value || uploadOpen.value || editorOpen.value || minimized.value
        ? h(Teleport, { to: 'body', disabled: true }, [
            editorLayer(),
            uploadLayer(),
            detailLayer(),
            baseLayer(),
            minimized.value ? miniDock() : null,
            helpPopover(),
            toastNode(),
            errorToast(),
            storeMenu.value
              ? h(DesktopMenu, {
                  class: 'xtab-store-menu',
                  x: storeMenu.value.x,
                  y: storeMenu.value.y,
                  items: storeMenuItems.value,
                  onSelect: onStoreMenuSelect,
                  onClose: () => {
                    storeMenu.value = null
                  },
                })
              : null,
            deletePrompt.value
              ? h(DesktopConfirm, {
                  title: deletePrompt.value.title,
                  message: deletePrompt.value.message,
                  confirmText: deletePrompt.value.confirmText,
                  danger: true,
                  zIndex: 4150,
                  onCancel: () => {
                    deleteTarget.value = null
                  },
                  onConfirm: () => {
                    const target = deleteTarget.value
                    deleteTarget.value = null
                    if (target) void removeOwned(target.item, target.desktopIds)
                  },
                })
              : null,
            publicationConfirm.value
              ? h(DesktopConfirm, {
                  title: publicationConfirmLabel.value,
                  message: publicationConfirmMessage.value,
                  confirmText: publicationConfirmLabel.value,
                  zIndex: 4150,
                  onCancel: () => finishPublicationConfirmation(false),
                  onConfirm: () => finishPublicationConfirmation(true),
                })
              : null,
            // 提交审核期间居中显示遮罩并拦截点击，避免用户误关导致送审未完成。
            submitting.value
              ? h(
                  'div',
                  { class: 'xtab-submit-overlay', role: 'status', 'aria-live': 'polite', 'aria-busy': 'true' },
                  [
                    h('div', { class: 'xtab-submit-stack' }, [
                      h('div', { class: 'xtab-submit-card' }, [
                        h('span', { class: 'xtab-spinner', 'aria-hidden': 'true' }),
                        h('p', null, '正在提交审核，请勿关闭…'),
                      ]),
                    ]),
                  ],
                )
              : null,
            // 非送审期间仍显示只读提示；本次编辑页刚提交成功时不重复提示，避免被误认为失败报错。
            !submitting.value && (editorOpen.value || uploadOpen.value) && editorLocked() && !justSubmitted.value
              ? h('div', { class: 'xtab-locked-notice' }, [lockedNotice()])
              : null,
          ])
        : null
  },
}
</script>
