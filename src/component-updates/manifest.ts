import { COMPONENT_ASSET_ROOT, MAX_INDEX_BYTES } from './config'
import type { ComponentIndex, ComponentRelease, InstalledComponent, TrustedKey, UpdateCandidate } from './types'

const ID = /^[a-z][a-z0-9-]{0,63}$/
const VERSION = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/
const HASH = /^[a-f0-9]{64}$/
/** 只接受普通 JSON 对象，拒绝数组和空值。 */
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
/** 约束稳定三段版本；不将非数字段隐式转换成有效版本。 */
export function validVersion(value: unknown): value is string {
  return typeof value === 'string' && VERSION.test(value)
}
/** 逐段比较，避免字符串把 10 排在 2 之前。 */
export function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number),
    right = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return left[i] - right[i]
  return 0
}
/** 不进行 URL 归一化补救；路径、摘要、域名都必须与不可变命名空间完全一致。 */
function validDescriptor(value: unknown, hash: string): value is string {
  if (typeof value !== 'string') return false
  const prefix = COMPONENT_ASSET_ROOT + hash + '/'
  return value.startsWith(prefix) && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}\.json$/.test(value.slice(prefix.length))
}
/** 签名之后仍做协议/容量检查，签名者不能借清单扩展执行面。 */
export function validateIndex(value: unknown, minimumRevision = 0): ComponentIndex {
  if (
    !record(value) ||
    value.schema !== 1 ||
    value.channel !== 'stable' ||
    !Number.isSafeInteger(value.revision) ||
    Number(value.revision) < Math.max(1, minimumRevision) ||
    typeof value.publishedAt !== 'string' ||
    value.publishedAt.length > 40 ||
    !Number.isFinite(Date.parse(value.publishedAt)) ||
    !Array.isArray(value.components) ||
    value.components.length > 200
  )
    throw new Error('无效组件索引')
  const seen = new Set<string>()
  const rollbacks = new Set<string>()
  const components: ComponentRelease[] = []
  for (const entry of value.components) {
    if (
      !record(entry) ||
      typeof entry.id !== 'string' ||
      !ID.test(entry.id) ||
      !validVersion(entry.version) ||
      typeof entry.sha256 !== 'string' ||
      !HASH.test(entry.sha256) ||
      !validDescriptor(entry.descriptorUrl, entry.sha256) ||
      !Number.isSafeInteger(entry.minSdk) ||
      !Number.isSafeInteger(entry.maxSdk) ||
      Number(entry.minSdk) < 1 ||
      Number(entry.maxSdk) < Number(entry.minSdk) ||
      Number(entry.maxSdk) > 1000000 ||
      !record(entry.dependencies) ||
      Object.keys(entry.dependencies).length > 32
    )
      throw new Error('无效组件版本')
    const unique = entry.id + '@' + entry.version
    if (seen.has(unique)) throw new Error('重复组件版本')
    seen.add(unique)
    // 高发布序号显式指定需要回滚的故障版本，禁止同一版本出现歧义目标。
    if (entry.rollbackFrom !== undefined) {
      if (!Array.isArray(entry.rollbackFrom) || entry.rollbackFrom.length > 32) throw new Error('无效组件回滚')
      for (const version of entry.rollbackFrom) {
        const key = entry.id + '@' + version
        if (!validVersion(version) || compareVersions(version, entry.version) <= 0 || rollbacks.has(key)) throw new Error('无效组件回滚')
        rollbacks.add(key)
      }
    }
    const dependencies: Record<string, string> = {}
    for (const [id, version] of Object.entries(entry.dependencies)) {
      if (!ID.test(id) || id === entry.id || !validVersion(version)) throw new Error('无效组件依赖')
      Object.defineProperty(dependencies, id, { value: version, enumerable: true, writable: true, configurable: true })
    }
    components.push({
      id: entry.id,
      version: entry.version,
      sha256: entry.sha256,
      descriptorUrl: entry.descriptorUrl,
      minSdk: Number(entry.minSdk),
      maxSdk: Number(entry.maxSdk),
      dependencies,
      ...(entry.rollbackFrom ? { rollbackFrom: entry.rollbackFrom as string[] } : {}),
    })
  }
  return { schema: 1, channel: 'stable', revision: Number(value.revision), publishedAt: value.publishedAt, components }
}
/** base64url 禁止非规范字符及超大载荷，在验签前限制内存。 */
function decode(value: unknown, limit: number): Uint8Array<ArrayBuffer> {
  if (typeof value !== 'string' || !value.length || value.length > limit || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('无效签名编码')
  return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
}
/** Web Crypto 验证原始字节；仅通过后解析 JSON。 */
export async function verifyIndex(envelope: unknown, keys: TrustedKey[], minimumRevision: number): Promise<ComponentIndex> {
  if (!record(envelope) || envelope.algorithm !== 'ECDSA-P256-SHA256') throw new Error('不支持的清单签名')
  const trusted = keys.find((key) => key.keyId === envelope.keyId)
  if (!trusted || trusted.jwk.kty !== 'EC' || trusted.jwk.crv !== 'P-256' || trusted.jwk.d) throw new Error('未知清单公钥')
  const payload = decode(envelope.payload, MAX_INDEX_BYTES)
  const signature = decode(envelope.signature, 128)
  if (signature.length !== 64) throw new Error('无效签名长度')
  const key = await crypto.subtle.importKey('jwk', trusted.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
  if (!(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, signature, payload))) throw new Error('清单签名不匹配')
  return validateIndex(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payload)), minimumRevision)
}
/** 仅发现已安装组件的升级；依赖必须在当前已激活版本上满足。 */
export function selectUpdates(index: ComponentIndex, installed: InstalledComponent[], hostSdk: number): UpdateCandidate[] {
  const current = new Map(installed.filter((item) => ID.test(item.id) && validVersion(item.version)).map((item) => [item.id, item]))
  const selected = new Map<string, ComponentRelease>()
  for (const entry of index.components) {
    const old = current.get(entry.id)
    if (!old || entry.minSdk > hostSdk || entry.maxSdk < hostSdk || entry.sha256 === old.sha256) continue
    const rollback = entry.rollbackFrom?.includes(old.version)
    if (!rollback && compareVersions(entry.version, old.version) <= 0) continue
    if (
      !Object.entries(entry.dependencies).every(([id, version]) => {
        const dependency = current.get(id)
        return dependency && compareVersions(dependency.version, version) >= 0
      })
    )
      continue
    const prior = selected.get(entry.id)
    if (!prior || rollback || (!prior.rollbackFrom?.includes(old.version) && compareVersions(entry.version, prior.version) > 0))
      selected.set(entry.id, entry)
  }
  return [...selected.values()].map(({ id, version, descriptorUrl, sha256 }) => ({ id, version, descriptorUrl, sha256 }))
}
