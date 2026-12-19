import { detectSearchEngine, type SearchEngineProfile, type SearchEngineScope } from './engines'
import { decodeRedirectUrl, hostnameOfUrl, safeHttpUrl } from './redirect'
import { findBlockedRule } from './rules'
import { hasActiveSearchEnhance, normalizeSearchEnhance, type SearchEnhanceSettings } from './settings'

const STYLE_ID = 'xtab-search-enhance-style'
const COUNTER_ID = 'xtab-search-enhance-counter'
const FAVICON_ATTR = 'data-xtab-favicon'
const BLOCKED_ATTR = 'data-xtab-blocked'
const BLOCKED_BADGE_ATTR = 'data-xtab-blocked-badge'
const RESOLVE_ATTR = 'data-xtab-resolving'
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
  const items = safeQueryAll<HTMLElement>(doc, scope.item).filter((item) => item.isConnected || doc !== document)
  return items.filter((item) => !items.some((other) => other !== item && other.contains(item)))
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
    if (id === 'baidu') return host === 'baidu.com' || host.endsWith('.baidu.com')
    if (id === 'bing') return host === 'bing.com' || host.endsWith('.bing.com')
    if (id === 'google') return /(^|\.)google\.[a-z.]{2,}$/i.test(host)
    if (id === 'sogou') return host === 'sogou.com' || host.endsWith('.sogou.com')
    if (id === 'so360') return /(^|\.)(so|haosou)\.com$/i.test(host)
    if (id === 'duckduckgo') return host === 'duckduckgo.com' || host.endsWith('.duckduckgo.com')
    return host === 'dogedoge.com' || host.endsWith('.dogedoge.com')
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

/** 百度结果链接上的直连属性；其它引擎返回 null。 */
function directHrefFromAttributes(anchor: HTMLAnchorElement, profile: SearchEngineProfile): string | null {
  if (profile.id !== 'baidu') return null
  for (const name of ['mu', 'data-landurl']) {
    const value = safeHttpUrl(anchor.getAttribute(name))
    if (value) return value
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
    `.xtab-search-favicon{display:inline-block;width:16px;height:16px;margin:0 5px 0 0;vertical-align:-2px;border-radius:3px}`,
    `[${BLOCKED_BADGE_ATTR}]{display:inline-block;margin-left:6px;padding:1px 6px;border-radius:5px;background:rgba(229,72,77,.12);color:#e5484d;font-size:11px;line-height:16px;font-weight:500;vertical-align:2px}`,
    `#${COUNTER_ID}{margin:0 0 8px 4px;font-size:12px;line-height:20px;color:#8a8f98}`,
  ]
  if (settings.noUnderline) {
    parts.push(profile.scopes.map((scope) => `${scope.item} a, ${scope.item} a *{text-decoration:none!important}`).join('\n'))
  }
  if (settings.twoColumn) {
    for (const scope of profile.scopes) {
      parts.push(
        `@media (min-width:1100px){${scope.root}{display:grid!important;grid-template-columns:repeat(2,minmax(0,1fr))!important;column-gap:24px!important;align-items:start!important;width:auto!important;max-width:none!important}${scope.item}{width:auto!important;max-width:none!important;min-width:0!important;margin-left:0!important;margin-right:0!important;float:none!important;clear:none!important;box-sizing:border-box!important}${scope.root}::before,${scope.root}::after{display:none!important}}`,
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

function ensureFavicon(item: HTMLElement, host: string, profile: SearchEngineProfile): void {
  // 加载失败后记录主机，避免 MutationObserver 触发重复插入死循环。
  if (item.getAttribute('data-xtab-favicon-failed') === host) return
  if (item.getAttribute('data-xtab-favicon-host') === host && item.querySelector(`img[${FAVICON_ATTR}]`)) return
  const heading = safeQuery<HTMLElement>(item, 'h3, h2')
  const anchor = findTitleLink(item, profile)
  const hostNode = heading || anchor
  if (!hostNode) return
  let image = safeQuery<HTMLImageElement>(item, `img[${FAVICON_ATTR}]`)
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
        item.setAttribute('data-xtab-favicon-failed', host)
      },
      { once: true },
    )
    hostNode.insertBefore(image, hostNode.firstChild)
  }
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
  let resolved = false
  if (anchor && href) {
    if (settings.redirect) {
      const direct = directHrefFromAttributes(anchor, profile)
      if (direct && direct !== href) {
        setAnchorHref(anchor, direct)
        href = direct
        resolved = true
      } else {
        const decoded = decodeRedirectUrl(href)
        if (decoded && decoded !== href) {
          setAnchorHref(anchor, decoded)
          href = decoded
          resolved = true
        }
      }
    }
    if (settings.blockEnabled && settings.blockRules.length) {
      const rule = findBlockedRule(href, settings.blockRules)
      if (rule) {
        if (markBlocked(item, rule, settings.blockHide, profile)) return
      }
    }
    if (settings.redirect && !resolved && needsRemoteResolve(href, profile)) {
      if (anchor.getAttribute(RESOLVE_ATTR) !== href) {
        anchor.setAttribute(RESOLVE_ATTR, href)
        const sourceHref = href
        queueResolve(state, sourceHref, (target) => {
          if (!anchor.isConnected || !target) return
          anchor.removeAttribute(RESOLVE_ATTR)
          setAnchorHref(anchor, target)
          if (!settings.blockEnabled || !settings.blockRules.length) {
            applyFavicon(state, item, target)
            return
          }
          const rule = findBlockedRule(target, settings.blockRules)
          if (rule && markBlocked(item, rule, settings.blockHide, profile)) return
          applyFavicon(state, item, target)
        })
      }
    }
    if (item === scope.container) return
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
    removeAdNodes(state, scope)
    for (const item of scopedItems(scope.scope)) processItem(state, item, scope)
    updateCounter(state, scope)
    if (state.settings.autoPage && state.profile.autoPage && !state.nextPageUrl && state.loadedPages === 0) {
      state.nextPageUrl = findNextPage(document, state.profile, location.href)
    }
  } finally {
    state.processing = false
    if (state.observer) {
      state.observer.takeRecords()
      state.observer.observe(document.documentElement, { childList: true, subtree: true })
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
        if (root.scrollHeight - (window.scrollY + window.innerHeight) < 800) void loadNextPage(state)
      }, 200)
    },
    { passive: true },
  )
}

async function start(): Promise<void> {
  const profile = detectSearchEngine(location.href)
  if (!profile) return
  let payload: unknown
  try {
    payload = await sendMessage<unknown>({ action: 'settings' })
  } catch {
    return
  }
  const settings = normalizeSearchEnhance(payload)
  if (!hasActiveSearchEnhance(settings)) return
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
  }
  mountStyle(state)
  bindAutoPage(state)
  processPage(state)
  const observer = new MutationObserver(() => scheduleProcess(state))
  observer.observe(document.documentElement, { childList: true, subtree: true })
  state.observer = observer
}

void start()
