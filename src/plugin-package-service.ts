import { apiBinary, apiForm, ApiError } from './auth'
import { readCloudPluginDetail } from './plugin-detail'
import { readStore } from './storage'
import { decryptPluginPackage, parsePluginPackage, sha256Hex } from '../native/plugin-package.js'
import {
  onPluginPackageChange,
  parseCachedPluginPackage,
  readPluginPackageRecord,
  savePluginPackage,
  withPluginPackageLock,
} from '../native/plugin-package-store.js'

/** 宿主会话；未登录时返回空串，公开组件不携带令牌也能检查更新。 */
async function sessionToken(): Promise<string> {
  const session = await readStore<{ token?: string } | null>('session')
  return typeof session?.token === 'string' ? session.token : ''
}

export interface RuntimePackage {
  id: string
  entry: string
  version: string
  openSource: boolean
  source: string
  size: number
  digest: string
}

interface CloudPluginMeta {
  privateDraft: boolean
  version: string
  source?: string
  hasPackage?: boolean
  openSource: boolean
  packageSha256: string
}

const VERSION = /^\d{1,3}(?:\.\d{1,3}){0,2}$/
const REVALIDATE_MS = 10_000
const RETRY_MS = 30_000
const UNAVAILABLE_RETRY_MS = 5 * 60_000
const revalidated = new Map<string, { at: number; value: RuntimePackage }>()
const inFlight = new Map<string, Promise<RuntimePackage>>()
const failures = new Map<string, { until: number; error: unknown }>()
// 包替换或卸载同时清除短时运行缓存，防止旧源码和资源继续占用内存。
onPluginPackageChange(invalidatePluginRuntime)

/** 浏览商城产生的短时缓存及时过期，并限制条数，避免长开页面持续累积。 */
function trimRuntimeCaches(): void {
  const now = Date.now()
  for (const [key, value] of revalidated) if (now - value.at >= REVALIDATE_MS) revalidated.delete(key)
  for (const [key, value] of failures) if (value.until <= now) failures.delete(key)
  while (revalidated.size > 32) revalidated.delete(revalidated.keys().next().value!)
  while (failures.size > 64) failures.delete(failures.keys().next().value!)
}

/** 不存在/未发布的组件延后重查，服务繁忙与网络异常短暂退避，防止重建卡片时刷屏。 */
function rememberFailure(id: string, error: unknown): void {
  const unavailable = error instanceof ApiError && (error.status === 404 || error.status === 410)
  failures.set(id, { until: Date.now() + (unavailable ? UNAVAILABLE_RETRY_MS : RETRY_MS), error })
  trimRuntimeCaches()
}

/** 作者保存或上传新包后清除短时校验缓存，下一次运行立即重新判断。 */
export function invalidatePluginRuntime(id: string): void {
  // 清理该插件所有会话的状态，但不把不同账号的在途结果相互复用。
  for (const cache of [revalidated, inFlight, failures]) {
    for (const key of cache.keys()) if (key.startsWith(id + '\0')) cache.delete(key)
  }
}

/** 三段版本号比较；缺少规范版本号时按 0 处理，避免异常值被当成更新。 */
function compareVersion(left: string, right: string): number {
  const parse = (value: string) => {
    if (!VERSION.test(value)) return null
    return value.split('.').map(Number).concat([0, 0, 0]).slice(0, 3)
  }
  const a = parse(left),
    b = parse(right)
  if (!a || !b) return 0
  for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return a[index] < b[index] ? -1 : 1
  return 0
}

/** 优先采用宿主清单确认的发布版本，普通导入仍使用包内 manifest 版本。 */
async function cachedRuntime(id: string): Promise<RuntimePackage | null> {
  const record = await readPluginPackageRecord(id)
  if (!record?.blob) return null
  // 与沙箱资源内联共用解析任务，缓存命中时不再重复解压 ZIP。
  const parsed = await parseCachedPluginPackage(id, record)
  if (!parsed) return null
  const manifestVersion =
    parsed.manifest && typeof parsed.manifest.version === 'string' && VERSION.test(parsed.manifest.version.trim())
      ? parsed.manifest.version.trim()
      : ''
  return {
    id,
    entry: parsed.entry || record.entry,
    version: record.publishedVersion || manifestVersion || record.version || '',
    openSource: record.openSource !== false,
    source: parsed.source,
    size: record.size || 0,
    digest: record.digest || '',
  }
}

/** 查询云端详情，使用 liveVersion 判断当前可安装版本，草稿版本不会触发本机更新。 */
async function cloudPluginMeta(id: string, token: string): Promise<CloudPluginMeta | null> {
  const value = await readCloudPluginDetail(id, token || undefined)
  const live = typeof value.liveVersion === 'string' && VERSION.test(value.liveVersion.trim()) ? value.liveVersion.trim() : ''
  const current = typeof value.version === 'string' && VERSION.test(value.version.trim()) ? value.version.trim() : ''
  const source = typeof value.source === 'string' ? value.source : undefined
  const version = live || current
  if (!version && !source) return null
  return {
    privateDraft: value.privateDraft === true,
    version,
    source,
    hasPackage: typeof value.hasPackage === 'boolean' ? value.hasPackage : Number(value.packageSize) > 0 || undefined,
    openSource: value.openSource !== false,
    packageSha256: typeof value.packageSha256 === 'string' && /^[a-f0-9]{64}$/.test(value.packageSha256) ? value.packageSha256 : '',
  }
}

/** 下载运行包并缓存：开源为原始 zip，闭源为 AES-GCM 加密字节，解密后再落盘。 */
async function downloadRuntime(
  id: string,
  openSource: boolean,
  fallbackVersion: string,
  token: string,
  expectedSha = '',
  published = false,
): Promise<RuntimePackage> {
  const { buffer } = await apiBinary('/xtab/plugin/runtime', token || undefined, { id }, { timeout: 60000 })
  const plain = await decryptPluginPackage(id, buffer)
  const parsed = await parsePluginPackage(plain)
  const digest = await sha256Hex(plain)
  // init 清单给出的摘要优先于本地缓存；不一致时拒绝覆盖，保留可用旧版本。
  if (expectedSha && digest !== expectedSha) throw Error('组件包摘要与初始化清单不一致')
  const manifestVersion =
    parsed.manifest && typeof parsed.manifest.version === 'string' && VERSION.test(parsed.manifest.version.trim())
      ? parsed.manifest.version.trim()
      : ''
  // 发布源码可能覆盖旧 ZIP 入口，只有版本清单可确认其新发布版本。
  const version =
    published && fallbackVersion && compareVersion(fallbackVersion, manifestVersion) >= 0
      ? fallbackVersion
      : manifestVersion || fallbackVersion
  // 下载校验得到的解压文件随 ZIP 原子落盘，刷新时无需再次解析。
  await savePluginPackage(
    id,
    plain,
    {
      version,
      publishedVersion: published ? version : '',
      entry: parsed.entry,
      openSource,
      digest,
    },
    parsed,
  )
  return { id, entry: parsed.entry, version, openSource, source: parsed.source, size: plain.byteLength, digest }
}

/**
 * 读取云端组件的运行包；云端发布新版本后本机自动更新。
 * 先用轻量详情判断版本/摘要是否变化，未变化直接复用缓存；离线或失败回退最后成功缓存。
 */
export async function fetchPluginRuntime(id: string, version = '', openSource = true, retry = false): Promise<RuntimePackage> {
  // 从读取会话/详情前就取得锁，删除不会遗漏尚未进入下载阶段的旧请求。
  return withPluginPackageLock(id, () => fetchPluginRuntimeLocked(id, version, openSource, retry))
}

/** 已持有包锁的详情校验与运行包加载。 */
async function fetchPluginRuntimeLocked(id: string, version: string, openSource: boolean, retry: boolean): Promise<RuntimePackage> {
  if (id.startsWith('local-')) {
    const cached = await cachedRuntime(id)
    if (cached) return cached
    throw new ApiError('本机组件资源包不存在，请重新导入', 404)
  }
  // 一次请求固定会话身份，账号切换后的请求不能复用私有详情或游客失败状态。
  const token = await sessionToken()
  const key = id + '\0' + token
  // 用户明确重试只取消失败冷却，保留在途合并，避免多个卡片并发重复下载。
  if (retry) failures.delete(key)
  const recent = revalidated.get(key)
  if (recent && Date.now() - recent.at < REVALIDATE_MS) return recent.value
  const pending = inFlight.get(key)
  if (pending) return pending
  const task = (async () => {
    const cached = await cachedRuntime(id)
    // 冷却期间仍读取本地包，允许重新导入的资源立即使用，不再触发失败的网络请求。
    const failure = failures.get(key)
    if (failure && Date.now() < failure.until) {
      if (cached) return cached
      throw failure.error
    }
    failures.delete(key)
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false
    let meta: CloudPluginMeta | null
    try {
      if (offline) throw Error('当前离线，暂时无法检查组件更新')
      meta = await cloudPluginMeta(id, token)
    } catch (error) {
      // 详情已明确失败时不再请求运行包；有缓存则保留原组件，没有缓存则交给宿主回退源码。
      rememberFailure(key, error)
      if (cached) return cached
      throw error
    }
    let result: RuntimePackage
    if (meta) {
      const latest = meta.version || version
      const cachedVersion = cached?.version || ''
      const versionChanged = !!latest && latest !== cachedVersion
      const digestChanged = !!meta.packageSha256 && meta.packageSha256 !== (cached?.digest || '')
      const sourceChanged = typeof meta.source === 'string' && !!cached && meta.source !== cached.source
      const needsUpdate = !cached || versionChanged || digestChanged || sourceChanged
      // 草稿没有公开运行包：保留已安装缓存，缺包时让宿主继续使用实例源码，不能自动覆盖成未发布版本。
      if (meta.privateDraft) {
        if (cached) return cached
        throw Error('组件尚未发布，继续使用本机已安装源码')
      }
      if (!needsUpdate) result = cached
      else if (cached && latest && cachedVersion && compareVersion(latest, cachedVersion) < 0) result = cached
      else if (meta.hasPackage === false && typeof meta.source === 'string') {
        // 没有上传资源包的云端脚本不覆盖本机已有资源包，只刷新源码与版本。
        result = {
          id,
          entry: cached?.entry || 'main.js',
          version: latest || cachedVersion || version,
          openSource: meta.openSource,
          source: meta.source,
          size: cached?.size || 0,
          digest: meta.packageSha256 || cached?.digest || '',
        }
      } else {
        try {
          result = await downloadRuntime(id, meta.openSource, latest, token)
        } catch (error) {
          rememberFailure(key, error)
          if (!cached) throw error
          result = cached
        }
      }
    } else if (cached) result = cached
    else {
      try {
        result = await downloadRuntime(id, openSource, version, token)
      } catch (error) {
        rememberFailure(key, error)
        throw error
      }
    }
    revalidated.set(key, { at: Date.now(), value: result })
    trimRuntimeCaches()
    return result
  })()
  inFlight.set(key, task)
  try {
    return await task
  } finally {
    if (inFlight.get(key) === task) inFlight.delete(key)
  }
}

/** 读取本机已缓存的运行包，不查询详情也不发起网络请求。 */
export async function readCachedPluginRuntime(id: string): Promise<RuntimePackage | null> {
  return cachedRuntime(id)
}

/**
 * 按 init 清单直接下载运行包，不查询插件详情。
 * 本地摘要已与清单一致时直接复用；下载完成后摘要必须匹配才覆盖缓存。
 */
export async function fetchPluginRuntimeDirect(
  id: string,
  version = '',
  openSource = true,
  expectedSha = '',
  retry = false,
): Promise<RuntimePackage> {
  // 正式请求也从入口串行，包含等待会话、锁内复查与下载保存的整个生命周期。
  return withPluginPackageLock(id, () => fetchPluginRuntimeDirectLocked(id, version, openSource, expectedSha, retry))
}

/** 已持有包锁的清单版本检查，内部不重复请求同一把锁。 */
async function fetchPluginRuntimeDirectLocked(
  id: string,
  version: string,
  openSource: boolean,
  expectedSha: string,
  retry: boolean,
): Promise<RuntimePackage> {
  const cached = await cachedRuntime(id)
  if (
    cached &&
    (expectedSha
      ? cached.digest === expectedSha
      : !version || (VERSION.test(cached.version) && compareVersion(cached.version, version) >= 0))
  )
    return cached
  if (id.startsWith('local-')) {
    if (cached) return cached
    throw new ApiError('本机组件资源包不存在，请重新导入', 404)
  }
  const token = await sessionToken()
  const key = id + '\0init\0' + token + '\0' + version + '\0' + expectedSha
  // 显式重试仅清除失败冷却，保留同一版本的在途合并。
  if (retry) failures.delete(key)
  const pending = inFlight.get(key)
  if (pending) return pending
  // 跨页面串行下载；拿锁后重读缓存，另一个页面已完成时直接复用。
  const download = async () => {
    const current = await cachedRuntime(id)
    if (
      current &&
      (expectedSha
        ? current.digest === expectedSha
        : !version || (VERSION.test(current.version) && compareVersion(current.version, version) >= 0))
    )
      return current
    const failure = failures.get(key)
    if (failure && Date.now() < failure.until) throw failure.error
    try {
      const result = await downloadRuntime(id, openSource, version, token, expectedSha, true)
      failures.delete(key)
      revalidated.set(id + '\0' + token, { at: Date.now(), value: result })
      trimRuntimeCaches()
      return result
    } catch (error) {
      rememberFailure(key, error)
      throw error
    }
  }
  const task = download()
  inFlight.set(key, task)
  try {
    return await task
  } finally {
    if (inFlight.get(key) === task) inFlight.delete(key)
  }
}

/** 上传作者插件包；返回后端包元数据。 */
export async function uploadPluginPackage(id: string, file: Blob): Promise<Record<string, unknown>> {
  const token = await sessionToken()
  if (!token) throw Error('请先登录后上传插件包')
  const form = new FormData()
  form.append('id', id)
  form.append('file', file, (file as File).name || 'package.zip')
  const result = await apiForm<Record<string, unknown>>('/xtab/plugin/package', token, form, { timeout: 90000 })
  // 上传成功后立即允许读取新包，不受此前失败的冷却限制。
  invalidatePluginRuntime(id)
  return result
}

/** 开源组件下载 zip：在宿主页面触发浏览器下载，不把二进制传回桌面 iframe。 */
export async function downloadPluginPackage(id: string, name: string): Promise<void> {
  const { buffer } = await apiBinary('/xtab/plugin/package', undefined, { id }, { timeout: 60000 })
  const blob = new Blob([buffer], { type: 'application/zip' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = (name || 'widget').replace(/[\\/:*?"<>|\r\n]/g, '_').slice(0, 60) + '.zip'
  anchor.rel = 'noopener'
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
