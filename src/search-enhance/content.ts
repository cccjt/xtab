import { detectSearchEngine, type SearchEngineProfile, type SearchEngineScope } from './engines'
import { bindAggregateFrameLinks, buildAggregateFrameCss, EMBED_STYLE_ID, isAggregateFrame } from './embed'
import { decodeRedirectUrl, hostnameOfUrl, safeHttpUrl } from './redirect'
import { findBlockedRule } from './rules'
import { hasActiveSearchEnhance, normalizeSearchEnhance, type SearchEnhanceSettings } from './settings'

const STYLE_ID = 'xtab-search-enhance-style'
const BOOT_STYLE_ID = 'xtab-search-enhance-boot'
const BOOT_TIMEOUT_MS = 3000
const COUNTER_ID = 'xtab-search-enhance-counter'
const FAVICON_ATTR = 'data-xtab-favicon'
const BLOCKED_ATTR = 'data-xtab-blocked'
const BLOCKED_BADGE_ATTR = 'data-xtab-blocked-badge'
const RESOLVE_ATTR = 'data-xtab-resolving'
const EMPTY_ATTR = 'data-xtab-empty'
const MAX_AUTO_PAGES = 20
const RESOLVE_CONCURRENCY = 3

interface EnhancerState {
  profile: SearchEngineProfile
  settings: SearchEnhanceSettings
  style: HTMLStyleElement | null
  observer: MutationObserver | null
  processTimer: ReturnType<typeof setTimeout> | undefined
  scrollTimer: ReturnType<typeof setTimeout> | undefined
  processing: boolean
  nextPageUrl: string | null
  loadingMore: boolean
  loadedPages: number
  resolveQueues: Map<string, Promise<string | null>>
  pendingResolves: Array<{ href: string; apply: (url: string | null) => void }>
  runningResolves: number
  bootTimer: ReturnType<typeof setTimeout> | undefined
  revealed: boolean
}

function sendMessage<T>(payload: Record<string, unknown>): Promise<T> {
  const runtime = (globalThis as { chrome?: typeof chrome }).chrome?.runtime
  if (!runtime?.sendMessage) return Promise.reject(Error('当前环境不支持搜索增强'))
  return runtime.sendMessage({ type: 'searchEnhance', ...payload }).then((response: unknown) => {
    const reply = response as { ok?: boolean; data?: T; error?: string } | null
    if (!reply || reply.ok !== true) throw Error(reply?.error || '搜索增强服务不可用')
    return reply.data as T
  })
}

function safeQueryAll<T extends Element>(root: ParentNode, selector: string): T[] {
  try {
    return Array.from(root.querySelectorAll<T>(selector))
  } catch {
    return []
  }
}

function safeQuery<T extends Element>(root: ParentNode, selector: string): T | null {
  try {
    return root.querySelector<T>(selector)
  } catch {
    return null
  }
}

/** 只保留同一列表内的顶层结果项，避免嵌套匹配重复处理。 */
function scopedItems(scope: SearchEngineScope, doc: Document = document): HTMLElement[] {
  const items = safeQueryAll<HTMLElement>(doc, scope.item).filter(
    (item) => (item.isConnected || doc !== document) && !item.hasAttribute(EMPTY_ATTR),
  )
  return items.filter((item) => !items.some((other) => other !== item && other.contains(item)))
}

/** 页面进入时先隐藏原始内容容器，设置读取和首次优化完成后再显示，避免闪原始结构。 */
function installBootHide(profile: SearchEngineProfile): HTMLStyleElement | null {
  const selectors = new Set<string>()
  if (profile.id === 'baidu')
    for (const selector of ['#container', '#content_left', '#content_right', '#content_bottom']) selectors.add(selector)
  for (const scope of profile.scopes) selectors.add(scope.root)
  for (const selector of profile.multiColumnHide || []) selectors.add(selector)
  if (!selectors.size) return null
  const style = document.createElement('style')
  style.id = BOOT_STYLE_ID
  style.setAttribute('data-xtab-enhance', 'boot')
  style.textContent = Array.from(selectors)
    .map((selector) => `${selector}{visibility:hidden!important}`)
    .join('')
  const attach = (): boolean => {
    const parent = document.head || document.documentElement
    if (!parent) return false
    if (!style.isConnected) parent.appendChild(style)
    return true
  }
  if (!attach()) {
    try {
      const observer = new MutationObserver(() => {
        if (attach()) observer.disconnect()
      })
      observer.observe(document, { childList: true, subtree: true })
    } catch {}
  }
  return style
}

function removeBootHide(): void {
  document.getElementById(BOOT_STYLE_ID)?.remove()
}

function revealPage(state: EnhancerState): void {
  if (state.revealed) return
  state.revealed = true
  if (state.bootTimer !== undefined) {
    clearTimeout(state.bootTimer)
    state.bootTimer = undefined
  }
  removeBootHide()
}

function looksLikeModuleHeading(el: HTMLElement): boolean {
  const text = (el.textContent || '').trim()
  if (!text || text.length > 24) return false
  if (/^H[1-6]$/.test(el.tagName)) return true
  const className = String(el.className || '').toLowerCase()
  return /(title|head|heading)/.test(className)
}

/** 移除百度侧栏/底部的「相关搜索」模块，保留百度热搜等其他侧栏内容。 */
function removeRelatedSearchBlocks(root: HTMLElement): void {
  const titles = safeQueryAll<HTMLElement>(root, '*').filter((el) => {
    if ((el.textContent || '').trim() !== '相关搜索') return false
    return !Array.from(el.children).some((child) => (child.textContent || '').trim() === '相关搜索')
  })
  for (const title of titles) {
    if (!title.isConnected) continue
    let module: HTMLElement = title
    while (module.parentElement && module.parentElement !== root && module.parentElement !== document.body) {
      const parent = module.parentElement
      const parentText = parent.textContent || ''
      if (/百度热搜/.test(parentText) && !/百度热搜/.test(module.textContent || '')) break
      if (parentText.length > 1500) break
      module = parent
    }
    const moduleText = (module.textContent || '').trim()
    if (
      module !== root &&
      module.parentElement &&
      !/百度热搜/.test(moduleText) &&
      (moduleText.length > '相关搜索'.length + 4 || !!module.querySelector('a'))
    ) {
      module.remove()
      continue
    }
    const parent = title.parentElement
    if (!parent) continue
    const nodes: HTMLElement[] = [title]
    let sibling = title.nextElementSibling
    while (sibling) {
      const text = (sibling.textContent || '').trim()
      if (/百度热搜/.test(text) || looksLikeModuleHeading(sibling as HTMLElement)) break
      nodes.push(sibling as HTMLElement)
      sibling = sibling.nextElementSibling
    }
    for (const node of nodes) node.remove()
    if (parent !== root && parent !== document.body && !(parent.textContent || '').trim()) parent.remove()
  }
}

/** 移除百度结果页「上一条搜索内容，你觉得满意吗？」满意度调查卡片。 */
function removeBaiduSurvey(): void {
  const hasSurvey = (el: HTMLElement): boolean => {
    const text = el.textContent || ''
    return text.includes('上一条搜索内容') || (text.includes('你觉得满意吗') && text.includes('很差') && text.includes('很好'))
  }
  const nodes = safeQueryAll<HTMLElement>(document, 'div, section, aside, form, p, span').filter(
    (el) => hasSurvey(el) && !Array.from(el.children).some((child) => hasSurvey(child as HTMLElement)),
  )
  for (const node of nodes) {
    if (!node.isConnected) continue
    let block: HTMLElement = node
    while (block.parentElement && block.parentElement !== document.body && block.parentElement !== document.documentElement) {
      const parent = block.parentElement
      if ((parent.textContent || '').trim().length > 240) break
      block = parent
    }
    block.remove()
  }
}

/** 百度结果页移除「大家还在搜」推荐块、「相关搜索」模块与满意度调查卡片。 */
function removeBaiduNoise(profile: SearchEngineProfile): void {
  if (profile.id !== 'baidu') return
  removeBaiduSurvey()
  for (const item of safeQueryAll<HTMLElement>(document, '#content_left > div')) {
    if (!item.isConnected) continue
    const heading = safeQuery<HTMLElement>(item, 'h3, h2')
    const headingText = heading ? (heading.textContent || '').trim() : ''
    if (headingText === '大家还在搜' || headingText === '相关搜索') {
      item.remove()
      continue
    }
    if (heading) continue
    const text = (item.textContent || '').trim()
    if (text.startsWith('大家还在搜') || text.startsWith('相关搜索')) {
      item.remove()
      continue
    }
    const title = safeQuery<HTMLElement>(item, '[class*="title"], [class*="Title"], [class*="head"]')
    if (title && ['大家还在搜', '相关搜索'].includes((title.textContent || '').trim())) item.remove()
  }
  for (const selector of ['#content_right', '#content_bottom']) {
    const root = safeQuery<HTMLElement>(document, selector)
    if (root) removeRelatedSearchBlocks(root)
  }
}

/** 移除必应结果页「相关搜索」模块，保留普通结果卡片。 */
function removeBingNoise(): void {
  for (const block of safeQueryAll<HTMLElement>(document, '#b_results > li.b_ans')) {
    const heading = safeQuery<HTMLElement>(block, 'h2, h3')
    const headingText = heading ? (heading.textContent || '').trim() : ''
    if (/相关搜索|Related searches|People also ask/i.test(headingText)) {
      block.remove()
      continue
    }
    if (safeQuery<HTMLElement>(block, '.richrsrailtitle')) block.remove()
  }
}

/** 谷歌结果页同样按标题文本清理相关搜索模块。 */
function removeGoogleNoise(): void {
  for (const selector of ['#rso', '#search']) {
    const root = safeQuery<HTMLElement>(document, selector)
    if (root) removeRelatedSearchBlocks(root)
  }
}

function removeSearchNoise(profile: SearchEngineProfile): void {
  if (profile.id === 'baidu') removeBaiduNoise(profile)
  else if (profile.id === 'bing') removeBingNoise()
  else if (profile.id === 'google') removeGoogleNoise()
}

/** 谷歌结果列表中夹杂空占位 div，标记为隐藏，避免生成空卡片并影响计数。 */
function markEmptyGoogleItems(profile: SearchEngineProfile): void {
  if (profile.id !== 'google') return
  for (const scope of profile.scopes) {
    for (const item of safeQueryAll<HTMLElement>(document, scope.item)) {
      const meaningful = !!(item.textContent || '').trim() || !!item.querySelector('h3') || !!item.querySelector('a[href]')
      if (meaningful) item.removeAttribute(EMPTY_ATTR)
      else item.setAttribute(EMPTY_ATTR, '')
    }
  }
}

function findScope(doc: Document, profile: SearchEngineProfile): { scope: SearchEngineScope; container: HTMLElement } | null {
  for (const scope of profile.scopes) {
    const container = safeQuery<HTMLElement>(doc, scope.root)
    if (container) return { scope, container }
  }
  return null
}

function engineHostMatcher(profile: SearchEngineProfile): (host: string) => boolean {
  const id = profile.id
  return (host: string): boolean => {
    // 只跳过结果页所在的引擎主域；baike.baidu.com 等子域仍应按目标站点显示图标。
    if (id === 'baidu') return host === 'baidu.com' || host === 'www.baidu.com' || host === 'm.baidu.com'
    if (id === 'bing') return host === 'bing.com' || host === 'www.bing.com' || host === 'cn.bing.com'
    if (id === 'google') return /^(?:www\.)?google\.[a-z.]{2,}$/i.test(host)
    if (id === 'sogou') return host === 'sogou.com' || host === 'www.sogou.com'
    if (id === 'so360') return ['so.com', 'www.so.com', 'haosou.com', 'www.haosou.com'].includes(host)
    if (id === 'duckduckgo') return host === 'duckduckgo.com' || host === 'html.duckduckgo.com'
    return host === 'dogedoge.com' || host === 'www.dogedoge.com'
  }
}

/** 百度部分富结果使用内部占位地址，不能当作真实站点改写链接或取图标。 */
function isPlaceholderTarget(href: string): boolean {
  try {
    const host = new URL(href).hostname.toLowerCase()
    return host === 'nourl.ubs.baidu.com' || host === 'recommend_list.baidu.com' || host.endsWith('.recommend_list.baidu.com')
  } catch {
    return false
  }
}

function needsRemoteResolve(href: string, profile: SearchEngineProfile): boolean {
  if (profile.redirect === 'local') return false
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return false
  }
  const host = url.hostname.toLowerCase()
  const path = url.pathname.toLowerCase()
  if (profile.id === 'baidu') return (host === 'baidu.com' || host.endsWith('.baidu.com')) && path.startsWith('/link')
  if (profile.id === 'sogou') return (host === 'sogou.com' || host.endsWith('.sogou.com')) && path.startsWith('/link')
  if (profile.id === 'so360') return /(^|\.)(so|haosou)\.com$/.test(host) && path.startsWith('/link')
  if (profile.id === 'dogedoge') return (host === 'dogedoge.com' || host.endsWith('.dogedoge.com')) && path.startsWith('/link')
  return false
}

/** 百度结果项/链接上的直连属性（结果项常带 mu）；其它引擎返回 null。 */
function directHrefFromAttributes(item: HTMLElement, anchor: HTMLAnchorElement, profile: SearchEngineProfile): string | null {
  if (profile.id !== 'baidu') return null
  for (const node of [anchor, item]) {
    for (const name of ['mu', 'data-landurl']) {
      const value = safeHttpUrl(node.getAttribute(name))
      if (value && !isPlaceholderTarget(value)) return value
    }
  }
  const nested = safeQuery<HTMLElement>(item, '[mu], [data-landurl]')
  if (nested) {
    for (const name of ['mu', 'data-landurl']) {
      const value = safeHttpUrl(nested.getAttribute(name))
      if (value && !isPlaceholderTarget(value)) return value
    }
  }
  return null
}

function findTitleLink(item: HTMLElement, profile: SearchEngineProfile): HTMLAnchorElement | null {
  const anchors = safeQueryAll<HTMLAnchorElement>(item, 'a[href]').filter((anchor) => !!safeHttpUrl(anchor.href))
  // 标题通常包住 h3（谷歌）或位于 h3/h2 内；优先取这类链接，其次使用引擎声明选择器。
  const headingAnchor = anchors.find((anchor) => anchor.querySelector('h2, h3') || anchor.closest('h2, h3'))
  if (headingAnchor) return headingAnchor
  const declared = safeQueryAll<HTMLAnchorElement>(item, profile.titleLink).find((anchor) => !!safeHttpUrl(anchor.href))
  return declared || anchors[0] || null
}

function setAnchorHref(anchor: HTMLAnchorElement, target: string): void {
  if (anchor.href === target) return
  if (!anchor.hasAttribute('data-xtab-original-href')) anchor.setAttribute('data-xtab-original-href', anchor.href)
  anchor.setAttribute('href', target)
  anchor.removeAttribute('ping')
}

function buildCss(profile: SearchEngineProfile, settings: SearchEnhanceSettings): string {
  const parts: string[] = [
    `[${BLOCKED_ATTR}]{display:none!important}`,
    `[${EMPTY_ATTR}]{display:none!important}`,
    `.xtab-search-favicon{display:inline-block;width:16px;height:16px;margin:0 5px 0 0;vertical-align:-2px;border-radius:3px}`,
    `[${BLOCKED_BADGE_ATTR}]{display:inline-block;margin-left:6px;padding:1px 6px;border-radius:5px;background:rgba(229,72,77,.12);color:#e5484d;font-size:11px;line-height:16px;font-weight:500;vertical-align:2px}`,
    `#${COUNTER_ID}{margin:0 0 8px 4px;font-size:12px;line-height:20px;color:#8a8f98}`,
  ]
  if (settings.autoPage && profile.autoPage && profile.autoPageHide?.length) {
    parts.push(`${profile.autoPageHide.join(',')}{display:none!important}`)
  }
  if (profile.id === 'bing') parts.push('.richrsrailtitle,.richrswrapper{display:none!important}')
  if (settings.noUnderline) {
    parts.push(profile.scopes.map((scope) => `${scope.item} a, ${scope.item} a *{text-decoration:none!important}`).join('\n'))
  }
  if (settings.columns > 1 && profile.multiColumn) {
    const columns = settings.columns
    const minWidth = settings.contentMinWidth
    const maxWidth = Math.max(minWidth, settings.contentMaxWidth)
    const hide = profile.multiColumnHide?.length ? `${profile.multiColumnHide.join(',')}{display:none!important}` : ''
    const frameCss = (selectors: string[]) =>
      selectors
        .map(
          (selector) =>
            `${selector}{width:min(100%,calc(100vw - 32px))!important;min-width:${minWidth}px!important;max-width:${maxWidth}px!important;margin-left:auto!important;margin-right:auto!important}`,
        )
        .join('')
    // 谷歌 #search 是外层容器，#rso 才是结果列表；同时置为网格会形成嵌套半宽布局。
    const gridScopes = profile.id === 'google' ? profile.scopes.slice(0, 1) : profile.scopes
    for (const scope of gridScopes) {
      const frames = profile.multiColumnFrame?.length ? profile.multiColumnFrame : [scope.root]
      parts.push(
        `@media (min-width:1100px){${hide}${scope.root}{display:grid!important;grid-template-columns:repeat(${columns},minmax(0,1fr))!important;gap:16px!important;align-items:stretch!important;width:auto!important;max-width:none!important;float:none!important}${scope.root}::before,${scope.root}::after{display:none!important}${scope.item}{width:auto!important;max-width:none!important;min-width:0!important;margin:0!important;padding:16px 18px!important;box-sizing:border-box!important;float:none!important;clear:none!important;background:#fff!important;border:1px solid rgba(15,23,42,.09)!important;border-radius:4px!important;box-shadow:0 2px 10px rgba(15,23,42,.06)!important;overflow:hidden!important;height:auto!important;align-self:stretch!important;transition:box-shadow .18s ease!important}${scope.item}:hover{box-shadow:0 4px 14px rgba(15,23,42,.12)!important;position:relative!important;z-index:1!important}${frameCss(frames)}}`,
      )
    }
    if (profile.id === 'bing') {
      parts.push(
        '@media (min-width:1100px){#b_content{padding-left:0!important;padding-right:0!important;width:100%!important}#b_results{margin-left:auto!important;margin-right:auto!important}}',
      )
    }
    if (profile.id === 'bing') {
      parts.push(
        '@media (min-width:1100px){#b_content{padding-left:0!important;padding-right:0!important;width:100%!important}#b_results{margin-left:auto!important;margin-right:auto!important}}',
      )
    }
    if (profile.id === 'google') {
      parts.push(
        '@media (min-width:1100px){#rcnt{grid-template-columns:minmax(0,1fr)!important}#center_col{grid-column:1/-1!important;width:100%!important;max-width:none!important;min-width:0!important;justify-self:stretch!important}#search,#rso{width:100%!important;max-width:none!important;min-width:0!important;margin-left:0!important;margin-right:0!important}}',
      )
    }
  }
  if (settings.darkMode) {
    parts.push(
      `html{filter:invert(1) hue-rotate(180deg)!important;background:#121212!important}`,
      `html img,html video,html picture,html canvas,html svg,html iframe,html [style*="background-image"]{filter:invert(1) hue-rotate(180deg)!important}`,
    )
  }
  if (settings.customCss.trim()) parts.push(settings.customCss)
  return parts.join('\n')
}

function mountStyle(state: EnhancerState): void {
  let style = document.getElementById(STYLE_ID) as HTMLStyleElement | null
  if (!style) {
    style = document.createElement('style')
    style.id = STYLE_ID
    style.setAttribute('data-xtab-enhance', 'style')
    ;(document.head || document.documentElement).appendChild(style)
  }
  style.textContent = buildCss(state.profile, state.settings)
  state.style = style
}

/** 聚合搜索页的引擎列 iframe：按引擎注入全宽样式，并开启无缝滚动自动加载下一页。 */
function startAggregateFrame(profile: SearchEngineProfile): void {
  // 谷歌结果页原布局已合理，不注入宽度覆盖，避免破坏其自适应布局。
  const embedCss = buildAggregateFrameCss(profile)
  if (embedCss) {
    const style = document.createElement('style')
    style.id = EMBED_STYLE_ID
    style.setAttribute('data-xtab-enhance', 'embed')
    style.textContent = embedCss
    const attach = (): boolean => {
      const parent = document.head || document.documentElement
      if (!parent) return false
      if (!style.isConnected) parent.appendChild(style)
      return true
    }
    if (!attach()) {
      try {
        const observer = new MutationObserver(() => {
          if (attach()) observer.disconnect()
        })
        observer.observe(document, { childList: true, subtree: true })
      } catch {}
    }
  }
  // 列内结果页是单列布局：无需读取增强配置，固定开启自动翻页与分页隐藏。
  const settings = normalizeSearchEnhance({ autoPage: true })
  const state: EnhancerState = {
    profile,
    settings,
    style: null,
    observer: null,
    processTimer: undefined,
    scrollTimer: undefined,
    processing: false,
    nextPageUrl: null,
    loadingMore: false,
    loadedPages: 0,
    resolveQueues: new Map(),
    pendingResolves: [],
    runningResolves: 0,
    bootTimer: undefined,
    revealed: true,
  }
  mountStyle(state)
  bindAggregateFrameLinks(profile)
  bindAutoPage(state)
  processPage(state)
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => scheduleProcess(state, 0), { once: true })
  }
  const observer = new MutationObserver(() => scheduleProcess(state, 180))
  observer.observe(document.documentElement || document, { childList: true, subtree: true })
  state.observer = observer
}

/** 移除引擎广告节点；命中广告特征时连同所在结果项一起移除。 */
function removeAdNodes(state: EnhancerState, scope: { scope: SearchEngineScope; container: HTMLElement }): void {
  if (!state.settings.removeAds || !state.profile.removeAds) return
  for (const selector of state.profile.adNodes) {
    for (const node of safeQueryAll<HTMLElement>(document, selector)) {
      if (!node.isConnected) continue
      const item = node.closest<HTMLElement>(scope.scope.item) || node
      if (item === scope.container || item.contains(scope.container) || item === document.body || item.contains(document.body)) continue
      item.remove()
    }
  }
}

function markBlocked(item: HTMLElement, rule: string, hide: boolean, profile: SearchEngineProfile): boolean {
  if (hide) {
    item.setAttribute(BLOCKED_ATTR, '')
    return true
  }
  if (!item.querySelector(`[${BLOCKED_BADGE_ATTR}]`)) {
    const badge = document.createElement('span')
    badge.setAttribute(BLOCKED_BADGE_ATTR, '')
    badge.textContent = '已屏蔽'
    badge.title = '命中屏蔽规则：' + rule
    const link = findTitleLink(item, profile)
    const heading = safeQuery<HTMLElement>(item, 'h3, h2') || link
    if (heading?.parentElement) heading.insertAdjacentElement('afterend', badge)
    else item.appendChild(badge)
  }
  return false
}

/** 在标题子树中找到直接承载标题文字的容器（按直接文本长度选择，兼容多段 span 与高亮 em）。 */
function titleTextHost(base: HTMLElement): HTMLElement {
  let best: HTMLElement | null = null
  let bestDirect = 0
  let bestTotal = 0
  const visit = (node: HTMLElement, depth: number): void => {
    if (depth > 5) return
    let direct = ''
    for (const child of Array.from(node.childNodes)) if (child.nodeType === Node.TEXT_NODE) direct += child.textContent || ''
    const directLength = direct.trim().length
    const total = (node.textContent || '').trim().length
    if (directLength > bestDirect || (directLength > 0 && directLength === bestDirect && total > bestTotal)) {
      best = node
      bestDirect = directLength
      bestTotal = total
    }
    for (const child of Array.from(node.children)) {
      const element = child as HTMLElement
      if (element.hasAttribute(FAVICON_ATTR) || element.tagName === 'SCRIPT' || element.tagName === 'STYLE') continue
      if ((element.textContent || '').trim()) visit(element, depth + 1)
    }
  }
  visit(base, 0)
  return best || base
}

/** 图标跟随标题文字所在的内联容器：百度/必应是 h3/h2 > a，谷歌是 a > h3。 */
function faviconHostNode(item: HTMLElement, profile: SearchEngineProfile): HTMLElement | null {
  const heading = safeQuery<HTMLElement>(item, 'h3, h2')
  const anchor = findTitleLink(item, profile)
  let base: HTMLElement | null = null
  if (anchor && heading) {
    if (heading.contains(anchor)) base = anchor
    else if (anchor.contains(heading)) base = heading
  }
  base = base || anchor || heading
  return base ? titleTextHost(base) : null
}

function ensureFavicon(item: HTMLElement, host: string, profile: SearchEngineProfile): void {
  // 加载失败后记录主机，避免 MutationObserver 触发重复插入死循环。
  if (item.getAttribute('data-xtab-favicon-failed') === host) return
  const hostNode = faviconHostNode(item, profile)
  if (!hostNode) return
  let image = safeQuery<HTMLImageElement>(item, `img[${FAVICON_ATTR}]`)
  if (image && item.getAttribute('data-xtab-favicon-host') === host) {
    // 已插入或待加载：确保位于承载标题文字的容器内，页面重排后仍与文字同行。
    if (image.parentElement !== hostNode) hostNode.insertBefore(image, hostNode.firstChild)
    return
  }
  if (!image) {
    image = document.createElement('img')
    image.setAttribute(FAVICON_ATTR, '')
    image.className = 'xtab-search-favicon'
    image.alt = ''
    image.loading = 'lazy'
    image.decoding = 'async'
    image.referrerPolicy = 'no-referrer'
    image.addEventListener(
      'error',
      () => {
        image?.remove()
        item.setAttribute('data-xtab-favicon-failed', item.getAttribute('data-xtab-favicon-host') || host)
      },
      { once: true },
    )
  }
  if (image.parentElement !== hostNode) hostNode.insertBefore(image, hostNode.firstChild)
  image.src = `https://${host}/favicon.ico`
  item.setAttribute('data-xtab-favicon-host', host)
}

function pumpResolves(state: EnhancerState): void {
  while (state.runningResolves < RESOLVE_CONCURRENCY && state.pendingResolves.length) {
    const task = state.pendingResolves.shift()!
    let pending = state.resolveQueues.get(task.href)
    if (!pending) {
      pending = sendMessage<string>({ action: 'resolve', url: task.href })
        .then((value) => safeHttpUrl(value))
        .catch(() => null)
      state.resolveQueues.set(task.href, pending)
    }
    state.runningResolves++
    void pending.then((url) => {
      state.runningResolves--
      try {
        task.apply(url)
      } catch {}
      pumpResolves(state)
    })
  }
}

function queueResolve(state: EnhancerState, href: string, apply: (url: string | null) => void): void {
  const cached = state.resolveQueues.get(href)
  if (cached) {
    void cached.then((url) => {
      try {
        apply(url)
      } catch {}
    })
    return
  }
  state.pendingResolves.push({ href, apply })
  pumpResolves(state)
}

function processItem(state: EnhancerState, item: HTMLElement, scope: { scope: SearchEngineScope; container: HTMLElement }): void {
  if (!item.isConnected) return
  const { profile, settings } = state
  if (settings.removeAds && profile.adItem) {
    let isAd = false
    try {
      isAd = item.matches(profile.adItem)
    } catch {}
    if (isAd) {
      item.remove()
      return
    }
  }
  const anchor = findTitleLink(item, profile)
  let href = anchor ? safeHttpUrl(anchor.href) : null
  if (anchor && href) {
    // 结果项属性与可本地解码的跳转始终用于屏蔽和站点图标；仅在开启重定向优化时改写链接。
    const direct = directHrefFromAttributes(item, anchor, profile) || decodeRedirectUrl(href)
    if (direct && direct !== href) {
      if (settings.redirect) setAnchorHref(anchor, direct)
      href = direct
    }
    if (settings.blockEnabled && settings.blockRules.length) {
      const rule = findBlockedRule(href, settings.blockRules)
      if (rule && markBlocked(item, rule, settings.blockHide, profile)) return
    }
    if (
      needsRemoteResolve(href, profile) &&
      (settings.redirect || settings.favicon || (settings.blockEnabled && settings.blockRules.length > 0))
    ) {
      if (anchor.getAttribute(RESOLVE_ATTR) !== href) {
        anchor.setAttribute(RESOLVE_ATTR, href)
        const sourceHref = href
        queueResolve(state, sourceHref, (target) => {
          if (!anchor.isConnected || !target) return
          anchor.removeAttribute(RESOLVE_ATTR)
          if (settings.redirect) setAnchorHref(anchor, target)
          if (settings.blockEnabled && settings.blockRules.length) {
            const rule = findBlockedRule(target, settings.blockRules)
            if (rule && markBlocked(item, rule, settings.blockHide, profile)) return
          }
          applyFavicon(state, item, target)
        })
      }
    }
    applyFavicon(state, item, href)
  }
  if (!anchor && settings.blockEnabled && settings.blockRules.length) {
    const cite = safeQuery<HTMLElement>(item, 'cite, [class*="source"], .c-showurl, .b_attribution')
    const text = cite?.textContent?.trim().split(/\s+/)[0] || ''
    if (text) {
      const hostLike = /^[a-z0-9.-]+\.[a-z]{2,}/i.test(text) ? text : ''
      const rule = hostLike ? findBlockedRule(hostLike, settings.blockRules) : null
      if (rule && markBlocked(item, rule, settings.blockHide, profile)) return
    }
  }
}

function applyFavicon(state: EnhancerState, item: HTMLElement, href: string): void {
  if (!state.settings.favicon) return
  const host = hostnameOfUrl(href)
  if (!host || engineHostMatcher(state.profile)(host)) return
  ensureFavicon(item, host, state.profile)
}

function updateCounter(state: EnhancerState, scope: { scope: SearchEngineScope; container: HTMLElement }): void {
  const existing = document.getElementById(COUNTER_ID)
  if (!state.settings.counter) {
    existing?.remove()
    return
  }
  const items = scopedItems(scope.scope)
  const blocked = items.filter((item) => item.hasAttribute(BLOCKED_ATTR)).length
  const visible = items.filter((item) => item.isConnected && !item.hasAttribute(BLOCKED_ATTR)).length
  const label = blocked && state.settings.blockHide ? `共 ${visible} 条结果 · 已屏蔽 ${blocked} 条` : `共 ${visible} 条结果`
  let badge = existing
  if (!badge) {
    badge = document.createElement('div')
    badge.id = COUNTER_ID
    badge.setAttribute('data-xtab-enhance', 'counter')
    const parent = scope.container.parentElement
    if (!parent) return
    parent.insertBefore(badge, scope.container)
  }
  if (badge.textContent !== label) badge.textContent = label
}

function findNextPage(doc: Document, profile: SearchEngineProfile, baseUrl: string): string | null {
  for (const selector of profile.nextLinks) {
    for (const node of safeQueryAll<HTMLElement>(doc, selector)) {
      const anchor = node instanceof HTMLAnchorElement ? node : safeQuery<HTMLAnchorElement>(node, 'a[href]')
      if (!anchor) continue
      const href = anchor.getAttribute('href') || ''
      if (!href || href.startsWith('#') || /^javascript:/i.test(href)) continue
      if (profile.nextText) {
        const label = `${anchor.textContent || ''} ${anchor.getAttribute('title') || ''} ${anchor.getAttribute('aria-label') || ''}`.trim()
        if (!profile.nextText.test(label)) continue
      }
      let url: URL
      try {
        url = new URL(href, baseUrl)
      } catch {
        continue
      }
      if (!['http:', 'https:'].includes(url.protocol) || url.origin !== location.origin) continue
      return url.href
    }
  }
  return null
}

function processPage(state: EnhancerState): void {
  if (state.processing) {
    scheduleProcess(state, 120)
    return
  }
  state.processing = true
  state.observer?.disconnect()
  try {
    const scope = findScope(document, state.profile)
    if (!scope) return
    removeSearchNoise(state.profile)
    markEmptyGoogleItems(state.profile)
    removeAdNodes(state, scope)
    const items = scopedItems(scope.scope)
    for (const item of items) processItem(state, item, scope)
    updateCounter(state, scope)
    if (state.settings.autoPage && state.profile.autoPage && !state.nextPageUrl && state.loadedPages === 0) {
      state.nextPageUrl = findNextPage(document, state.profile, location.href)
    }
    if (!state.revealed && items.length > 0 && document.readyState !== 'loading') revealPage(state)
  } finally {
    state.processing = false
    if (state.observer) {
      state.observer.takeRecords()
      state.observer.observe(document.documentElement || document, { childList: true, subtree: true })
    }
  }
}

function scheduleProcess(state: EnhancerState, delay = 180): void {
  clearTimeout(state.processTimer)
  state.processTimer = setTimeout(() => processPage(state), delay)
}

async function loadNextPage(state: EnhancerState): Promise<void> {
  if (state.loadingMore || !state.settings.autoPage || !state.profile.autoPage || state.loadedPages >= MAX_AUTO_PAGES) return
  const url = state.nextPageUrl
  if (!url) return
  state.loadingMore = true
  try {
    const response = await fetch(url, { credentials: 'include' })
    if (!response.ok) throw Error('加载下一页失败')
    const html = await response.text()
    const doc = new DOMParser().parseFromString(html, 'text/html')
    const parsed = findScope(doc, state.profile)
    const live = findScope(document, state.profile)
    if (!parsed || !live) throw Error('下一页缺少结果列表')
    const incoming = scopedItems(parsed.scope, doc)
    if (!incoming.length) throw Error('下一页没有结果')
    if (state.nextPageUrl !== url) return
    for (const node of incoming) live.container.appendChild(document.importNode(node, true))
    state.loadedPages++
    state.nextPageUrl = findNextPage(doc, state.profile, response.url || url)
    processPage(state)
  } catch {
    state.nextPageUrl = null
  } finally {
    state.loadingMore = false
  }
}

function bindAutoPage(state: EnhancerState): void {
  if (!state.settings.autoPage || !state.profile.autoPage) return
  state.nextPageUrl = findNextPage(document, state.profile, location.href)
  window.addEventListener(
    'scroll',
    () => {
      if (state.loadingMore || !state.nextPageUrl) return
      clearTimeout(state.scrollTimer)
      state.scrollTimer = setTimeout(() => {
        const root = document.documentElement
        // 提前约 3 屏开始加载下一页，并在分页区域进入视口前隐藏分页。
        const prefetch = Math.max(3000, Math.round(window.innerHeight * 3))
        if (root.scrollHeight - (window.scrollY + window.innerHeight) < prefetch) void loadNextPage(state)
      }, 160)
    },
    { passive: true },
  )
}

async function start(): Promise<void> {
  const profile = detectSearchEngine(location.href)
  if (!profile) return
  // 聚合搜索页的引擎列 iframe：注入全宽样式并开启无缝翻页，不读取增强设置或隐藏首屏。
  if (isAggregateFrame(window)) {
    startAggregateFrame(profile)
    return
  }
  // 首次同步隐藏原始结果区，随后读取设置并完成首轮 DOM 优化再显示。
  installBootHide(profile)
  let failSafe: ReturnType<typeof setTimeout> | undefined = setTimeout(() => {
    failSafe = undefined
    removeBootHide()
  }, BOOT_TIMEOUT_MS)
  const stopFailSafe = (): void => {
    if (failSafe === undefined) return
    clearTimeout(failSafe)
    failSafe = undefined
  }
  let payload: unknown
  try {
    payload = await sendMessage<unknown>({ action: 'settings' })
  } catch {
    stopFailSafe()
    removeBootHide()
    return
  }
  const settings = normalizeSearchEnhance(payload)
  if (!hasActiveSearchEnhance(settings)) {
    stopFailSafe()
    removeBootHide()
    return
  }
  const state: EnhancerState = {
    profile,
    settings,
    style: null,
    observer: null,
    processTimer: undefined,
    scrollTimer: undefined,
    processing: false,
    nextPageUrl: null,
    loadingMore: false,
    loadedPages: 0,
    resolveQueues: new Map(),
    pendingResolves: [],
    runningResolves: 0,
    bootTimer: failSafe,
    revealed: false,
  }
  mountStyle(state)
  bindAutoPage(state)
  processPage(state)
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => scheduleProcess(state, 0), { once: true })
  }
  const observer = new MutationObserver(() => scheduleProcess(state, state.revealed ? 180 : 0))
  observer.observe(document.documentElement || document, { childList: true, subtree: true })
  state.observer = observer
}

void start()
