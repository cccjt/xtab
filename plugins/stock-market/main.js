// ==UserScript==
// @name 股票大盘
// @description 展示上证指数、深证成指、创业板指的点位与涨跌幅，支持手动刷新并标注行情时间。
// @version 1.0.0
// @author 云创未来
// @category 资讯
// @size 3x3
// ==/UserScript==
/* global GM_addStyle, GM_poll, GM_fetch, GM_onDispose, root */

const INDICES = [
  { code: 'sh000001', name: '上证指数', symbol: '000001.SH' },
  { code: 'sz399001', name: '深证成指', symbol: '399001.SZ' },
  { code: 'sz399006', name: '创业板指', symbol: '399006.SZ' },
]
const QUOTE_URL = 'https://qt.gtimg.cn/q=sh000001,sz399001,sz399006'
let alive = true,
  busy = false,
  latest = null

GM_addStyle(`
  #root{container-type:size;box-sizing:border-box;width:100%;height:100%;overflow:hidden}
  *{box-sizing:border-box}
  .market{height:100%;display:flex;flex-direction:column;overflow:auto;padding:clamp(10px,5cqw,22px);
    background:#121b21;color:#edf2f2;font:clamp(11px,min(4cqw,5cqh),15px)/1.4 'Microsoft YaHei',sans-serif}
  .heading{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:clamp(5px,3cqh,14px)}
  .title{font-size:1.05em;font-weight:600;letter-spacing:.08em}.tag{font-size:.7em;color:#91a6ae;letter-spacing:.12em;margin-top:2px}
  button{font:inherit;color:#b8c8cd;background:#24343d;border:1px solid #354951;border-radius:7px;padding:4px 8px;cursor:pointer}
  button:hover{background:#314752}button:disabled{opacity:.55;cursor:wait}button:focus-visible{outline:2px solid #9ec9d8;outline-offset:2px}
  .quotes{display:flex;flex-direction:column;flex:1;min-height:0}.quote{display:grid;grid-template-columns:minmax(0,1fr) auto;
    align-items:center;gap:8px;flex:1;min-height:43px;padding:6px 0;border-top:1px solid #2c3b42}
  .name{font-weight:500;white-space:nowrap}.symbol{font-size:.68em;color:#8198a2;margin-top:2px;letter-spacing:.04em}
  .numbers{text-align:right;white-space:nowrap}.price{font:600 clamp(16px,min(7cqw,8cqh),26px)/1.15 Consolas,monospace;letter-spacing:-.04em}
  .change{font:400 .8em/1.5 Consolas,monospace;margin-top:3px}.up{color:#ff7d83}.down{color:#64d7aa}.flat{color:#b3c0c4}
  .status{font-size:.68em;color:#a5b7be;margin-top:8px;overflow-wrap:anywhere}.source{font-size:.63em;color:#738d99;margin-top:3px}
  .error{color:#ffc28d}
  @container (max-height:200px){.market{padding:8px 12px}.tag,.symbol{display:none}.heading{margin-bottom:4px}.quote{min-height:32px;padding:3px 0}.price{font-size:17px}.change{margin-top:0}.status{margin-top:4px}}
`)

// 外部数据始终通过 textContent 写入，不执行行情响应中的 JavaScript。
function element(tag, className, text) {
  const node = document.createElement(tag)
  node.className = className
  if (text !== undefined) node.textContent = text
  return node
}
const panel = element('section', 'market')
panel.setAttribute('aria-label', 'A股大盘行情')
const heading = element('header', 'heading')
const title = element('div', '')
title.append(element('div', 'title', '股票大盘'), element('div', 'tag', 'A-SHARES / MARKET'))
const refresh = element('button', '', '刷新')
refresh.setAttribute('type', 'button')
refresh.setAttribute('aria-label', '刷新大盘行情')
heading.append(title, refresh)
const list = element('div', 'quotes')
const status = element('div', 'status', '正在读取行情…')
status.setAttribute('role', 'status')
const source = element('div', 'source', '腾讯行情 · 数据可能延迟')
panel.append(heading, list, status, source)
root.replaceChildren(panel)

// 固定列与顺序，不把无效值、空字符串或缺少的指数当作零报价。
function parseQuotes(text) {
  return INDICES.map((index) => {
    const match = text.match(new RegExp('(?:^|[;\\s])v_' + index.code + '="([^"\\r\\n]*)"'))
    if (!match) throw Error('缺少' + index.name + '行情')
    const fields = match[1].split('~')
    const values = [3, 31, 32].map((field) => {
      if (!fields[field] || !/^-?\d+(?:\.\d+)?$/.test(fields[field])) throw Error('行情数值无效')
      const value = Number(fields[field])
      if (!Number.isFinite(value)) throw Error('行情数值无效')
      return value
    })
    if (values[0] <= 0 || fields[2] !== index.code.slice(2)) throw Error('指数点位无效')
    if (!/^\d{14}$/.test(fields[30] || '')) throw Error('行情时间缺失')
    return { ...index, price: values[0], change: values[1], percent: values[2], time: fields[30] }
  })
}

// 正数显式加号，零值保留中性色，涨跌不只靠颜色表达。
function signed(value) {
  return (value > 0 ? '+' : '') + value.toFixed(2)
}

// 每次刷新只替换行情行，保留按钮、布局与事件监听。
function render(rows) {
  list.replaceChildren(
    ...INDICES.map((index, i) => {
      const data = rows && rows[i]
      const row = element('div', 'quote')
      const label = element('div', '')
      label.append(element('div', 'name', index.name), element('div', 'symbol', index.symbol))
      const numbers = element('div', 'numbers ' + (!data || data.change === 0 ? 'flat' : data.change > 0 ? 'up' : 'down'))
      numbers.append(
        element('div', 'price', data ? data.price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'),
      )
      numbers.append(element('div', 'change', data ? signed(data.change) + '  /  ' + signed(data.percent) + '%' : '等待行情'))
      row.append(label, numbers)
      return row
    }),
  )
}

// 显示数据源的北京时间，不能用请求时间冒充行情时间。
function quoteTime(raw) {
  return raw.slice(4, 6) + '-' + raw.slice(6, 8) + ' ' + raw.slice(8, 10) + ':' + raw.slice(10, 12)
}

// 网络失败保留已有行情，错误不输出原始响应或宿主细节。
function showError() {
  if (!alive) return
  status.className = 'status error'
  status.textContent = latest ? '更新失败 · 保留上次行情 ' + quoteTime(latest[0].time) : '行情暂不可用，请稍后刷新'
}
render(null)
const task = GM_poll({
  key: 'a-share-three-indices:v1',
  interval: 5 * 60 * 1000,
  retryInterval: 5 * 60 * 1000,
  // 通过宿主网络 API 取数；GBK 解码兼容腾讯行情，不使用 eval。
  async load({ signal }) {
    const response = await GM_fetch(QUOTE_URL, { signal, timeout: 15000, credentials: 'omit', cache: 'no-store' })
    if (!response.ok) throw Error('行情请求失败')
    return parseQuotes(new TextDecoder('gb18030').decode(await response.arrayBuffer()))
  },
  // 优先显示缓存并明确标注过期状态；正常轮询由宿主统一调度。
  onData(rows, info) {
    if (!alive) return
    latest = rows
    render(rows)
    status.className = 'status'
    const oldest = rows.map((row) => row.time).sort()[0]
    status.textContent = (info.stale ? '缓存待更新 · ' : '') + '行情 ' + quoteTime(oldest) + ' 北京时间'
  },
  onError: showError,
})

// 连续点击只发送一次刷新请求，失败时保留已有展示。
refresh.onclick = async () => {
  if (busy || !alive) return
  busy = true
  refresh.disabled = true
  refresh.textContent = '更新中'
  try {
    await task.refresh({ force: true })
  } catch {
    showError()
  } finally {
    busy = false
    if (alive) {
      refresh.disabled = false
      refresh.textContent = '刷新'
    }
  }
}
// 删除或停用组件时释放轮询，不在尺寸变化时重新请求。
GM_onDispose(() => {
  alive = false
  task.stop()
  refresh.onclick = null
})
