// 可外置资源库：扩展首次安装时把大图片与词库下载到本机 IndexedDB，
// 之后断网也能读取；网页版资源与站点同源，始终使用原路径，不复制存储。
const CDN_ROOT = 'https://xtab.ycwlsoft.com'
const MANIFEST_PATH = '/asset-manifest.json'
const DB_NAME = 'xtab-assets-v1'
const STORE_NAME = 'files'
const MAX_PARALLEL = 3

// 已生成的对象 URL 只保留到当前页面销毁；记录本身持久化在 IndexedDB。
const memory = new Map()
let manifestPromise = null
let manifestCache = null
let dbPromise = null
let assetFetch = null
let idbOpen = null

/** 页面在收紧网络策略前保存原始 fetch，资源库只用它访问清单与固定 CDN。 */
export function setAssetFetch(fn) {
  if (typeof fn === 'function') assetFetch = fn
}

/** 组件运行时会改写 indexedDB.open 做命名空间隔离；资源库必须继续使用原始工厂。 */
export function setAssetIndexedDB(factory) {
  if (factory && typeof factory.open === 'function') idbOpen = factory.open.bind(factory)
}

/** 统一出口：后台与页面都不受原版资源策略影响，但只接受清单内路径。 */
function request(input, init) {
  return (assetFetch || globalThis.fetch)(input, init)
}

/** 扩展环境才启用本机资源库；网页版不重复存储。 */
export function isExtensionContext() {
  return typeof location !== 'undefined' && (location.protocol === 'chrome-extension:' || location.protocol === 'moz-extension:')
}

/** 把站点绝对地址、扩展地址与相对路径统一为清单使用的路径键。 */
export function normalizeAssetPath(input) {
  const text = String(input || '')
  if (!text || /^(?:blob:|data:)/i.test(text)) return text
  try {
    const base = typeof location !== 'undefined' ? location.href : CDN_ROOT
    const url = new URL(text, base)
    if (url.origin === CDN_ROOT || (typeof location !== 'undefined' && url.origin === location.origin)) return url.pathname
    return text
  } catch {
    return text
  }
}

/** 清单未加载时的兜底判断，只覆盖明确外置的四组资源。 */
function isKnownExternal(path) {
  return (
    path.startsWith('/builtin/calendar/') ||
    path.startsWith('/builtin/english-words/') ||
    path.startsWith('/builtin/assets/dino-card-') ||
    /^\/xtab\/offline\/.+\.(?:jpe?g|png)$/i.test(path)
  )
}

/** 读取随扩展交付的资源清单；失败时不缓存，联网后可重试。 */
export function loadAssetManifest() {
  if (!manifestPromise) {
    manifestPromise = (async () => {
      try {
        const response = await request(MANIFEST_PATH, { cache: 'no-cache', credentials: 'omit', redirect: 'error' })
        if (!response.ok) throw new Error('资源清单读取失败')
        const data = await response.json()
        const assets = Array.isArray(data?.assets)
          ? data.assets.filter(
              (asset) =>
                asset &&
                typeof asset.path === 'string' &&
                asset.path.startsWith('/') &&
                !asset.path.includes('..') &&
                /^[0-9a-f]{64}$/.test(asset.sha256) &&
                Number.isFinite(asset.size),
            )
          : []
        manifestCache = { schema: 1, cleanupSafe: data?.schema === 1 && assets.length > 0 && assets.length === data.assets.length, base: typeof data?.base === 'string' ? data.base : CDN_ROOT, assets, byPath: new Map(assets.map((asset) => [asset.path, asset])) }
        return manifestCache
      } catch {
        manifestPromise = null
        return { schema: 1, base: CDN_ROOT, assets: [], byPath: new Map() }
      }
    })()
  }
  return manifestPromise
}

/** 只按完整有效的随包清单回收已移除素材；清单失败/空白时保留全部离线资源。 */
export async function pruneStoredAssets() {
  if (!isExtensionContext()) return 0
  const manifest = await loadAssetManifest()
  if (!manifest.cleanupSafe) return 0
  const db = await openDb()
  const removed = await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    const store = tx.objectStore(STORE_NAME)
    const deleted = []
    tx.oncomplete = () => resolve(deleted)
    tx.onerror = tx.onabort = () => reject(tx.error)
    const request = store.getAllKeys()
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      for (const path of request.result) if (!manifest.byPath.has(path)) { store.delete(path); deleted.push(path) }
    }
  })
  for (const path of removed) {
    const cached = memory.get(path)
    if (cached?.url) URL.revokeObjectURL(cached.url)
    memory.delete(path)
  }
  return removed.length
}

/** 打开资源库数据库；升级只创建固定对象仓库。 */
function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('本机资源库不可用'))
        return
      }
      const request = (idbOpen || indexedDB.open.bind(indexedDB))(DB_NAME, 1)
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: 'path' })
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    }).catch((error) => {
      dbPromise = null
      throw error
    })
  }
  return dbPromise
}

/** 读取单个已保存资源；不存在时返回 null。 */
export async function readStoredAsset(input) {
  const path = normalizeAssetPath(input)
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly')
    const request = tx.objectStore(STORE_NAME).get(path)
    request.onsuccess = () => resolve(request.result || null)
    request.onerror = () => reject(request.error)
  })
}

/** 写入单个资源，内容与摘要同时保存，读取时不再重复下载。 */
async function writeStoredAsset(record) {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    tx.objectStore(STORE_NAME).put(record)
    tx.oncomplete = () => resolve(record)
    tx.onerror = () => reject(tx.error)
  })
}

/** 计算 SHA256，清单校验与测试共用。 */
export async function sha256Hex(buffer) {
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** 下载并校验一个资源；大小或摘要不符时不写入，避免把错误页当资源。 */
async function downloadAsset(asset, base, signal) {
  const response = await request(base + asset.path, { cache: 'no-cache', credentials: 'omit', redirect: 'error', signal })
  if (!response.ok) throw new Error('资源下载失败：' + response.status)
  const buffer = await response.arrayBuffer()
  if (buffer.byteLength !== asset.size) throw new Error('资源大小不一致')
  if ((await sha256Hex(buffer)) !== asset.sha256) throw new Error('资源摘要不一致')
  const type = response.headers.get('content-type') || ''
  await writeStoredAsset({ path: asset.path, blob: new Blob([buffer], { type }), sha256: asset.sha256, size: asset.size, type, savedAt: Date.now() })
}

/** 首次安装或后台唤醒时补齐全部缺失资源；已校验文件直接跳过。 */
export async function prefetchAssets(options = {}) {
  if (!isExtensionContext()) return { total: 0, stored: 0, failed: 0, bytes: 0, skipped: true }
  const manifest = await loadAssetManifest()
  const total = manifest.assets.length
  const queue = manifest.assets.slice()
  let done = 0,
    stored = 0,
    failed = 0,
    bytes = 0
  const report = () => options.onProgress?.({ done, total, stored, failed, bytes })
  const worker = async () => {
    while (queue.length) {
      if (options.signal?.aborted) throw new DOMException('资源预取已取消', 'AbortError')
      const asset = queue.shift()
      try {
        const existing = await readStoredAsset(asset.path)
        if (existing && existing.sha256 === asset.sha256 && existing.size === asset.size) {
          stored++
        } else {
          await downloadAsset(asset, manifest.base || CDN_ROOT, options.signal)
          stored++
          bytes += asset.size
        }
      } catch {
        failed++
      }
      done++
      report()
    }
  }
  await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL, queue.length) }, worker))
  // 当前资源补齐后清理旧清单路径，失败计入原有后台重试流程。
  if (!failed) try { await pruneStoredAssets() } catch { failed++ }
  return { total, stored, failed, bytes, skipped: false }
}

/** 页面启动前把指定分组读成对象 URL，供同步引用直接使用。 */
export async function preloadAssetUrls(options = {}) {
  if (!isExtensionContext() || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return 0
  const manifest = await loadAssetManifest()
  let list = manifest.assets
  if (options.group) list = list.filter((asset) => asset.group === options.group)
  if (Array.isArray(options.paths)) {
    const wanted = new Set(options.paths.map(normalizeAssetPath))
    list = list.filter((asset) => wanted.has(asset.path))
  }
  let loaded = 0
  await Promise.all(
    list.map(async (asset) => {
      if (memory.has(asset.path)) return
      try {
        const record = await readStoredAsset(asset.path)
        if (!record?.blob) return
        memory.set(asset.path, { blob: record.blob, url: URL.createObjectURL(record.blob), type: record.type })
        loaded++
      } catch {
        /* 单个资源缺失不阻塞桌面，异步解析会回退 CDN。 */
      }
    }),
  )
  return loaded
}

/** 同步解析：只使用已预载对象 URL，缺失时回退 CDN，网页版保持原路径。 */
export function resolveAssetUrlSync(input) {
  const text = String(input || '')
  const path = normalizeAssetPath(text)
  const cached = memory.get(path)
  if (cached?.url) return cached.url
  if (!isExtensionContext()) return text
  if (manifestCache?.byPath?.has(path) || isKnownExternal(path)) return (manifestCache?.base || CDN_ROOT) + path
  return text
}

/** 异步解析：优先本机对象 URL，其次固定 CDN，网页版保持原路径。 */
export async function resolveAssetUrl(input) {
  const text = String(input || '')
  const path = normalizeAssetPath(text)
  const cached = memory.get(path)
  if (cached?.url) return cached.url
  if (!isExtensionContext()) return text
  try {
    const record = await readStoredAsset(path)
    if (record?.blob && typeof URL.createObjectURL === 'function') {
      const url = URL.createObjectURL(record.blob)
      memory.set(path, { blob: record.blob, url, type: record.type })
      return url
    }
  } catch {
    /* 本机库不可用时继续走 CDN。 */
  }
  const manifest = await loadAssetManifest()
  if (manifest.byPath.has(path) || isKnownExternal(path)) return (manifest.base || CDN_ROOT) + path
  return text
}

/** fetch 适配：词库等 JSON 从本机 Blob 返回，缺失时再请求固定 CDN。 */
export async function fetchAssetResponse(input, init = {}) {
  const text = String(input || '')
  const path = normalizeAssetPath(text)
  if (!isExtensionContext()) return request(text, init)
  const cached = memory.get(path)
  if (cached?.blob) return new Response(cached.blob, { headers: cached.type ? { 'Content-Type': cached.type } : undefined })
  try {
    const record = await readStoredAsset(path)
    if (record?.blob) {
      const url = typeof URL.createObjectURL === 'function' ? URL.createObjectURL(record.blob) : ''
      memory.set(path, { blob: record.blob, url, type: record.type })
      return new Response(record.blob, { headers: record.type ? { 'Content-Type': record.type } : undefined })
    }
  } catch {
    /* 本机库不可用时继续走 CDN。 */
  }
  const manifest = await loadAssetManifest()
  if (manifest.byPath.has(path) || isKnownExternal(path)) {
    return request((manifest.base || CDN_ROOT) + path, { credentials: 'omit', redirect: 'error', signal: init.signal })
  }
  return request(text, init)
}

/** 判断路径是否属于外置资源，供运行时决定是否改写请求。 */
export async function isExternalAsset(input) {
  const path = normalizeAssetPath(input)
  const manifest = await loadAssetManifest()
  return manifest.byPath.has(path) || isKnownExternal(path)
}

/** 供诊断与测试读取当前预取状态，不触发下载。 */
export async function assetStoreStatus() {
  const manifest = await loadAssetManifest()
  let stored = 0
  for (const asset of manifest.assets) {
    try {
      const record = await readStoredAsset(asset.path)
      if (record && record.sha256 === asset.sha256 && record.size === asset.size) stored++
    } catch {
      break
    }
  }
  return { total: manifest.assets.length, stored, cachedUrls: memory.size }
}
