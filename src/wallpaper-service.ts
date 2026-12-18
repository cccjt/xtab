import { api, ApiError } from './auth'
import { CLIENT_HEADER, VERSION_HEADER, clientChannel, clientVersion } from './client-channel'
import { createWallpaperProof } from './client-proof'
import { picsumList } from './picsum'
import { readStore } from './storage'
export interface WallpaperSession {
  token: string
  profile: { userId: string }
}
const ORIGIN = 'https://api.ycwlsoft.com'
/** 后端只返回自有图片相对路径，iframe 需要绝对地址才能显示。 */
function absolute(path: unknown): string {
  if (typeof path !== 'string') return ''
  return path.startsWith('/xtab/wallpapers/') ? ORIGIN + path : path
}
/** 收藏列表中的渐变保持原样，图片地址统一补全自有域名。 */
function normalize(item: Record<string, unknown>): Record<string, unknown> {
  return { ...item, raw: absolute(item.raw), thumb: absolute(item.thumb) }
}
async function token(): Promise<string> {
  const session = await readStore<WallpaperSession | null>('session')
  if (!session?.token) throw new ApiError('请先登录后使用壁纸收藏', 401)
  return session.token
}
/** 匿名访问票据缓存：未登录也必须持有，提前一分钟续领。 */
let officialTicketCache: { value: string; expiresAt: number } | null = null
let officialTicketPending: Promise<string> | null = null
let officialFingerprint = ''
/** 客户端指纹：首次访问生成后固定，服务端据此签发资源地址。 */
function fingerprint(): string {
  if (officialFingerprint) return officialFingerprint
  const key = 'xtab-fp'
  let value = ''
  try {
    value = localStorage.getItem(key) || ''
  } catch {
    /* 隐私模式读不到时使用本页内存指纹 */
  }
  if (!/^[0-9a-f]{32}$/.test(value)) {
    value = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
    try {
      localStorage.setItem(key, value)
    } catch {
      /* 写不进去也不影响本次请求 */
    }
  }
  officialFingerprint = value
  return officialFingerprint
}
/** 并发领票共用一个请求；成功复用有效票据，失败释放后允许重试。 */
async function officialTicket(): Promise<string> {
  if (officialTicketCache && officialTicketCache.expiresAt > Date.now()) return officialTicketCache.value
  if (!officialTicketPending) {
    // 加密也纳入共享 Promise，避免同时打开多个组件时重复领票。
    officialTicketPending = createWallpaperProof(fingerprint())
      .then((proof) => api<{ ticket: string; expires: number }>('/xtab/wallpapers/official/ticket', undefined, { proof }))
      .then((result) => {
        const expiresAt = (Number(result.expires) || 0) * 1000 - 60000
        officialTicketCache = { value: String(result.ticket || ''), expiresAt: expiresAt > Date.now() ? expiresAt : Date.now() + 60000 }
        return officialTicketCache.value
      })
      .finally(() => {
        officialTicketPending = null
      })
  }
  return officialTicketPending
}
/** 官方只读请求遇到 401 重试一次；旧响应不得清除其他请求刚刷新的票据。 */
async function officialRequest<T>(path: string, query: Record<string, string>): Promise<T> {
  const ticket = await officialTicket()
  const call = (value: string) => api<T>(path, undefined, undefined, query, { headers: { 'X-Xtab-Ticket': value } })
  try {
    return await call(ticket)
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      if (officialTicketCache?.value === ticket) officialTicketCache = null
      return await call(await officialTicket())
    }
    throw e
  }
}
/** 拉取官方壁纸列表，复用匿名票据的刷新策略。 */
async function officialList(query: Record<string, string>): Promise<{ data?: Record<string, unknown>[]; count?: number }> {
  return officialRequest('/xtab/wallpapers/official/list', query)
}
/** 仅供用户主动下载申请资源签名；页面刷新不调用此接口。 */
async function officialResolve(id: string): Promise<{ url?: string; thumb?: string; type?: number }> {
  return officialRequest('/xtab/wallpapers/official/resolve', { id })
}
function page(value: unknown, fallback = 1): string {
  const n = Number(value)
  return String(Number.isFinite(n) ? Math.max(1, Math.min(1000, Math.trunc(n))) : fallback)
}
function size(value: unknown, fallback = 16): string {
  const n = Number(value)
  return String(Number.isFinite(n) ? Math.max(1, Math.min(100, Math.trunc(n))) : fallback)
}
function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.slice(0, max) : ''
}
/** 壁纸数据操作只走明确动作，不接受任意 URL 或令牌。 */
export async function wallpaperService(params: Record<string, unknown> | undefined): Promise<unknown> {
  const p = params || {},
    action = text(p.action, 30)
  if (action === 'picsum') return picsumList(Number(page(p.page)), Number(size(p.size, 24)), text(p.url, 2000), text(p.libraryId, 80))
  // 壁纸库左侧菜单由后台维护，公开只读，未登录也能获取。
  if (action === 'libraries') return api('/xtab/wallpapers/libraries')
  // 轮换来源只由后端决定，复用官方匿名票据，不传本地分类或图库偏好。
  if (action === 'random') {
    const result = await officialRequest<Record<string, unknown>>('/xtab/wallpapers/random', {})
    return { ...result, data: absolute(result.data), thumb: absolute(result.thumb) }
  }
  // 抖音列表仅由后端固定数据源提供，不读取站点登录态或传入任意上游 URL；libraryId 仅用于读取后台配置。
  if (action === 'douyin') {
    const cursor = Number(p.cursor)
    return api('/xtab/widgets/wallpapers/douyin/list', undefined, undefined, {
      cursor: String(Number.isSafeInteger(cursor) && cursor >= 0 ? Math.min(cursor, 100000) : 0),
      size: String(Math.min(Number(size(p.size, 16)), 20)),
      tag: /^\d{1,6}$/.test(String(p.tag || '0')) ? String(p.tag || '0') : '0',
      type: ['static', 'dynamic'].includes(String(p.type)) ? String(p.type) : 'all',
      sort: p.sort === 'hot' ? 'hot' : 'latest',
      ...(text(p.libraryId, 80) ? { libraryId: text(p.libraryId, 80) } : {}),
    })
  }
  if (action === 'bing')
    return api('/xtab/widgets/wallpapers/bing/list', undefined, undefined, {
      page: page(p.page),
      size: size(p.size, 16),
      ...(text(p.libraryId, 80) ? { libraryId: text(p.libraryId, 80) } : {}),
    })
  // 官方壁纸：需匿名票据；后端返回的资源地址已带短时签名，这里只补全自有域名。
  if (action === 'official') {
    const result = await officialList({ page: page(p.page), size: size(p.size, 24) })
    return {
      data: (result.data || []).map((item) => ({
        ...item,
        url: absolute(item.url),
        thumb: absolute(item.thumb),
        poster: absolute(item.poster),
      })),
      count: Number(result.count) || 0,
    }
  }
  // 权限查询允许访客访问；已登录时携带会话，由后端判断是否管理员。
  if (action === 'officialPermission') {
    const session = await readStore<WallpaperSession | null>('session')
    return api('/xtab/wallpapers/official/permission', session?.token)
  }
  // 显式下载操作可按 ID 申请签名，普通渲染只使用配置中的地址和本地缓存。
  if (action === 'officialResolve') {
    const id = text(p.id, 80)
    if (!/^[0-9a-f]{32}$/.test(id)) throw new ApiError('壁纸标识无效', 400)
    const item = await officialResolve(id)
    return { id, url: absolute(item.url), thumb: absolute(item.thumb || item.url), ...(item.type ? { type: item.type } : {}) }
  }
  if (action === 'officialDelete') {
    const id = text(p.id, 80)
    if (!/^[0-9a-f]{32}$/.test(id)) throw new ApiError('壁纸标识无效', 400)
    return api('/xtab/wallpapers/official/delete', await token(), { id })
  }
  if (action === 'officialUpdate') {
    const id = text(p.id, 80)
    if (!/^[0-9a-f]{32}$/.test(id)) throw new ApiError('壁纸标识无效', 400)
    const body: Record<string, unknown> = { id }
    if (typeof p.name === 'string') body.name = text(p.name, 120)
    if (p.sort !== undefined && Number.isFinite(Number(p.sort))) body.sort = Number(p.sort)
    return api('/xtab/wallpapers/official/update', await token(), body)
  }
  if (action === 'bingToday') {
    const libraryId = text(p.libraryId, 80)
    return libraryId
      ? api('/xtab/widgets/wallpapers/bing/today', undefined, undefined, { libraryId })
      : api('/xtab/widgets/wallpapers/bing/today')
  }
  if (action === 'wallhaven')
    return api('/xtab/widgets/wallpapers/wallhaven/list', undefined, undefined, {
      page: page(p.page),
      size: size(p.size, 24),
      category: text(p.category, 30),
      sort: text(p.sort, 12),
      seed: text(p.seed, 9),
      ...(text(p.libraryId, 80) ? { libraryId: text(p.libraryId, 80) } : {}),
    })
  if (action === 'mine') {
    const result = await api<{ items?: Record<string, unknown>[] }>('/xtab/wallpapers/mine', await token())
    return { items: (result.items || []).map((item) => ({ ...item, url: absolute(item.url), thumb: absolute(item.thumb) })) }
  }
  if (action === 'deleteMine') {
    const id = text(p.id, 80)
    if (!/^[0-9a-f]{32}$/.test(id)) throw new ApiError('壁纸标识无效', 400)
    return api('/xtab/wallpapers/mine/delete', await token(), { id })
  }
  if (action === 'favorites') {
    const result = await api<{ data?: Record<string, unknown>[]; count?: number }>('/xtab/wallpapers/favorites', await token(), undefined, {
      page: page(p.page),
      size: size(p.size, 16),
    })
    return { data: (result.data || []).map(normalize), count: Number(result.count) || 0 }
  }
  if (action === 'favorite') {
    const body = {
      source: text(p.source, 20),
      id: text(p.id, 80),
      name: text(p.name, 120),
      type: Number(p.type) || 1,
      raw: text(p.raw, 5000),
      thumb: text(p.thumb, 5000),
    }
    if (!['custom', 'bing', 'wallhaven', 'picsum', 'commons', 'color'].includes(body.source)) throw new ApiError('壁纸来源无效', 400)
    return api('/xtab/wallpapers/favorites', await token(), body)
  }
  if (action === 'unfavorite') {
    const id = text(p.id, 80)
    if (!id) throw new ApiError('收藏标识无效', 400)
    return api('/xtab/wallpapers/favorites/delete', await token(), { id })
  }
  throw new ApiError('不支持的壁纸操作', 400)
}
/** 上传使用 multipart，不把图片/视频转成文本；令牌仍只在宿主页面使用。 */
export async function uploadWallpaper(file: File): Promise<{ id: string; url: string; name: string; type: number; thumb: string }> {
  if (!(file instanceof File) || file.size <= 0) throw new ApiError('请选择要上传的图片或视频', 400)
  if (file.size > 2 * 1024 * 1024 * 1024) throw new ApiError('文件不能超过 2 GB', 400)
  const video = file.type === 'video/mp4' || /\.mp4$/i.test(file.name)
  if (!video && !['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'].includes(file.type))
    throw new ApiError('仅支持 JPG、PNG、WebP、GIF、AVIF 图片或 MP4 视频', 400)
  const session = await readStore<WallpaperSession | null>('session')
  if (!session?.token) throw new ApiError('请先登录后上传壁纸', 401)
  const form = new FormData()
  form.append('file', file, file.name || 'wallpaper')
  const response = await fetch(ORIGIN + '/xtab/wallpapers/upload', {
    method: 'POST',
    headers: { Authorization: `Bearer ${session.token}`, [CLIENT_HEADER]: clientChannel(), [VERSION_HEADER]: clientVersion() },
    body: form,
    credentials: 'omit',
    redirect: 'error',
    // 视频体积大，沿用官方壁纸的十分钟超时；图片保持原来的三十秒。
    signal: AbortSignal.timeout(video ? 600000 : 30000),
  })
  const result = await response.json().catch(() => ({ message: '壁纸服务暂不可用' }))
  if (!response.ok || result.code !== 200) throw new ApiError(result.message || '壁纸上传失败', response.ok ? result.code : response.status)
  const data = result.data || {}
  return {
    id: String(data.id || ''),
    url: absolute(data.url),
    name: String(data.name || file.name || '自定义壁纸'),
    type: Number(data.type) === 2 || video ? 2 : 4,
    thumb: absolute(data.thumb || data.url),
  }
}
/** 管理员上传官方壁纸：视频必填、封面可选，multipart 直传；2 GB 上限对应更长超时。 */
export async function uploadOfficialWallpaper(
  file: File,
  cover: File | null,
  name?: string,
): Promise<{ id: string; url: string; name: string }> {
  if (!(file instanceof File) || file.size <= 0) throw new ApiError('请选择要上传的图片或视频', 400)
  if (file.size > 2 * 1024 * 1024 * 1024) throw new ApiError('文件不能超过 2 GB', 400)
  if (!['video/mp4', 'image/jpeg', 'image/png', 'image/webp'].includes(file.type))
    throw new ApiError('仅支持 JPG、PNG、WebP 图片或 MP4 视频', 400)
  const session = await readStore<WallpaperSession | null>('session')
  if (!session?.token) throw new ApiError('请先登录后上传壁纸', 401)
  const form = new FormData()
  form.append('file', file, file.name || 'wallpaper.mp4')
  if (name) form.append('name', String(name).slice(0, 120))
  if (cover instanceof File && cover.size > 0) form.append('cover', cover, cover.name || 'cover.jpg')
  const response = await fetch(ORIGIN + '/xtab/wallpapers/official/upload', {
    method: 'POST',
    headers: { Authorization: `Bearer ${session.token}`, [CLIENT_HEADER]: clientChannel(), [VERSION_HEADER]: clientVersion() },
    body: form,
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(600000),
  })
  const result = await response.json().catch(() => ({ message: '壁纸服务暂不可用' }))
  if (!response.ok || result.code !== 200) throw new ApiError(result.message || '壁纸上传失败', response.ok ? result.code : response.status)
  const data = result.data || {}
  return { id: String(data._id || data.id || ''), url: absolute(data.url), name: String(data.name || file.name || '官方壁纸') }
}
