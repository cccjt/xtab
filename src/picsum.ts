import { api } from './auth'
export interface PicsumPage {
  status: 'ok'
  data: Array<{ _id: string; raw: string; thumb: string; name: string; type: number }>
  page: number
  hasMore: boolean
}
/** 官方默认接口；后台壁纸库可覆盖为镜像地址。 */
const DEFAULT_URL = 'https://picsum.photos/v2/list'
const cache = new Map<string, { until: number; value: PicsumPage }>(),
  pending = new Map<string, Promise<PicsumPage>>()
/** 接口地址只接受 http/https 绝对地址，否则回退官方默认。 */
function baseUrl(value: string | undefined) {
  const url = value?.trim() || ''
  return /^https?:\/\//i.test(url) ? url : DEFAULT_URL
}
/** 追加查询参数，兼容地址中已有查询串。 */
function appendQuery(url: string, query: Record<string, string>) {
  return url + (url.includes('?') ? '&' : '?') + new URLSearchParams(query).toString()
}
/** 只使用图片 ID 构造固定域名地址，不信任上游任意字段；镜像优先使用上游下载地址。 */
function items(rows: unknown, base: string): PicsumPage['data'] {
  if (!Array.isArray(rows)) throw Error('摄影图库响应无效')
  let origin = ''
  try {
    origin = new URL(base).origin
  } catch {
    throw Error('摄影图库接口地址无效')
  }
  const official = origin.endsWith('picsum.photos')
  return rows
    .filter(
      (row) =>
        row &&
        /^\d{1,10}$/.test(String(row.id)) &&
        Number.isInteger(row.width) &&
        Number.isInteger(row.height) &&
        row.width > 0 &&
        row.height > 0,
    )
    .map((row) => {
      const scale = Math.min(1, 1920 / Math.max(row.width, row.height))
      const generated = `${origin}/id/${row.id}/${Math.max(1, Math.round(row.width * scale))}/${Math.max(1, Math.round(row.height * scale))}`
      const download = typeof row.download_url === 'string' && /^https?:\/\//i.test(row.download_url) ? row.download_url : ''
      return {
        _id: 'picsum-' + row.id,
        raw: official ? generated : download || generated,
        thumb: official ? `${origin}/id/${row.id}/480/270` : download || generated,
        name: String(row.author || '摄影作品').slice(0, 120),
        type: 1,
      }
    })
}
/** 匿名列表按页缓存并合并在途请求，失败回退后端；配置地址参与缓存键。 */
export async function picsumList(page: number, size: number, url?: string, libraryId?: string): Promise<PicsumPage> {
  const current = Math.max(1, Math.min(1000, Math.trunc(Number(page) || 1))),
    limit = Math.max(1, Math.min(100, Math.trunc(Number(size) || 24))),
    base = baseUrl(url),
    key = `${base}:${current}:${limit}`
  const hit = cache.get(key)
  if (hit && hit.until > Date.now()) return hit.value
  if (pending.has(key)) return pending.get(key)!
  const task = (async () => {
    let result: PicsumPage
    try {
      const response = await fetch(appendQuery(base, { page: String(current), limit: String(limit) }), {
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      })
      if (!response.ok) throw Error('摄影图库暂不可用')
      const rows = await response.json(),
        data = items(rows, base),
        link = response.headers.get('Link')
      result = { status: 'ok', data, page: current, hasMore: link !== null ? /rel="?next"?/.test(link) : rows.length === limit }
    } catch {
      const query: Record<string, string> = { page: String(current), size: String(limit) }
      if (libraryId) query.libraryId = libraryId
      result = await api<PicsumPage>('/xtab/widgets/wallpapers/picsum/list', undefined, undefined, query)
      if (result?.status !== 'ok' || !Array.isArray(result.data) || typeof result.hasMore !== 'boolean')
        throw Error('摄影图库暂不可用，请稍后重试')
    }
    if (cache.size >= 40) cache.delete(cache.keys().next().value!)
    cache.set(key, { until: Date.now() + 300000, value: result })
    return result
  })()
  pending.set(key, task)
  try {
    return await task
  } finally {
    pending.delete(key)
  }
}
