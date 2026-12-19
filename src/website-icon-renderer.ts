export interface RenderedWebsiteIcons {
  name: string
  url: string
  icons: { href: string; sizes?: string }[]
  manifests: string[]
}
export type WebsiteIconRequest = { type: 'websiteIconRender'; params: Record<string, unknown> }

/** 在目标页的隔离世界只读取资源声明；函数自包含，序列化注入不依赖扩展闭包。 */
export function collectRenderedWebsiteIcons(): RenderedWebsiteIcons {
  const icons: RenderedWebsiteIcons['icons'] = [],
    manifests: string[] = []
  const base = document.baseURI
  // 限定协议和数量，不将网页正文、表单或登录信息传回扩展。
  const add = (value: string | null, sizes = '', manifest = false) => {
    if (!value || value.length > 8192) return
    try {
      const url = new URL(value, base)
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return
      if (manifest) {
        if (manifests.length < 3 && !manifests.includes(url.href)) manifests.push(url.href)
      } else if (icons.length < 128 && !icons.some((icon) => icon.href === url.href)) icons.push({ href: url.href, sizes })
    } catch {
      /* 忽略无效资源声明。 */
    }
  }
  for (const link of document.querySelectorAll('link[rel]')) {
    const rel = (link.getAttribute('rel') || '').split(/\s+/)
    if (rel.some((value) => /^(?:icon|apple-touch-icon(?:-precomposed)?|mask-icon)$/i.test(value)))
      add(link.getAttribute('href'), link.getAttribute('sizes') || '')
    if (rel.some((value) => /^manifest$/i.test(value))) add(link.getAttribute('href'), '', true)
  }
  // 只收集明确 Logo，包含 JS 设置的 currentSrc、懒加载资源和 CSS 背景，不收文章配图。
  const logoPattern = /(?:^|[\s/_-])(?:logo|brand)(?:[\s/_.@-]|$)|标志|标识/i
  for (const image of [...document.images].slice(0, 1000)) {
    if (!logoPattern.test([image.alt, image.id, image.className, image.src, image.getAttribute('itemprop')].join(' '))) continue
    add(image.currentSrc || image.src)
    add(image.getAttribute('data-src'))
    for (const part of (image.getAttribute('srcset') || image.getAttribute('data-srcset') || '').split(',').slice(0, 8))
      add(part.trim().split(/\s+/)[0])
  }
  for (const node of [...document.querySelectorAll('[class*="logo" i],[id*="logo" i],[class*="brand" i],[id*="brand" i]')].slice(0, 32)) {
    const background = getComputedStyle(node).backgroundImage
    for (const match of background.matchAll(/url\(["']?([^"')]+)["']?\)/g)) add(match[1])
  }
  for (const meta of document.querySelectorAll('meta')) {
    if (
      /^(?:msapplication-(?:TileImage|square\d+x\d+logo|wide\d+x\d+logo)|logo)$/i.test(
        meta.getAttribute('name') || meta.getAttribute('itemprop') || '',
      )
    )
      add(meta.getAttribute('content'))
  }
  // 结构化数据仅 JSON 解析，防止异常深度拖住页面采集。
  let nodes = 0
  const structured = (value: unknown, depth = 0) => {
    if (!value || typeof value !== 'object' || depth > 8 || nodes++ > 256) return
    const record = value as Record<string, unknown>
    if (record.logo)
      for (const logo of [record.logo].flat()) {
        if (typeof logo === 'string') add(logo)
        else if (logo && typeof logo === 'object') {
          const item = logo as Record<string, unknown>
          const href = item.contentUrl || item.url
          if (typeof href === 'string') add(href)
        }
      }
    for (const child of Object.values(record)) structured(child, depth + 1)
  }
  for (const script of [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0, 8)) {
    try {
      if ((script.textContent?.length || 0) <= 100000) structured(JSON.parse(script.textContent || ''))
    } catch {
      /* 单个声明无效不影响其他图标。 */
    }
  }
  return { name: document.title.trim().slice(0, 40), url: location.href, icons, manifests }
}

/** 后台持有临时标签页，所有退出路径均回收；请求按发起页及文档隔离。 */
export function createWebsiteIconRenderer(api: typeof chrome) {
  const active = new Map<string, { owner: string; controller: AbortController }>()
  return async function render(
    params: Record<string, unknown>,
    sender: chrome.runtime.MessageSender,
  ): Promise<RenderedWebsiteIcons | undefined> {
    const caller = new URL(sender.url || 'about:blank')
    caller.search = ''
    caller.hash = ''
    if (
      sender.id !== api.runtime.id ||
      sender.frameId !== 0 ||
      sender.tab?.id == null ||
      sender.origin === 'null' ||
      caller.href !== api.runtime.getURL('newtab.html')
    )
      throw Error('不允许的图标抓取来源')
    const owner = `${sender.tab.id}:${sender.documentId || sender.url}`
    const originTabId = sender.tab.id
    if (typeof params.requestKey !== 'string' || !params.requestKey || params.requestKey.length > 100) throw Error('抓取标识无效')
    const key = owner + ':' + params.requestKey
    if (params.action === 'abort') {
      active.get(key)?.controller.abort(Error('已取消获取'))
      return
    }
    const url = new URL(String(params.url))
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw Error('只支持 HTTP/HTTPS 网站')
    if (!api.scripting?.executeScript) throw Error('请重新加载扩展以启用动态抓取')
    if (active.has(key) || [...active.values()].some((task) => task.owner === owner) || active.size >= 3)
      throw Error('已有网站正在抓取，请稍后重试')
    const controller = new AbortController(),
      signal = controller.signal
    active.set(key, { owner, controller })
    let tabId: number | undefined, delay: ReturnType<typeof setTimeout> | undefined
    const timeout = setTimeout(() => controller.abort(Error('动态抓取超时')), 12000)
    // 只回收本任务创建的标签页，创建晚于取消时也执行清理。
    const close = async () => {
      if (tabId == null) return
      const id = tabId
      tabId = undefined
      await api.tabs.remove(id).catch(() => undefined)
    }
    const removed = (id: number) => {
      if (id === tabId || id === sender.tab!.id) controller.abort(Error('已取消获取'))
    }
    // 部分 Chrome 版本会忽略 active:false 把临时页切到前台，立即切回原标签，抓取页继续在后台执行。
    const restoreOrigin = async () => {
      if (originTabId == null) return
      await api.tabs.update(originTabId, { active: true }).catch(() => undefined)
    }
    const updated = (id: number, change: chrome.tabs.OnUpdatedInfo) => {
      if (id === sender.tab!.id && (change.status === 'loading' || change.url)) controller.abort(Error('已取消获取'))
    }
    api.tabs.onRemoved.addListener(removed)
    api.tabs.onUpdated.addListener(updated)
    const aborted = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
    const wait = (ms: number) =>
      new Promise<void>((resolve) => {
        delay = setTimeout(resolve, ms)
      })
    const operation = async () => {
      const tab = await api.tabs.create({ url: url.href, active: false })
      tabId = tab.id
      if (signal.aborted) {
        await close()
        throw signal.reason
      }
      if (tabId == null) throw Error('无法创建临时标签页')
      // 仅在临时页确实被激活时切回，避免抢走用户主动切换到的其他标签。
      if (tab.active) await restoreOrigin()
      const start = Date.now()
      // 即使站点持续加载，也在八秒后尝试读取已渲染 DOM；完成加载后留两秒给异步组件。
      let current = await api.tabs.get(tabId)
      if (signal.aborted) throw signal.reason
      while (current.status !== 'complete' && Date.now() - start < 8000) {
        await wait(250)
        if (signal.aborted) throw signal.reason
        current = await api.tabs.get(tabId)
        if (signal.aborted) throw signal.reason
      }
      await wait(2000)
      if (signal.aborted) throw signal.reason
      current = await api.tabs.get(tabId)
      if (signal.aborted) throw signal.reason
      // 页面脚本可能在加载后再次抢焦点，注入前再确认一次并切回原标签。
      if (current.active) await restoreOrigin()
      const results = await api.scripting.executeScript({ target: { tabId }, func: collectRenderedWebsiteIcons, world: 'ISOLATED' })
      const result = results[0]?.result as RenderedWebsiteIcons | undefined
      if (!result) throw Error('无法读取目标网页图标')
      // 浏览器发现的默认 favicon 也参与后续质量判断，避免无 link 声明的站点遗漏。
      if (current.favIconUrl && /^https?:\/\//i.test(current.favIconUrl) && !result.icons.some((icon) => icon.href === current.favIconUrl))
        result.icons.push({ href: current.favIconUrl })
      return result
    }
    try {
      return await Promise.race([operation(), aborted])
    } finally {
      clearTimeout(timeout)
      clearTimeout(delay)
      api.tabs.onRemoved.removeListener(removed)
      api.tabs.onUpdated.removeListener(updated)
      await close()
      active.delete(key)
    }
  }
}
