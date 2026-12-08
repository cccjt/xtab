import { api } from './auth'

// 只合并公开组件数据的在途请求；结束即释放，不改变刷新时效或涉及登录态。
const pendingRequests = new Map<string, Promise<unknown>>()

/** 原生模块只可选择明确的数据操作；地址与查询字段均由宿主重新构造。 */
export function nativeWidgetRoute(path: unknown): { path: string; query: Record<string, string> } {
  if (typeof path !== 'string' || path.length > 1000 || !path.startsWith('/api/') || /[\\\u0000-\u0020]/.test(path))
    throw Error('组件服务参数无效')
  const url = new URL(path, 'https://internal.invalid')
  if (url.origin !== 'https://internal.invalid') throw Error('组件服务地址无效')
  const query: Record<string, string> = {},
    copy = (...keys: string[]) => {
      for (const key of keys) {
        const value = url.searchParams.get(key)
        if (value !== null) query[key] = value
      }
    }
  let route = ''
  switch (url.pathname) {
    case '/api/weather/cities':
      route = 'weather/cities'
      copy('q')
      break
    case '/api/weather/location':
      route = 'weather/location'
      break
    case '/api/weather':
      route = 'weather'
      copy('latitude', 'longitude')
      break
    case '/api/exchange/rates':
      route = 'exchange/rates'
      copy('base', 'symbols')
      break
    case '/api/exchange/history':
      route = 'exchange/history'
      copy('base', 'currency')
      query.days = String(
        (
          { week: 7, month: 30, quarter: 90, year: 365, '48h': 2, '1w': 7, '1m': 30, '3m': 90, '6m': 180, '1y': 365 } as Record<
            string,
            number
          >
        )[url.searchParams.get('period') || 'month'] || 30,
      )
      break
    case '/api/muse/artworks/recommendations':
      route = 'artworks'
      break
    case '/api/dictionary':
      route = 'dictionary'
      copy('word')
      break
    case '/api/top/category':
      route = 'hot/categories'
      break
    case '/api/top/list':
      route = 'hot/list'
      copy('id', 'size')
      break
    default:
      throw Error('此组件的数据提供方尚未配置，请在自有服务端接入后使用')
  }
  return { path: '/app/xtab/widgets/' + route, query }
}
/** 参考组件的数据结构在此与自有 Java 接口对齐，不保存第三方会话或地址。 */
export async function nativeWidgetService(path: unknown): Promise<unknown> {
  const route = nativeWidgetRoute(path)
  const key = JSON.stringify([route.path, route.query])
  let pending = pendingRequests.get(key)
  if (!pending) {
    pending = api<unknown>(route.path, undefined, undefined, route.query).finally(() => pendingRequests.delete(key))
    pendingRequests.set(key, pending)
  }
  const result = await pending
  // 等价查询可以共享传输，展示周期等调用方参数仍分别转换。
  return normalizeNativeResponse(String(path), result)
}
/** 后端数据转为固定组件的公开展示结构，便于验证真实样本。 */
export function normalizeNativeResponse(path: string, result: unknown): unknown {
  const url = new URL(path, 'https://internal.invalid')
  // 官方日参考汇率为“每一基准货币兑外币”，卡片展示反向报价；不伪造涨跌幅或小时行情。
  if (url.pathname.endsWith('/exchange/rates')) {
    const data = result as { base: string; updatedAt: string; rates: Record<string, number>; status: string }
    const updatedAt = Number.isFinite(Date.parse(data.updatedAt)) ? new Date(data.updatedAt).toISOString() : null
    const rates = Object.entries(data.rates || {})
      .filter(([currency, rate]) => currency !== data.base && Number.isFinite(rate) && rate > 0)
      .map(([currency, rate]) => ({ currency, rate: 1 / rate, updatedAt, changePercent: null, source: 'frankfurter', kind: 'reference' }))
    return {
      ...data,
      updatedAt,
      source: 'frankfurter',
      kind: 'reference',
      status: updatedAt && rates.length ? data.status : 'unavailable',
      rates: updatedAt ? rates : [],
      complete: true,
      total: rates.length,
      refreshAfterSeconds: 3600,
    }
  }
  if (url.pathname.endsWith('/exchange/history')) {
    const data = result as { base: string; currency: string; updatedAt: string; points: { timestamp: string; rate: number }[] }
    const period = url.searchParams.get('period') || '1m'
    if (period === '48h')
      return {
        ...data,
        source: 'frankfurter',
        kind: 'reference',
        period,
        status: 'unavailable',
        updatedAt: null,
        resolution: 'daily',
        points: [],
        message: '当前官方数据源提供每日参考汇率，暂不提供小时行情',
      }
    return {
      ...data,
      updatedAt: data.updatedAt ? new Date(data.updatedAt).toISOString() : null,
      source: 'frankfurter',
      kind: 'reference',
      period,
      resolution: 'daily',
      points: (data.points || [])
        .filter((point) => Number.isFinite(Date.parse(point.timestamp)) && Number.isFinite(point.rate) && point.rate > 0)
        .map((point) => ({ timestamp: Date.parse(point.timestamp), rate: 1 / point.rate })),
    }
  }
  if (url.pathname.endsWith('/artworks') || url.pathname.endsWith('/artworks/recommendations')) {
    const data = result as { items?: Record<string, unknown>[]; updatedAt: string }
    return {
      source: 'met',
      cacheState: 'live',
      cursor: '0',
      nextCursor: null,
      hasMore: false,
      refreshing: false,
      artworks: (data.items || []).map((item) => ({
        id: String(item.id),
        title: item.title,
        artist: item.artist,
        license: item.license || 'CC0',
        date: item.date || '',
        credit: item.credit || '',
        medium: item.medium || '',
        collection: item.collection || '',
        titleOriginal: '',
        artistOriginal: '',
        artistId: '',
        dimensions: '',
        style: '',
        description: '',
        imageWidth: null,
        imageHeight: null,
        thumbnailUrl: 'https://api.ycwlsoft.com' + item.image,
        imageUrl: 'https://api.ycwlsoft.com' + item.image,
        sourceUrl: item.sourceURL || item.url,
        apiUrl: item.apiURL || 'https://collectionapi.metmuseum.org/public/collection/v1/objects/' + item.id,
        licenseUrl: item.licenseURL || 'https://www.metmuseum.org/policies/image-resources',
      })),
    }
  }
  return result
}
