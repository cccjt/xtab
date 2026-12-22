<script setup lang="ts">
import { defineAsyncComponent, computed, nextTick, onMounted, onBeforeUnmount, onUnmounted, ref, shallowRef, watch } from 'vue'
import { X, Cloud, Download, CloudUpload, RotateCcw, Trash2 } from 'lucide-vue-next'
import accountStyles from './account-inline.css?url'
import AiBridgeOverlay from './components/AiBridgeOverlay.vue'
import AiUsageGuide from './components/AiUsageGuide.vue'
import ScriptPermissionGuide from './components/ScriptPermissionGuide.vue'
import ComponentPreparationNotice from './components/ComponentPreparationNotice.vue'
import MessageStack from './components/MessageStack.vue'
import SyncConflictDialog from './components/SyncConflictDialog.vue'
import { claimMessages, type MessageInbox, type XtabMessage } from './message-center'
import { startComponentPreparation } from './component-preparation'
import WebLinks from './components/WebLinks.vue'
import DesktopShell from './desktop/DesktopShell.vue'
import { isExtension, request, requestWidget } from './bridge'
import { wallpaperCache, releaseWallpaperUrls } from './wallpaper-cache'
import { releasePickerWallpaperUrls } from './desktop/wallpaper-local'
import { validateDesktop, type Desktop } from './native-model'
import { avatarImageUrl } from './avatar-url'
import { restoreScriptBackup } from './script-backup'
import { backupComponentCount, exportBackupArchive, restoreBackupArchive, type BackupArchive } from './backup-archive'
import {
  BACKUP_LIMIT,
  backupBuffer,
  createBackup,
  listBackups,
  readBackup,
  removeBackup,
  syncLocalBackups,
  type BackupRecord,
} from './backup-store'
import { createScriptWriteBarrier } from './script-write-barrier'
import { desktopChanged, stable } from './notes-sync'
import { readStore, watchStore } from './storage'
import { friendlyError } from './friendly-error'
import { preserveComponentState, runtimeDesktopChanged } from './component-config-view'
import { startPluginCacheCleanup } from './plugin-cache-cleanup'
import {
  clearAccountLocalCaches,
  clearDesktopCache,
  clearOptionalLocalData,
  type ClearSettingsOptions,
} from './desktop/settings-reset'
import { api, type Session } from './auth'
import { scriptNetwork, disposeScriptNetwork } from './script-network'
import {
  downloadPluginPackage,
  fetchPluginRuntime,
  fetchPluginRuntimeDirect,
  readCachedPluginRuntime,
  uploadPluginPackage,
} from './plugin-package-service'
import { syncComponentsFromInit } from './plugin-init-sync'
import { isCloudPluginDeleted } from './plugin-availability'
import { readInitComponents } from './component-init'
import { renderWebsiteIcon, disposeWebsiteIconRenders } from './website-icon-client'
import { renderScriptPage, disposeScriptPageRenders } from './script-render-client'
import { scriptScheduleStore } from './script-schedule-store'
import { readRuntimeConfig, ensureDefaultConfig, type RuntimeConfig } from './init-config'
import type { ViewState, Message } from './coordinator'
import { useAiBridgeStore } from './ai-ui'
import { writeExitCheckpoint, clearExitCheckpoint, clearExitCheckpoints, readExitCheckpoints } from './exit-checkpoint'
import { setPluginResourceProvider } from '../native/plugin-package-store.js'
import { readScriptResourceFiles } from './script-resource-store'
import { readScriptDraft } from './script-draft-store'
// 账号与历史仅在对应面板打开后加载，不参与每次刷新时的桌面启动。
const AccountPanel = defineAsyncComponent(() => import('./components/AccountPanel.vue'))
const HistoryPanel = defineAsyncComponent(() => import('./components/HistoryPanel.vue'))
// 组件脚本运行前优先读取编辑器保存的本机资源，未提交审核的组件也能用相对路径与 GM_readFile。
setPluginResourceProvider((key) => readScriptResourceFiles(key))
// 正式入口直接挂载自有桌面，所有 URL 共用同一条初始化与保存链路。
const state = ref<ViewState>(),
  panel = ref(''),
  error = ref(''),
  authNotice = ref<{ id: string; message: string }>(),
  cloudNotice = ref(false),
  busy = ref(false),
  ready = ref(false),
  initBusy = ref(false),
  initConfig = ref<RuntimeConfig>()
// 统一备份列表：未登录显示本机备份，登录后合并云端备份；满十条淘汰最早一条。
const   backupList = ref<BackupRecord[]>([]),
  operationNotice = ref(''),
  backupBusy = ref(false),
  backupTarget = ref<BackupRecord>(),
  backupConfirm = ref<'restore' | 'delete'>()
const aiBridgeStore = useAiBridgeStore()
const ownShell = ref<InstanceType<typeof DesktopShell>>()
// 冲突必须由用户在弹窗中选择一端才能继续；登录过期或未登录时先不弹，避免无解阻塞。
const conflictOpen = computed(() => {
  const current = state.value
  return !!current?.profile && !current.document.authExpired && !!current.document.conflict
})
// 右下角消息窗体只保留本次页面弹出且尚未关闭的消息；已读由 claimMessages 统一落盘。
const messages = ref<XtabMessage[]>([])
/** 配置响应带未读消息时弹出；失败静默，桌面和其他提示不受影响。 */
async function showMessages(inbox?: MessageInbox) {
  const list = await claimMessages(inbox).catch(() => [])
  if (!list.length) return
  const visible = new Set(messages.value.map((item) => item.id))
  messages.value = messages.value.concat(list.filter((item) => !visible.has(item.id)))
}
/** 关闭单条右下角窗体；消息在弹出时已标记已读，此处只更新界面。 */
function dismissMessage(id: number) {
  messages.value = messages.value.filter((item) => item.id !== id)
}
// 首次配置与后续刷新都会带上 message；claimMessages 负责去重，重复触发不会重复弹出。
watch(
  () => state.value?.init?.message,
  (inbox) => {
    void showMessages(inbox)
  },
  { immediate: true },
)
// 登录或切换到已有会话时补传本机备份；只按账号标识变化触发，不阻塞账号面板关闭。
watch(
  () => state.value?.profile?.userId,
  (userId, previous) => {
    if (userId && userId !== previous) void syncBackupsAfterLogin()
  },
)
// 沙箱宿主和共享轮询器沿用同一可信服务入口；只返回当前账号的公开展示资料。
const scriptBridge = window as unknown as {
  __XTAB_SERVICE?: typeof desktopService
  __XTAB_OPEN?: (panel: string) => void
  __XTAB_USER?: () => Promise<{ id: string; name: string; avatar: string; token: string } | null>
}
const scriptUser = async () => {
  const profile = state.value?.profile
  if (!profile) return null
  const session = await readStore<Session | null>('session')
  return {
    id: profile.userId,
    name: profile.nickname || '云创未来用户',
    avatar: avatarImageUrl(profile.avatar),
    token: session?.token || '',
  }
}
const scriptOpen = (panel: string) => ownShell.value?.openSettings(panel)
// 自有 Vue 桌面持续展示最新编辑，不被串行保存中较早一轮的回执回滚。
const ownDraft = shallowRef<Desktop>()
let myTabId: number | undefined
const accountTarget = shallowRef<HTMLElement | null>(null),
  accountBusy = ref(false)
let reopenAccount = false
let dismissedAuthNotice = ''
let lastCloudUpdate = '',
  cloudNoticeTimer: ReturnType<typeof setTimeout> | undefined,
  operationNoticeTimer: ReturnType<typeof setTimeout> | undefined
/** 提示单独于错误和编辑状态展示；关闭后持久确认，刷新或重开页面不重复弹出。 */
function showAuthNotice(next: ViewState) {
  const notice = next.document.authNotice
  authNotice.value = notice?.id === dismissedAuthNotice ? undefined : notice
}
/** 只确认用户看到的那个版本，迟到的关闭不会消除新一次退出提示。 */
async function dismissAuthNotice() {
  const notice = authNotice.value
  if (!notice) return
  dismissedAuthNotice = notice.id
  authNotice.value = undefined
  try {
    await request({ type: 'dismissAuthNotice', noticeId: notice.id })
  } catch {
    /* 本页不重复提示，后续可再次确认。 */
  }
}
/** 顶层通用操作提醒：备份、下载、恢复、删除共用，不占用弹窗内部空间。 */
function showOperationNotice(message: string) {
  clearTimeout(operationNoticeTimer)
  operationNotice.value = message
  operationNoticeTimer = setTimeout(() => {
    operationNotice.value = ''
  }, 3000)
}
/** 仅在新云端结果被本页接纳后提示；读取旧缓存或重复轮询不会延长提示。 */
function showCloudUpdate(next: ViewState) {
  const id = next.document.cloudUpdateId
  if (!id || id === lastCloudUpdate) return
  lastCloudUpdate = id
  clearTimeout(cloudNoticeTimer)
  cloudNotice.value = true
  cloudNoticeTimer = setTimeout(() => {
    cloudNotice.value = false
  }, 3000)
}
let pending: Desktop | undefined,
  draft: Desktop | undefined,
  saveTask: Promise<void> | undefined,
  saving = false,
  editing = false,
  blocked = false,
  revision = 0,
  stopPolling: (() => void) | undefined,
  lastSnapshot = '',
  previousFocus: Element | null = null
const checkpointId = crypto.randomUUID()
const scriptWrites = createScriptWriteBarrier()
/** 读取上次确认的基线快照；首屏尚未写入时使用当前桌面，避免解析空字符串。 */
function baselineSnapshot(): Desktop {
  if (!lastSnapshot) {
    if (!state.value) throw Error('桌面尚未就绪，请稍后重试')
    lastSnapshot = JSON.stringify(state.value.document.snapshot)
  }
  return JSON.parse(lastSnapshot) as Desktop
}
/** 顶部错误条统一转为中文；账号面板等直接赋值的英文技术错误也在此兜底。 */
const errorText = computed(() => (error.value ? friendlyError(error.value) : ''))
let refreshing = false,
  // 重置清缓存期间暂停按存储事件重载，避免新页面尚未刷新就把旧草稿写回。
  suppressStoreRefresh = false,
  unwatchStore: (() => void) | undefined
let componentSyncTask: Promise<void> | undefined,
  componentSyncAgain = false
const componentSyncPending = ref(false)
/**
 * 本地渲染后异步比对版本列表；清单缺失不扩散为逐组件详情请求。
 */
function syncComponentsOnOpen(): Promise<void> | undefined {
  const current = state.value
  if (!current) return
  // 配置先到达或桌面切换时，旧任务完成后必须对最新桌面再比对一次。
  if (componentSyncTask) {
    componentSyncAgain = true
    return componentSyncTask
  }
  if (!ready.value || busy.value || blocked || saving || pending || editing || panel.value || accountTarget.value) {
    componentSyncPending.value = true
    return
  }
  componentSyncPending.value = false
  const generation = revision,
    key = current.key,
    snapshotText = JSON.stringify(current.document.snapshot)
  componentSyncTask = (async () => {
    try {
      const entries = await readInitComponents()
      if (!entries) return
      // 使用同一份快照完成云端组件更新，最后只提交一次，避免多次写入互相覆盖。
      const next = JSON.parse(snapshotText) as Desktop
      const result = await syncComponentsFromInit(next, entries, {
        cached: readCachedPluginRuntime,
        download: (id, version, openSource, sha256) => fetchPluginRuntimeDirect(id, version, openSource, sha256),
        deleted: (id) => isCloudPluginDeleted(id),
      })
      if (!result.updated.length && !result.removed.length) return
      if (
        generation !== revision ||
        state.value?.key !== key ||
        JSON.stringify(state.value.document.snapshot) !== snapshotText ||
        busy.value ||
        blocked ||
        saving ||
        pending ||
        editing ||
        panel.value ||
        accountTarget.value
      ) {
        componentSyncPending.value = true
        return
      }
      commitDesktop(result.desktop)
    } catch {
      /* 离线或组件服务不可用时保留本机版本，下次打开页面再试。 */
    } finally {
      componentSyncTask = undefined
      if (componentSyncAgain) {
        componentSyncAgain = false
        void syncComponentsOnOpen()
      }
    }
  })()
  return componentSyncTask
}
// 面板关闭或桌面重建后继续本地比对；普通编辑结束由既有本地 refresh 补偿，不新增联网计时器。
watch([panel, accountTarget, busy, ready], () => {
  if (componentSyncPending.value && !document.hidden) void syncComponentsOnOpen()
})
let startupRequested = false
/** 本地快照挂载后只发起一次 config；桌面内部重建不重复请求。 */
function initialize() {
  // URL 入口只在首次挂载消费，登录后的桌面重建不能再次弹出设置。
  const initialHash = startupRequested ? '' : location.hash
  ready.value = true
  void nextTick(() => {
    if (['#account', '#settings', '#ai'].includes(initialHash) || reopenAccount)
      ownShell.value?.openSettings(initialHash === '#ai' ? 'ai' : 'account')
    else if (initialHash === '#plugins') ownShell.value?.openComponents()
    else if (initialHash === '#history') panel.value = 'history'
    reopenAccount = false
  })
  if (!startupRequested) {
    startupRequested = true
    void request({ type: 'load', startup: true })
      .then(() => refresh())
      .catch(() => undefined)
  }
}
/** 切换用户或云端桌面时重新创建运行环境，释放旧用户状态。 */
function reloadDesktop() {
  releaseWallpaperUrls()
  releasePickerWallpaperUrls()
  disposeScriptNetwork()
  disposeWebsiteIconRenders()
  disposeScriptPageRenders()
  reopenAccount = !!accountTarget.value
  accountTarget.value = null
  ready.value = false
  editing = false
  draft = undefined
  ownDraft.value = undefined
  revision++
  lastSnapshot = JSON.stringify(state.value?.document.snapshot)
  // key 的代次变化负责卸载旧桌面，等待新 Shell 挂载后恢复入口。
  void nextTick(initialize)
}
/** 连续编辑串行提交，后一轮使用前一轮确认的本地版本。 */
function flush(): Promise<void> {
  if (saveTask) return saveTask
  if (!state.value || blocked || !pending) return Promise.resolve()
  // 初始化标记不是编辑，不能用旧版本保存或生成恢复记录；直接读取已到达的配置。
  if (!desktopChanged(baselineSnapshot(), pending)) {
    pending = undefined
    draft = undefined
    return refresh()
  }
  saving = true
  const generation = revision
  saveTask = (async () => {
    try {
      while (pending && state.value && generation === revision) {
        const desktop = pending
        pending = undefined
        if (!desktopChanged(baselineSnapshot(), desktop)) continue
        const checkpoint = writeExitCheckpoint(
          checkpointId,
          state.value.key,
          state.value.document.version,
          baselineSnapshot(),
          desktop,
        )
        const next = await request({ type: 'save', key: state.value.key, version: state.value.document.version, desktop })
        if (generation !== revision) return
        state.value = next
        clearExitCheckpoint(checkpoint)
        lastSnapshot = JSON.stringify(desktop)
      }
    } catch (e) {
      if (generation === revision) {
        blocked = true
        error.value = friendlyError(e, '保存失败，请稍后重试') + '；请先导出当前编辑再刷新。'
      }
    } finally {
      saving = false
      saveTask = undefined
      void refresh()
    }
  })()
  return saveTask
}
/** 打开账号或备份前等待桌面已提交的串行写入。 */
async function settleDesktop() {
  await flush()
}
/** 对话框阻止继续编辑，待桌面保存后再执行账号切换。 */
async function openPanel(name: string) {
  previousFocus = document.activeElement
  busy.value = true
  try {
    await settleDesktop()
    if (name === 'backup') {
      panel.value = 'backup'
      void refreshBackups()
    } else {
      panel.value = ''
      ownShell.value?.openSettings()
    }
  } catch (e) {
    error.value = friendlyError(e)
  } finally {
    busy.value = false
  }
}
/** 桌面 AI 状态条与首次使用引导都打开这一独立 AI 连接弹窗。 */
function openAiDialogPage() {
  void nextTick(() => ownShell.value?.openAiDialog())
}

/** 设置页通过宿主服务读写 AI 状态，保持同一账号边界。 */
function serveAiBridge(service: string, params: Record<string, any>): Promise<unknown> {
  if (service === 'aiBridge.get') return aiBridgeStore.refresh()
  if (service === 'aiBridge.update') return aiBridgeStore.update(params.patch && typeof params.patch === 'object' ? params.patch : params)
  if (service === 'aiBridge.pair') return aiBridgeStore.pair(params.confirmation)
  if (service === 'aiBridge.rejectPairing') return aiBridgeStore.rejectPairing()
  if (service === 'aiBridge.unpair') return aiBridgeStore.unpair()
  if (service === 'aiBridge.reset') return aiBridgeStore.reset()
  return Promise.reject(Error('不支持的 AI 连接操作'))
}

/** 账号表单挂到当前设置页插槽，关闭时立即释放目标。 */
function mountAccount(ownTarget?: HTMLElement | null) {
  if (!ownTarget) {
    accountTarget.value = null
    return
  }
  const doc = document,
    target = ownTarget
  if (!doc || !target) return
  if (!doc.getElementById('xtab-account-style')) {
    const link = doc.createElement('link')
    link.id = 'xtab-account-style'
    link.rel = 'stylesheet'
    link.href = new URL(accountStyles, location.href).href
    doc.head.append(link)
  }
  accountTarget.value = target
}
/**
 * 设置页确认清空后等待在途保存结束，清掉默认桌面缓存与勾选的浏览器端数据并刷新一次。
 * 只删除本机数据，不访问云端；会话、默认配置和已安装组件仅在勾选对应范围时清理。
 */
async function clearSettingsFlow(params: Record<string, any> = {}): Promise<void> {
  const options = (params.options || {}) as ClearSettingsOptions
  pending = undefined
  await saveTask?.catch(() => undefined)
  suppressStoreRefresh = true
  try {
    clearExitCheckpoints(state.value?.key || 'guest')
    await clearDesktopCache(state.value?.profile?.userId)
    await clearOptionalLocalData(options)
    location.reload()
  } catch (error) {
    suppressStoreRefresh = false
    throw error
  }
}
/** 重置账号：先清空云端全部数据，成功后再清理本地除登录会话外的全部缓存并刷新。 */
async function resetAccountFlow(): Promise<void> {
  const session = await readStore<Session | null>('session')
  if (!session?.token) throw Error('请先登录后再重置账号')
  pending = undefined
  await saveTask?.catch(() => undefined)
  // 暂停后台待执行的自动同步，避免旧本地内容在云端清理期间被重新上传。
  await request({ type: 'suspendSync' }).catch(() => undefined)
  await api('/xtab/account/reset', session.token, {})
  suppressStoreRefresh = true
  try {
    await clearAccountLocalCaches()
    location.reload()
  } catch (error) {
    suppressStoreRefresh = false
    throw error
  }
}
/** 桌面直接调用可信宿主服务，保持当前账号和版本边界。 */
async function desktopService(service: string, params: Record<string, any> = {}): Promise<any> {
  const current = state.value,
    generation = revision
  if (!current) throw Error('桌面尚未就绪')
  let task: Promise<unknown>
  if (service.startsWith('aiBridge.')) task = serveAiBridge(service, params)
  else if (service === 'scriptFetch') task = scriptNetwork(params)
  else if (service === 'scriptRender') task = renderScriptPage(params)
  else if (service === 'websiteIconRender') task = renderWebsiteIcon(params)
  else if (service === 'scriptSchedule') task = scriptScheduleStore(params)
  else if (service === 'wallpaperCache') task = wallpaperCache(current.key, params)
  else if (service === 'defaults') task = ensureDefaultConfig().then((config) => config.desktop)
  else if (service === 'clearSettings') task = clearSettingsFlow(params)
  else if (service === 'resetAccount') task = resetAccountFlow()
  else if (service === 'pluginPackage') task = pluginPackageCommand(params)
  else if (service === 'scriptDraft') task = scriptDraftCommand(params)
  else task = requestWidget({ type: 'widgetService', key: current.key, service, params })
  if (service === 'scriptStorage' && ['seed', 'set', 'remove'].includes(params.action)) scriptWrites.track(task)
  const result = await task
  // 切换账号或重建桌面后，迟到的响应不能再交给旧桌面消费。
  if (generation !== revision || current.key !== state.value?.key) throw Error('桌面已切换，请重试')
  return result
}
/** 桌面卡片按需读取本地草稿库源码；源码只存在本机草稿库，不进入配置文档。 */
async function scriptDraftCommand(params: Record<string, any>): Promise<unknown> {
  if (params?.action !== 'read') throw Error('不支持的草稿操作')
  const id = typeof params.id === 'string' ? params.id.trim() : ''
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw Error('草稿标识无效')
  const draft = await readScriptDraft(id)
  if (!draft) throw Error('本地组件草稿缺失')
  return {
    id: draft.id,
    name: draft.name,
    version: draft.version || '',
    source: draft.source,
    pluginId: draft.pluginId || '',
  }
}

/** 插件包运行/上传/下载：上传包含 File，必须走宿主直连而非后台 JSON 通道。 */
async function pluginPackageCommand(params: Record<string, any>): Promise<unknown> {
  const action = params?.action
  const id = typeof params?.id === 'string' ? params.id.trim() : ''
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) throw Error('插件标识无效')
  // 正式实例只补缺失资源，不逐项查询详情；商城预览仍使用详情权限检查。
  if (action === 'runtimeLocalFirst')
    return (await readCachedPluginRuntime(id)) || fetchPluginRuntimeDirect(id, '', params.openSource !== false, '', params.retry === true)
  if (action === 'runtime')
    return fetchPluginRuntime(
      id,
      typeof params.version === 'string' ? params.version : '',
      params.openSource !== false,
      params.retry === true,
    )
  if (action === 'runtimeCached') return readCachedPluginRuntime(id)
  if (action === 'upload') {
    if (!(params.file instanceof Blob)) throw Error('插件包读取失败')
    return uploadPluginPackage(id, params.file)
  }
  if (action === 'download') {
    await downloadPluginPackage(id, typeof params.name === 'string' ? params.name : '')
    return { id, downloaded: true }
  }
  throw Error('不支持的插件包操作')
}

/** 桌面保存链路：校验、置为待提交、串行落盘。 */
function commitDesktop(snapshot: unknown) {
  // 替换期间旧桌面的异步轮换/导入结果不能与新快照竞争。
  if (busy.value) return
  try {
    draft = preserveComponentState(validateDesktop(snapshot), state.value!.document.snapshot)
    ownDraft.value = draft
    pending = draft
    void flush().catch(() => undefined)
  } catch (e) {
    error.value = friendlyError(e)
  }
}

/** 账号操作返回后应用唯一本机配置，丢弃旧运行环境的待提交消息。 */
function accountState(next: ViewState, action?: Message['type']) {
  const previousKey = state.value?.key,
    // 后台规范化会调整 JSON 键顺序，只有实际内容变化才重建桌面。
    changed = next.key !== previousKey || stable(next.document.snapshot) !== stable(baselineSnapshot())
  showCloudUpdate(next)
  state.value = next
  pending = undefined
  blocked = false
  if (previousKey && next.key !== previousKey) {
    clearExitCheckpoints(previousKey)
    clearExitCheckpoints(next.key)
  }
  // 成功登录先关闭设置并清掉恢复标记，换账号重建和原账号续登都直接回到桌面。
  if (action === 'login') {
    ownShell.value?.closeSettings()
    accountTarget.value = null
    reopenAccount = false
  }
  // 头像由响应式 profile 直接传入侧栏，无布局变化时不重建桌面。
  if (changed) reloadDesktop()
}
function close() {
  panel.value = ''
  if (previousFocus instanceof HTMLElement) previousFocus.focus()
}
/** 导出配置与本地组件压缩包；不读取账号令牌或云端业务数据。 */
async function exportBackup() {
  const current = state.value?.document.snapshot
  if (!current) return
  try {
    const snapshot = draft ? preserveComponentState(draft, current) : current
    const archive = await exportBackupArchive(snapshot)
    const url = URL.createObjectURL(new Blob([archive], { type: 'application/zip' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'xtab-' + new Date().toISOString().slice(0, 10) + '.zip'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch (e) {
    error.value = friendlyError(e)
  }
}
/** 先恢复脚本记录再提交桌面；提交失败回滚记录，最后重建运行环境读取确认后的数据。 */
async function replaceDesktop(snapshot: Desktop) {
  if (!state.value) return
  busy.value = true
  let suspended = false
  try {
    await flush()
    if (blocked) throw Error('当前桌面尚未保存，请先导出当前编辑再导入备份。')
    suspended = true
    await scriptWrites.drain()
    const current = state.value
    state.value = await restoreScriptBackup(
      snapshot,
      (desktop, backup) =>
        request({
          type: 'import',
          key: current.key,
          version: current.document.version,
          desktop,
          backup,
        }),
      current.document.snapshot,
    )
    pending = undefined
    blocked = false
    error.value = ''
  } catch (e) {
    error.value = friendlyError(e)
  } finally {
    if (suspended) reloadDesktop()
    busy.value = false
  }
}
/** 导入配置备份：恢复本地组件包，仅替换配置并保留当前正文、待办与组件数据。 */
async function replaceBackup(archive: BackupArchive) {
  if (!state.value) return
  busy.value = true
  let suspended = false
  try {
    await flush()
    if (blocked) throw Error('当前桌面尚未保存，请先导出当前编辑再导入备份。')
    suspended = true
    await scriptWrites.drain()
    const current = state.value
    state.value = await restoreBackupArchive(archive, current.document.snapshot, (desktop, backup) =>
      request({
        type: 'import',
        key: current.key,
        version: current.document.version,
        desktop,
        backup,
      }),
    )
    pending = undefined
    blocked = false
    error.value = ''
  } catch (e) {
    error.value = friendlyError(e)
  } finally {
    if (suspended) reloadDesktop()
    busy.value = false
  }
}
/** 读取当前会话令牌；未登录或登录过期一律按本机备份处理。 */
async function backupToken(): Promise<string | undefined> {
  if (!state.value?.profile || state.value.document.authExpired) return undefined
  const session = await readStore<Session | null>('session')
  return session?.token
}
/** 刷新统一备份列表；首次打开或每次登录后都重新读取，避免展示旧账号的数据。 */
async function refreshBackups() {
  try {
    backupList.value = await listBackups(await backupToken())
  } catch (e) {
    error.value = friendlyError(e)
  }
}
/** 立即备份：未登录写本机，已登录上传云端；满十条后端与本机都淘汰最早一条。 */
async function createCloudBackup() {
  if (backupBusy.value || !state.value) return
  await settleDesktop()
  const current = state.value.document.snapshot
  const snapshot = draft ? preserveComponentState(draft, current) : current
  backupBusy.value = true
  try {
    const buffer = await exportBackupArchive(snapshot)
    await createBackup(buffer, backupComponentCount(snapshot), await backupToken())
    showOperationNotice('已生成一次备份' + ((await backupToken()) ? '并同步到云端' : '（仅保存在本机，登录后自动同步）'))
    error.value = ''
    await refreshBackups()
  } catch (e) {
    // 云端失败但本机已保留压缩包时给出明确口径，不能谎报备份已上云。
    error.value = (e as { localSaved?: boolean })?.localSaved
      ? '云端备份失败，已先保存到本机；登录后会自动重试同步。'
      : friendlyError(e)
    await refreshBackups()
  } finally {
    backupBusy.value = false
  }
}
/** 下载指定备份：浏览器本机缓存或云端压缩包都导出为带时间点的 ZIP。 */
async function downloadBackup(record: BackupRecord) {
  if (backupBusy.value) return
  backupBusy.value = true
  try {
    const buffer = await backupBuffer(record, await backupToken())
    const url = URL.createObjectURL(new Blob([buffer], { type: 'application/zip' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'xtab-backup-' + formatBackupTime(record.createdAt).replace(/[-: ]/g, '') + '.zip'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    showOperationNotice('备份已下载')
    error.value = ''
  } catch (e) {
    error.value = friendlyError(e)
  } finally {
    backupBusy.value = false
  }
}
/** 选择恢复时间点后先二次确认，避免误覆盖当前桌面。 */
function askRestore(record: BackupRecord) {
  backupTarget.value = record
  backupConfirm.value = 'restore'
}
/** 删除同样需要确认；删除云端备份只在登录状态执行。 */
function askDelete(record: BackupRecord) {
  backupTarget.value = record
  backupConfirm.value = 'delete'
}
function closeBackupConfirm() {
  backupConfirm.value = undefined
  backupTarget.value = undefined
}
/** 按所选时间点恢复：登录时从云端下载，未登录用本机缓存，恢复前自动保留当前桌面。 */
async function confirmBackupAction() {
  const record = backupTarget.value,
    action = backupConfirm.value
  if (!record || !action || backupBusy.value) return
  closeBackupConfirm()
  backupBusy.value = true
  try {
    if (action === 'delete') {
      await removeBackup(record, await backupToken())
      showOperationNotice('备份已删除')
    } else {
      await settleDesktop()
      await replaceBackup(await readBackup(record, await backupToken()))
      showOperationNotice('已恢复到 ' + formatBackupTime(record.createdAt))
    }
    // 删除和恢复后都重新拉取列表，避免已删除的条目继续显示并被再次点击。
    backupList.value = await listBackups(await backupToken())
    error.value = ''
  } catch (e) {
    error.value = friendlyError(e)
  } finally {
    backupBusy.value = false
  }
}
/** 登录成功后把本机未同步备份补传到云端，刷新面板避免继续显示「未同步」。 */
async function syncBackupsAfterLogin() {
  const token = await backupToken()
  if (!token) return
  try {
    await syncLocalBackups(token)
    if (panel.value === 'backup') await refreshBackups()
  } catch (e) {
    error.value = friendlyError(e)
  }
}
/** 备份时间统一按本机时区展示，与列表和确认框保持一致。 */
function formatBackupTime(at: number): string {
  const date = new Date(at)
  const pad = (value: number) => String(value).padStart(2, '0')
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
/** 设置页打开时也刷新同步结果；涉及桌面或账号变化则等待编辑结束，避免覆盖草稿。 */
async function refresh() {
  if (!ready.value || saving || pending || accountBusy.value || blocked || busy.value || refreshing) return
  refreshing = true
  const generation = revision,
    wasReady = !!initConfig.value,
    initialState = state.value,
    initialSnapshot = lastSnapshot
  try {
    // 存储通知和返回前台只读取本地；配置获取与待提交修改由协调器统一安排。
    const next = await request({ type: 'load', localOnly: true })
    showAuthNotice(next)
    if (
      !state.value ||
      state.value !== initialState ||
      lastSnapshot !== initialSnapshot ||
      generation !== revision ||
      saving ||
      pending ||
      accountBusy.value ||
      blocked ||
      busy.value
    )
      return
    const previousKey = state.value.key,
      // 本机落盘后的键顺序变化不应触发重载，避免首次启动反复闪烁。
      changed = next.key !== previousKey || runtimeDesktopChanged(baselineSnapshot(), next.document.snapshot)
    if (changed && (editing || panel.value || accountTarget.value)) return
    // 账号变化后旧分区不会再被读取，清掉其未确认记录，避免下次启动误恢复已清空的数据。
    if (next.key !== previousKey) {
      clearExitCheckpoints(previousKey)
      clearExitCheckpoints(next.key)
    }
    // 首次配置到达后重新挂载桌面，让组件目录与重置默认值生效。
    if (next.init?.ready && !wasReady) {
      const cached = await readRuntimeConfig()
      // 读取期间编辑可能已保存完毕；同时核对基线，不能只看正在保存的瞬时标记。
      if (
        state.value !== initialState ||
        lastSnapshot !== initialSnapshot ||
        generation !== revision ||
        saving ||
        pending ||
        accountBusy.value ||
        blocked ||
        busy.value ||
        editing ||
        panel.value ||
        accountTarget.value
      )
        return
      if (cached) initConfig.value = cached
      showCloudUpdate(next)
      state.value = next
      reloadDesktop()
      return
    }
    showCloudUpdate(next)
    state.value = next
    if (changed) reloadDesktop()
    else {
      lastSnapshot = JSON.stringify(next.document.snapshot)
      window.dispatchEvent(new Event('xtab:component-state-changed'))
    }
  } catch {
    /* 离线保留已加载桌面。 */
  } finally {
    refreshing = false
    if (componentSyncPending.value && !document.hidden) void syncComponentsOnOpen()
  }
}
/** 显式恢复默认时才按需获取默认桌面；失败保留现有内容，不用骨架代替。 */
async function resetDesktop() {
  busy.value = true
  try {
    const cached = await ensureDefaultConfig()
    initConfig.value = cached
    await replaceDesktop(cached.desktop)
  } catch (e) {
    error.value = friendlyError(e)
  } finally {
    busy.value = false
  }
}
/** 初始化配置失败后手动重试；实际结果由存储通知刷新。 */
async function retryInit() {
  if (initBusy.value) return
  initBusy.value = true
  try {
    state.value = await request({ type: 'init' })
  } catch (e) {
    error.value = friendlyError(e)
  } finally {
    initBusy.value = false
  }
}
/** 网络恢复时重试当前账号；先落盘桌面编辑，再请求云端，访客不发起同步。 */
async function reconnect() {
  if (!state.value || busy.value || accountBusy.value || blocked) return
  const key = state.value.key
  try {
    await settleDesktop()
    if (blocked || state.value?.key !== key) return
    await request({ type: 'sync', key, automatic: true, silent: true })
    await refresh()
  } catch {
    /* 自动同步偶发失败静默等待重试；请求本身异常不打断桌面。 */
  }
}
/** 同账号旧编辑恢复或归档成功后清除待处理记录；版本冲突不再打断启动和自动保存。 */
async function recoverExit() {
  if (!state.value) return
  for (const checkpoint of readExitCheckpoints(state.value.key)) {
    try {
      state.value = await request({
        type: 'recover',
        key: checkpoint.key,
        version: checkpoint.version,
        desktop: checkpoint.snapshot,
        baseline: checkpoint.baseline,
      })
      clearExitCheckpoint(checkpoint)
    } catch (e) {
      draft = checkpoint.snapshot
      blocked = true
      error.value = friendlyError(e)
      break
    }
  }
}
function keyboard(event: KeyboardEvent) {
  if (busy.value) return
  if (event.key === 'Escape') {
    close()
    return
  }
  if (event.key === 'Tab' && panel.value) {
    const elements = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"] button,[role="dialog"] input')).filter(
      (el) => !el.hasAttribute('disabled'),
    )
    const first = elements[0],
      last = elements.at(-1)
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last?.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first?.focus()
    }
  }
}
/** 导入期间同时拦截已有焦点的键盘事件，覆盖挂在 body 的弹出菜单。 */
function guardBusyInput(event: KeyboardEvent) {
  if (!busy.value) return
  event.preventDefault()
  event.stopImmediatePropagation()
}
function currentTab(): Promise<{ id?: number; windowId?: number } | undefined> {
  return new Promise((resolve) => {
    try {
      globalThis.chrome.tabs.getCurrent((tab) => resolve(tab))
    } catch {
      resolve(undefined)
    }
  })
}

function captureVisible(windowId?: number): Promise<string> {
  return new Promise((resolve, reject) => {
    try {
      globalThis.chrome.tabs.captureVisibleTab(windowId ?? globalThis.chrome.windows.WINDOW_ID_CURRENT, { format: 'png' }, (url) => {
        const error = globalThis.chrome.runtime.lastError
        if (error || !url) reject(Error(error?.message || '截取当前标签页失败'))
        else resolve(url)
      })
    } catch (reason) {
      reject(reason)
    }
  })
}

/** 只截目标组件局部；组件不在前台标签页时由后台先临时激活该标签页。 */
async function screenshotItem(message: { itemId?: string; groupId?: string }) {
  const itemId = String(message.itemId || '')
  if (!itemId) throw Error('截图需要 itemId')
  const result = await ownShell.value?.getItemRect(itemId, String(message.groupId || ''))
  if (!result?.found || !result.rect || result.rect.width < 1 || result.rect.height < 1)
    throw Error('组件不在当前桌面可见区域，请先打开对应分组')
  const tab = await currentTab()
  const imageUrl = await captureVisible(tab?.windowId)
  const bitmap = await createImageBitmap(await (await fetch(imageUrl)).blob())
  try {
    const scale = bitmap.width / Math.max(1, window.innerWidth)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(result.rect.width * scale))
    canvas.height = Math.max(1, Math.round(result.rect.height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw Error('截图裁剪失败')
    context.drawImage(
      bitmap,
      Math.round(result.rect.x * scale),
      Math.round(result.rect.y * scale),
      canvas.width,
      canvas.height,
      0,
      0,
      canvas.width,
      canvas.height,
    )
    return { dataUrl: canvas.toDataURL('image/png'), width: canvas.width, height: canvas.height, itemId, name: result.name || '' }
  } finally {
    bitmap.close?.()
  }
}

function onRuntimeMessage(
  message: { type?: string; tabId?: number; itemId?: string; groupId?: string },
  _sender: unknown,
  sendResponse: (response?: unknown) => void,
) {
  if (message?.type !== 'aiBridge:screenshot') return false
  // 后台会先激活目标标签页；隐藏标签页不参与截图，避免多标签返回错误画面。
  if (document.visibilityState !== 'visible') return false
  if (message.tabId && myTabId && message.tabId !== myTabId) return false
  void screenshotItem(message).then(
    (data) => sendResponse({ ok: true, data }),
    (reason) => sendResponse({ ok: false, error: String((reason as Error)?.message || reason) }),
  )
  return true
}

/** 存储通知负责即时更新；返回前台时只校对本地状态，不轮询云端。 */
function startRefreshPolling(): () => void {
  const visible = () => {
    if (!document.hidden) void refresh()
  }
  document.addEventListener('visibilitychange', visible)
  return () => document.removeEventListener('visibilitychange', visible)
}
// 立即用本地缓存启动真实桌面，不等待壁纸、不添加首屏过渡层。
let stopPluginCacheCleanup: (() => void) | undefined
let stopComponentPreparation: (() => void) | undefined
onMounted(async () => {
  // 扩展由后台统一准备；网页版同样预备隐藏分组中的资源，但不登记网页脚本。
  if (!isExtension) stopComponentPreparation = startComponentPreparation(true)
  // 清理只在后台读取本地引用，不阻塞首屏；队列可在重新打开页面后恢复。
  stopPluginCacheCleanup = startPluginCacheCleanup()
  // 先接入服务再挂载桌面，保证组件首轮存储、网络与调度请求可用。
  scriptBridge.__XTAB_SERVICE = desktopService
  scriptBridge.__XTAB_OPEN = scriptOpen
  scriptBridge.__XTAB_USER = scriptUser
  window.addEventListener('keydown', keyboard)
  window.addEventListener('keydown', guardBusyInput, true)
  window.addEventListener('online', reconnect)
  if (isExtension) {
    void currentTab().then((tab) => {
      myTabId = tab?.id
    })
    globalThis.chrome.runtime.onMessage.addListener(onRuntimeMessage)
  }
  unwatchStore = watchStore((key) => {
    if (suppressStoreRefresh) return
    if (!document.hidden && (key === state.value?.key || ['guest', 'session'].includes(key))) void refresh()
    // config 成功落盘后使用其中的完整数组比对，不再请求独立版本列表。
    if (['initConfig', 'runtimeConfig'].includes(key)) {
      componentSyncPending.value = true
      if (!document.hidden)
        void refresh()
          .then(async () => {
            // 已显示的目录也更新；首次默认桌面挂载仍由 refresh 处理。
            if (initConfig.value) initConfig.value = await readRuntimeConfig()
            return syncComponentsOnOpen()
          })
          .catch(() => undefined)
    }
  })
  try {
    const loaded = await request({ type: 'load', localOnly: true })
    state.value = loaded
    // 首屏渲染前立即写入基线，避免子组件在下方异步恢复完成前提交修改时读取空基线。
    lastSnapshot = JSON.stringify(loaded.document.snapshot)
    // 初始缓存只是历史状态；首帧之后收到的新云端更新才弹出提示。
    lastCloudUpdate = loaded.document.cloudUpdateId || ''
    showAuthNotice(loaded)
    initConfig.value = await readRuntimeConfig()
    await recoverExit()
    lastSnapshot = JSON.stringify(state.value.document.snapshot)
    initialize()
    stopPolling = startRefreshPolling()
    // 备份面板打开时才读取列表；启动阶段不生成备份，也不读取账号云端数据。
  } catch (e) {
    error.value = friendlyError(e)
  }
})
onBeforeUnmount(() => {
  stopComponentPreparation?.()
  stopPluginCacheCleanup?.()
  releasePickerWallpaperUrls()
  // 先切换代际再取消网络，拒绝回调不会发送到已经卸载的桌面。
  revision++
  releaseWallpaperUrls()
  disposeScriptNetwork()
  disposeWebsiteIconRenders()
  disposeScriptPageRenders()
  window.removeEventListener('keydown', keyboard)
  window.removeEventListener('keydown', guardBusyInput, true)
  window.removeEventListener('online', reconnect)
  if (isExtension) globalThis.chrome.runtime.onMessage.removeListener(onRuntimeMessage)
  unwatchStore?.()
  stopPolling?.()
  clearTimeout(cloudNoticeTimer)
  clearTimeout(operationNoticeTimer)
})
onUnmounted(() => {
  // 子组件先通过桥完成清理；只撤销本实例注册的桥，避免覆盖后续页面实例。
  if (scriptBridge.__XTAB_SERVICE === desktopService) delete scriptBridge.__XTAB_SERVICE
  if (scriptBridge.__XTAB_OPEN === scriptOpen) delete scriptBridge.__XTAB_OPEN
  if (scriptBridge.__XTAB_USER === scriptUser) delete scriptBridge.__XTAB_USER
})
</script>
<template>
  <DesktopShell
    ref="ownShell"
    v-if="state"
    :key="state.key + ':' + revision"
    :desktop="ownDraft || state.document.snapshot"
    :blocked="busy"
    :profile="state.profile ? { ...state.profile, avatar: avatarImageUrl(state.profile.avatar) } : null"
    :defaults="initConfig?.desktop"
    :service="desktopService"
    :namespace="encodeURIComponent(state.key)"
    @change="commitDesktop"
    @editing="editing = $event"
    @account-mount="mountAccount"
    @backup="openPanel('backup')"
    @history="panel = 'history'"
  />
  <!-- 网页版右上角保留官网与各浏览器下载入口；扩展内已有自己的入口，不重复展示。 -->
  <WebLinks v-if="!isExtension" />
  <!-- 配置下发的未读消息在右下角逐条堆叠，点击打开当前消息详情。 -->
  <MessageStack v-if="messages.length" :messages="messages" @dismiss="dismissMessage" />
  <div v-if="cloudNotice" class="native-cloud-notice" role="status" aria-live="polite"
    ><Cloud :size="16" aria-hidden="true" /><span>已将云端数据更新到本地</span></div
  >
  <div v-if="operationNotice" class="native-cloud-notice native-operation-notice" role="status" aria-live="polite"
    ><span>{{ operationNotice }}</span></div
  >
  <div v-if="authNotice" class="native-auth-notice" role="alert"
    ><span>{{ authNotice.message }}</span
    ><button aria-label="关闭登录提示" @click="dismissAuthNotice"><X :size="16" /></button
  ></div>
  <div v-if="busy && !error" class="native-loading">正在保存桌面…</div>
  <button v-if="!conflictOpen && (state?.document.conflict || state?.document.error)" class="sync-alert" @click="openPanel('account')"
    ><Cloud :size="14" />{{ state.document.conflict ? '同步冲突' : '同步未完成' }}</button
  >
  <button v-if="state?.init?.error && !error" class="sync-alert init-alert" @click="retryInit"
    ><RotateCcw :size="14" />{{ initBusy ? '正在重试配置…' : '配置资料加载失败，重试' }}</button
  >
  <div v-if="error" class="native-error" role="alert"
    ><span>{{ errorText }}</span
    ><button @click="exportBackup">导出备份</button><button aria-label="关闭提示" @click="error = ''"><X :size="16" /></button
  ></div>
  <Teleport v-if="state && accountTarget" :to="accountTarget"
    ><AccountPanel
      :state="state"
      :prepare="settleDesktop"
      @busy="accountBusy = $event"
      @state="accountState"
      @error="error = $event"
    />
  </Teleport>
  <HistoryPanel v-if="panel === 'history'" @close="close" />
  <!-- 冲突处理是无关闭按钮的阻塞弹窗，未选择一端前不能继续操作。 -->
  <SyncConflictDialog v-if="state && conflictOpen" :state="state" :prepare="settleDesktop" @state="accountState" @export="exportBackup" />
  <AiBridgeOverlay @open-ai-dialog="openAiDialogPage" />
  <!-- 扩展首次打开在右下角提示开启 AI 连接，点击直接打开独立 AI 连接弹窗。 -->
  <AiUsageGuide @open-ai-dialog="openAiDialogPage" />
  <ScriptPermissionGuide />
  <ComponentPreparationNotice />
  <div v-if="state && panel === 'backup'" class="backup-overlay" @click.self="close"
    ><section class="native-backup backup-panel" role="dialog" aria-modal="true" aria-label="备份与恢复"
      ><header
        ><h2>备份与恢复</h2><button aria-label="关闭备份" @click="close"><X :size="20" /></button></header
      ><div v-if="!state.profile || state.document.authExpired" class="backup-local-tip">
        <Cloud :size="16" /><span>当前未登录，备份仅保存在本机，不同步到云端；登录后会自动同步。</span>
      </div>
      <div class="backup-section">
        <h3
          >备份列表<small
            >共 {{ backupList.length }} / {{ BACKUP_LIMIT }} 个{{ state.profile && !state.document.authExpired ? '' : ' · 本机' }}</small
          ></h3
        >
        <button class="backup-create" :disabled="backupBusy || busy" @click="createCloudBackup"
          ><CloudUpload :size="15" />{{ backupBusy ? '生成中…' : '立即备份' }}</button
        >
      </div>
      <div class="backup-list">
        <div v-for="record in backupList" :key="record.key" class="backup-row">
          <i :class="['backup-dot', { 'is-latest': record === backupList[0] }]"></i>
          <div class="backup-meta">
            <div class="backup-time">
              {{ formatBackupTime(record.createdAt) }}
              <span v-if="record === backupList[0]" class="backup-tag">最新</span>
              <span :class="['backup-tag', record.synced ? 'is-synced' : 'is-local']">{{ record.synced ? '已同步' : '未同步' }}</span>
            </div>
            <div class="backup-desc">{{ record.components }} 个组件 · {{ Math.ceil(record.size / 1024) }} KB</div>
          </div>
          <div class="backup-actions">
            <button :disabled="backupBusy || busy" @click="askRestore(record)">恢复</button>
            <button class="backup-icon" aria-label="下载备份" title="下载备份" :disabled="backupBusy || busy" @click="downloadBackup(record)"><Download :size="15" /></button>
            <button class="backup-trash" aria-label="删除备份" title="删除备份" :disabled="backupBusy || busy" @click="askDelete(record)"><Trash2 :size="15" /></button>
          </div>
        </div>
        <div v-if="!backupList.length" class="backup-empty">还没有备份，点击右上角「立即备份」创建第一个备份。</div>
      </div>
      <div v-if="backupConfirm && backupTarget" class="backup-confirm" @click.self="closeBackupConfirm">
        <div class="backup-confirm-card" role="alertdialog" aria-modal="true">
          <h4>{{ backupConfirm === 'restore' ? '恢复这个备份？' : '删除这个备份？' }}</h4>
          <p v-if="backupConfirm === 'restore'">确认后，桌面布局与组件配置将恢复到所选时间点的状态。</p>
          <p v-else>删除后该时间点的备份不可恢复，当前桌面不会改变。</p>
          <div class="backup-pick"><Cloud :size="16" /><b>{{ formatBackupTime(backupTarget.createdAt) }}</b><span>· {{ backupTarget.components }} 个组件</span></div>
          <div v-if="backupConfirm === 'restore'" class="backup-warn">恢复会替换当前布局与组件配置；当前状态会先自动备份。</div>
          <div class="backup-confirm-actions">
            <button :disabled="backupBusy" @click="closeBackupConfirm">取消</button>
            <button class="is-primary" :disabled="backupBusy" @click="confirmBackupAction">{{ backupConfirm === 'restore' ? '确认恢复' : '确认删除' }}</button>
          </div>
        </div>
      </div>
    </section></div
  >
</template>
