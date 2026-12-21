// 保留现有显示缓存清理入口；整卡图片生成、读取与保存已退役。
import { builtinWidgetKind } from './builtin-widget-kind.js'
import { staticCardCache } from './static-card.js'
export const SNAPSHOT_PREFIX = 'xtab:card-snapshot:v1:'
const MAX_TOTAL = 2 * 1024 * 1024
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

/** 清理旧图片命名空间，不触及任何配置、正文或业务缓存。 */
export function sweepCardSnapshots() {
  try { const keys=[]; for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i);if(key?.startsWith(SNAPSHOT_PREFIX))keys.push(key)}for(const key of keys)localStorage.removeItem(key) } catch { /* 存储被禁用时保持主流程。 */ }
}
/** 当前桌面含未访问分组与文件夹；只清除失效实例的静态显示。 */
export function reconcileCardSnapshots(owner, desktop) {
  sweepCardSnapshots();const active=new Map();
  const walk=node=>{if(!node||typeof node!=='object')return;if(node.component==='xtabScript'&&!builtinWidgetKind(node)&&node.id&&node.config?.scriptEnabled!==false)active.set(String(node.id),snapshotSignature(node));for(const list of [node.navConfig,node.children])if(Array.isArray(list))list.forEach(walk)};walk(desktop);
  staticCardCache().clearWhere(key=>{try{const identity=JSON.parse(key);return identity[0]===owner&&active.get(identity[1])!==identity[2]}catch{return true}});
}
/** 同版本资源替换也不能复用旧显示。 */
export function invalidatePackageSnapshots(packageKey) {
  hashes.clear();sweepCardSnapshots();staticCardCache().clearWhere(key=>{try{return JSON.parse(key)[5]===packageKey}catch{return true}});
}
/** 导入/重置只清理显示数据。 */
export function clearCardSnapshots() { hashes.clear();sweepCardSnapshots();staticCardCache().clearWhere(); }
