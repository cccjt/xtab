import type { Desktop, Json } from '../native-model'
import { wallpaperService, uploadWallpaper, uploadOfficialWallpaper } from '../wallpaper-service'
import { requestRandomWallpaper } from './wallpaper-random'

export type WallpaperCategory = 'color' | 'mixed' | 'commons' | 'picsum' | 'bing' | 'video' | 'wallhaven' | 'local' | 'userCollect'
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
  commons?(page: number, size: number): Promise<WallpaperPage>
  uploadOfficial?(file: File, cover: File | null, name: string): Promise<unknown>
}
export const defaultWallpaperPickerService: WallpaperPickerService = {
  request: (params) => (params.action === 'random' ? requestRandomWallpaper(String(params.category || '')) : wallpaperService(params)),
  upload: uploadWallpaper,
  uploadOfficial: uploadOfficialWallpaper,
}
export const wallpaperCategories: { name: string; source: WallpaperCategory; icon: string }[] = [
  { name: '纯色', source: 'color', icon: 'color' },
  { name: '精选合集', source: 'mixed', icon: 'mixed' },
  { name: '开源图库', source: 'commons', icon: 'commons' },
  { name: '摄影图库', source: 'picsum', icon: 'picsum' },
  { name: '必应壁纸', source: 'bing', icon: 'bing' },
  { name: '官方壁纸', source: 'video', icon: 'video' },
  { name: 'Wallhaven', source: 'wallhaven', icon: 'wallhaven' },
  { name: '自定义壁纸', source: 'local', icon: 'custom' },
  { name: '我的收藏', source: 'userCollect', icon: 'favorite' },
]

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

/** Commons 公开位图接口沿用原版图库协议，只接受 Wikimedia 图片地址。 */
async function commonsPage(page: number, size: number): Promise<WallpaperPage> {
  const query = new URLSearchParams({
    action: 'query',
    format: 'json',
    origin: '*',
    generator: 'search',
    gsrsearch: 'landscape filetype:bitmap',
    gsrnamespace: '6',
    gsrlimit: String(size),
    gsroffset: String((page - 1) * size),
    prop: 'imageinfo',
    iiprop: 'url|size|mime',
    iiurlwidth: '480',
  })
  const response = await fetch('https://commons.wikimedia.org/w/api.php?' + query, {
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
  })
  if (!response.ok) throw Error('开源图库暂不可用')
  const value = await response.json()
  const pages = Object.values(value?.query?.pages || {}) as Array<{
    pageid: number
    title: string
    imageinfo?: Array<{ url: string; thumburl?: string; mime: string }>
  }>
  const items = pages.flatMap((entry): WallpaperItem[] => {
    const info = entry.imageinfo?.[0]
    if (!info || !info.mime.startsWith('image/') || !info.url.startsWith('https://upload.wikimedia.org/')) return []
    const thumb = info.thumburl || info.url
    const pos = thumb.indexOf('px-')
    const src = pos > 0 ? thumb.slice(0, thumb.lastIndexOf('/', pos)) + '/1280px-' + thumb.slice(pos + 3) : info.url
    return [{ id: 'commons-' + entry.pageid, name: entry.title.replace(/^File:/, ''), src, thumb, type: 1, source: 'commons' }]
  })
  return { items, hasMore: items.length === size }
}

/** 所有分类复用自有服务；混合精选交错排列，单一源失败不丢掉其他真实结果。 */
export async function loadWallpaperPage(
  category: WallpaperCategory,
  page: number,
  service = defaultWallpaperPickerService,
  categoryFilter = '',
  random = false,
  sortKey = 'updateTime',
  official?: OfficialWallpaperOptions,
): Promise<WallpaperPage> {
  const size = category === 'video' || category === 'userCollect' ? 16 : 24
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
      }),
      'douyin',
      page,
      size,
    )
  }
  if (category === 'commons') return (service.commons || commonsPage)(page, size)
  if (category === 'mixed') {
    const result = await Promise.allSettled([
      page === 1
        ? service.request({ action: 'bing', page, size: 8 }).then((value) => normalizeWallpaperPage(value, 'bing', page, 8))
        : Promise.resolve({ items: [], hasMore: false }),
      (service.commons || commonsPage)(page, 8),
      service
        .request({ action: 'wallhaven', page, size: 8, category: '', sort: 'toplist' })
        .then((value) => normalizeWallpaperPage(value, 'wallhaven', page, 8)),
    ])
    const groups = result.map((entry) => (entry.status === 'fulfilled' ? entry.value : { items: [], hasMore: false }))
    const items: WallpaperItem[] = []
    for (let index = 0; index < Math.max(...groups.map((group) => group.items.length)); index++) {
      for (const [groupIndex, group] of groups.entries())
        if (group.items[index]) items.push({ ...group.items[index]!, label: ['必应', '开源', 'Wallhaven'][groupIndex] })
    }
    if (!items.length && result.every((entry) => entry.status === 'rejected')) throw Error('壁纸加载失败，请重试')
    return { items, hasMore: groups.some((group) => group.hasMore) }
  }
  if (category === 'color') return { items: [], hasMore: false }
  const action = ({ video: 'official', userCollect: 'favorites', local: 'mine' } as Record<string, string>)[category] || category
  return normalizeWallpaperPage(
    await service.request({
      action,
      page,
      size,
      category: categoryFilter,
      sort: random ? 'random' : 'toplist',
      seed: random ? String(Date.now()).slice(-9) : '',
      ...(category === 'video' ? { sortKey } : {}),
    }),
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

/** 原版随机接口传递全部分类，仅在返回地址时替换 src/thumb/type。 */
export async function switchDesktopWallpaper(desktop: Desktop, service = defaultWallpaperPickerService): Promise<Desktop> {
  const wall = (desktop.baseConfig.wallpaper || {}) as Record<string, Json>
  const categories = Array.isArray(wall.autoCategory)
    ? wall.autoCategory.filter((value): value is string => typeof value === 'string' && !!value)
    : []
  const result = (await service.request({ action: 'random', category: categories.join(',') })) as Record<string, unknown>
  if (!result.data || typeof result.data !== 'string') return desktop
  const snapshot = JSON.parse(JSON.stringify(desktop)) as Desktop
  snapshot.baseConfig.wallpaper = { ...wall, src: result.data, thumb: String(result.thumb || ''), type: 1 }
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
