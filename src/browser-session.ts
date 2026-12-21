import { ApiError, avatarOf, type Session } from './auth'
import { VERSION_HEADER, clientVersion } from './client-channel'
import { readStore, writeStore, removeStore } from './storage'

const ORIGIN = 'https://api.ycwlsoft.com'
const COOKIE = '__Host-xtab-browser-v1'
/** Cookie 有效期与后端记录保持一致，取 Chrome 允许的上限并在每次检查时滑动续期。 */
const COOKIE_MAX_AGE = 400 * 86400
const LINK = 'browserSession'
const OUTBOX = 'browserLogout'
export interface BrowserSessionState {
  browserKey: string | null
  revision: string | null
  session: Session | null
  reason: 'missing' | 'logout' | 'expired' | null
}
interface Link {
  browserKey: string | null
  revision: string | null
  linked: boolean
}
interface Logout {
  browserKey: string | null
  expectedRevision: string | null
  migration?: boolean
}

/** 仅正式站与扩展后台接入；本地预览和第三方网页不能参与生产浏览器会话。 */
export function browserSessionEnabled(): boolean {
  return !!globalThis.chrome?.runtime?.id || globalThis.location?.origin === 'https://xtab.ycwlsoft.com'
}

/** 响应中的身份只能来自后端校验，不接受不完整会话或异常浏览器标识。 */
function validate(value: BrowserSessionState): BrowserSessionState {
  if (
    !value ||
    (value.browserKey !== null && !/^[a-f0-9]{64}$/.test(value.browserKey)) ||
    (value.revision !== null && (typeof value.revision !== 'string' || !value.revision || value.revision.length > 100)) ||
    ![null, 'missing', 'logout', 'expired'].includes(value.reason)
  )
    throw Error('浏览器会话响应无效')
  if (value.session !== null) {
    const session = value.session
    if (
      !value.browserKey ||
      !value.revision ||
      !session ||
      typeof session.token !== 'string' ||
      !session.token.trim() ||
      typeof session.profile?.userId !== 'string' ||
      !session.profile.userId.trim()
    )
      throw Error('浏览器会话响应无效')
    session.profile.avatar = avatarOf(session.profile.avatar)
  }
  return value
}

/** 扩展每次从当前 Cookie 容器取凭证，绝不使用本地备份中的标识作为认证凭据。 */
async function call(action: 'status' | 'bind' | 'logout', body: object = {}, token?: string): Promise<BrowserSessionState> {
  const extension = !!globalThis.chrome?.runtime?.id
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-XTab-Browser-Request': '1',
    [VERSION_HEADER]: clientVersion(),
  }
  if (token) headers.Authorization = `Bearer ${token}`
  if (extension) {
    if (!chrome.cookies) throw Error('请更新扩展并允许 Cookie 权限，以同步本浏览器登录状态')
    const cookie = await chrome.cookies.get({ url: ORIGIN + '/', name: COOKIE })
    if (cookie?.value && /^[a-f0-9]{64}$/.test(cookie.value)) headers['X-XTab-Browser'] = cookie.value
  }
  const response = await fetch(`${ORIGIN}/xtab/auth/browser/${action}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    credentials: extension ? 'omit' : 'include',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  })
  let result: any
  try {
    result = await response.json()
  } catch {
    // 空响应或非 JSON 响应统一转为可读提示，不把解析器英文错误抛给界面。
    throw new ApiError('浏览器会话服务暂不可用，请稍后重试', response.status >= 400 ? response.status : 502)
  }
  if (!response.ok || result.code !== 200)
    throw new ApiError(result.message || '浏览器会话暂不可用', response.ok ? result.code : response.status)
  const state = validate(result.data)
  // 每次拿到浏览器标识都重写一次 Cookie：有效期跟着服务端记录一起滑动续期（网页端由 Set-Cookie 续期）
  if (extension && state.browserKey) {
    const saved = await chrome.cookies.set({
      url: ORIGIN + '/',
      name: COOKIE,
      value: state.browserKey,
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
      expirationDate: Date.now() / 1000 + COOKIE_MAX_AGE,
    })
    if (!saved) throw Error('浏览器会话保存失败，请检查扩展 Cookie 权限')
  }
  return state
}

/** 只保存已观察版本，不把本地记录当作另一浏览器的身份凭证。 */
async function remember(state: BrowserSessionState): Promise<void> {
  await writeStore(LINK, { browserKey: state.browserKey, revision: state.revision, linked: true } satisfies Link)
}

/** 登录成功后建立此浏览器独享的服务端 token；不会复用其他设备的账号 token。 */
export async function connectBrowserSession(session: Session): Promise<Session> {
  if (!browserSessionEnabled()) return session
  const state = await call('bind', { bootstrap: false }, session.token)
  if (!state.session) throw Error('浏览器登录未成功，请重试')
  await remember(state)
  // 新登录版本已替代旧退出请求，后端也通过版本比较阻止旧请求撤销新会话。
  await removeStore(OUTBOX)
  return state.session
}

/** 离线退出在下次检查前重试；即使服务端已有更新登录，也只提交旧版本的退出。 */
async function flushLogout(): Promise<void> {
  const pending = await readStore<Logout>(OUTBOX)
  if (!pending) return
  await remember(await call('logout', pending))
  await removeStore(OUTBOX)
}

/** 在现有自动同步周期读取浏览器状态；网络失败直接抛出，由协调器保留本地登录。 */
export async function checkBrowserSession(local: Session | null): Promise<BrowserSessionState | undefined> {
  if (!browserSessionEnabled()) return undefined
  await flushLogout()
  const link = await readStore<Link>(LINK)
  let state = await call('status')
  // 只迁移从未接入的新客户端；退出记录及已关联后 Cookie 丢失都不能复活旧 token。
  if (!state.revision && !link?.linked && local) state = await call('bind', { bootstrap: true }, local.token)
  await remember(state)
  return state
}

/** 手动退出先持久化退出意图；断网也允许本机退出，后续联网再通知同一浏览器。 */
export async function endBrowserSession(local: Session | null): Promise<void> {
  if (!browserSessionEnabled()) return
  let link = await readStore<Link>(LINK)
  if (!link?.linked && local) {
    // 旧版首次使用时先关联；无法联网时不贸然撤销可能被其他设备复用的旧 token。
    try {
      await checkBrowserSession(local)
      link = await readStore<Link>(LINK)
    } catch {
      /* 本机仍可退出。 */
    }
  }
  // 首次升级也持久化退出意图；服务端只清理迁移会话，绝不撤销其后的显式登录。
  await writeStore(
    OUTBOX,
    link?.revision
      ? ({ browserKey: link.browserKey, expectedRevision: link.revision } satisfies Logout)
      : ({ browserKey: null, expectedRevision: null, migration: true } satisfies Logout),
  )
  if (!link?.linked) await writeStore(LINK, { browserKey: null, revision: null, linked: true } satisfies Link)
  try {
    await flushLogout()
  } catch {
    /* 退出记录保留到下一次联网检查。 */
  }
}
