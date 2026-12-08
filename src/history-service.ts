// 浏览器历史读取统一走扩展 API；网页版没有该能力，由界面给出明确降级提示。

/** 单条访问记录，字段与 chrome.history.HistoryItem 对齐。 */
export interface HistoryEntry {
  url: string
  title: string
  lastVisitTime: number
  visitCount: number
}
/** 按自然日聚合后的分组，便于列表展示。 */
export interface HistoryGroup {
  label: string
  items: HistoryEntry[]
}

type RawItem = { url?: string; title?: string; lastVisitTime?: number; visitCount?: number }
type HistoryApi = {
  search: (
    query: { text?: string; startTime?: number; endTime?: number; maxResults?: number },
    callback: (items: RawItem[]) => void,
  ) => void
  deleteUrl: (query: { url: string }, callback?: () => void) => void
  deleteAll: (callback?: () => void) => void
}

/** 读取宿主注入的扩展 API；普通网页里 window.chrome 存在但没有 history。 */
function api(): HistoryApi | undefined {
  const value = (globalThis as { chrome?: { history?: HistoryApi } }).chrome?.history
  return value && typeof value.search === 'function' ? value : undefined
}

/** 当前环境是否具备读取本机浏览历史的权限。 */
export function historySupported(): boolean {
  return !!api()
}

/** 过滤无效地址并按最近访问时间倒序去重，同一地址只保留一条。 */
export function normalizeHistory(items: RawItem[]): HistoryEntry[] {
  const seen = new Set<string>()
  const entries: HistoryEntry[] = []
  for (const item of items) {
    const url = typeof item?.url === 'string' ? item.url : ''
    if (!url || seen.has(url)) continue
    seen.add(url)
    entries.push({
      url,
      title: typeof item.title === 'string' ? item.title : '',
      lastVisitTime: Number(item.lastVisitTime) || 0,
      visitCount: Number(item.visitCount) || 0,
    })
  }
  return entries.sort((a, b) => b.lastVisitTime - a.lastVisitTime)
}

/** 读取本机历史；text 为空表示全部，max 控制一次返回的条数。 */
export async function loadHistory(text = '', max = 400): Promise<HistoryEntry[]> {
  const history = api()
  if (!history) throw Error('当前环境无法读取浏览器历史')
  const items = await new Promise<RawItem[]>((resolve, reject) => {
    try {
      history.search({ text, maxResults: max, startTime: 0 }, (value) => resolve(Array.isArray(value) ? value : []))
    } catch (error) {
      reject(error)
    }
  })
  return normalizeHistory(items)
}

/** 从浏览器历史中删除单条记录。 */
export async function removeHistoryUrl(url: string): Promise<void> {
  const history = api()
  if (!history) throw Error('当前环境无法读取浏览器历史')
  await new Promise<void>((resolve, reject) => {
    try {
      history.deleteUrl({ url }, () => resolve())
    } catch (error) {
      reject(error)
    }
  })
}

/** 清空本机全部浏览历史，调用方必须先做二次确认。 */
export async function clearHistory(): Promise<void> {
  const history = api()
  if (!history) throw Error('当前环境无法读取浏览器历史')
  await new Promise<void>((resolve, reject) => {
    try {
      history.deleteAll(() => resolve())
    } catch (error) {
      reject(error)
    }
  })
}

const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
/** 以本地时区判断自然日，避免 UTC 偏移把凌晨记录分到前一天。 */
function dayKey(time: number) {
  const date = new Date(time)
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`
}
function dayLabel(time: number, now: number) {
  const today = dayKey(now),
    yesterday = dayKey(now - 86400000),
    key = dayKey(time)
  if (key === today) return '今天'
  if (key === yesterday) return '昨天'
  const date = new Date(time)
  return `${date.getMonth() + 1}月${date.getDate()}日 ${WEEK[date.getDay()]}`
}

/** 按最近访问时间分日聚合，无时间的记录不展示。 */
export function groupHistory(items: HistoryEntry[], now = Date.now()): HistoryGroup[] {
  const groups: HistoryGroup[] = []
  for (const item of items) {
    if (!item.lastVisitTime) continue
    const label = dayLabel(item.lastVisitTime, now)
    const group = groups[groups.length - 1]
    if (group && group.label === label) group.items.push(item)
    else groups.push({ label, items: [item] })
  }
  return groups
}

/** 展示用域名，去掉 www 前缀方便扫读。 */
export function displayHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

/** 只有 http(s) 地址可以再次打开，内置页面交给对应面板处理。 */
export function isOpenable(url: string): boolean {
  return /^https?:/i.test(url)
}

/** 记录标题首字符作占位图标；没有标题时退回域名首字符。 */
export function entryInitial(entry: HistoryEntry): string {
  const text = (entry.title || displayHost(entry.url)).trim()
  return text.slice(0, 1).toUpperCase() || 'H'
}

/** 用地址哈希生成稳定色相，同一站点始终同色。 */
export function entryColor(url: string): string {
  let hash = 0
  for (let index = 0; index < url.length; index++) hash = (hash * 31 + url.charCodeAt(index)) >>> 0
  const hue = hash % 360
  return `hsl(${hue} 42% 62%)`
}
