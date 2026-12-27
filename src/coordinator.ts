import { createDesktop, validateDesktop, portableDesktop, type Desktop } from './native-model'
import {
  readInitConfig,
  fetchInitConfig,
  ConfigValidationError,
  persistInitConfig,
  normalizeInitConfig,
  readRuntimeConfig,
  persistRuntimeConfig,
  normalizeRuntimeConfig,
  USER_DESKTOP_BROKEN,
  type InitConfig,
  type RuntimeConfig,
} from './init-config'
import { readStore, writeStore, removeStore, withStoreLock } from './storage'
import { withoutLocalDraftPreviews, retainLocalDraftPreviews, hasLocalDraftPreviews } from './local-draft-desktop'
import {
  claimRequestWindow,
  claimStartupRequest,
  finishRequestWindow,
  ownsStartupRequest,
  finishStartupRequest,
  renewStartupRequest,
} from './request-window'
import { api, ApiError, sendEmailCode, login, registerEmail, avatarOf, type Session, type Profile } from './auth'
import { browserSessionEnabled, connectBrowserSession, endBrowserSession } from './browser-session'
import { decideSync, type LocalDocument, type Remote } from './sync'
import { syncNotes, withoutNotes, noteRows, markChanges, stable, desktopChanged, layoutFingerprint } from './notes-sync'
import { remapLocalIconReferences, syncLocalIcons } from './icon-service'
import { migrateOfficialWidgets } from './desktop/official-widgets'
import { addWebsiteToTabGroup } from './tab-group-menu'
import { operateComponentStorage, type ComponentStorageRequest } from './component-config-storage'
import type { MessageInbox } from './message-center'
export interface ViewState {
  storageResult?: unknown
  key: string
  document: LocalDocument
  profile: Profile | null
  init?: { ready: boolean; version?: string; error?: string; message?: MessageInbox }
  /** 冲突来源：桌面配置或备忘录；仅用于宿主区分阻塞弹窗文案。 */
  conflictSource?: 'desktop' | 'notes'
}
export type Message = {
  type:
    | 'load'
    | 'sync'
    | 'resumeSync'
    | 'logout'
    | 'sendEmail'
    | 'login'
    | 'register'
    | 'save'
    | 'import'
    | 'resolve'
    | 'avatar'
    | 'recover'
    | 'init'
    | 'applyInit'
    | 'applyCatalog'
    | 'dismissAuthNotice'
    | 'componentStorage'
    | 'suspendSync'
    | 'addGroupEntry'
  componentStorage?: ComponentStorageRequest
  /** 标签栏右键“添加到分组”提交的网站与目标分组。 */
  groupEntry?: { groupId?: string; url?: string; name?: string; iconSrc?: string }
  noticeId?: string
  key?: string
  version?: number
  desktop?: Desktop
  backup?: Desktop
  config?: InitConfig
  /** 捕获请求发起时的令牌，仅用于防止迟到登录结果覆盖新会话；空串表示访客。 */
  configAuthToken?: string
  configRequestOwner?: string
  configVersion?: number
  configBaseRevision?: number
  catalogConfig?: RuntimeConfig
  account?: string
  secret?: string
  /** 邮箱注册提交的昵称与密码，仅注册消息使用。 */
  nickname?: string
  password?: string
  mode?: 'password' | 'email'
  choice?: 'local' | 'cloud'
  avatar?: string | null
  automatic?: boolean
  /** 自动同步失败时静默等待下次重试，不写入可展示的错误状态。 */
  silent?: boolean
  startup?: boolean
  localOnly?: boolean
  force?: boolean
  baseline?: Desktop
}
/** 访客与登录账号共用同一份本机配置；账号只决定云端同步对象。 */
const LOCAL_KEY = 'guest'
let queue: Promise<unknown> = Promise.resolve()
let debounce: ReturnType<typeof setTimeout> | undefined
let openedKey: string | undefined
/** 配置缓存支撑首屏；每次打开异步刷新，失败保留旧配置。 */
let initConfig: InitConfig | undefined,
  initLoading = false,
  initError = ''
let runtimeConfig: RuntimeConfig | undefined
/** 完整默认缓存与组件资料缓存独立恢复，两者都只读取本地。 */
async function restoreConfig(): Promise<void> {
  if (!initConfig) initConfig = await readInitConfig()
  if (!runtimeConfig) runtimeConfig = initConfig ?? (await readRuntimeConfig())
}
/** 账号登录、退出或失效时清掉上一个身份的待弹消息，避免下一位使用者看到。 */
function clearPendingMessages(): void {
  if (runtimeConfig) delete runtimeConfig.message
  if (initConfig) delete initConfig.message
}
/** 后台队列与网页跨标签页锁共同保护读取、版本校验和落盘这一完整操作。 */
function enqueue(message: Message): Promise<ViewState> {
  const result = queue.then(() => withStoreLock(() => handle(message)))
  queue = result.catch(() => undefined)
  return result
}
/** 已落盘的当前版本缓存只读直出，不等待其他页面或后台正在执行的慢网络请求。 */
export async function dispatch(message: Message): Promise<ViewState> {
  if (message.type === 'load' && message.localOnly) {
    const session = await readStore<Session | null>('session'),
      key = session ? 'user:' + session.profile.userId : LOCAL_KEY
    const document = await readStore<LocalDocument>(LOCAL_KEY)
    // 旧结构或携带源码/内联图片/业务数据的配置直接作废，交给队列重置为默认桌面。
    let valid = false
    if (document?.snapshot.schemaVersion === 2) {
      try {
        validateDesktop(document.snapshot)
        valid = true
      } catch {
        valid = false
      }
    }
    // 旧账号分区存在时交给队列完成一次性迁移；其余只读缓存立即返回。
    if (valid && document && !document.seed && !(session && (await readStore<LocalDocument>('user:' + session.profile.userId)))) {
      await restoreConfig()
      return view({ key, document, profile: session?.profile ?? null })
    }
  }
  // 创建、升级迁移和骨架替换涉及写入，继续通过同一队列和跨页锁保护。
  return enqueue(message)
}
/** 读取唯一本机配置；升级时把当前账号的旧分区迁移过来，并为主页与账号提供独立公开 key。 */
async function context(migrate = true): Promise<ViewState & { session?: Session }> {
  const session = await readStore<Session | null>('session'),
    key = session ? 'user:' + session.profile.userId : LOCAL_KEY
  await restoreConfig()
  let document = await readStore<LocalDocument>(LOCAL_KEY),
    adopted = false,
    changed = false
  if (migrate && session) {
    const legacy = await readStore<LocalDocument>(key)
    if (legacy) {
      // 旧版登录用户实际看到的是账号分区，迁移时把原访客配置保留为恢复副本。
      if (document && stable(document.snapshot) !== stable(legacy.snapshot)) legacy.backup = validateDesktop(document.snapshot)
      document = legacy
      adopted = true
    }
  }
  if (document && Number(document.snapshot.schemaVersion) === 1) {
    await writeStore('legacy:' + key, document)
    document.snapshot = validateDesktop(document.snapshot)
    document.version++
    document.dirty = true
    changed = true
  }
  if (document) {
    try {
      document.snapshot = validateDesktop(document.snapshot)
    } catch {
      // 不兼容旧结构（含组件源码、内联图标、业务数据或运行数据）直接作废并回到默认桌面。
      document.snapshot = validateDesktop(createDesktop())
      document.version++
      document.baseRevision = 0
      document.dirty = false
      delete document.conflict
      delete document.cloudBroken
      delete document.syncedLayoutFingerprint
      changed = true
    }
  }
  if (!document) {
    document = { snapshot: validateDesktop(createDesktop()), version: 0, baseRevision: 0, dirty: false, seed: !initConfig }
    await writeStore(LOCAL_KEY, document)
  } else {
    // 老快照升级时一次性补入时钟/搜索组件；不改版本也不标脏，避免与其他标签页顶版本。
    if (migrateOfficialWidgets(document.snapshot)) changed = true
    if (adopted || changed) await writeStore(LOCAL_KEY, document)
  }
  if (adopted) await removeStore(key)
  return { key, document, profile: session?.profile ?? null, session: session ?? undefined }
}
/** 公开状态不包含令牌。 */
function view(ctx: ViewState): ViewState {
  const d = ctx.document,
    n = d.notesSync
  return {
    key: ctx.key,
    document: {
      ...d,
      dirty: d.dirty || !!n?.dirty,
      // 旧版持久过期标记不能把仍有本地会话的首帧显示成未登录；实际401会先清会话。
      authExpired: ctx.profile ? undefined : d.authExpired,
      error: ctx.profile && d.authExpired ? undefined : d.error || n?.error,
      conflict:
        d.conflict ||
        (n?.conflict
          ? {
              revision: n.conflict.revision,
              schemaVersion: 2,
              snapshot: n.conflict.notes ? { ...d.snapshot, notes: n.conflict.notes } : null,
              updatedAt: n.conflict.updatedAt || null,
            }
          : undefined),
    },
    profile: ctx.profile,
    init: {
      ready: !!runtimeConfig,
      version: runtimeConfig?.version,
      error: initError || undefined,
      // 未读消息只存在于本次配置响应，随状态交给页面弹出，不写入本地缓存。
      message: runtimeConfig?.message,
    },
    // 桌面冲突优先于备忘录冲突；两者同时存在时先处理桌面。
    conflictSource: d.conflict ? 'desktop' : n?.conflict ? 'notes' : undefined,
  }
}
/** 标记本地修改并保留版本，标签页之间通过 storage 事件刷新。 */
async function persist(ctx: ViewState): Promise<ViewState> {
  await writeStore(LOCAL_KEY, ctx.document)
  return view(ctx)
}
/** 所有登录入口统一重建基线；跨账号接续时隔离旧账号本机内容，禁止上传给新账号。 */
async function activateSession(session: Session, iconRemap: Record<string, string> = {}): Promise<Awaited<ReturnType<typeof context>>> {
  // 换号前先丢弃旧账号未展示的消息；新账号的配置会重新下发自己的未读。
  clearPendingMessages()
  const previous = await context(false)
  const previousUser = previous.profile?.userId ?? (await readStore<string>('browserPreviousUser'))
  if (previousUser && previousUser !== session.profile.userId) {
    // 本机草稿不进入云 dirty，但切号也必须归档；普通干净快照仍不能覆盖旧恢复记录。
    if (previous.document.dirty || previous.document.notesSync?.dirty || hasLocalDraftPreviews(previous.document.snapshot))
      await writeStore('browserRecovery:' + previousUser, previous.document)
    await writeStore(LOCAL_KEY, {
      snapshot: validateDesktop(createDesktop()),
      version: previous.document.version + 1,
      baseRevision: 0,
      dirty: false,
      seed: !initConfig,
    } satisfies LocalDocument)
  }
  await writeStore('session', session)
  await writeStore('browserPreviousUser', session.profile.userId)
  const ctx = await context(false)
  // 登录补传成功后先把本机图标引用换成永久地址，防止 local-icon 进入云端配置。
  if (Object.keys(iconRemap).length) {
    const mapped = remapLocalIconReferences(ctx.document.snapshot, iconRemap)
    if (mapped.changed) ctx.document.snapshot = validateDesktop(mapped.value)
  }
  const recovery = await readStore<LocalDocument>('browserRecovery:' + session.profile.userId)
  if (recovery) ctx.document.accountRecovery = validateDesktop(recovery.snapshot)
  else delete ctx.document.accountRecovery
  openedKey = ctx.key
  delete ctx.document.authExpired
  delete ctx.document.authNotice
  ctx.document.baseRevision = 0
  ctx.document.loginSyncPending = true
  ctx.document.loginSyncVersion = ctx.document.version
  delete ctx.document.cloudMd5
  delete ctx.document.syncedLayoutFingerprint
  delete ctx.document.conflict
  delete ctx.document.error
  delete ctx.document.notesSync
  await persist(ctx)
  return ctx
}

/** 被动退出只停止认证和云写入，未上传的本机内容继续保留，提示由用户关闭后持久消除。 */
async function browserLoggedOut(ctx: Awaited<ReturnType<typeof context>>): Promise<void> {
  if (!ctx.session) return
  // 被动退出后游客不应看到上一个账号的未读消息。
  clearPendingMessages()
  clearTimeout(debounce)
  debounce = undefined
  await writeStore('browserPreviousUser', ctx.session.profile.userId)
  await writeStore('session', null)
  delete ctx.session
  ctx.profile = null
  ctx.key = LOCAL_KEY
  openedKey = LOCAL_KEY
  delete ctx.document.authExpired
  delete ctx.document.error
  delete ctx.document.conflict
  delete ctx.document.loginSyncPending
  delete ctx.document.loginSyncVersion
  if (ctx.document.notesSync) delete ctx.document.notesSync.error
  ctx.document.authNotice = {
    id: crypto.randomUUID(),
    message: '登录已退出，请重新登录。本机内容已保留。',
  }
  await persist(ctx)
}

/** 修改后等待 3 秒再同步，新修改重置计时，只上传最后一次完整设置。 */
function schedule(key: string, postpone = true, delay = 3000): void {
  // 新标签只确保已有任务会运行，不反复延后尚未提交的编辑。
  if (debounce && !postpone) return
  clearTimeout(debounce)
  debounce = setTimeout(() => {
    debounce = undefined
    void dispatch({ type: 'sync', key, automatic: true, silent: true }).catch(() => undefined)
  }, delay)
  if (globalThis.chrome?.alarms) void chrome.alarms.create('xtab-sync', { when: Date.now() + delay })
}
/** 校验服务端快照完整性，避免错误接口响应覆盖本地桌面。 */
function remoteValid(value: Remote, local?: LocalDocument): Remote {
  if (
    !value ||
    !Number.isSafeInteger(value.revision) ||
    value.revision < 0 ||
    ![1, 2].includes(value.schemaVersion) ||
    (value.revision > 0 &&
      !value.snapshot &&
      !(
        value.unchanged === true &&
        local &&
        value.revision === local.baseRevision &&
        value.md5 === local.cloudMd5 &&
        typeof value.md5 === 'string' &&
        /^[a-f0-9]{32}$/.test(value.md5)
      ))
  )
    throw Error('云端桌面响应无效')
  if (value.snapshot) value.snapshot = validateDesktop(value.snapshot)
  return value
}
/** 统一 config 每次打开后台刷新；仅下载的暂时失败允许三次重试，协议及落盘错误不重取。 */
async function startInit(ctx: ViewState & { session?: Session }, force = false, refresh = false): Promise<void> {
  const defaults = !!ctx.document.seed
  // 其他页面可能刚完成初始化，先恢复持久缓存再决定是否联网。
  await restoreConfig()
  if ((!refresh && !force && (defaults ? initConfig : runtimeConfig)) || initLoading) return
  const owner = await claimStartupRequest()
  if (!owner) return
  initLoading = true
  const token = ctx.session?.token || ''
  const configVersion = ctx.document.version,
    configBaseRevision = ctx.document.baseRevision
  const extension = !!globalThis.chrome?.runtime?.id
  if (extension) initError = ''
  void (async () => {
    try {
      for (let attempt = 0; attempt <= (extension ? 3 : 0); attempt++) {
        // 退避及网络等待都在协调器锁外；少量随机延迟避免服务恢复时集中回源。
        if (attempt) await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** (attempt - 1) + Math.random() * 250))
        if (extension) {
          const current = await withStoreLock(async () => {
            const session = await readStore<Session | null>('session')
            if ((session?.token || '') !== token) return false
            return renewStartupRequest(owner)
          })
          if (!current) return
        }
        let config: InitConfig
        try {
          config = await fetchInitConfig(token)
        } catch (error) {
          const permanent =
            error instanceof ConfigValidationError ||
            (error instanceof ApiError && ![408, 429].includes(error.status) && !(error.status >= 500 && error.status <= 599))
          if (!extension || attempt === 3 || permanent) throw error
          continue
        }
        // 请求已成功，校验/存储阶段失败不能触发另一轮下载。
        await dispatch({ type: 'applyInit', config, configAuthToken: token, configRequestOwner: owner, configVersion, configBaseRevision })
        return
      }
    } catch (error) {
      // 插件配置刷新属于后台维护；失败不弹提示、不退出登录、不清空已有缓存。
      if (!extension) initError = error instanceof Error ? error.message : '初始化配置加载失败'
    } finally {
      // 包括本地存储暂不可用的情况，后台任务都不能产生未处理拒绝。
      await withStoreLock(() => finishStartupRequest(owner, false)).catch(() => undefined)
      initLoading = false
    }
  })()
}
/** 首次启动配置到达后替换未编辑的骨架桌面；已有桌面或真实编辑只更新配置缓存。 */
async function applyInit(
  ctx: ViewState & { session?: Session },
  config: InitConfig,
  authToken?: string,
  version?: number,
  baseRevision?: number,
): Promise<ViewState> {
  const versionBeforeDefaults = ctx.document.version
  const normalized = normalizeInitConfig(config)
  await persistInitConfig(normalized)
  const { auth, userDesktop, userDesktopError: _userDesktopError, ...shared } = normalized
  initConfig = shared
  runtimeConfig = shared
  initError = ''
  // 只消费本次请求确认的身份，公共缓存和旧账号响应都不能改变当前登录。
  const currentSession = await readStore<Session | null>('session')
  const identityReady = authToken !== undefined && authToken === (currentSession?.token || '') && authToken === (ctx.session?.token || '')
  if (identityReady) {
    if (auth?.status === 'expired' && ctx.session) await browserLoggedOut(ctx)
    else if (auth?.status === 'authenticated' && ctx.session && auth.profile.userId === ctx.session.profile.userId) {
      ctx.session = { ...ctx.session, profile: auth.profile }
      ctx.profile = auth.profile
      if (JSON.stringify(currentSession) !== JSON.stringify(ctx.session)) await writeStore('session', ctx.session)
    }
  }
  let cloudBrokenChanged = false
  // 云端桌面无法解析时仍保持登录可用，但暂停自动上传，避免本机内容覆盖仍可能恢复的云端快照。
  if (identityReady && ctx.session) {
    if (normalized.userDesktopError) {
      ctx.document.error = normalized.userDesktopError
      ctx.document.cloudBroken = true
      // 登录身份已确认，不能继续挂着登录优先同步标记。
      delete ctx.document.loginSyncPending
      delete ctx.document.loginSyncVersion
      cloudBrokenChanged = true
    } else if (userDesktop && ctx.document.cloudBroken) {
      delete ctx.document.cloudBroken
      if (ctx.document.error === USER_DESKTOP_BROKEN) delete ctx.document.error
      cloudBrokenChanged = true
    }
  }
  // 单一本机配置仍标记为未初始化时才应用默认值；真实编辑会先清除 seed。
  if (ctx.document.seed) {
    ctx.document.snapshot = validateDesktop(normalized.desktop)
    // 服务端默认桌面同样补入官方开源内置组件；标记参与布局指纹，避免首次同步误判编辑。
    migrateOfficialWidgets(ctx.document.snapshot)
    ctx.document.version++
    ctx.document.dirty = false
    // 默认配置替换骨架后同步更新本地基线，不能把初始化本身当作编辑。
    ctx.document.syncedLayoutFingerprint = await layoutFingerprint(ctx.document.snapshot)
    ctx.document.localSavedAt = new Date().toISOString()
    delete ctx.document.seed
    await persist(ctx)
  }
  // 账号内容只消费与本次身份一致的响应；已完成上传后到达的旧配置不能回滚基线。
  if (
    ctx.session &&
    authToken === ctx.session.token &&
    authToken === currentSession?.token &&
    auth?.status === 'authenticated' &&
    auth.profile.userId === ctx.session.profile.userId &&
    userDesktop &&
    (baseRevision === undefined || baseRevision === ctx.document.baseRevision)
  ) {
    const login =
      !!ctx.document.loginSyncPending &&
      ctx.document.loginSyncVersion === versionBeforeDefaults &&
      (version === undefined || version === versionBeforeDefaults)
    // 请求期间编辑过时按普通冲突规则处理，禁止登录优先策略覆盖新编辑。
    delete ctx.document.loginSyncPending
    delete ctx.document.loginSyncVersion
    return synchronize(ctx, undefined, login, true, false, userDesktop)
  }
  // 云桌面无法解析时没有可用的远端内容，只把暂停同步的状态落盘。
  if (cloudBrokenChanged) return persist(ctx)
  return view(ctx)
}
/** config 响应应用远端配置；其余同步只提交本地修改，异常保留本机数据。 */
async function synchronize(
  ctx: Awaited<ReturnType<typeof context>>,
  choice?: 'local' | 'cloud',
  login = false,
  silent = false,
  automatic = false,
  suppliedRemote?: Remote,
): Promise<ViewState> {
  if (!ctx.session) return view(ctx)
  // 旧版本过期标记不替代服务端判断；本次实际同步确认 401 后才退出。
  delete ctx.document.authExpired
  // 无待提交修改时绝不查询；旧周期闹钟或页面在线事件也只能唤醒真实写任务。
  if (!suppliedRemote && !choice && !ctx.document.dirty && !ctx.document.notesSync?.dirty) return view(ctx)
  // 云端桌面无法解析时只接受明确的账号操作，暂停自动上传，避免用本机内容覆盖仍可能恢复的云端快照。
  if (!suppliedRemote && !choice && ctx.document.cloudBroken) return view(ctx)
  if (automatic && (ctx.document.conflict || ctx.document.notesSync?.conflict || ctx.document.loginSyncPending)) return view(ctx)
  const windowKey = 'sync:' + ctx.session.profile.userId
  const dirtyVersion = ctx.document.dirty || ctx.document.notesSync?.dirty || login ? ctx.document.version : undefined
  if (!suppliedRemote && !(await claimRequestWindow(windowKey, !automatic, dirtyVersion))) return view(ctx)
  const d = ctx.document,
    beforeSync = validateDesktop(ctx.document.snapshot)
  // 便签冲突只作用于便签，桌面冲突只作用于布局，不能用同一次选择覆盖无关数据。
  const notesChoice = choice && !d.conflict && d.notesSync?.conflict ? choice : undefined
  const desktopChoice = notesChoice ? undefined : choice
  // 上传只使用本地已确认基线；冲突选择使用 config 已取得的版本，不再预读 desktop。
  const call = (body: unknown) => api<Remote>('/xtab/sync', ctx.session!.token, body)
  let notesAttempted = false
  // 本次布局同步是否确认成功；只有布局和便签都成功才允许记录同步时间。
  let layoutSynced = false
  try {
    const remote = suppliedRemote
        ? remoteValid(suppliedRemote, d)
        : desktopChoice && d.conflict
          ? d.conflict
          : {
              revision: d.baseRevision,
              schemaVersion: 2 as const,
              snapshot: null,
              md5: d.cloudMd5,
              updatedAt: null,
            },
      emptyCloud = remote.revision === 0
    // 登录动作以云端为准：云端有配置就覆盖本机；云端为空时只有真实编辑才上传，未编辑的默认配置保持本机。
    if (suppliedRemote || d.notesSync?.dirty || d.notesSync?.legacyPending || notesChoice || !d.notesSync?.initialized) {
      notesAttempted = true
      await syncNotes(d, ctx.session.token, remote.snapshot ? noteRows(remote.snapshot) : [], notesChoice, login && !emptyCloud)
    }
    // 便签接口已确认身份失效时禁止继续上传桌面。
    if (d.authExpired) throw new ApiError('登录已退出', 401)
    // dirty 只作兼容标记；有基线时按当前配置复核，撤销编辑后自动接受云端新版。
    const currentFingerprint = await layoutFingerprint(d.snapshot)
    if (d.syncedLayoutFingerprint) d.dirty = currentFingerprint !== d.syncedLayoutFingerprint
    let action: 'push' | 'pull' | 'conflict' | 'idle'
    if (!suppliedRemote && !desktopChoice) action = d.dirty ? 'push' : 'idle'
    else if (login) action = emptyCloud ? (d.dirty ? 'push' : 'idle') : 'pull'
    else if (remote.revision === 0 && d.baseRevision === 0) action = d.dirty ? 'push' : 'idle'
    else action = decideSync(d, remote.revision)
    // 旧版误标或上传回执丢失：配置内容相同可直接确认新版，云端回退仍保留保护。
    if (
      action === 'conflict' &&
      remote.revision > d.baseRevision &&
      remote.snapshot &&
      (await layoutFingerprint(remote.snapshot)) === currentFingerprint
    )
      action = 'pull'
    if (desktopChoice) {
      d.backup = validateDesktop(d.snapshot)
      if (desktopChoice === 'cloud' && !remote.snapshot) throw Error('云端尚无桌面，不能替换本地数据')
      action = desktopChoice === 'local' ? 'push' : 'pull'
    }
    if (action === 'conflict') {
      d.conflict = remote
      d.error = '检测到其他设备的修改，请选择要保留的版本'
    } else if (action === 'pull') {
      let previewOverflow = false
      const candidate = retainLocalDraftPreviews(validateDesktop(remote.snapshot), d.snapshot, () => {
        previewOverflow = true
      })
      // 极端满容量布局仍正常接纳；预览实例和配置保存在独立本机恢复键，后续 pull 不覆盖。
      if (previewOverflow) await writeStore('browserRecovery:localDrafts:' + ctx.session.profile.userId, d)
      candidate.notes = d.snapshot.notes
      delete candidate.storage['db:notes']
      const next = validateDesktop(candidate)
      // 云端旧快照可能没有官方开源内置组件，拉取后本地补一次，各端表现一致。
      migrateOfficialWidgets(next)
      d.backup = validateDesktop(d.snapshot)
      d.snapshot = next
      delete d.seed
      d.version++
      d.baseRevision = remote.revision
      d.cloudMd5 = remote.md5 || undefined
      d.dirty = false
      delete d.conflict
      delete d.error
      d.localSavedAt = new Date().toISOString()
      layoutSynced = true
    } else if (action === 'push') {
      if (!d.notesSync?.initialized || d.notesSync.legacyPending) throw Error('备忘录尚未迁移成功，已保留本地设置，请稍后重试')
      const snapshot = portableDesktop(withoutLocalDraftPreviews(withoutNotes(d.snapshot)))
      const result = remoteValid(await call({ baseRevision: remote.revision, schemaVersion: 2, snapshot }))
      // 后端回执必须确认版本递增且摘要来自本次快照，否则写入未生效，不能当作同步成功。
      if (
        result.revision !== remote.revision + 1 ||
        !result.snapshot ||
        (await layoutFingerprint(result.snapshot)) !== (await layoutFingerprint(snapshot))
      )
        throw Error('云端保存回执与本次提交不一致')
      d.baseRevision = result.revision
      d.cloudMd5 = result.md5 || undefined
      d.dirty = false
      delete d.conflict
      delete d.error
      layoutSynced = true
    } else {
      d.cloudMd5 = remote.md5 || undefined
      delete d.error
      delete d.conflict
      layoutSynced = true
    }
    if (action !== 'conflict') d.syncedLayoutFingerprint = await layoutFingerprint(d.snapshot)
    if (!d.notesSync?.error) {
      delete d.loginSyncPending
      delete d.loginSyncVersion
    }
    // 清除旧桌面正文只在独立存储确认后安排，使用当前版本 CAS，不能提前删除旧云端副本。
    if (
      d.notesSync?.initialized &&
      !d.notesSync.error &&
      remote.snapshot &&
      stable(remote.snapshot) !== stable(withoutNotes(remote.snapshot)) &&
      action !== 'conflict' &&
      action !== 'push'
    ) {
      const result = remoteValid(
        await call({
          baseRevision: d.baseRevision,
          schemaVersion: 2,
          snapshot: portableDesktop(withoutLocalDraftPreviews(withoutNotes(d.snapshot))),
        }),
      )
      d.baseRevision = result.revision
      d.cloudMd5 = result.md5 || undefined
    }
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) d.authExpired = true
    // 先写入错误状态，静默清理放在末尾统一处理，避免误删冲突与登录过期提示。
    d.error = d.authExpired ? '登录已过期，请重新登录' : e instanceof Error ? e.message : '同步失败'
    if (e instanceof ApiError && e.status === 409) {
      try {
        const config = await fetchInitConfig(ctx.session.token)
        if (config.auth?.status !== 'authenticated' || config.auth.profile.userId !== ctx.session.profile.userId || !config.userDesktop)
          throw Error('无法读取当前账号配置')
        const remote = remoteValid(config.userDesktop)
        // 写入已成功但回执丢失时只确认相同内容，不能再写一次或误报冲突。
        if (
          remote.revision > d.baseRevision &&
          remote.snapshot &&
          (await layoutFingerprint(remote.snapshot)) === (await layoutFingerprint(portableDesktop(d.snapshot)))
        ) {
          d.baseRevision = remote.revision
          d.cloudMd5 = remote.md5 || undefined
          d.dirty = false
          d.syncedLayoutFingerprint = await layoutFingerprint(d.snapshot)
          delete d.conflict
          delete d.error
          layoutSynced = true
        } else {
          d.conflict = remote
          d.error = '检测到其他设备的修改，请选择要保留的版本'
        }
      } catch {
        /* 下次同步重试读取冲突版本。 */
      }
    }
  }
  // 布局接口故障不阻断已迁移的独立备忘录；首次迁移仍需确认旧云端正文。
  if (!notesAttempted && d.notesSync?.dirty && d.notesSync.initialized && !d.authExpired)
    await syncNotes(d, ctx.session.token, [], notesChoice)
  // 只有布局和便签本次都确认成功才记录同步时间；任一支失败都清除旧标记，避免显示同步成功。
  const notesFailed = !!d.notesSync?.error || !!d.notesSync?.conflict
  if (!layoutSynced || d.authExpired || !!d.error || !!d.conflict || notesFailed) delete d.lastSynced
  else d.lastSynced = new Date().toISOString()
  // 在静默清理错误前记录结果，不能把离线失败误记为成功窗口。
  await finishRequestWindow(windowKey, !!d.lastSynced, 0)
  // 自动同步的偶发失败只留待下次重试，不留下可展示错误；冲突与登录过期仍需用户处理。
  if (silent && !d.authExpired && !d.conflict && !d.notesSync?.conflict) {
    delete d.error
    if (d.notesSync) delete d.notesSync.error
  }
  // 旧请求的迟到响应不能注销新登录；队列之外的存储变更也按令牌和账号复核。
  const currentSession = await readStore<Session | null>('session')
  if (currentSession?.token !== ctx.session.token || currentSession?.profile.userId !== ctx.session.profile.userId)
    return view(await context())
  if (d.authExpired) {
    await browserLoggedOut(ctx)
    return view(ctx)
  }
  // 同一次同步同时拉取布局和便签时，恢复副本保留同步开始前的完整内容。
  if (stable(d.snapshot) !== stable(beforeSync)) {
    d.backup = beforeSync
    // 布局或便签实际应用后才发布更新标记，普通轮询和仅上传不触发提示。
    d.cloudUpdateId = crypto.randomUUID()
  }
  const result = await persist(ctx)
  clearTimeout(debounce)
  debounce = undefined
  if (typeof globalThis.chrome?.alarms?.clear === 'function') await chrome.alarms.clear('xtab-sync')
  // 仅未提交数据失败时安排下一次单次重试，成功与冲突都停止，不创建周期任务。
  if ((d.dirty || d.notesSync?.dirty) && !d.conflict && !d.notesSync?.conflict) {
    const window = await readStore<{ retryAt: number }>('requestWindow:' + windowKey)
    schedule(ctx.key, true, Math.max(3000, (window?.retryAt ?? 0) - Date.now()))
  }
  return result
}
/** 登录或注册成功后切换会话、切换本机配置并应用初始化配置。 */
async function enterSession(raw: Session): Promise<ViewState> {
  const session = await connectBrowserSession(raw)
  // 桌面云同步之前补传本机未同步图标，拿到引用映射后再切换会话。
  const iconRemap = await syncLocalIcons(session.token)
  const ctx = await activateSession(session, iconRemap)
  const config = await fetchInitConfig(ctx.session!.token)
  return applyInit(ctx, config, ctx.session!.token, ctx.document.version, ctx.document.baseRevision)
}
/** 执行限定命令，任何页面传入的账号分区必须与当前会话一致。 */
async function handle(m: Message): Promise<ViewState> {
  // 登录先切换会话再读取唯一本机配置；这个时机不能迁移旧账号分区，否则会跳过当前访客内容。
  if (m.type === 'login') return enterSession(await login(m.mode ?? 'password', m.account ?? '', m.secret ?? ''))
  // 邮箱注册成功直接签发会话，与登录共用会话切换与初始化流程。
  if (m.type === 'register')
    return enterSession(await registerEmail(m.account ?? '', m.secret ?? '', m.nickname ?? '', m.password ?? ''))
  const ctx = await context()
  // 组件只提交自身配置操作；锁内重读并合并，不把整份旧页面快照写回来。
  if (m.type === 'componentStorage') {
    if (!m.componentStorage) throw Error('组件存储请求无效')
    if (m.componentStorage.expectedSession !== undefined && m.componentStorage.expectedSession !== (ctx.session?.token ?? ''))
      throw Error('账号已切换，请重新读取组件配置')
    const candidate = structuredClone(ctx.document)
    const operation = await operateComponentStorage(candidate, m.componentStorage)
    if (operation.changed) {
      const next = validateDesktop(candidate.snapshot)
      await markChanges(ctx.document, next)
      ctx.document.snapshot = next
      ctx.document.componentNotesMigrated = candidate.componentNotesMigrated
      ctx.document.version++
      if (ctx.document.dirty || ctx.document.notesSync?.dirty) delete ctx.document.seed
      ctx.document.localSavedAt = new Date().toISOString()
      await persist(ctx)
      if (ctx.session) schedule(ctx.key)
    }
    // 跨账号只允许消费一次无归属的旧插件记录，旧副本保留但不得重新导入其他账号。
    const migrationKey =
      (m.componentStorage.kind === 'notes' ? 'component-notes-migrated:' : 'component-config-migrated:') + m.componentStorage.component
    if (!(await readStore(migrationKey))) await writeStore(migrationKey, true)
    return { ...view(ctx), storageResult: operation.result }
  }
  // 标签栏右键添加到分组：在锁内基于最新桌面追加，重复网址不重复添加。
  if (m.type === 'addGroupEntry') {
    const input = m.groupEntry
    if (!input?.groupId) throw Error('请选择添加分组')
    const candidate = structuredClone(ctx.document.snapshot)
    const added = addWebsiteToTabGroup(candidate, input.groupId, input)
    if (!added.added) return view(ctx)
    const next = validateDesktop(candidate)
    await markChanges(ctx.document, next)
    ctx.document.snapshot = next
    ctx.document.version++
    if (ctx.document.dirty || ctx.document.notesSync?.dirty) delete ctx.document.seed
    ctx.document.localSavedAt = new Date().toISOString()
    const result = await persist(ctx)
    if (ctx.session) schedule(ctx.key)
    return result
  }
  // 账号面板或定时器可能来自旧会话，不能将其命令套用到新账号。
  if (['sync', 'resolve', 'logout', 'recover'].includes(m.type) && m.key !== undefined && m.key !== ctx.key)
    throw Error('账号已切换，请重新打开账号面板')
  if (m.type === 'resolve' && m.version !== ctx.document.version) throw Error('桌面已在另一标签页更新，请重新打开账号面板后重试')
  // 启动和自动唤醒只信任本地会话，不额外探测浏览器 Cookie 登录状态。
  if (m.type === 'dismissAuthNotice') {
    if (ctx.document.authNotice?.id === m.noticeId) {
      delete ctx.document.authNotice
      return persist(ctx)
    }
    return view(ctx)
  }
  // 账号重置前暂停自动同步：清掉待执行定时器与闹钟，避免旧本地内容在云端清理期间被重新上传。
  if (m.type === 'suspendSync') {
    clearTimeout(debounce)
    debounce = undefined
    if (typeof globalThis.chrome?.alarms?.clear === 'function') await globalThis.chrome.alarms.clear('xtab-sync')
    return view(ctx)
  }
  // 首帧只恢复本地数据；宿主收到桌面绘制通知后才启动配置补取和云同步。
  if (m.type === 'load') {
    if (!m.localOnly) {
      if (m.startup || openedKey !== ctx.key) {
        openedKey = ctx.key
        // 普通读取不能在失败且无缓存时反复开启新一轮请求；新页面与显式重试仍可刷新。
        await startInit(ctx, false, !!m.startup)
      }
    }
    return initConfig && ctx.document.seed ? await applyInit(ctx, initConfig) : view(ctx)
  }
  // 手动重试允许刷新已有缓存，仍与正在进行的启动请求合并。
  if (m.type === 'init') {
    initError = ''
    await startInit(ctx, true)
    return initConfig && ctx.document.seed ? await applyInit(ctx, initConfig) : view(ctx)
  }
  if (m.type === 'applyInit') {
    if (!m.config) throw Error('缺少初始化配置')
    if (m.configRequestOwner && !(await ownsStartupRequest(m.configRequestOwner))) return view(ctx)
    const result = await applyInit(ctx, m.config, m.configAuthToken, m.configVersion, m.configBaseRevision)
    if (m.configRequestOwner) await finishStartupRequest(m.configRequestOwner, true)
    return result
  }
  // 组件目录响应只更新运行资料，不改变桌面、版本或 dirty 标记。
  if (m.type === 'applyCatalog') {
    const config = normalizeRuntimeConfig(m.catalogConfig)
    await persistRuntimeConfig(config)
    runtimeConfig = config
    initError = ''
    return view(ctx)
  }
  // 未确认编辑只恢复到未变化的基线；发生冲突则静默保留副本，当前桌面继续使用和保存。
  if (m.type === 'recover') {
    const next = validateDesktop(m.desktop)
    migrateOfficialWidgets(next)
    // 旧版可能把初始化标记记为未确认编辑；没有实际修改时接受当前配置，不恢复旧骨架。
    if (m.baseline && !desktopChanged(validateDesktop(m.baseline), next)) return view(ctx)
    if (JSON.stringify(next) === JSON.stringify(ctx.document.snapshot)) return view(ctx)
    if (
      m.key !== ctx.key ||
      (m.version !== ctx.document.version && JSON.stringify(validateDesktop(m.baseline)) !== JSON.stringify(ctx.document.snapshot))
    ) {
      // 与导入/云同步的 backup 分开保存，避免后续自动同步立即覆盖旧编辑副本。
      ctx.document.exitRecovery = next
      return persist(ctx)
    }
    ctx.document.backup = validateDesktop(ctx.document.snapshot)
    await markChanges(ctx.document, next)
    ctx.document.snapshot = next
    ctx.document.version++
    if (ctx.document.dirty || ctx.document.notesSync?.dirty) delete ctx.document.seed
    ctx.document.localSavedAt = new Date().toISOString()
    const result = await persist(ctx)
    if (ctx.session) schedule(ctx.key)
    return result
  }
  // 运行时会自动保存初始化标记，只有真实编辑或明确导入才结束骨架状态。
  if (m.type === 'save' || m.type === 'import') {
    if (m.key !== ctx.key || m.version !== ctx.document.version) throw Error('桌面已在另一标签页更新，已保留你的编辑，请刷新后重试')
    const next = validateDesktop(m.desktop)
    // 旧备份导入、恢复默认或早期快照保存时补入官方开源内置组件；已删除时标记会阻止加回。
    migrateOfficialWidgets(next)
    // 显式导入携带已汇入脚本独立本地数据的恢复副本，仍执行完整桌面校验。
    if (m.type === 'import') ctx.document.backup = validateDesktop(m.backup ?? ctx.document.snapshot)
    await markChanges(ctx.document, next)
    ctx.document.snapshot = next
    ctx.document.version++
    if (m.type === 'import' || ctx.document.dirty || ctx.document.notesSync?.dirty) delete ctx.document.seed
    ctx.document.localSavedAt = new Date().toISOString()
    const result = await persist(ctx)
    if (ctx.session) schedule(ctx.key)
    return result
  }
  // worker 重建只恢复未提交写任务，不请求 config、不检查远端版本。
  if (m.type === 'resumeSync') {
    if (
      ctx.session &&
      (ctx.document.dirty || ctx.document.notesSync?.dirty) &&
      !ctx.document.conflict &&
      !ctx.document.notesSync?.conflict
    ) {
      const window = await readStore<{ retryAt: number }>('requestWindow:sync:' + ctx.session.profile.userId)
      schedule(ctx.key, false, Math.max(3000, (window?.retryAt ?? 0) - Date.now()))
    }
    return view(ctx)
  }
  // 后台定时补偿和恢复网络不能打断正在等待的编辑防抖；手动同步仍可立即执行。
  if (m.type === 'sync') {
    if (m.automatic && debounce) return view(ctx)
    // 自动同步只处理用户数据，不轮询 config；失败配置留待下次打开或手动重试。
    const result = await synchronize(ctx, undefined, false, !!m.silent, !!m.automatic)
    return result
  }
  if (m.type === 'resolve') {
    if (m.key !== ctx.key) throw Error('账号已切换')
    if (!m.choice) throw Error('请选择保留版本')
    return synchronize(ctx, m.choice)
  }
  if (m.type === 'sendEmail') {
    await sendEmailCode(m.account ?? '')
    return view(ctx)
  }
  if (m.type === 'logout') {
    // 主动退出同样丢弃上一个账号的待弹消息。
    clearPendingMessages()
    clearTimeout(debounce)
    debounce = undefined
    const dirty = !!ctx.document.dirty || !!ctx.document.notesSync?.dirty
    // 退出前先上传未同步修改；失败保留登录状态，由账号面板二次确认后强制退出。
    if (!m.force && ctx.session && dirty) {
      const synced = await synchronize(ctx)
      if (!ctx.document.authExpired && (synced.document.dirty || synced.document.conflict || synced.document.error))
        throw Error('仍有未上传的修改，已保留本机配置；请联网或处理冲突后重试，或强制退出')
    }
    if (browserSessionEnabled()) await endBrowserSession(ctx.session ?? null)
    else if (ctx.session)
      try {
        await api('/app/auth/logout', ctx.session.token, {})
      } catch {
        /* 离线退出仍清除本地会话。 */
      }
    await writeStore('session', null)
    // 退出后不保留账号内容：清空同步元数据并恢复默认桌面；默认配置缺失时由下次启动补取。
    ctx.document = {
      snapshot: validateDesktop(createDesktop()),
      version: ctx.document.version + 1,
      baseRevision: 0,
      dirty: false,
      seed: !initConfig,
      localSavedAt: new Date().toISOString(),
    }
    await writeStore(LOCAL_KEY, ctx.document)
    // 主动退出已重置桌面，后续访客编辑不再归属上一账号。
    await removeStore('browserPreviousUser')
    delete ctx.session
    ctx.profile = null
    ctx.key = LOCAL_KEY
    openedKey = LOCAL_KEY
    return view(ctx)
  }
  // 头像属于账号资料：只改调用者自己，成功后同步本地会话，避免下次打开面板又显示旧头像。
  if (m.type === 'avatar') {
    if (!ctx.session) throw Error('请先登录')
    const value = m.avatar ?? ''
    await api('/app/auth/avatar', ctx.session.token, { avatar: value })
    const profile = { ...ctx.session.profile, avatar: avatarOf(value) }
    await writeStore('session', { ...ctx.session, profile })
    return view({ ...ctx, profile })
  }
  throw Error('不支持的操作')
}
