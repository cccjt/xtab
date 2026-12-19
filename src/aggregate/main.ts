import './aggregate.css'
import { AGGREGATE_FRAME_NAME, parseAggregateSearchParams, type AggregateSearchEngine } from '../../native/aggregate-search.js'

/** 只移除会阻止搜索引擎在聚合页 iframe 中显示的响应头，其它安全策略保持不变。 */
const FRAME_HEADERS = [
  { header: 'x-frame-options', operation: 'remove' as const },
  { header: 'content-security-policy', operation: 'remove' as const },
  { header: 'content-security-policy-report-only', operation: 'remove' as const },
]

const ICON_COLORS = ['#2b7fff', '#0a7c7c', '#4285f4', '#d97706', '#e11d48', '#7c3aed', '#0891b2', '#4d7c0f']
const KNOWN_COLORS: Record<string, string> = { baidu: '#2932e1', bing: '#0a7c7c', google: '#4285f4', '360': '#2b7fff' }

/** 按引擎名称首字生成彩色方块图标，避免聚合页依赖外部图片资源。 */
function engineIcon(engine: AggregateSearchEngine) {
  const text = (engine.title || engine.key || '?').trim() || '?'
  const letter = Array.from(text)[0] || '?'
  const seed = Array.from(text).reduce((sum, char) => sum + (char.codePointAt(0) || 0), 0)
  const color = KNOWN_COLORS[engine.key] || ICON_COLORS[seed % ICON_COLORS.length]
  const escaped = letter.replace(/[&<>"']/g, (char) => `&#${char.codePointAt(0)};`)
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">` +
    `<rect width="32" height="32" rx="8" fill="${color}"/>` +
    `<text x="16" y="23" font-family="Arial, Microsoft YaHei, sans-serif" font-size="17" font-weight="700" fill="#fff" text-anchor="middle">${escaped}</text>` +
    `</svg>`
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
}

const REFRESH_ICON =
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0 -2.5 5.7"></path><path d="M20 4v7h-7"></path></svg>'
const OPEN_ICON =
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 6h6v6"></path><path d="M18 6l-9 9"></path><path d="M18 14v4a1 1 0 0 1 -1 1h-10a1 1 0 0 1 -1 -1v-10a1 1 0 0 1 1 -1h4"></path></svg>'

interface FrameRule {
  /** 页面卸载或关闭时移除当前标签页的临时规则。 */
  remove: () => void
}

/**
 * 仅为当前标签页的 sub_frame 请求安装临时会话规则，移除 X-Frame-Options 与 CSP，
 * 让搜索引擎结果可以嵌入聚合页；其它标签页与普通浏览不受影响。
 */
async function installFrameRule(): Promise<FrameRule | null> {
  const api = (globalThis as { chrome?: typeof chrome }).chrome as
    | (typeof chrome & { declarativeNetRequest?: typeof chrome.declarativeNetRequest })
    | undefined
  const dnr = api?.declarativeNetRequest
  if (!dnr?.updateSessionRules || !api?.tabs?.getCurrent) return null
  try {
    const tab = await api.tabs.getCurrent()
    const tabId = tab?.id
    if (!Number.isInteger(tabId) || tabId === undefined || tabId < 0) return null
    const ruleId = 800000 + tabId
    await dnr.updateSessionRules({
      removeRuleIds: [ruleId],
      addRules: [
        {
          id: ruleId,
          priority: 1,
          action: { type: 'modifyHeaders', responseHeaders: FRAME_HEADERS },
          condition: { tabIds: [tabId], resourceTypes: ['sub_frame'] },
        },
      ],
    })
    let removed = false
    const remove = () => {
      if (removed) return
      removed = true
      void dnr.updateSessionRules({ removeRuleIds: [ruleId] }).catch(() => undefined)
    }
    // 进入 bfcache 时页面可能恢复并继续使用 iframe，保留规则；真正离开标签页时再清理。
    window.addEventListener(
      'pagehide',
      (event) => {
        if (!event.persisted) remove()
      },
      { once: true },
    )
    return { remove }
  } catch (error) {
    console.warn('[xTab] 聚合搜索无法移除站点嵌入限制:', error)
    return null
  }
}

/** 创建带类名与可选文本的元素，所有动态文本都走 textContent。 */
function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text) node.textContent = text
  return node
}

/** 参数无效时展示可读原因，而不是空白页。 */
function renderError(message: string) {
  const root = document.getElementById('aggregate-root')
  if (!root) return
  root.textContent = ''
  const box = element('main', 'aggregate-error')
  const title = element('strong', '', '无法打开聚合搜索')
  const detail = element('p', '', message)
  box.append(title, detail)
  root.append(box)
}

/** 创建一个引擎列：顶部标题栏提供刷新与新标签页打开，下面占满剩余高度的 iframe。 */
function createColumn(engine: AggregateSearchEngine) {
  const section = element('section', 'aggregate-column')
  section.dataset.engine = engine.key
  const header = element('header', 'aggregate-header')
  const icon = element('img', 'aggregate-icon')
  icon.src = engineIcon(engine)
  icon.alt = ''
  const title = element('span', 'aggregate-title', engine.title)
  title.title = engine.title + ' · ' + engine.url
  const actions = element('div', 'aggregate-actions')
  const reload = element('button', 'aggregate-action')
  reload.type = 'button'
  reload.title = '重新加载'
  reload.setAttribute('aria-label', '重新加载' + engine.title)
  reload.innerHTML = REFRESH_ICON
  const open = element('a', 'aggregate-action')
  open.href = engine.url
  open.target = '_blank'
  open.rel = 'noopener noreferrer'
  open.title = '在新标签页打开'
  open.setAttribute('aria-label', '在新标签页打开' + engine.title)
  open.innerHTML = OPEN_ICON
  actions.append(reload, open)
  header.append(icon, title, actions)

  const body = element('div', 'aggregate-body')
  const loading = element('div', 'aggregate-loading', '正在加载 ' + engine.title + '…')
  const frame = element('iframe', 'aggregate-frame')
  // 内容脚本通过 window.name 识别聚合列 iframe 并注入去掉左右边距的全宽样式。
  frame.setAttribute('name', AGGREGATE_FRAME_NAME)
  frame.title = engine.title + '搜索结果'
  frame.src = engine.url
  frame.referrerPolicy = 'no-referrer-when-downgrade'
  frame.allow = 'clipboard-read; clipboard-write; fullscreen'
  // 允许站点脚本、同源存储与弹窗；不开放 top 导航，避免站点脚本把整个聚合页跳走。
  frame.setAttribute(
    'sandbox',
    'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads',
  )
  let settled = false
  const settle = () => {
    if (settled) return
    settled = true
    body.classList.add('is-loaded')
  }
  frame.addEventListener('load', settle)
  frame.addEventListener('error', settle)
  const fallback = window.setTimeout(settle, 15000)
  reload.addEventListener('click', () => {
    settled = false
    body.classList.remove('is-loaded')
    frame.src = engine.url
    window.setTimeout(settle, 15000)
  })
  window.addEventListener(
    'pagehide',
    () => {
      window.clearTimeout(fallback)
    },
    { once: true },
  )
  body.append(loading, frame)
  section.append(header, body)
  return section
}

async function main() {
  const root = document.getElementById('aggregate-root')
  if (!root) return
  let payload
  try {
    payload = parseAggregateSearchParams(window.location.search)
  } catch (error) {
    renderError(String((error as Error)?.message || error))
    return
  }
  document.title = payload.query + ' - 聚合搜索'
  const rule = await installFrameRule()
  const page = element('main', 'aggregate-page')
  page.style.setProperty('--aggregate-columns', String(payload.engines.length))
  if (!rule) {
    page.append(
      element(
        'div',
        'aggregate-banner',
        '当前环境无法解除站点嵌入限制，若某列无法显示，请点击列标题右侧按钮在新标签页打开。',
      ),
    )
  }
  const columns = element('div', 'aggregate-columns')
  for (const engine of payload.engines) columns.append(createColumn(engine))
  page.append(columns)
  root.textContent = ''
  root.append(page)
}

void main()
