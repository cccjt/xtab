/** 聚合搜索页：与 newtab.html / plugin.html 同级，由宿主页面按相对地址打开。 */
export const AGGREGATE_SEARCH_PAGE = 'aggregate.html'
/** 聚合页内引擎列 iframe 的 name，用于内容脚本识别并注入全宽布局样式。 */
export const AGGREGATE_FRAME_NAME = 'xtab-aggregate-search'
/** 同时搜索的搜索引擎数量上限。 */
export const AGGREGATE_MAX_ENGINES = 4
/** 关键词长度上限，与搜索框 maxlength 保持一致。 */
export const AGGREGATE_MAX_QUERY = 220

const MAX_TITLE_LENGTH = 40
const MAX_KEY_LENGTH = 120
const MAX_URL_LENGTH = 2048

/** 清理控制字符与首尾空白并限制长度，避免不可见字符污染页面标题或消息。 */
function cleanText(value, max) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, max)
}

/** 只接受不含账号密码的 http/https 地址，与 websiteUrl 的安全边界一致。 */
function httpUrl(value) {
  const raw = cleanText(value, MAX_URL_LENGTH)
  if (!raw) throw Error('搜索地址不能为空')
  const url = new URL(raw)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !url.hostname) {
    throw Error('只支持不含账号密码的 http / https 搜索地址')
  }
  return url.href
}

/**
 * 归一化聚合搜索引擎列表：过滤非法地址、按 key 去重、限制最多 4 个。
 * 全部非法时抛出错误，由调用方展示可读原因。
 */
export function normalizeAggregateEngines(list) {
  if (!Array.isArray(list)) throw Error('搜索引擎列表无效')
  const engines = []
  const keys = new Set()
  for (const item of list) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    let url
    try {
      url = httpUrl(item.url)
    } catch {
      continue
    }
    const key = cleanText(item.key, MAX_KEY_LENGTH) || ''
    const title = cleanText(item.title, MAX_TITLE_LENGTH) || key
    if (!title) continue
    const identity = key || title
    if (keys.has(identity)) continue
    keys.add(identity)
    engines.push({ key: identity, title, url })
    if (engines.length >= AGGREGATE_MAX_ENGINES) break
  }
  if (!engines.length) throw Error('没有可用的搜索引擎')
  return engines
}

/** 构建聚合搜索页地址；引擎地址为已拼好关键词的最终 http/https 链接。 */
export function aggregateSearchUrl(query, engines, base = AGGREGATE_SEARCH_PAGE) {
  const text = cleanText(query, AGGREGATE_MAX_QUERY)
  if (!text) throw Error('请输入搜索内容')
  const list = normalizeAggregateEngines(engines)
  const params = new URLSearchParams()
  params.set('q', text)
  params.set('engines', JSON.stringify(list))
  const target = String(base || AGGREGATE_SEARCH_PAGE)
  return target + (target.includes('?') ? '&' : '?') + params.toString()
}

/** 解析聚合搜索页查询参数，非法或缺失时抛出可读错误供错误页展示。 */
export function parseAggregateSearchParams(search) {
  const params = new URLSearchParams(search || '')
  const query = cleanText(params.get('q') || '', AGGREGATE_MAX_QUERY)
  if (!query) throw Error('缺少搜索关键词')
  let raw
  try {
    raw = JSON.parse(params.get('engines') || '[]')
  } catch {
    throw Error('搜索引擎参数无效')
  }
  if (!Array.isArray(raw)) throw Error('搜索引擎参数无效')
  const engines = normalizeAggregateEngines(
    raw.map((item) =>
      item && typeof item === 'object' && !Array.isArray(item)
        ? { key: item.key, title: item.title, url: item.url }
        : null,
    ),
  )
  return { query, engines }
}
