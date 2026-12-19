/** 搜索结果页引擎配置：容器与结果项选择器用于 DOM 增强，跳转策略决定本地解码或宿主解析。 */

export type SearchEngineId = 'baidu' | 'bing' | 'google' | 'sogou' | 'so360' | 'duckduckgo' | 'dogedoge'

export interface SearchEngineScope {
  /** 结果列表根节点选择器。 */
  root: string
  /** 结果项选择器（相对文档，用于同一列表内匹配与克隆下一页结果）。 */
  item: string
}

export interface SearchEngineProfile {
  id: SearchEngineId
  name: string
  /** 按顺序尝试的结果列表范围，首个在页面中存在的结果作为主列表。 */
  scopes: SearchEngineScope[]
  /** 结果标题主链接选择器（相对结果项）。 */
  titleLink: string
  /** 下一页链接候选选择器。 */
  nextLinks: string[]
  /** 下一页链接文本 / 标题匹配规则；未配置时以选择器命中为准。 */
  nextText?: RegExp
  /** 整块广告节点选择器，命中即隐藏。 */
  adNodes: string[]
  /** 结果项上的广告特征选择器。 */
  adItem?: string
  /** 是否支持双列样式。 */
  multiColumn: boolean
  /** 多列模式下隐藏的侧栏容器，避免网格建立独立格式化上下文后被浮动侧栏挤到下方。 */
  multiColumnHide?: string[]
  /** 多列模式下承载内容区宽度的外层容器；省略时直接约束结果根节点。 */
  multiColumnFrame?: string[]
  /** 是否支持滚动自动加载下一页。 */
  autoPage: boolean
  /** 自动翻页开启时隐藏的底部分页容器。 */
  autoPageHide?: string[]
  /** 是否支持去广告节点清理。 */
  removeAds: boolean
  /** 跳转链接处理：local 本地解码；remote 需宿主请求解析；both 先本地属性再远程。 */
  redirect: 'local' | 'remote' | 'both'
}

const PROFILES: SearchEngineProfile[] = [
  {
    id: 'baidu',
    name: '百度',
    scopes: [{ root: '#content_left', item: '#content_left > div' }],
    titleLink: 'h3 a, .t a, a[href]',
    nextLinks: ['#page a.n', '#page a[href]'],
    nextText: /^(?:下一页|下一頁|next)/i,
    adNodes: ['#content_left .ec_tuiguang_pplink', '#content_left .ec_wise_ad'],
    adItem: '[cmatchid], [data-tuiguang], [data-placeid]',
    multiColumn: true,
    multiColumnHide: ['#content_right'],
    multiColumnFrame: ['#container'],
    autoPage: true,
    autoPageHide: ['#page'],
    removeAds: true,
    redirect: 'both',
  },
  {
    id: 'bing',
    name: '必应',
    scopes: [{ root: '#b_results', item: '#b_results > li.b_algo' }],
    titleLink: 'h2 a',
    nextLinks: ['a.sb_pagN', 'a[title*="Next"]', 'a[aria-label*="Next"]', 'a[rel="next"]'],
    adNodes: ['#b_results > li.b_ad', '#b_results > li.b_adLastChild', '#b_results .b_adTop', '#b_results .b_adBottom'],
    adItem: undefined,
    multiColumn: true,
    multiColumnHide: ['#b_context'],
    autoPage: true,
    autoPageHide: ['.b_pag'],
    removeAds: true,
    redirect: 'local',
  },
  {
    id: 'google',
    name: 'Google',
    scopes: [
      { root: '#rso', item: '#rso > div' },
      { root: '#search', item: '#search div.g' },
    ],
    titleLink: 'h3 a, a[href]',
    nextLinks: ['a#pnnext', '#pnnext', 'a[rel="next"]'],
    adNodes: ['#tads', '#bottomads', '#tadsb', '[data-text-ad]'],
    adItem: '[data-text-ad], .uEierd',
    multiColumn: true,
    multiColumnHide: ['#rhs'],
    multiColumnFrame: ['#rcnt'],
    autoPage: true,
    autoPageHide: ['#botstuff #nav', '#botstuff [role="navigation"]', '#botstuff .AaVjTc'],
    removeAds: true,
    redirect: 'local',
  },
  {
    id: 'sogou',
    name: '搜狗',
    scopes: [
      { root: '#main', item: '#main .vrwrap' },
      { root: '#results', item: '#results .vrwrap' },
    ],
    titleLink: 'h3 a, a[href]',
    nextLinks: ['#sogou_next', 'a#sogou_next', '#pagebar_container a[href*="page="]'],
    nextText: /^(?:下一页|下一頁|next)/i,
    adNodes: [],
    adItem: undefined,
    multiColumn: false,
    autoPage: true,
    autoPageHide: ['#pagebar_container', '#pagebar'],
    removeAds: false,
    redirect: 'remote',
  },
  {
    id: 'so360',
    name: '360 搜索',
    scopes: [{ root: '#main', item: '#main .res-list' }],
    titleLink: 'h3 a, a[href]',
    nextLinks: ['#page a.next', 'a.next', '#page a[href*="pn="]'],
    nextText: /^(?:下一页|下一頁|next)/i,
    adNodes: [],
    adItem: '.e_li',
    multiColumn: false,
    autoPage: true,
    autoPageHide: ['#page', '.page'],
    removeAds: false,
    redirect: 'remote',
  },
  {
    id: 'duckduckgo',
    name: 'DuckDuckGo',
    scopes: [
      { root: '.results', item: '.results > .result' },
      { root: '#links', item: '#links > .result' },
      { root: 'ol.react-results--main', item: 'ol.react-results--main > li' },
    ],
    titleLink: 'a.result__a, a[data-testid="result-title-a"], h2 a, a[href]',
    nextLinks: ['a.nav-link[rel="next"]', '.result--more__btn', 'a[rel="next"]', 'button#more-results'],
    adNodes: ['#links .result--ad'],
    adItem: '.result--ad, [data-testid="ad"]',
    multiColumn: true,
    autoPage: true,
    autoPageHide: ['#links_next', '.nav-link', '#more-results', '.result--more__btn'],
    removeAds: true,
    redirect: 'local',
  },
  {
    id: 'dogedoge',
    name: '多吉搜索',
    scopes: [{ root: '.results', item: '.results .result' }],
    titleLink: 'h3 a, .title a, a[href]',
    nextLinks: ['.pagination a', 'a[rel="next"]'],
    nextText: /^(?:下一页|下一頁|next)/i,
    adNodes: [],
    adItem: undefined,
    multiColumn: false,
    autoPage: true,
    autoPageHide: ['.pagination'],
    removeAds: false,
    redirect: 'remote',
  },
]

const GOOGLE_HOST = /(^|\.)google\.[a-z.]{2,}$/i
const BING_HOST = /(^|\.)bing\.com$/i

export function searchEngineById(id: SearchEngineId): SearchEngineProfile {
  return PROFILES.find((profile) => profile.id === id)!
}

/** 根据搜索结果页地址识别引擎；非搜索页返回 null。 */
export function detectSearchEngine(input: string | URL): SearchEngineProfile | null {
  let url: URL
  try {
    url = input instanceof URL ? input : new URL(input)
  } catch {
    return null
  }
  if (!['http:', 'https:'].includes(url.protocol)) return null
  const host = url.hostname.toLowerCase()
  const path = url.pathname.toLowerCase()
  if ((host === 'baidu.com' || host.endsWith('.baidu.com')) && (path === '/s' || path.startsWith('/s/'))) return searchEngineById('baidu')
  if (BING_HOST.test(host) && path.startsWith('/search')) return searchEngineById('bing')
  if (GOOGLE_HOST.test(host) && path.startsWith('/search')) return searchEngineById('google')
  if ((host === 'sogou.com' || host.endsWith('.sogou.com')) && path.startsWith('/web')) return searchEngineById('sogou')
  if ((host === 'so.com' || host.endsWith('.so.com') || host === 'haosou.com' || host.endsWith('.haosou.com')) && path.startsWith('/s'))
    return searchEngineById('so360')
  if ((host === 'duckduckgo.com' || host.endsWith('.duckduckgo.com')) && (path === '/' || path.startsWith('/html') || path === '/l/'))
    return searchEngineById('duckduckgo')
  if ((host === 'dogedoge.com' || host.endsWith('.dogedoge.com')) && path.startsWith('/results')) return searchEngineById('dogedoge')
  return null
}
