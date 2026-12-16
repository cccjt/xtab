/**
 * 插件包本机缓存：整包 zip 存 IndexedDB，运行前按需解析并内联资源。
 *
 * 桌面实例只保存源码与插件标识；zip 与源码分开缓存，换设备后重新安装/运行会重新下载，
 * 已下载过的组件断网仍能读取全部资源。
 */
import { inlinePluginAssets, parsePluginPackage, bytesToDataUrl, bytesToBase64 } from './plugin-package.js'

const DB_NAME = 'xtab-plugin-packages-v1'
const STORE_NAME = 'packages'
const memory = new Map()
let dbPromise = null
// 编辑器保存的本机资源属于源码的一部分，运行前优先于云端包解析。
let resourceProvider = null

/** 注册组件资源提供器：入参为组件键，返回「包内路径 → 字节」映射。 */
export function setPluginResourceProvider(provider) {
  resourceProvider = typeof provider === 'function' ? provider : null
}

/** 读取本机资源；没有资源或读取失败时回退到插件包缓存。 */
async function providedFiles(key) {
  if (!resourceProvider || !key) return null
  try {
    const files = await resourceProvider(key)
    return files && typeof files.get === 'function' && files.size ? files : null
  } catch {
    return null
  }
}

/** 打开插件包数据库；只创建固定对象仓库。 */
function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(Error('本机插件包缓存不可用'))
        return
      }
      const request = indexedDB.open(DB_NAME, 1)
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: 'key' })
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

/** 写入一个记录并等待事务真正提交。 */
async function putRecord(record) {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    tx.oncomplete = () => resolve(record)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
    tx.objectStore(STORE_NAME).put(record)
  })
}

/** 删除记录并等待事务提交。 */
async function deleteRecord(key) {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
    tx.objectStore(STORE_NAME).delete(key)
  })
}

/** 插件实例对应的缓存键：市场组件用 pluginId，本机组件用 scriptUid。 */
export function packageKeyOf(config) {
  const value = config?.pluginId || config?.scriptUid || config?.packageKey || ''
  return typeof value === 'string' ? value.trim() : ''
}

/** 保存或覆盖整包缓存；version 用于判断是否需要重新下载。 */
export async function savePluginPackage(key, buffer, meta = {}) {
  if (!key) throw Error('插件标识无效')
  if (!(buffer instanceof ArrayBuffer) || !buffer.byteLength) throw Error('插件包为空')
  const record = {
    key,
    blob: new Blob([buffer], { type: 'application/zip' }),
    size: buffer.byteLength,
    digest: typeof meta.digest === 'string' ? meta.digest : '',
    entry: typeof meta.entry === 'string' ? meta.entry : 'main.js',
    version: typeof meta.version === 'string' ? meta.version : '',
    // 云端发布版本独立保存，旧资源包 manifest 不得让已更新缓存反复回退。
    publishedVersion: typeof meta.publishedVersion === 'string' ? meta.publishedVersion : '',
    openSource: meta.openSource !== false,
    savedAt: Date.now(),
  }
  const saved = await putRecord(record)
  memory.delete(key)
  // 同版本缺包补齐也要通知等待中的卡片；必须等事务落盘后才能唤醒。
  if (typeof window !== 'undefined' && typeof window.CustomEvent === 'function')
    window.dispatchEvent(new window.CustomEvent('xtab:plugin-package-ready', { detail: { id: key } }))
  return saved
}

/** 读取缓存记录；不存在时返回 null。 */
export async function readPluginPackageRecord(key) {
  if (!key) return null
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly')
    tx.onerror = () => reject(tx.error)
    const request = tx.objectStore(STORE_NAME).get(key)
    request.onsuccess = () => resolve(request.result || null)
    request.onerror = () => reject(request.error)
  })
}

/** 判断指定实例是否已有本机缓存。 */
export async function hasPluginPackage(key) {
  return !!(await readPluginPackageRecord(key))
}

/** 删除缓存；卸载或包失效时调用。 */
export async function deletePluginPackage(key) {
  if (!key) return
  await deleteRecord(key)
  memory.delete(key)
}

/** 源码读取和资源内联共享解析任务；每个组件只保留当前包，覆盖/删除后失效。 */
export async function parseCachedPluginPackage(key, record) {
  if (!record?.blob) return null
  const identity = record.digest || record.savedAt
  const current = memory.get(key)
  if (current?.identity === identity) return current.task
  const task = record.blob
    .arrayBuffer()
    .then((buffer) => parsePluginPackage(buffer))
    .catch(() => null)
  const entry = { identity, task }
  memory.set(key, entry)
  const parsed = await task
  if (!parsed && memory.get(key) === entry) memory.delete(key)
  return parsed
}

/** 把源码中的静态资源路径替换为本机 data 地址；没有缓存时原样返回。 */
export async function resolvePluginSource(key, source) {
  const provided = await providedFiles(key)
  // 说明截图也在本机 assets：逐文件合并，不能因新增一张图而遮蔽原包的其它资源。
  const record = await readPluginPackageRecord(key).catch((error) => {
    if (provided) return null
    throw error
  })
  const parsed = await parseCachedPluginPackage(key, record)
  if (provided) {
    const files = new Map(parsed?.files || [])
    for (const [path, bytes] of provided) files.set(path, bytes)
    return { ...inlinePluginAssets(files, source), entry: parsed?.entry || record?.entry || 'main.js' }
  }
  if (!parsed) return { code: source, inlined: 0, skipped: 0, entry: record?.entry || 'main.js' }
  const result = inlinePluginAssets(parsed.files, source)
  return { ...result, entry: parsed.entry || record?.entry || 'main.js' }
}

/** 按相对路径读取包内文件，供沙箱 GM_readFile 使用；本机资源优先。 */
export async function readPluginFile(key, path, mode = 'dataurl') {
  const target = String(path || '').replace(/\\/g, '/').replace(/^\.\//, '')
  if (!target) throw Error('资源路径无效')
  const provided = (await providedFiles(key))?.get(target)
  if (provided) return mode === 'text' ? new TextDecoder('utf-8').decode(provided) : mode === 'base64' ? bytesToBase64(provided) : bytesToDataUrl(target, provided)
  const record = await readPluginPackageRecord(key)
  const parsed = await parseCachedPluginPackage(key, record)
  if (!parsed) throw Error('插件包尚未下载')
  const bytes = parsed.files.get(target)
  if (!bytes) throw Error('插件包中不存在资源 ' + target)
  if (mode === 'text') return new TextDecoder('utf-8').decode(bytes)
  if (mode === 'base64') return bytesToBase64(bytes)
  return bytesToDataUrl(target, bytes)
}

/** 包内资源清单，供组件展示或调试。 */
export async function pluginPackageAssets(key) {
  const record = await readPluginPackageRecord(key)
  const parsed = await parseCachedPluginPackage(key, record)
  return parsed ? parsed.assets : []
}
