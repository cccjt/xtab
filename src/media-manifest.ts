import bundled from './media-assets.json'
import { readStore, writeStore, watchStore } from './storage'
import { api } from './auth'

export interface MediaAsset {
  path: string
  url: string
  size: number
  sha256: string
  type: string
}
export interface MediaManifest {
  schema: number
  version: string
  base: string
  assets: MediaAsset[]
}
export interface ManifestState {
  manifest?: MediaManifest
  pendingVersion?: string
  retryAt?: number
  failures?: number
}
/** init 下发的已发布组件版本与包摘要；客户端只据此比对本地缓存。 */
export interface ComponentManifestEntry {
  id: string
  version: string
  sha256: string
  hasPackage: boolean
  openSource: boolean
}
interface Dependencies {
  read(): Promise<ManifestState | undefined>
  write(state: ManifestState): Promise<void>
  fetch: typeof fetch
  now(): number
  lock<T>(name: string, operation: () => Promise<T>): Promise<T>
  changed(): void
}
export const INIT_WINDOW = 5 * 60 * 1000
const VERSION = /^[a-f0-9]{64}$/
const COMPONENT_ID = /^[A-Za-z0-9_-]{1,100}$/
const COMPONENT_VERSION = /^\d{1,3}(?:\.\d{1,3}){0,2}$/
/** init 组件清单只接受公开元数据；单条无效就丢弃，不阻断首屏和本地组件。 */
export function normalizeInitComponents(value: unknown): ComponentManifestEntry[] | undefined {
  if (!Array.isArray(value) || value.length > 2000) return undefined
  const out: ComponentManifestEntry[] = []
  const seen = new Set<string>()
  for (const raw of value) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const row = raw as Record<string, unknown>
    const id = typeof row.id === 'string' ? row.id.trim() : ''
    if (!COMPONENT_ID.test(id) || seen.has(id)) continue
    const version = typeof row.version === 'string' ? row.version.trim() : ''
    if (version && !COMPONENT_VERSION.test(version)) continue
    const sha256 = typeof row.sha256 === 'string' ? row.sha256.trim().toLowerCase() : ''
    if (sha256 && !VERSION.test(sha256)) continue
    seen.add(id)
    out.push({
      id,
      version,
      sha256,
      hasPackage: row.hasPackage === true || !!sha256,
      openSource: row.openSource !== false,
    })
  }
  return out
}
const TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  svg: 'image/svg+xml',
  webp: 'image/webp',
  ico: 'image/x-icon',
  mp3: 'audio/mpeg',
}
const MAX_MANIFEST_BYTES = 2 * 1024 * 1024

/** 远端只能改变受限素材表，固定同源分类哈希路径；脚本、字体、样式和页面永不接受热更新。 */
export function validateMediaManifest(value: unknown): MediaManifest {
  const item = value as MediaManifest
  if (
    !item ||
    !VERSION.test(item.version) ||
    item.schema !== 1 ||
    item.base !== bundled.base ||
    !Array.isArray(item.assets) ||
    !item.assets.length ||
    item.assets.length > 5000
  )
    throw Error('素材索引无效')
  const paths = new Set<string>()
  const assets = item.assets.map((asset) => {
    if (
      !asset ||
      typeof asset.path !== 'string' ||
      !/^\/media\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+\.(jpg|jpeg|png|svg|webp|ico|mp3)$/.test(asset.path) ||
      asset.path.includes('..') ||
      paths.has(asset.path)
    )
      throw Error('素材路径无效')
    const extension = asset.path.slice(asset.path.lastIndexOf('.') + 1)
    const folder = asset.path.slice(7, asset.path.lastIndexOf('/')) || 'misc'
    if (!/^[a-f0-9]{64}$/.test(asset.sha256) || asset.url !== `${folder}/${asset.sha256}.${extension}` || asset.type !== TYPES[extension])
      throw Error('素材身份无效')
    if (!Number.isSafeInteger(asset.size) || asset.size < 1 || asset.size > 50 * 1024 * 1024) throw Error('素材大小无效')
    paths.add(asset.path)
    return { path: asset.path, url: asset.url, size: asset.size, sha256: asset.sha256, type: asset.type }
  })
  return { schema: 1, version: item.version, base: bundled.base, assets }
}

/** 浏览器原生锁跨标签页共享；旧环境仍由持久时间窗限制请求。 */
export async function mediaLock<T>(name: string, operation: () => Promise<T>): Promise<T> {
  return globalThis.navigator?.locks ? await navigator.locks.request('xtab:media:' + name, operation) : operation()
}

/** 清单版本就是规范 assets 的摘要；仅校验小索引，不读取任何素材文件。 */
async function verifyManifest(manifest: MediaManifest): Promise<void> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(manifest.assets)))
  const digest = Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('')
  if (digest !== manifest.version) throw Error('素材清单摘要不符')
}

/** 只有 init 明确给出新版本才读索引；不设定时器、不扫描本地二进制库。 */
export function createManifestManager(deps: Dependencies) {
  let assets = new Map<string, MediaAsset>(bundled.assets.map((asset) => [asset.path, asset]))
  let version = bundled.version
  let ready: Promise<void> | undefined
  const accept = async (state?: ManifestState) => {
    if (!state?.manifest) return
    const manifest = validateMediaManifest(state.manifest)
    if (manifest.version === version) return
    await verifyManifest(manifest)
    assets = new Map([...bundled.assets, ...manifest.assets].map((asset) => [asset.path, asset]))
    version = manifest.version
    deps.changed()
  }
  const reload = () =>
    deps
      .read()
      .then(accept)
      .catch(() => undefined)
  const restore = () => (ready ??= reload())
  const notify = async (expected: string) => {
    await restore()
    if (!VERSION.test(expected)) return false
    return deps.lock('manifest', async () => {
      const state = await deps.read().catch(() => undefined)
      try {
        await accept(state)
      } catch {
        /* 损坏的持久索引按包内版本启动。 */
      }
      if (expected === version) return false
      const now = deps.now()
      if (state?.pendingVersion === expected && state.retryAt && state.retryAt > now && state.retryAt <= now + 300000) return false
      // 先写跨页租约；磁盘不可写时不重复下载清单。
      try {
        await deps.write({ ...state, pendingVersion: expected, retryAt: now + 60000 })
      } catch {
        return false
      }
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 10000)
      try {
        // 按版本读取不可变索引，避免发布新旧切换时读到与 init 不一致的内容。
        const response = await deps.fetch(bundled.base + 'manifest-' + expected + '.json', {
          credentials: 'omit',
          redirect: 'error',
          signal: controller.signal,
        })
        if (!response.ok || response.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json')
          throw Error('素材索引响应无效')
        const reader = response.body?.getReader()
        if (!reader) throw Error('素材索引为空')
        const chunks: Uint8Array<ArrayBuffer>[] = []
        let length = 0
        while (true) {
          const next = await reader.read()
          if (next.done) break
          length += next.value.byteLength
          if (length > MAX_MANIFEST_BYTES) {
            await reader.cancel()
            throw Error('素材索引过大')
          }
          chunks.push(new Uint8Array(next.value))
        }
        const manifest = validateMediaManifest(JSON.parse(await new Blob(chunks).text()))
        if (manifest.version !== expected) throw Error('素材版本不一致')
        await verifyManifest(manifest)
        const next = { manifest }
        await deps.write(next)
        await accept(next)
        return true
      } catch {
        const failures = Math.min((state?.pendingVersion === expected ? state.failures || 0 : 0) + 1, 5)
        await deps
          .write({ ...state, pendingVersion: expected, failures, retryAt: now + Math.min(60000 * 2 ** (failures - 1), 300000) })
          .catch(() => undefined)
        return false
      } finally {
        clearTimeout(timer)
      }
    })
  }
  return {
    restore,
    reload,
    notify,
    version: () => version,
    has: (path: string) => assets.has(path),
    get: async (path: string) => {
      await restore()
      return assets.get(path)
    },
  }
}

export interface InitState {
  mediaVersion?: string
  wallpaperVersion?: string
  /** 已发布组件的版本与包摘要；旧后端缺失时保留上次确认的清单。 */
  components?: ComponentManifestEntry[]
  nextAt: number
}
interface InitDependencies {
  read(): Promise<InitState | undefined>
  write(value: InitState): Promise<void>
  request(): Promise<{ mediaVersion: string; wallpaperVersion?: string; components?: unknown }>
  now(): number
  lock<T>(name: string, operation: () => Promise<T>): Promise<T>
  notify(version: string, wallpaperVersion?: string, components?: ComponentManifestEntry[]): Promise<unknown>
}
/** 常规新标签初始化合并短时间请求，缓存空版本也有效；无后台轮询或独立版本探测。 */
export function createClientInit(deps: InitDependencies) {
  return () =>
    deps.lock('init', async () => {
      let state = await deps.read().catch(() => undefined)
      const now = deps.now()
      if (!state || state.nextAt <= now || state.nextAt > now + INIT_WINDOW) {
        try {
          await deps.write({ ...state, nextAt: now + INIT_WINDOW })
        } catch {
          return
        }
        try {
          const result = await deps.request()
          if (
            typeof result?.mediaVersion !== 'string' ||
            (result.mediaVersion && !VERSION.test(result.mediaVersion)) ||
            (result.wallpaperVersion && !VERSION.test(result.wallpaperVersion))
          )
            throw Error('初始化版本无效')
          const components = normalizeInitComponents(result.components)
          state = {
            mediaVersion: result.mediaVersion,
            wallpaperVersion: result.wallpaperVersion || state?.wallpaperVersion,
            components: components ?? state?.components,
            nextAt: now + INIT_WINDOW,
          }
          await deps.write(state)
        } catch {
          /* 断网或旧后端不支持 init 时使用上次通知，不影响首屏与本地登录。 */
        }
      }
      if (state?.components?.length)
        await deps.notify(state.mediaVersion || '', state.wallpaperVersion, state.components)
      else if (state?.mediaVersion || state?.wallpaperVersion)
        await deps.notify(state.mediaVersion || '', state.wallpaperVersion)
    })
}

/** 页面只发轻量通知，不把二进制或账号数据广播给其他页面。 */
export function notifyMediaChanged(source?: string) {
  if (typeof window !== 'undefined')
    window.dispatchEvent(new CustomEvent('xtab:media-updated', { detail: source ? { source } : undefined }))
}
const MANIFEST_KEY = 'mediaManifestV1'
export const mediaManifest = createManifestManager({
  read: () => readStore<ManifestState>(MANIFEST_KEY),
  write: (value) => writeStore(MANIFEST_KEY, value),
  fetch: (input, init) => fetch(input, init),
  now: Date.now,
  lock: mediaLock,
  changed: notifyMediaChanged,
})

let wallpaperVersion = ''
let versionsReady: Promise<void> | undefined
/** 恢复服务端的官方壁纸通知；缺失标记不撤销上次已确认版本。 */
function acceptWallpaperVersion(value?: string) {
  if (value && VERSION.test(value) && value !== wallpaperVersion) {
    wallpaperVersion = value
    notifyMediaChanged()
  }
}
/** 首次使用前只恢复本地版本，防止新页面把尚未恢复的版本当成更新。 */
export function restoreMediaVersions(): Promise<void> {
  return (versionsReady ??= Promise.all([
    mediaManifest.restore(),
    readStore<InitState>('clientInitV1')
      .then((state) => acceptWallpaperVersion(state?.wallpaperVersion))
      .catch(() => undefined),
  ]).then(() => undefined))
}
/** 通用媒体缓存同时响应静态素材与官方壁纸通知，不依靠时间判断过期。 */
export function currentMediaVersion(): string {
  return mediaManifest.version() + (wallpaperVersion ? ':' + wallpaperVersion : '')
}
const initialize = createClientInit({
  read: () => readStore<InitState>('clientInitV1'),
  write: (value) => writeStore('clientInitV1', value),
  request: () =>
    api<{ mediaVersion: string; wallpaperVersion?: string; components?: unknown }>(
      '/xtab/init',
      undefined,
      undefined,
      undefined,
      { timeout: 8000 },
    ),
  now: Date.now,
  lock: mediaLock,
  notify: async (version, wallpaper) => {
    acceptWallpaperVersion(wallpaper)
    return mediaManifest.notify(version)
  },
})

/** 首屏后执行一次普通 init；跨页接收已落盘索引，绝不定时检查资源。 */
export function startMediaUpdates(): () => void {
  let stopped = false
  void restoreMediaVersions()
  const initializePage = () => {
    if (!stopped) void initialize().catch(() => undefined)
  }
  const timer = setTimeout(initializePage, 3000)
  const unwatch = watchStore((key) => {
    if (key === MANIFEST_KEY && !stopped) void mediaManifest.reload()
    if (key === 'clientInitV1' && !stopped)
      void readStore<InitState>(key)
        .then((state) => acceptWallpaperVersion(state?.wallpaperVersion))
        .catch(() => undefined)
  })
  window.addEventListener('online', initializePage)
  return () => {
    stopped = true
    clearTimeout(timer)
    unwatch()
    window.removeEventListener('online', initializePage)
  }
}
