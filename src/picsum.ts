import { api } from './auth'
export interface PicsumPage {
  status: 'ok'
  data: Array<{ _id: string; raw: string; thumb: string; name: string; type: number }>
  page: number
  hasMore: boolean
}
const cache = new Map<string, { until: number; value: PicsumPage }>(),
  pending = new Map<string, Promise<PicsumPage>>()
/** 只使用图片 ID 构造固定域名地址，不信任上游 download_url。 */
function items(rows: unknown): PicsumPage['data'] {
  if (!Array.isArray(rows)) throw Error('摄影图库响应无效')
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
      return {
        _id: 'picsum-' + row.id,
        raw: `https://picsum.photos/id/${row.id}/${Math.max(1, Math.round(row.width * scale))}/${Math.max(1, Math.round(row.height * scale))}`,
        thumb: `https://picsum.photos/id/${row.id}/480/270`,
        name: String(row.author || '摄影作品').slice(0, 120),
        type: 1,
      }
    })
}
/** 匿名列表按页缓存并合并在途请求，失败可重试，不返回伪造总数。 */
export async function picsumList(page: number, size: number): Promise<PicsumPage> {
  const current = Math.max(1, Math.min(1000, Math.trunc(Number(page) || 1))),
    limit = Math.max(1, Math.min(100, Math.trunc(Number(size) || 24))),
    key = `${current}:${limit}`
  const hit = cache.get(key)
  if (hit && hit.until > Date.now()) return hit.value
  if (pending.has(key)) return pending.get(key)!
  const task = (async () => {
    let result: PicsumPage
    try {
      const response = await fetch(`https://picsum.photos/v2/list?page=${current}&limit=${limit}`, {
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      })
      if (!response.ok) throw Error('摄影图库暂不可用')
      const rows = await response.json(),
        data = items(rows),
        link = response.headers.get('Link')
      result = { status: 'ok', data, page: current, hasMore: link !== null ? /rel="?next"?/.test(link) : rows.length === limit }
    } catch {
      result = await api<PicsumPage>('/app/xtab/widgets/wallpapers/picsum/list', undefined, undefined, {
        page: String(current),
        size: String(limit),
      })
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
