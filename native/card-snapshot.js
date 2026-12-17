// 快照只作为 img 图片读取，不执行组件 HTML；缓存是可丢弃的本机显示数据。
import { builtinWidgetKind } from './builtin-widget-kind.js'
export const SNAPSHOT_PREFIX = 'xtab:card-snapshot:v1:'
const MAX_ITEM = 256 * 1024, MAX_TOTAL = 2 * 1024 * 1024, TTL = 7 * 86400000
// 样式与采集规则变化时整体淘汰旧图，避免继续展示旧版错误快照。
const FORMAT = 3
const rasterUrl = value => typeof value === 'string' && /^data:image\/(?:png|jpeg|webp|gif);base64,[a-zA-Z0-9+/=]+$/.test(value)
const tags = new Set('div span p b strong em i small br ul ol li section article header footer main h1 h2 h3 h4 a button img svg g path circle ellipse rect line polyline polygon text tspan'.split(' '))
const svgTags = new Set('svg g path circle ellipse rect line polyline polygon text tspan'.split(' '))
const styles = new Set(('display position box-sizing width height min-width min-height max-width max-height padding padding-top padding-right padding-bottom padding-left margin margin-top margin-right margin-bottom margin-left border border-width border-style border-color border-radius background-color color opacity font-family font-size font-weight font-style line-height letter-spacing text-align text-decoration white-space word-break overflow overflow-x overflow-y text-overflow flex flex-direction flex-wrap flex-grow flex-shrink flex-basis align-items align-self align-content justify-content gap row-gap column-gap grid-template-columns grid-template-rows grid-column grid-row vertical-align top right bottom left transform transform-origin object-fit object-position box-shadow fill stroke stroke-width').split(' '))
const attrs = new Set('viewBox d cx cy r rx ry x y x1 x2 y1 y2 width height points fill stroke stroke-width stroke-linecap stroke-linejoin fill-rule clip-rule preserveAspectRatio'.split(' '))
// 四边不一致时 border 简写为空；单边边框仍沿用下方无 URL 的样式校验。
for (const side of ['top','right','bottom','left']) styles.add('border-' + side)
// 保留语义文本及无 URL 的渐变；这些仍受下方标签/值校验约束。
for (const tag of ['time','label','figure','figcaption','dl','dt','dd','abbr','mark','hr']) tags.add(tag)
for (const key of ['background-image','background-size','background-position','background-repeat','text-shadow','list-style-type','list-style-position','word-spacing','font-variant','font-variant-numeric','isolation','z-index']) styles.add(key)
const escape = text => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c])
/** 重新构建有限 SVG 图片：没有事件、链接、外部资源、foreignObject 输入或任意 HTML 注入。 */
export function snapshotImage(value) {
  try {
    if (!value || ![value.width, value.height].every(n => Number.isFinite(n) && n > 0 && n <= 4096)) return ''
    let nodes = 0, size = 0
    // 日历等重复节点共用经过校验的 CSS；保持图片限额，不为密集内容放宽缓存上限。
    const rules = new Map()
    if (value.styles !== undefined && (!Array.isArray(value.styles) || value.styles.length > 500)) return ''
    const visit = (node, depth = 0) => {
      if (++nodes > 500 || depth > 24) throw Error('snapshot too complex')
      if (typeof node === 'string') { size += node.length; if (size > MAX_ITEM) throw Error('snapshot too large'); return escape(node) }
      if (!node || !tags.has(node.tag)) return ''
      let tag = node.tag
      let attributes = svgTags.has(tag) && tag === 'svg' ? ' xmlns="http://www.w3.org/2000/svg"' : ''
      for (const [key, val] of Object.entries(node.attrs || {})) {
        if (typeof val !== 'string' || val.length > 32000 || /url\s*\(|[<>\\]/i.test(val)) continue
        if (svgTags.has(tag) && attrs.has(key)) attributes += ` ${key}="${escape(val)}"`
        if (tag === 'img' && key === 'src' && rasterUrl(val)) attributes += ` src="${val}"`
      }
      // 非内嵌图片只保留布局，不能出现破图图标或额外网络请求。
      if (tag === 'img' && !attributes.includes(' src=')) tag = 'span'
      const css = []
      const sourceStyle = Number.isInteger(node.style) ? value.styles?.[node.style] : node.style
      for (const [key, val] of Object.entries(sourceStyle || {})) {
        // 静态图没有滚动交互；原网页隐藏滚动条的伪元素样式不会随 DOM 被带入。
        if (/^overflow(?:-[xy])?$/.test(key) && typeof val === 'string' && /auto|scroll/.test(val)) { css.push(`${key}:hidden`); continue }
        if (key === 'background-image' && typeof val === 'string' && val.length <= 32000) {
          const match = /^url\(["']?(data:image\/[^"'()]+)["']?\)$/.exec(val)
          if (match && rasterUrl(match[1])) { css.push(`${key}:url("${match[1]}")`); continue }
        }
        if (!styles.has(key) || typeof val !== 'string' || val.length > 1000 || /url|image-set|expression|var\s*\(|[\\@;{}<>]/i.test(val) || key === 'position' && !['static', 'relative', 'absolute'].includes(val)) continue
        css.push(`${key}:${val}`)
      }
      const rule = css.join(';')
      if (!rules.has(rule)) { size += rule.length; rules.set(rule, `s${rules.size}`) }
      attributes += ` class="${rules.get(rule)}"`
      size += attributes.length
      if (size > MAX_ITEM) throw Error('snapshot too large')
      const children = Array.isArray(node.children) ? node.children.map(child => visit(child, depth + 1)).join('') : ''
      return `<${tag}${attributes}>${children}</${tag}>`
    }
    const body = visit(value.tree)
    if (!body) return ''
    const css = [...rules].map(([rule,name]) => `.${name}{${rule}}`).join('')
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${value.width}" height="${value.height}" viewBox="0 0 ${value.width} ${value.height}"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml" style="width:100%;height:100%;overflow:hidden"><style>${escape(css)}</style>${body}</div></foreignObject></svg>`
    const image = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
    return image.length <= MAX_ITEM ? image : ''
  } catch { return '' }
}
const hashes = new Map()
/** 两路确定性指纹仅用于判断缓存是否陈旧，不作为权限或密码校验。 */
function fingerprint(text) {
  if (hashes.has(text)) return hashes.get(text)
  let a = 2166136261, b = 5381
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = Math.imul(b, 33) ^ c }
  const result = `${text.length}:${a >>> 0}:${b >>> 0}`
  hashes.set(text, result)
  // 大源码的指纹索引也受字符总量限制，不能仅限制条数而长期保留多份巨型配置。
  let chars = [...hashes.keys()].reduce((sum,key) => sum + key.length,0)
  while (hashes.size > 16 || chars > MAX_TOTAL) { const oldest = hashes.keys().next().value; chars -= oldest.length; hashes.delete(oldest) }
  return result
}
/** 只持久化指纹；源码、设置和身份凭据不复制到快照索引。 */
export function snapshotSignature(item) {
  const config = item?.config || {}
  return fingerprint(JSON.stringify([item?.size, config]))
}
const keyOf = (owner, id) => SNAPSHOT_PREFIX + encodeURIComponent(owner) + ':' + encodeURIComponent(id)
/** 租约与实例记录一起回收，不另存永远增长的墓碑或全局代数；无关卡片保持有效。 */
export function snapshotLease(owner, id, signature, packageKey) {
  try {
    const key = keyOf(owner,id), current = JSON.parse(localStorage.getItem(key))
    if (current?.signature === signature && current?.packageKey === packageKey && typeof current.token === 'string' && fresh(current,Date.now())) return current.token
    const token = `${Date.now()}:${Math.random()}`
    localStorage.setItem(key,JSON.stringify({format:FORMAT,owner,id,signature,packageKey,token,pending:true,at:Date.now()}))
    sweepCardSnapshots()
    return token
  } catch { return '' }
}
/** 每次修改重新读取磁盘，不把跨标签页已删除的条目从内存清单写回。 */
function records() {
  const result = []
  try {
    const keys = []
    for (let i = 0; i < localStorage.length; i++) { const key = localStorage.key(i); if (key?.startsWith(SNAPSHOT_PREFIX)) keys.push(key) }
    for (const key of keys) {
      try { const raw = localStorage.getItem(key); const item = JSON.parse(raw); result.push({ key, item, size: raw.length }) }
      catch { localStorage.removeItem(key) }
    }
  } catch {}
  return result
}
function fresh(item, now) { return item && item.format === FORMAT && typeof item.token === 'string' && Number.isFinite(item.at) && item.at <= now && now - item.at < TTL }
function valid(item, now) { return fresh(item,now) && typeof item.image === 'string' && item.image.startsWith('data:image/svg+xml;charset=utf-8,') && item.image.length <= MAX_ITEM && [item.width,item.height].every(n => Number.isFinite(n) && n > 0 && n <= 4096) }
/** 启动/定时/写入兜底：过期、损坏、超额均淘汰；只处理快照命名空间。 */
export function sweepCardSnapshots(now = Date.now()) {
  try {
    let total = 0, count = 0
    for (const { key, item, size } of records().sort((a,b) => (b.item?.at || 0) - (a.item?.at || 0))) {
      if (!(valid(item, now) || item?.pending === true && fresh(item,now)) || count >= 24 || total + size > MAX_TOTAL) localStorage.removeItem(key)
      else { total += size; count++ }
    }
  } catch {}
}
/** 首屏同步读取，不等 IDB、网络或沙箱。 */
export function readCardSnapshot(owner, id, signature, theme) {
  try {
    const key = keyOf(owner,id), item = JSON.parse(localStorage.getItem(key))
    if (!valid(item, Date.now()) || item.signature !== signature || item.theme !== theme) { localStorage.removeItem(key); return null }
    return item
  } catch { return null }
}
/** 捕获完成后限额写入；调用方限频，存储拒绝永远不影响真实卡片。 */
export function saveCardSnapshot(owner, id, signature, theme, packageKey, value, token) {
  if (!token) return false
  const image = snapshotImage(value)
  if (!image) return false
  try {
    const key = keyOf(owner,id), current = JSON.parse(localStorage.getItem(key))
    if (current?.token !== token || current.signature !== signature || current.packageKey !== packageKey) return false
    const item = { format:FORMAT, owner, id, signature, theme, packageKey, token, image, width: value.width, height: value.height, at: Date.now() }
    localStorage.setItem(key, JSON.stringify(item)); sweepCardSnapshots(); return true
  } catch { return false }
}
/** 完整桌面引用包含文件夹和未访问分组；移除/改版立即回收对应实例。 */
export function reconcileCardSnapshots(owner, desktop) {
  const active = new Map()
  // 内置时间/搜索不再采集快照，升级后连同旧租约立即回收，防止迟到沙箱写回。
  const walk = node => { if (!node || typeof node !== 'object') return; if (node.component === 'xtabScript' && !builtinWidgetKind(node) && node.id && node.config?.scriptEnabled !== false) active.set(String(node.id),snapshotSignature(node)); for (const list of [node.navConfig,node.children]) if (Array.isArray(list)) list.forEach(walk) }
  walk(desktop)
  try {
    let changed = false
    for (const { key,item } of records()) if (item?.owner === owner && active.get(item.id) !== item.signature) { localStorage.removeItem(key); changed = true }
    if (changed) hashes.clear()
    sweepCardSnapshots()
  } catch {}
}
/** 同版本包替换也失效；所有账号的该包图片一起清理。 */
export function invalidatePackageSnapshots(packageKey) {
  hashes.clear()
  try { for (const { key,item } of records()) if (item?.packageKey === packageKey) localStorage.removeItem(key) } catch {}
}
/** 重置/导入时只清显示快照，保留用户设置、备忘录及业务数据。 */
export function clearCardSnapshots() {
  hashes.clear()
  try { for (const { key } of records()) localStorage.removeItem(key) } catch {}
}
