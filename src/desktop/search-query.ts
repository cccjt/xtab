import { calculator, validCalculator } from './search-calculator'
import type { Desktop, Json } from '../native-model'
import { searchUrl, type SearchEngine } from './layout'

/** 原版离线推荐目录按分组与文件夹顺序展开，不使用本地搜索的访问次数排序。 */
export function recommendationCatalog(desktop: Desktop): Record<string, Json>[] {
  const entries: Record<string, Json>[] = []
  for (const group of desktop.navConfig) {
    for (const value of Array.isArray(group.children) ? group.children : []) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue
      const children = Array.isArray(value.children) ? value.children : [value]
      for (const item of children) {
        if (item && typeof item === 'object' && !Array.isArray(item) && item.type === 'icon' && item.url) entries.push(item)
      }
    }
  }
  return entries
}

/** 全局搜索沿用原版小屏百度地址转换；普通引擎仍使用宿主保存的搜索地址。 */
export function globalSearchUrl(engines: SearchEngine[], active: string, query: string, width: number, protocol: string): string {
  let url = searchUrl(engines, active, query)
  if (width < 570 && url.includes('www.baidu.com')) {
    url = url.replace('www', 'm')
    if (protocol.includes('http')) url = `https://m.baidu.com/s?word=${encodeURIComponent(query)}&from=1027661t`
  }
  return url
}

/** 原版查询分类与十进制运算；只解析数字/运算符，绝不执行输入代码。 */
export function classifySearch(query: string): string {
  if (!query) return 'text'
  if (
    !/\s/.test(query) &&
    query.length <= 2048 &&
    (/^https?:\/\//i.test(query) || /^(?:www\.)?(?:[\w-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#][^\s]*)?$/i.test(query))
  )
    return 'link'
  if (!/[\d.]/.test(query) || !/[+\-*/()%]/.test(query) || /[a-zA-Z\u4e00-\u9fff]/.test(query)) return 'text'
  if (validCalculator(query)) {
    const result = calculator(query)
    if (result !== undefined && !Number.isNaN(result)) return `${query} = ${result}`
  }
  return 'text'
}
