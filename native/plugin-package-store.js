/**
 * 插件包本机缓存：ZIP 和解压文件原子存入 IndexedDB，刷新后直接读取文件并内联资源。
 *
 * 桌面实例只保存源码与插件标识；zip 与源码分开缓存，换设备后重新安装/运行会重新下载，
 * 已下载过的组件断网仍能读取全部资源。
 */
import { inlinePluginAssets, parsePluginPackage, bytesToDataUrl, bytesToBase64 } from './plugin-package.js'

const DB_NAME = 'xtab-plugin-packages-v1'
const STORE_NAME = 'packages'
const UNPACKED_FORMAT = 1
const memory = new Map()
// 只合并正在进行的磁盘读取；完成即释放，避免为每张素材复制整个解压包。
const recordReads = new Map()
/** 按解压文件字节估算限制页内缓存，源码/浏览器对象本身另有少量开销。 */
function trimMemory() {
  let bytes = [...memory.values()].reduce((sum, item) => sum + item.size, 0)
  while (memory.size > 16 || bytes > 40 * 1024 * 1024) {
    const oldest = memory.keys().next().value
    bytes -= memory.get(oldest).size
    memory.delete(oldest)
  }
}
const changeListeners = new Set()
let changeChannel
const packageOperations = new Map()
const activeUses = new Map()
/** 活动预览/卡片/独立页持有共享锁；页面退出时浏览器也会自动释放。 */
export async function retainPluginPackage(key) {
  if (!key) return () => {}
  if (!globalThis.navigator?.locks) {
    activeUses.set(key, (activeUses.get(key) || 0) + 1)
    let released = false
    return () => {
      if (released) return
      released = true
      const count = (activeUses.get(key) || 1) - 1
      if (count) activeUses.set(key, count)
      else activeUses.delete(key)
    }
  }
  return new Promise((resolve, reject) => {
    navigator.locks.request('xtab:plugin-use:' + key, { mode: 'shared' }, () => new Promise(release => resolve(release))).catch(reject)
  })
}
/** 自动回收只尝试独占使用锁，不能等待正在运行的组件退出。 */
async function whenUnused(key, operation) {
  if (globalThis.navigator?.locks) return navigator.locks.request('xtab:plugin-use:' + key, { ifAvailable: true }, lock => {
    if (!lock) throw Error('组件仍在运行，稍后清理')
    return operation()
  })
  if (activeUses.has(key)) throw Error('组件仍在运行，稍后清理')
  return operation()
}
/** 包操作从请求开始即串行；后台回收使用非等待锁，忙碌时留待下一轮。 */
export async function withPluginPackageLock(key, operation, ifAvailable = false) {
  if (globalThis.navigator?.locks) {
    if (ifAvailable) return navigator.locks.request('xtab:plugin-runtime:' + key, { ifAvailable: true }, (lock) => {
      if (!lock) throw Error('组件包正在使用，稍后清理')
      return operation()
    })
    return navigator.locks.request('xtab:plugin-runtime:' + key, operation)
  }
  // 不支持 Web Locks 时仍保证同一页面的下载与删除顺序。
  if (ifAvailable && packageOperations.has(key)) throw Error('组件包正在使用，稍后清理')
  const previous = packageOperations.get(key) || Promise.resolve()
  const task = previous.catch(() => {}).then(operation)
  packageOperations.set(key, task)
  try { return await task } finally { if (packageOperations.get(key) === task) packageOperations.delete(key) }
}
/** 只在浏览器上下文启用跨页通知，释放其他页持有的旧解压结果和运行缓存。 */
function ensureChangeChannel() {
  if (changeChannel || typeof location === 'undefined' || typeof BroadcastChannel === 'undefined') return
  try {
    changeChannel = new BroadcastChannel('xtab:plugin-package-cache')
    changeChannel.onmessage = ({ data }) => { if (typeof data?.key === 'string') invalidateMemory(data.key) }
  } catch {}
}
/** 本地和跨页变更共用失效入口；订阅者失败不影响已经完成的落盘操作。 */
function invalidateMemory(key) {
  memory.delete(key)
  recordReads.delete(key)
  for (const listener of changeListeners) try { listener(key) } catch {}
}
/** 订阅包替换/删除，返回取消函数。 */
export function onPluginPackageChange(listener) {
  ensureChangeChannel()
  changeListeners.add(listener)
  return () => changeListeners.delete(listener)
}
/** 提交成功后通知其他页面；消息只携带缓存键。 */
function notifyPackageChange(key) {
  invalidateMemory(key)
  ensureChangeChannel()
  try { changeChannel?.postMessage({ key }) } catch {}
}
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
async function deleteRecord(key, olderThan) {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    let removed = false
    tx.oncomplete = () => resolve(removed)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
    const store = tx.objectStore(STORE_NAME)
    // 同事务检查保存时间，扫描后刚下载/更新的包不能被旧巡检删除。
    const request = store.get(key)
    request.onsuccess = () => {
      if (request.result && (olderThan === undefined || (Number(request.result.savedAt) || 0) <= olderThan)) {
        store.delete(key)
        removed = true
      }
    }
    request.onerror = () => reject(request.error)
  })
}

/** 插件实例对应的缓存键：市场组件用 pluginId，本机组件用 scriptUid。 */
export function packageKeyOf(config) {
  const value = config?.pluginId || config?.scriptUid || config?.packageKey || ''
  return typeof value === 'string' ? value.trim() : ''
}

/** 保存或覆盖整包与解压文件；validated 仅由已完成解析校验的宿主下载路径传入。 */
export async function savePluginPackage(key, buffer, meta = {}, validated) {
  if (!key) throw Error('插件标识无效')
  if (!(buffer instanceof ArrayBuffer) || !buffer.byteLength) throw Error('插件包为空')
  const parsed = validated || await parsePluginPackage(buffer)
  const record = {
    key,
    // 每次保存均有独立代次，避免跨页面旧解析结果覆盖新包（包括同版本重装）。
    cacheId: crypto.randomUUID(),
    unpacked: { format: UNPACKED_FORMAT, data: parsed },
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
  notifyPackageChange(key)
  // 同版本缺包补齐也要通知等待中的卡片；必须等事务落盘后才能唤醒。
  if (typeof window !== 'undefined' && typeof window.CustomEvent === 'function')
    window.dispatchEvent(new window.CustomEvent('xtab:plugin-package-ready', { detail: { id: key } }))
  return saved
}

/** 读取缓存记录；不存在时返回 null。 */
export async function readPluginPackageRecord(key) {
  if (!key) return null
  ensureChangeChannel()
  const pending = recordReads.get(key)
  if (pending) return pending
  const task = readRecord(key)
  recordReads.set(key, task)
  try { return await task } finally { if (recordReads.get(key) === task) recordReads.delete(key) }
}

/** 每批并发调用共用一次 IndexedDB 结构化克隆；失败也由入口释放，允许重试。 */
async function readRecord(key) {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly')
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error || Error('读取组件包被中断'))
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
export async function deletePluginPackage(key, ifAvailable = false, olderThan) {
  if (!key) return
  // 等在途运行包下载保存结束再删除，避免刚清理的缓存被旧下载写回。
  const remove = async () => { const removed = await deleteRecord(key, olderThan); if (removed) notifyPackageChange(key); return removed }
  const operation = () => withPluginPackageLock(key, remove, ifAvailable)
  return ifAvailable ? whenUnused(key, operation) : operation()
}

/** 每批只读取缓存键，不在巡检阶段加载全部 ZIP/解压文件；游标由宿主持久保存。 */
export async function listPluginPackageKeys(after = '', limit = 8) {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly')
    const request = tx.objectStore(STORE_NAME).getAllKeys(after ? IDBKeyRange.lowerBound(after, true) : null, limit + 1)
    request.onerror = () => reject(request.error)
    tx.onabort = () => reject(tx.error)
    request.onsuccess = () => {
      const keys = request.result.slice(0, limit)
      resolve({ keys, next: request.result.length > limit ? keys.at(-1) : '' })
    }
  })
}

/** 新包用唯一代次；旧记录以原元数据比较，只允许给仍在库中的同一包补写。 */
function cacheIdentity(record) {
  return record?.cacheId || JSON.stringify([record?.digest, record?.savedAt, record?.size, record?.version])
}

/** 只接收本模块生成的已校验格式；结构损坏或格式升级时回退 ZIP 重建。 */
function unpackedPackage(record) {
  const cached = record?.unpacked
  const data = cached?.data
  if (cached?.format !== UNPACKED_FORMAT || !data || !(data.files instanceof Map) ||
      typeof data.source !== 'string' || typeof data.entry !== 'string' || !data.files.has(data.entry) ||
      !data.manifest || typeof data.manifest !== 'object' || !Array.isArray(data.assets) ||
      !Number.isFinite(data.total) || data.total < 0 || data.total > 20 * 1024 * 1024) return null
  // 检查文件与清单的一致性，避免格式正确但资源缺失时一直使用损坏副本。
  let total = 0
  const assets = new Map()
  for (const [path, bytes] of data.files) {
    if (typeof path !== 'string' || !(bytes instanceof Uint8Array) || bytes.byteLength > 5 * 1024 * 1024) return null
    total += bytes.byteLength
    if (path !== 'manifest.json' && path !== data.entry) assets.set(path, bytes.byteLength)
  }
  if (total !== data.total || assets.size !== data.assets.length) return null
  for (const asset of data.assets) {
    if (!asset || !assets.has(asset.path) || assets.get(asset.path) !== asset.size || typeof asset.type !== 'string') return null
    assets.delete(asset.path)
  }
  if (new TextDecoder('utf-8').decode(data.files.get(data.entry)) !== data.source) return null
  return data
}

/** 旧缓存解压后补齐文件；读写同一事务内核对代次，不覆盖更新或复活已卸载组件。 */
async function persistUnpacked(key, record, parsed) {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
    const store = tx.objectStore(STORE_NAME)
    const request = store.get(key)
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const current = request.result
      if (!current || cacheIdentity(current) !== cacheIdentity(record) || unpackedPackage(current)) { resolve(); return }
      try { store.put({ ...current, unpacked: { format: UNPACKED_FORMAT, data: parsed } }) }
      catch (error) { reject(error) }
    }
  })
}

/** 源码读取和资源内联共享解析任务；每个组件只保留当前包，覆盖/删除后失效。 */
export async function parseCachedPluginPackage(key, record) {
  ensureChangeChannel()
  if (!record?.blob) return null
  const identity = cacheIdentity(record)
  const current = memory.get(key)
  if (current?.identity === identity) {
    memory.delete(key); memory.set(key, current)
    return current.task
  }
  const task = (async () => {
    const cached = unpackedPackage(record)
    if (cached) return cached
    const parsed = await parsePluginPackage(await record.blob.arrayBuffer())
    // 磁盘空间不足时本次仍可使用已解压内容，下次打开再尝试补齐。
    await persistUnpacked(key, record, parsed).catch(() => {})
    return parsed
  })().catch(() => null)
  const entry = { identity, task, size: Math.max(record.unpacked?.data?.total || 0, record.size || 0) }
  memory.set(key, entry)
  // 预览多个组件时只保留最近的解析结果，总量也受限；磁盘缓存仍可随时读取。
  trimMemory()
  const parsed = await task
  if (parsed) { entry.size = parsed.total; trimMemory() }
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
