<script setup lang="ts">
import { nextTick, onMounted, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { X, Cloud, Download, Upload, RotateCcw } from 'lucide-vue-next'
import accountStyles from './account-inline.css?url'
import AccountPanel from './components/AccountPanel.vue'
import HistoryPanel from './components/HistoryPanel.vue'
import AiBridgeOverlay from './components/AiBridgeOverlay.vue'
import WebLinks from './components/WebLinks.vue'
import DesktopShell from './desktop/DesktopShell.vue'
import { isExtension, request, requestWidget } from './bridge'
import { uploadWallpaper, uploadOfficialWallpaper } from './wallpaper-service'
import { wallpaperCache, releaseWallpaperUrls } from './wallpaper-cache'
import { releasePickerWallpaperUrls } from './desktop/wallpaper-local'
import { validateDesktop, type Desktop } from './native-model'
import { avatarImageUrl } from './avatar-url'
import { exportScriptBackup, restoreScriptBackup } from './script-backup'
import { createScriptWriteBarrier } from './script-write-barrier'
import { desktopChanged, stable } from './notes-sync'
import { watchStore } from './storage'
import { scriptNetwork, disposeScriptNetwork } from './script-network'
import { downloadPluginPackage, fetchPluginRuntime, uploadPluginPackage } from './plugin-package-service'
import { renderWebsiteIcon, disposeWebsiteIconRenders } from './website-icon-client'
import { scriptScheduleStore } from './script-schedule-store'
import { readRuntimeConfig, ensureDefaultConfig, type RuntimeConfig } from './init-config'
import type { ViewState } from './coordinator'
import { useAiBridgeStore } from './ai-ui'
import { writeExitCheckpoint, clearExitCheckpoint, clearExitCheckpoints, readExitCheckpoints } from './exit-checkpoint'
const frame = ref<HTMLIFrameElement>(),
  frameSrc = ref('/xtab/index.html?v=' + __XTAB_BUILD__),
  // 自研桌面开关：?desktop=own 时渲染自有外壳，原版 iframe 继续作为对齐期回退。
  ownDesktop = ref(new URLSearchParams(globalThis.location?.search || '').get('desktop') === 'own'),
  state = ref<ViewState>(),
  panel = ref(''),
  error = ref(''),
  authNotice = ref<{ id: string; message: string }>(),
  cloudNotice = ref(false),
  busy = ref(false),
  ready = ref(false),
  initBusy = ref(false),
  initConfig = ref<RuntimeConfig>(),
  fileInput = ref<HTMLInputElement>()
const aiBridgeStore = useAiBridgeStore()
const ownShell = ref<InstanceType<typeof DesktopShell>>()
// 自有 Vue 桌面持续展示最新编辑，不被串行保存中较早一轮的回执回滚。
const ownDraft = shallowRef<Desktop>()
// 设置页内嵌在 iframe，宿主状态变化时直接推送，避免组件轮询造成旧响应覆盖新状态。
watch(
  [aiBridgeStore.settings, aiBridgeStore.state],
  () => {
    if (!ready.value) return
    send({ type: 'xtab:aiState', settings: aiBridgeStore.settings.value, state: aiBridgeStore.state.value })
  },
  { deep: true },
)
const rectPending = new Map<string, { resolve: (value: any) => void; reject: (error: Error) => void; timer: number }>()
let myTabId: number | undefined
const accountTarget = shallowRef<HTMLElement | null>(null),
  accountBusy = ref(false)
let reopenAccount = false
let pendingShare = ''
let dismissedAuthNotice = ''
let lastCloudUpdate = '',
  cloudNoticeTimer: ReturnType<typeof setTimeout> | undefined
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
let flushFrame: (() => void) | undefined,
  localReady = false,
  refreshing = false,
  unwatchStore: (() => void) | undefined
/** 可信父页掌握版本与会话，原版页面只接收布局数据。 */
function send(value: unknown) {
  frame.value?.contentWindow?.postMessage(JSON.parse(JSON.stringify(value)), location.origin)
}
/** 初始化只传公开展示资料，不传登录凭据；默认配置与组件目录来自服务端缓存。 */
function initialize() {
  // 自研桌面不经过 iframe，直接标记就绪，避免等待永远不会到达的首帧回执。
  if (ownDesktop.value) {
    ready.value = true
    void nextTick(() => {
      // 解码成功回执前保留载荷，启动刷新重建商城时仍可继续导入。
      if (pendingShare && ownShell.value) {
        ownShell.value.openComponents(pendingShare)
      } else if (['#account', '#settings', '#ai'].includes(location.hash) || reopenAccount) ownShell.value?.openSettings()
      else if (location.hash === '#plugins') ownShell.value?.openComponents()
      else if (location.hash === '#history') panel.value = 'history'
      reopenAccount = false
    })
    void request({ type: 'load', startup: true })
      .then(() => refresh())
      .catch(() => undefined)
    return
  }
  if (localReady && state.value)
    send({
      type: 'xtab:init',
      key: state.value.key,
      instance: revision,
      // 分享链接只在首次初始化时交给桌面，避免重建桌面时重复导入。
      pendingShare: pendingShare || undefined,
      profile: state.value.profile
        ? {
            userId: state.value.profile.userId,
            nickname: state.value.profile.nickname,
            avatar: avatarImageUrl(state.value.profile.avatar),
          }
        : null,
      version: state.value.document.version,
      snapshot: state.value.document.snapshot,
      defaults: initConfig.value?.desktop,
      catalog: initConfig.value?.catalog,
      wallhaven: initConfig.value?.wallhaven,
    })
}
/** 切换用户或云端桌面时重新创建运行环境，释放旧用户状态。 */
function reloadDesktop() {
  releaseWallpaperUrls()
  releasePickerWallpaperUrls()
  disposeScriptNetwork()
  disposeWebsiteIconRenders()
  reopenAccount = !!accountTarget.value
  accountTarget.value = null
  ready.value = false
  editing = false
  draft = undefined
  ownDraft.value = undefined
  revision++
  lastSnapshot = JSON.stringify(state.value?.document.snapshot)
  // 只交给 Vue 更新 src，直接赋值会让同一次切换重复导航并闪屏。
  frameSrc.value = '/xtab/index.html?v=' + __XTAB_BUILD__ + '&revision=' + revision
  if (ownDesktop.value) void nextTick(initialize)
}
/** 连续编辑串行提交，后一轮使用前一轮确认的本地版本。 */
function flush(): Promise<void> {
  if (saveTask) return saveTask
  if (!state.value || blocked || !pending) return Promise.resolve()
  // 旧 iframe 的初始化标记不是编辑，不能用旧版本保存或生成恢复记录；直接读取已到达的配置。
  if (!desktopChanged(JSON.parse(lastSnapshot), pending)) {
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
        if (!desktopChanged(JSON.parse(lastSnapshot), desktop)) continue
        const checkpoint = writeExitCheckpoint(
          checkpointId,
          state.value.key,
          state.value.document.version,
          JSON.parse(lastSnapshot),
          desktop,
        )
        const next = await request({ type: 'save', key: state.value.key, version: state.value.document.version, desktop })
        if (generation !== revision) return
        state.value = next
        clearExitCheckpoint(checkpoint)
        lastSnapshot = JSON.stringify(desktop)
        send({ type: 'xtab:ack', version: next.document.version })
      }
    } catch (e) {
      if (generation === revision) {
        blocked = true
        error.value = (e as Error).message + '；请先导出当前编辑再刷新。'
      }
    } finally {
      saving = false
      saveTask = undefined
      void refresh()
    }
  })()
  return saveTask
}
/** 打开账号或备份前刷新原版组件的延迟写入。 */
async function settleDesktop() {
  if (ready.value && !ownDesktop.value) {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        flushFrame = undefined
        reject(Error('桌面仍在保存，请稍后重试'))
      }, 5000)
      flushFrame = () => {
        clearTimeout(timer)
        flushFrame = undefined
        resolve()
      }
      send({ type: 'xtab:flush' })
    })
  }
  await flush()
}
/** 对话框阻止继续编辑，待桌面保存后再执行账号切换。 */
async function openPanel(name: string) {
  previousFocus = document.activeElement
  busy.value = true
  try {
    await settleDesktop()
    if (name === 'backup') panel.value = 'backup'
    else {
      panel.value = ''
      if (ownDesktop.value) ownShell.value?.openSettings()
      else send({ type: 'xtab:settings', account: true })
    }
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
/** 设置页承载 AI 配置，指示器和首次引导只负责把用户带到这里。 */
let aiSettingsPending = false
function openAiSettingsPage() {
  if (ownDesktop.value) {
    void nextTick(() => ownShell.value?.openSettings())
    return
  }
  if (ready.value) {
    send({ type: 'xtab:settings', account: true })
    return
  }
  // 首次引导可能早于桌面 iframe 就绪，等桌面发出 ready 后再打开设置页。
  if (aiSettingsPending) return
  aiSettingsPending = true
  let attempts = 0
  const timer = setInterval(() => {
    attempts++
    if (ready.value) {
      clearInterval(timer)
      aiSettingsPending = false
      send({ type: 'xtab:settings', account: true })
    } else if (attempts > 50) {
      clearInterval(timer)
      aiSettingsPending = false
    }
  }, 100)
}

/** 原版设置页通过组件服务读写 AI 状态，避免再开一个宿主弹窗。 */
function serveAiBridge(service: string, params: Record<string, any>): Promise<unknown> {
  if (service === 'aiBridge.get') return aiBridgeStore.refresh()
  if (service === 'aiBridge.update') return aiBridgeStore.update(params.patch && typeof params.patch === 'object' ? params.patch : params)
  if (service === 'aiBridge.pair') return aiBridgeStore.pair()
  if (service === 'aiBridge.rejectPairing') return aiBridgeStore.rejectPairing()
  if (service === 'aiBridge.allowPairing') return aiBridgeStore.allowPairing()
  if (service === 'aiBridge.unpair') return aiBridgeStore.unpair()
  return Promise.reject(Error('不支持的 AI 连接操作'))
}

/** 只挂载到当前同源设置页的固定插槽，表单逻辑和认证请求仍由宿主管理。 */
function mountAccount(ownTarget?: HTMLElement | null) {
  if (ownDesktop.value && !ownTarget) {
    accountTarget.value = null
    return
  }
  const doc = ownDesktop.value ? document : frame.value?.contentDocument,
    target = ownDesktop.value ? ownTarget : doc?.getElementById('xtab-account-host')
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
/** 自有桌面直接调用既有可信服务，保持与 iframe 路由一致的账号和版本边界。 */
async function desktopService(service: string, params: Record<string, any> = {}): Promise<any> {
  const current = state.value
  if (!current) throw Error('桌面尚未就绪')
  if (service.startsWith('aiBridge.')) return serveAiBridge(service, params)
  if (service === 'scriptFetch') return scriptNetwork(params)
  if (service === 'websiteIconRender') return renderWebsiteIcon(params)
  if (service === 'scriptSchedule') return scriptScheduleStore(params)
  if (service === 'wallpaperCache') return wallpaperCache(current.key, params)
  if (service === 'defaults') return (await ensureDefaultConfig()).desktop
  if (service === 'pluginPackage') return pluginPackageCommand(params)
  const task = requestWidget({ type: 'widgetService', key: current.key, service, params })
  if (service === 'scriptStorage' && ['seed', 'set', 'remove'].includes(params.action)) scriptWrites.track(task)
  return task
}
/** 插件包运行/上传/下载：上传包含 File，必须走宿主直连而非后台 JSON 通道。 */
async function pluginPackageCommand(params: Record<string, any>): Promise<unknown> {
  const action = params?.action
  const id = typeof params?.id === 'string' ? params.id.trim() : ''
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) throw Error('插件标识无效')
  if (action === 'runtime')
    return fetchPluginRuntime(id, typeof params.version === 'string' ? params.version : '', params.openSource !== false)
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

/** 原版 iframe 与自研桌面共用同一条保存链路：校验、置为待提交、串行落盘。 */
function commitDesktop(snapshot: unknown) {
  // 替换期间旧桌面的异步轮换/导入结果不能与新快照竞争；iframe 的 flush 仍正常接收。
  if (ownDesktop.value && busy.value) return
  try {
    draft = validateDesktop(snapshot)
    ownDraft.value = draft
    pending = draft
    void flush()
  } catch (e) {
    error.value = (e as Error).message
  }
}

/** 只信任当前同源 iframe 的消息，认证凭据不会通过此通道传递。 */
function receive(event: MessageEvent) {
  if (event.source !== frame.value?.contentWindow || event.origin !== location.origin) return
  const data = event.data
  if (data?.type === 'xtab:handshake') initialize()
  if (data?.type !== 'xtab:handshake' && data?.instance !== revision) return
  // 上传包含二进制 File，不能走 JSON 消息通道；由宿主直接持有会话上传。
  if (data?.type === 'xtab:wallpaperUpload' && state.value) {
    const generation = revision,
      id = data.id
    if (typeof id !== 'string' || id.length > 80) return
    const task = data.kind === 'official' ? uploadOfficialWallpaper(data.file, data.cover || null, data.name) : uploadWallpaper(data.file)
    void task.then(
      (value) => {
        if (generation === revision) send({ type: 'xtab:serviceResult', instance: generation, id, value })
      },
      (e) => {
        if (generation === revision)
          send({ type: 'xtab:serviceResult', instance: generation, id, error: String(e.message || e).slice(0, 200) })
      },
    )
    return
  }
  // AI 截图先向桌面 iframe 询问组件矩形，再裁剪当前可见标签页。
  if (data?.type === 'xtab:rectResult') {
    const task = rectPending.get(String(data.id || ''))
    if (task) {
      clearTimeout(task.timer)
      rectPending.delete(String(data.id || ''))
      task.resolve(data)
    }
    return
  }
  // 默认布局仅在用户重置时按需读取，由可信宿主访问固定公开接口。
  if (data?.type === 'xtab:service' && state.value) {
    const generation = revision,
      id = data.id
    if (typeof id !== 'string' || id.length > 80) return
    const task =
      typeof data.service === 'string' && data.service.startsWith('aiBridge.')
        ? serveAiBridge(data.service, data.params ?? {})
        : data.service === 'scriptFetch'
          ? scriptNetwork(data.params ?? {})
          : data.service === 'websiteIconRender'
            ? renderWebsiteIcon(data.params ?? {})
            : data.service === 'scriptSchedule'
              ? scriptScheduleStore(data.params ?? {})
              : data.service === 'wallpaperCache'
                ? wallpaperCache(state.value.key, data.params ?? {})
                : data.service === 'defaults'
                  ? ensureDefaultConfig().then((config) => config.desktop)
                  : data.service === 'pluginPackage'
                    ? pluginPackageCommand(data.params ?? {})
                    : requestWidget({ type: 'widgetService', key: state.value.key, service: data.service, params: data.params })
    // 跨 iframe 版本保留在途写入，避免后台迟到写入覆盖随后导入的备份。
    if (data.service === 'scriptStorage' && ['seed', 'set', 'remove'].includes(data.params?.action)) scriptWrites.track(task)
    void task.then(
      (value) => {
        if (generation === revision) send({ type: 'xtab:serviceResult', instance: generation, id, value })
      },
      (e) => {
        if (generation === revision) {
          if (data.service === 'defaults') error.value = String(e.message || e)
          send({ type: 'xtab:serviceResult', instance: generation, id, error: String(e.message || e), errorName: e.name })
        }
      },
    )
    return
  }
  // 运行时确认首帧已绘制后才恢复网络任务，不参与本地桌面的初始化等待。
  if (data?.type === 'xtab:ready') {
    // 桌面确认完成初始化后才算收到分享载荷，避免发给尚未加载的 iframe 后丢失。
    pendingShare = ''
    if (!ready.value) {
      ready.value = true
      void request({ type: 'load', startup: true })
        .then(() => refresh())
        .catch(() => undefined)
    }
    send({ type: 'xtab:aiState', settings: aiBridgeStore.settings.value, state: aiBridgeStore.state.value })
    if (reopenAccount || location.hash === '#account') {
      send({ type: 'xtab:settings', account: true })
      reopenAccount = false
    } else if (location.hash === '#settings') send({ type: 'xtab:settings' })
    else if (location.hash === '#plugins') send({ type: 'xtab:plugins' })
    else if (location.hash === '#ai') openAiSettingsPage()
    else if (location.hash === '#history') {
      previousFocus = document.activeElement
      panel.value = 'history'
    }
  }
  // 桌面里的内置页面图标（chrome://history 等）由宿主接管，原版只发送无凭据的面板意图。
  if (data?.type === 'xtab:open') {
    if (data.panel === 'account-mount') mountAccount()
    else if (data.panel === 'account-unmount') accountTarget.value = null
    else if (data.panel === 'ai') openAiSettingsPage()
    else if (data.panel === 'history') {
      previousFocus = document.activeElement
      panel.value = 'history'
    } else void openPanel(data.panel)
  }
  if (data?.type === 'xtab:flushed') flushFrame?.()
  if (data?.type === 'xtab:editing') editing = !!data.editing
  if (data?.type === 'xtab:error') error.value = String(data.message)
  if (data?.type === 'xtab:change') commitDesktop(data.snapshot)
}
/** 账号操作返回后应用唯一本机配置，丢弃旧运行环境的待提交消息。 */
function accountState(next: ViewState) {
  const previousKey = state.value?.key,
    previousAvatar = state.value?.profile?.avatar,
    // 后台规范化会调整 JSON 键顺序，只有实际内容变化才重建桌面。
    changed = next.key !== previousKey || stable(next.document.snapshot) !== stable(JSON.parse(lastSnapshot))
  showCloudUpdate(next)
  state.value = next
  pending = undefined
  blocked = false
  if (previousKey && next.key !== previousKey) {
    clearExitCheckpoints(previousKey)
    clearExitCheckpoints(next.key)
  }
  // 头像变化不必重建桌面：只同步侧栏展示用的图片地址，避免打断正在进行的编辑。
  if (next.profile && next.profile.avatar !== previousAvatar && !changed)
    send({ type: 'xtab:avatar', avatar: avatarImageUrl(next.profile.avatar) })
  if (changed) reloadDesktop()
}
function close() {
  panel.value = ''
  if (previousFocus instanceof HTMLElement) previousFocus.focus()
}
/** 导出桌面及脚本独立本地数据；不读取账号令牌或云端业务数据。 */
async function exportBackup() {
  const snapshot = draft || state.value?.document.snapshot
  if (!snapshot) return
  try {
    const backup = await exportScriptBackup(snapshot)
    const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'xtab-' + new Date().toISOString().slice(0, 10) + '.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch (e) {
    error.value = (e as Error).message
  }
}
/** 导入前停止旧脚本，等待同一桌面实例确认，防止迟到写入覆盖恢复的数据。 */
async function stopScriptsForImport() {
  const source = frame.value?.contentWindow
  if (!source || !ready.value) return
  const id = crypto.randomUUID(),
    generation = revision
  await new Promise<void>((resolve, reject) => {
    const finish = (reason?: Error) => {
      clearTimeout(timer)
      window.removeEventListener('message', receive)
      if (reason) reject(reason)
      else resolve()
    }
    const receive = (event: MessageEvent) => {
      if (
        event.source !== source ||
        event.origin !== location.origin ||
        event.data?.instance !== generation ||
        event.data?.id !== id ||
        event.data?.type !== 'xtab:scriptsDisposed'
      )
        return
      finish()
    }
    const timer = setTimeout(() => finish(Error('脚本停止确认超时，未导入备份，请重试。')), 5000)
    window.addEventListener('message', receive)
    send({ type: 'xtab:dispose-scripts', id, instance: generation })
  })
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
    await stopScriptsForImport()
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
    error.value = (e as Error).message
  } finally {
    if (suspended) reloadDesktop()
    busy.value = false
  }
}
async function importBackup(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  try {
    await replaceDesktop(validateDesktop(JSON.parse(await file.text())))
  } catch (e) {
    error.value = (e as Error).message
  }
  ;(event.target as HTMLInputElement).value = ''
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
    const next = await request({ type: 'load' })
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
      changed = next.key !== previousKey || stable(next.document.snapshot) !== stable(JSON.parse(lastSnapshot))
    if (changed && (editing || panel.value || accountTarget.value)) return
    // 账号变化后旧分区不会再被读取，清掉其未确认记录，避免下次启动误恢复已清空的数据。
    if (next.key !== previousKey) {
      clearExitCheckpoints(previousKey)
      clearExitCheckpoints(next.key)
    }
    // 首次配置到达后重新加载一次原版页面，让组件目录与重置默认值生效。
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
  } catch {
    /* 离线保留已加载桌面。 */
  } finally {
    refreshing = false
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
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
/** 初始化配置失败后手动重试；实际结果仍由轮询刷新。 */
async function retryInit() {
  if (initBusy.value) return
  initBusy.value = true
  try {
    state.value = await request({ type: 'init' })
  } catch (e) {
    error.value = (e as Error).message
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
      error.value = (e as Error).message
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

/** 桌面 iframe 负责切到目标分组并返回组件实际矩形。 */
function iframeRect(itemId: string, groupId: string): Promise<any> {
  return new Promise((resolve, reject) => {
    if (!ready.value || !frame.value?.contentWindow) {
      reject(Error('桌面尚未加载完成，请稍后再试'))
      return
    }
    const id = crypto.randomUUID()
    const timer = window.setTimeout(() => {
      rectPending.delete(id)
      reject(Error('查找组件超时，请确认组件在当前桌面分组中'))
    }, 3500)
    rectPending.set(id, { resolve, reject, timer })
    send({ type: 'xtab:rect', id, itemId, groupId })
  })
}

/** 只截目标组件局部；组件不在前台标签页时由后台先临时激活该标签页。 */
async function screenshotItem(message: { itemId?: string; groupId?: string }) {
  const itemId = String(message.itemId || '')
  if (!itemId) throw Error('截图需要 itemId')
  const result = await iframeRect(itemId, String(message.groupId || ''))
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

/** 存储通知负责即时更新；仅可见页面低频补偿，隐藏后释放计时器，返回立即校对。 */
function startRefreshPolling(): () => void {
  let timer: ReturnType<typeof setInterval> | undefined
  let lastSync = 0
  // 网页没有后台 alarm；可见时复用现有同步入口，每分钟检查会话并同步数据。
  const tick = async () => {
    if (!isExtension && Date.now() - lastSync >= 60000) {
      lastSync = Date.now()
      await reconnect()
    }
    await refresh()
  }
  const resume = () => {
    clearInterval(timer)
    timer = undefined
    if (!document.hidden) timer = setInterval(() => void tick(), 30000)
  }
  const visible = () => {
    resume()
    if (!document.hidden) void tick()
  }
  document.addEventListener('visibilitychange', visible)
  resume()
  return () => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', visible)
  }
}
// 立即用本地缓存启动真实桌面，不绘制过渡页；联网仍由真实桌面首帧通知触发。
onMounted(async () => {
  window.addEventListener('message', receive)
  window.addEventListener('keydown', keyboard)
  window.addEventListener('keydown', guardBusyInput, true)
  window.addEventListener('online', reconnect)
  if (isExtension) {
    void currentTab().then((tab) => {
      myTabId = tab?.id
    })
    globalThis.chrome.runtime.onMessage.addListener(onRuntimeMessage)
  }
  // 分享链接只在打开桌面时读取一次，随即从地址栏移除，刷新不会重复导入。
  const startHash = globalThis.location?.hash || ''
  if (startHash.startsWith('#import=')) {
    pendingShare = startHash.slice('#import='.length)
    globalThis.history?.replaceState(null, '', (globalThis.location?.pathname || '') + (globalThis.location?.search || ''))
  }
  unwatchStore = watchStore((key) => {
    if (!document.hidden && (key === state.value?.key || ['guest', 'session', 'initConfig', 'runtimeConfig'].includes(key))) void refresh()
  })
  try {
    state.value = await request({ type: 'load', localOnly: true })
    // 初始缓存只是历史状态；首帧之后收到的新云端更新才弹出提示。
    lastCloudUpdate = state.value.document.cloudUpdateId || ''
    showAuthNotice(state.value)
    initConfig.value = await readRuntimeConfig()
    await recoverExit()
    lastSnapshot = JSON.stringify(state.value.document.snapshot)
    localReady = true
    initialize()
    stopPolling = startRefreshPolling()
  } catch (e) {
    error.value = (e as Error).message
  }
})
onBeforeUnmount(() => {
  releasePickerWallpaperUrls()
  // 先切换代际再取消网络，拒绝回调不会发送到已经卸载的桌面。
  revision++
  releaseWallpaperUrls()
  disposeScriptNetwork()
  disposeWebsiteIconRenders()
  window.removeEventListener('message', receive)
  window.removeEventListener('keydown', keyboard)
  window.removeEventListener('keydown', guardBusyInput, true)
  window.removeEventListener('online', reconnect)
  if (isExtension) globalThis.chrome.runtime.onMessage.removeListener(onRuntimeMessage)
  for (const task of rectPending.values()) clearTimeout(task.timer)
  rectPending.clear()
  unwatchStore?.()
  stopPolling?.()
  clearTimeout(cloudNoticeTimer)
})
</script>
<template>
  <main class="native-host" :class="{ 'native-own-host': ownDesktop }"
    ><DesktopShell
      ref="ownShell"
      v-if="ownDesktop && state"
      :key="state.key + ':' + revision"
      :desktop="ownDraft || state.document.snapshot"
      :blocked="busy"
      :profile="state.profile ? { ...state.profile, avatar: avatarImageUrl(state.profile.avatar) } : null"
      :defaults="initConfig?.desktop"
      :catalog="initConfig?.catalog"
      :service="desktopService"
      :namespace="encodeURIComponent(state.key)"
      @change="commitDesktop"
      @share-consumed="!busy && (pendingShare = '')"
      @account-mount="mountAccount"
      @backup="openPanel('backup')"
      @history="panel = 'history'"
    /><iframe ref="frame" v-else :src="frameSrc" title="xTab 新标签页桌面" @load="initialize" />
    <!-- 网页版右上角保留官网与各浏览器下载入口；扩展内已有自己的入口，不重复展示。 -->
    <WebLinks v-if="!isExtension" />
    <div v-if="cloudNotice" class="native-cloud-notice" role="status" aria-live="polite"
      ><Cloud :size="16" aria-hidden="true" /><span>已将云端数据更新到本地</span></div
    >
    <div v-if="authNotice" class="native-auth-notice" role="alert"
      ><span>{{ authNotice.message }}</span
      ><button aria-label="关闭登录提示" @click="dismissAuthNotice"><X :size="16" /></button
    ></div>
    <div v-if="busy && !error" class="native-loading">正在保存桌面…</div>
    <button v-if="state?.document.conflict || state?.document.error" class="sync-alert" @click="openPanel('account')"
      ><Cloud :size="14" />{{ state.document.conflict ? '同步冲突' : '同步未完成' }}</button
    >
    <button v-if="state?.init?.error && !error" class="sync-alert init-alert" @click="retryInit"
      ><RotateCcw :size="14" />{{ initBusy ? '正在重试配置…' : '配置资料加载失败，重试' }}</button
    >
    <div v-if="error" class="native-error" role="alert"
      ><span>{{ error }}</span
      ><button @click="exportBackup">导出桌面</button><button aria-label="关闭提示" @click="error = ''"><X :size="16" /></button
    ></div>
    <Teleport v-if="state && accountTarget" :to="accountTarget"
      ><AccountPanel
        :state="state"
        :prepare="settleDesktop"
        @busy="accountBusy = $event"
        @state="accountState"
        @export="exportBackup"
        @error="error = $event"
      />
    </Teleport>
    <HistoryPanel v-if="panel === 'history'" @close="close" />
    <AiBridgeOverlay @open-settings-page="openAiSettingsPage" />
    <div v-if="state && panel === 'backup'" class="backup-overlay" @click.self="close"
      ><section class="native-backup" role="dialog" aria-modal="true" aria-label="备份与恢复"
        ><header
          ><h2>备份与恢复</h2><button aria-label="关闭备份" @click="close"><X :size="20" /></button></header
        ><p>保存完整桌面、分组、组件设置、待办和备忘录。</p>
        <button @click="exportBackup"
          ><Download :size="18" /><span>导出备份<small>将当前桌面保存为 JSON 文件</small></span></button
        >
        <button :disabled="busy" @click="fileInput?.click()"
          ><Upload :size="18" /><span>导入备份<small>替换前自动保留当前桌面的恢复副本</small></span></button
        ><input ref="fileInput" hidden type="file" accept="application/json,.json" @change="importBackup" />
        <button :disabled="busy || !state.document.backup" @click="state.document.backup && replaceDesktop(state.document.backup)"
          ><RotateCcw :size="18" /><span>恢复上一次桌面<small>恢复导入或云端替换前的副本</small></span></button
        >
        <button v-if="state.document.exitRecovery" :disabled="busy" @click="replaceDesktop(state.document.exitRecovery)"
          ><RotateCcw :size="18" /><span>恢复上次未保存的编辑<small>查看自动保留的旧编辑，恢复前会备份当前桌面</small></span></button
        >
        <button
          v-if="state.profile && state.document.accountRecovery"
          :disabled="busy"
          @click="replaceDesktop(state.document.accountRecovery)"
          ><RotateCcw :size="18" /><span
            >恢复此账号未同步内容<small>找回切换账号前保留的本机编辑，恢复前可先导出当前桌面</small></span
          ></button
        >
        <button :disabled="busy" @click="resetDesktop"
          ><RotateCcw :size="18" /><span>恢复默认布局<small>恢复服务端下发的默认桌面，当前桌面保留为恢复副本</small></span></button
        >
        <button @click="openPanel('account')"
          ><Cloud :size="18" /><span>账号与云同步<small>连接云创未来账号</small></span></button
        >
      </section></div
    >
  </main>
</template>
