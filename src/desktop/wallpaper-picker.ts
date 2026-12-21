import type { Desktop, Json } from '../native-model'
import { wallpaperService, uploadWallpaper, uploadOfficialWallpaper } from '../wallpaper-service'

export type WallpaperCategory = 'color' | 'commons' | 'picsum' | 'bing' | 'video' | 'wallhaven' | 'local' | 'userCollect'
export interface WallpaperItem {
  id: string
  src: string
  thumb: string
  name: string
  type: number
  source: string
  label?: string
  localPath?: string
  localThumb?: string
  remoteId?: string
  createTime?: string
  urls?: string[]
  author?: string
  sourceUrl?: string
  /** 由「我的收藏」合并进来的本人上传壁纸，没有独立收藏记录。 */
  mine?: boolean
}
export interface OfficialWallpaperOptions {
  source: 'xtab' | 'douyin'
  cursor?: number
  tag?: string
  type?: 'all' | 'static' | 'dynamic'
}
export interface WallpaperPage {
  items: WallpaperItem[]
  hasMore: boolean
  cursor?: number
  tags?: { id: string; name: string }[]
}
export interface WallpaperPickerService {
  request(params: Record<string, unknown>): Promise<unknown>
  upload(file: File): Promise<{ id: string; url: string; name: string; type: number; thumb: string }>
  commons?(page: number, size: number, config?: Record<string, unknown>): Promise<WallpaperPage>
  uploadOfficial?(file: File, cover: File | null, name: string): Promise<unknown>
}
export const defaultWallpaperPickerService: WallpaperPickerService = {
  request: wallpaperService,
  upload: uploadWallpaper,
  uploadOfficial: uploadOfficialWallpaper,
}
/** 壁纸库菜单项：id 由后台生成，category 决定取图流程，officialSource 区分官方与抖音。 */
export interface WallpaperLibrary {
  id: string
  name: string
  category: WallpaperCategory
  officialSource: 'xtab' | 'douyin'
  /** 后台配置的数据源地址与专属参数；缺失表示使用官方默认。 */
  config?: Record<string, unknown>
}
/** 数据源标识到取图分类的映射；未知标识一律丢弃，不渲染无效菜单。 */
const LIBRARY_SOURCES: Record<string, { category: WallpaperCategory; officialSource: 'xtab' | 'douyin' }> = {
  color: { category: 'color', officialSource: 'xtab' },
  commons: { category: 'commons', officialSource: 'xtab' },
  picsum: { category: 'picsum', officialSource: 'xtab' },
  bing: { category: 'bing', officialSource: 'xtab' },
  official: { category: 'video', officialSource: 'xtab' },
  douyin: { category: 'video', officialSource: 'douyin' },
  wallhaven: { category: 'wallhaven', officialSource: 'xtab' },
}
/** 我的收藏不进入后台菜单接口，固定追加在左侧导航最底部。 */
export const favoriteWallpaperLibrary: WallpaperLibrary = {
  id: 'builtin-favorites',
  name: '我的收藏',
  category: 'userCollect',
  officialSource: 'xtab',
}
/** 后台接口不可用时的内置菜单，保持旧版分类与顺序（精选合集、自定义壁纸已下线）。 */
export const defaultWallpaperLibraries: WallpaperLibrary[] = [
  { id: 'builtin-color', name: '纯色', category: 'color', officialSource: 'xtab' },
  { id: 'builtin-commons', name: '开源图库', category: 'commons', officialSource: 'xtab' },
  { id: 'builtin-picsum', name: '摄影图库', category: 'picsum', officialSource: 'xtab' },
  { id: 'builtin-bing', name: '必应壁纸', category: 'bing', officialSource: 'xtab' },
  { id: 'builtin-official', name: '官方壁纸', category: 'video', officialSource: 'xtab' },
  { id: 'builtin-douyin', name: '抖音壁纸', category: 'video', officialSource: 'douyin' },
  { id: 'builtin-wallhaven', name: 'Wallhaven', category: 'wallhaven', officialSource: 'xtab' },
]
/** 归一化后台配置：只保留标量键值，字符串按用途限长，异常结构直接丢弃。 */
function normalizeLibraryConfig(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (!/^[a-zA-Z][a-zA-Z0-9]{0,31}$/.test(key)) continue
    if (typeof item === 'string') out[key] = item.slice(0, key === 'url' ? 2000 : 200)
    else if (typeof item === 'number' && Number.isFinite(item)) out[key] = item
    else if (typeof item === 'boolean') out[key] = item
  }
  return Object.keys(out).length ? out : undefined
}
/** 后端菜单归一化：字段不合法或数据源未知的条目直接丢弃，避免出现点不开的分类。 */
export function normalizeWallpaperLibraries(result: unknown): WallpaperLibrary[] {
  const value = (Array.isArray(result) ? { libraries: result } : result || {}) as Record<string, unknown>
  const rows = Array.isArray(value.libraries) ? value.libraries : []
  const libraries: WallpaperLibrary[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const entry = row as Record<string, unknown>
    const id = typeof entry.id === 'string' ? entry.id.trim().slice(0, 80) : ''
    const name = typeof entry.name === 'string' ? entry.name.trim().slice(0, 20) : ''
    const mapping = LIBRARY_SOURCES[String(entry.source || '')]
    if (!id || !name || !mapping || seen.has(id)) continue
    seen.add(id)
    const config = normalizeLibraryConfig(entry.config)
    libraries.push({ id, name, category: mapping.category, officialSource: mapping.officialSource, ...(config ? { config } : {}) })
  }
  return libraries
}
/** 读取后台维护的壁纸库菜单；响应格式不符时按异常处理，由调用方回退内置菜单。 */
export async function loadWallpaperLibraries(service = defaultWallpaperPickerService): Promise<WallpaperLibrary[]> {
  const result = await service.request({ action: 'libraries' })
  const value = (result || {}) as Record<string, unknown>
  // 只有明确的 libraries 数组才算有效响应，空数组表示后台隐藏了全部菜单。
  if (!Array.isArray(value.libraries)) throw Error('壁纸库菜单响应无效')
  return normalizeWallpaperLibraries(value)
}

/** 服务响应统一成原版卡片字段；缺失图片丢弃，状态错误不伪装成空列表。 */
export function normalizeWallpaperPage(result: unknown, source: string, page: number, size: number): WallpaperPage {
  const value = (result || {}) as Record<string, unknown>
  if (value.status === 'unavailable') throw Error(String(value.message || '壁纸加载失败，请重试'))
  const rows = value.items ?? value.data
  if (!Array.isArray(rows)) throw Error('壁纸列表响应无效')
  const items = rows
    .map((row): WallpaperItem => ({
      id: String(row._id || row.id || row.raw || row.url || ''),
      src: String(row.raw || row.url || ''),
      thumb: String(row.poster || row.thumb || row.raw || row.url || ''),
      name: String(row.name || row.title || '壁纸'),
      type: Number(row.type) || (source === 'video' ? 2 : 1),
      source: String(row.source || source),
      createTime: String(row.createTime || ''),
      ...(row.source === 'douyin'
        ? {
            urls: Array.isArray(row.urls)
              ? row.urls.filter((url: unknown): url is string => typeof url === 'string' && url.startsWith('https://'))
              : [],
            author: String(row.author || ''),
            sourceUrl: /^https:\/\/www\.douyin\.com\/(video|note)\/\d+$/.test(String(row.sourceUrl || '')) ? String(row.sourceUrl) : '',
          }
        : {}),
    }))
    .filter((item) => item.src)
  return {
    items,
    hasMore: typeof value.hasMore === 'boolean' ? value.hasMore : Number(value.count) > page * size,
    ...(Number.isSafeInteger(value.cursor) && Number(value.cursor) >= 0 ? { cursor: Number(value.cursor) } : {}),
    ...(Array.isArray(value.tags)
      ? {
          tags: value.tags
            .filter((tag) => tag && /^\d{1,6}$/.test(String(tag.id)) && typeof tag.name === 'string')
            .map((tag) => ({ id: String(tag.id), name: tag.name.slice(0, 30) })),
        }
      : {}),
  }
}

/** 上传壁纸列表归一化为卡片；结构异常时返回空数组，不阻断收藏记录展示。 */
export function normalizeUploadedWallpapers(result: unknown): WallpaperItem[] {
  try {
    return normalizeWallpaperPage(result, 'custom', 1, 24).items
  } catch {
    return []
  }
}
/** 我的收藏合并本人上传壁纸：地址重复时保留收藏记录，上传项单独标记为 mine。 */
export function mergeFavoriteWallpapers(favorites: WallpaperItem[], uploads: WallpaperItem[]): WallpaperItem[] {
  const seen = new Set(favorites.map((item) => item.src))
  const merged = [...favorites]
  for (const item of uploads) {
    if (!item.src || seen.has(item.src)) continue
    seen.add(item.src)
    merged.push({ ...item, source: 'custom', mine: true })
  }
  return merged
}

/** 开源图库接口地址与关键词可由后台配置；默认沿用 Wikimedia 公开接口。 */
const DEFAULT_COMMONS_URL = 'https://commons.wikimedia.org/w/api.php'
const DEFAULT_COMMONS_KEYWORD = 'landscape filetype:bitmap'
/** 读取配置里的字符串，非字符串按空值处理。 */
function configText(config: Record<string, unknown> | undefined, key: string) {
  const value = config?.[key]
  return typeof value === 'string' ? value.trim() : ''
}
/** 接口地址只接受 http/https 绝对地址，否则回退官方默认。 */
function configUrl(config: Record<string, unknown> | undefined, fallback: string) {
  const value = configText(config, 'url')
  return /^https?:\/\//i.test(value) ? value : fallback
}
/** 追加查询参数，兼容地址中已有查询串。 */
function appendQuery(url: string, query: URLSearchParams) {
  return url + (url.includes('?') ? '&' : '?') + query.toString()
}
/** Commons 公开位图接口沿用原版图库协议；镜像地址与关键词由后台配置覆盖。 */
async function commonsPage(page: number, size: number, config?: Record<string, unknown>): Promise<WallpaperPage> {
  const query = new URLSearchParams({
    action: 'query',
    format: 'json',
    origin: '*',
    generator: 'search',
    gsrsearch: configText(config, 'keyword') || DEFAULT_COMMONS_KEYWORD,
    gsrnamespace: '6',
    gsrlimit: String(size),
    gsroffset: String((page - 1) * size),
    prop: 'imageinfo',
    iiprop: 'url|size|mime',
    iiurlwidth: '480',
  })
  const response = await fetch(appendQuery(configUrl(config, DEFAULT_COMMONS_URL), query), {
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
  })
  if (!response.ok) throw Error('开源图库暂不可用')
  let value: any
  try {
    value = await response.json()
  } catch {
    throw Error('开源图库数据格式异常，请稍后重试')
  }
  const pages = Object.values(value?.query?.pages || {}) as Array<{
    pageid: number
    title: string
    imageinfo?: Array<{ url?: string; thumburl?: string; mime?: string }>
  }>
  const items = pages.flatMap((entry): WallpaperItem[] => {
    const info = entry.imageinfo?.[0]
    const url = typeof info?.url === 'string' && /^https?:\/\//i.test(info.url) ? info.url : ''
    if (!info || !info.mime?.startsWith('image/') || !url) return []
    const thumb = typeof info.thumburl === 'string' && /^https?:\/\//i.test(info.thumburl) ? info.thumburl : url
    // 只有 Wikimedia 缩略图能按 xxxpx- 规则提升到 1280px，镜像地址直接使用原图。
    const pos = thumb.startsWith('https://upload.wikimedia.org/') ? thumb.indexOf('px-') : -1
    const src = pos > 0 ? thumb.slice(0, thumb.lastIndexOf('/', pos)) + '/1280px-' + thumb.slice(pos + 3) : url
    return [{ id: 'commons-' + entry.pageid, name: String(entry.title || '').replace(/^File:/, ''), src, thumb, type: 1, source: 'commons' }]
  })
  return { items, hasMore: items.length === size }
}

/** 所有分类复用自有服务；壁纸库配置会随请求下发给对应数据源。 */
export async function loadWallpaperPage(
  category: WallpaperCategory,
  page: number,
  service = defaultWallpaperPickerService,
  categoryFilter = '',
  random = false,
  sortKey = 'updateTime',
  official?: OfficialWallpaperOptions,
  library?: WallpaperLibrary,
): Promise<WallpaperPage> {
  const size = category === 'video' || category === 'userCollect' ? 16 : 24
  const config = library?.config
  const libraryId = library?.id || ''
  // 抖音按上游游标翻页，图集展开后的卡片数不参与下一页偏移计算。
  if (category === 'video' && official?.source === 'douyin') {
    return normalizeWallpaperPage(
      await service.request({
        action: 'douyin',
        cursor: official.cursor || 0,
        size,
        tag: official.tag || '0',
        type: official.type || 'all',
        sort: sortKey === 'useTotal' ? 'hot' : 'latest',
        ...(libraryId ? { libraryId } : {}),
      }),
      'douyin',
      page,
      size,
    )
  }
  if (category === 'commons') return (service.commons || commonsPage)(page, size, config)
  if (category === 'color') return { items: [], hasMore: false }
  const action = ({ video: 'official', userCollect: 'favorites', local: 'mine' } as Record<string, string>)[category] || category
  const request: Record<string, unknown> = {
    action,
    page,
    size,
    category: categoryFilter,
    sort: random ? 'random' : 'toplist',
    seed: random ? String(Date.now()).slice(-9) : '',
    ...(category === 'video' ? { sortKey } : {}),
  }
  if (libraryId) request.libraryId = libraryId
  // 摄影图库由插件直连上游，配置地址随请求传给 picsum 适配器。
  if (category === 'picsum' && typeof config?.url === 'string' && config.url.trim()) request.url = config.url.trim()
  return normalizeWallpaperPage(
    await service.request(request),
    category === 'local' ? 'custom' : category,
    page,
    size,
  )
}

/** 保留遮罩、模糊及自动切换设置，只替换原版选图时更新的字段。 */
export function applyDesktopWallpaper(desktop: Desktop, item: WallpaperItem, resetRotation = true): Desktop {
  const snapshot = JSON.parse(JSON.stringify(desktop)) as Desktop
  const previous = (snapshot.baseConfig.wallpaper || {}) as Record<string, Json>
  // 原版切到本机壁纸前保留在线选择，删除最后一张后可恢复。
  if (item.localPath && previous.src && !String(previous.src).startsWith('opfs:')) {
    snapshot.storage.wallpaperOnlineFromCloud = { ...previous }
  }
  snapshot.baseConfig.wallpaper = {
    ...previous,
    src: item.localPath || item.src,
    thumb: item.localThumb || item.thumb || item.src,
    name: item.name,
    type: item.type,
    source: item.source,
    time: resetRotation ? 0 : previous.time || 0,
  }
  return snapshot
}

/** 轮换图库由后端决定，客户端仅应用返回的媒体，旧分类配置不再影响请求。 */
export async function switchDesktopWallpaper(desktop: Desktop, service = defaultWallpaperPickerService): Promise<Desktop> {
  const wall = (desktop.baseConfig.wallpaper || {}) as Record<string, Json>
  const result = (await service.request({ action: 'random' })) as Record<string, unknown>
  if (!result.data || typeof result.data !== 'string' || ![1, 2].includes(Number(result.type))) return desktop
  const snapshot = JSON.parse(JSON.stringify(desktop)) as Desktop
  snapshot.baseConfig.wallpaper = {
    ...wall,
    src: result.data,
    thumb: String(result.thumb || ''),
    type: Number(result.type),
    name: String(result.name || ''),
    source: String(result.source || ''),
  }
  return snapshot
}

/** 复用可解码探测；颜色无需下载，失败时保持现有桌面。 */
export async function preloadPickerWallpaper(item: WallpaperItem): Promise<void> {
  if (item.type === 3) return
  return new Promise((resolve, reject) => {
    const video = item.type === 2
    const media = video ? document.createElement('video') : new Image()
    const event = video ? 'loadeddata' : 'load'
    const finish = (error?: Error) => {
      clearTimeout(timer)
      media.removeEventListener(event, ready)
      media.removeEventListener('error', fail)
      media.removeAttribute('src')
      if (media instanceof HTMLVideoElement) media.load()
      if (error) reject(error)
      else resolve()
    }
    const ready = () => finish()
    const fail = () => finish(Error(video ? '视频无法播放' : '图片无法加载'))
    const timer = setTimeout(fail, 30000)
    media.addEventListener(event, ready)
    media.addEventListener('error', fail)
    if (media instanceof HTMLVideoElement) {
      media.preload = 'auto'
      media.muted = true
      media.playsInline = true
    }
    media.src = item.src
  })
}
