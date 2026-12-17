import { readStore, watchStore } from './storage'

export interface WallpaperAccess {
  src: string
  thumb: string
}
const official = /^https:\/\/api\.ycwlsoft\.com\/xtab\/wallpapers\/official\/(media|cover)\/([0-9a-f]{32})(?:\?|$)/

/** 临时凭证只接受官方同一资源的媒体和封面，不接收任意跳转地址。 */
export function normalizeWallpaperAccess(value: unknown): WallpaperAccess | undefined {
  if (!value || typeof value !== 'object') return undefined
  const row = value as Record<string, unknown>
  if (typeof row.src !== 'string' || typeof row.thumb !== 'string') return undefined
  const source = row.src.match(official),
    cover = row.thumb.match(official)
  if (source?.[1] !== 'media' || cover?.[1] !== 'cover' || source[2] !== cover[2]) return undefined
  if (![row.src, row.thumb].every((url) => validAccess(url))) return undefined
  return { src: row.src, thumb: row.thumb }
}

/** 只判断访问凭证是否完整有效；本地已缓存文件不受此时间限制。 */
function validAccess(value: string): boolean {
  if (value.length > 2048) return false
  const url = new URL(value)
  return (
    !url.hash &&
    /^\d{1,12}$/.test(url.searchParams.get('e') || '') &&
    Number(url.searchParams.get('e')) > Date.now() / 1000 &&
    /^[0-9a-f]{32}$/.test(url.searchParams.get('f') || '') &&
    /^[A-Za-z0-9_-]{43}$/.test(url.searchParams.get('s') || '')
  )
}

/** 保留版本等非签名参数，避免同 ID 的不同内容被当成同一选择。 */
function identity(value: string): string {
  const url = new URL(value)
  for (const key of ['e', 'f', 's']) url.searchParams.delete(key)
  return url.href
}

/** 只读统一配置缓存；不请求 config、不领票、不把短期地址写回用户选择。 */
export async function configuredWallpaperUrl(input: string): Promise<string> {
  if (!official.test(input)) return input
  for (const access of await readWallpaperAccess()) {
    for (const value of [access.src, access.thumb]) if (identity(input) === identity(value)) return value
  }
  return validAccess(input) ? input : ''
}

/** 两种宿主运行配置缓存共用读取入口，只返回仍有效的凭证。 */
async function readWallpaperAccess(): Promise<WallpaperAccess[]> {
  const configs = await Promise.all(
    ['initConfig', 'runtimeConfig'].map((key) => readStore<{ wallpaperAccess?: unknown }>(key).catch(() => undefined)),
  )
  return configs.map((config) => normalizeWallpaperAccess(config?.wallpaperAccess)).filter((access) => access !== undefined)
}

/** 网页与扩展都监听凭证变更；相同配置通知不重复触发下载，不引入网络调度。 */
export function startWallpaperAccessUpdates(): () => void {
  let stopped = false,
    generation = 0,
    previous = ''
  const accept = async () => {
    const current = ++generation
    const value = JSON.stringify(await readWallpaperAccess())
    if (stopped || generation !== current || value === previous) return
    previous = value
    window.dispatchEvent(new Event('xtab:wallpaper-access-updated'))
  }
  const unwatch = watchStore((key) => {
    if (key === 'initConfig' || key === 'runtimeConfig') void accept()
  })
  void accept()
  return () => {
    stopped = true
    unwatch()
  }
}
