/**
 * 编辑器里按组件隔离的资源文件。
 *
 * 每个组件（pluginId / scriptUid）有独立资源列表，统一挂在 `assets/` 下；
 * 记录同时保存自包含 data URL，供脚本复制引用与本地预览读取，未提交前不发送服务端。
 */
import { bytesToBase64, fileMime } from '../native/plugin-package.js'
import { invalidatePackageSnapshots } from '../native/card-snapshot.js'
import { COMPONENT_PACKAGE_MAX_BYTES } from './component-package-limit'

export interface ScriptResource {
  id: string
  /** 组件键：有 pluginId 用 pluginId，否则用 scriptUid。 */
  owner: string
  name: string
  /** 包内相对路径，例如 assets/logo.png。 */
  path: string
  type: string
  size: number
  url: string
  createdAt: number
}

const DB_NAME = 'xtab-script-resources-v1'
const STORE_NAME = 'resources'
/** 与插件包解析器保持一致：单文件 5 MB；源码与资源合计的组件包总大小上限 20 MB。 */
export const RESOURCE_MAX_FILE = 5 * 1024 * 1024
export const RESOURCE_MAX_TOTAL = COMPONENT_PACKAGE_MAX_BYTES
let database: Promise<IDBDatabase | null> | null = null
// 仅共享当前正在读取的素材，完成或失败后释放，不增加长期缓存。
const fileReads = new Map<string, Promise<Map<string, Uint8Array>>>()

/** 打开浏览器 IndexedDB；非浏览器环境直接返回空，避免影响测试与服务端构建。 */
function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  if (!database) {
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 2)
      let failed = false
      request.onupgradeneeded = () => {
        // 为已有记录建立索引，不删除或重写用户素材。
        const store = request.result.objectStoreNames.contains(STORE_NAME)
          ? request.transaction!.objectStore(STORE_NAME)
          : request.result.createObjectStore(STORE_NAME, { keyPath: 'id' })
        if (!store.indexNames.contains('owner')) store.createIndex('owner', 'owner')
      }
      request.onsuccess = () => {
        const db = request.result
        // 阻塞解除后的迟到连接不能留在后台阻止下一次升级。
        if (failed) return db.close()
        db.onversionchange = () => {
          db.close()
          database = null
        }
        resolve(db)
      }
      request.onblocked = () => {
        failed = true
        reject(Error('资源缓存升级被旧页面占用，请关闭其他旧版 xTab 页面后重试'))
      }
      request.onerror = () => {
        failed = true
        reject(request.error || Error('打开资源缓存失败'))
      }
    }).catch((error: unknown) => {
      database = null
      // 失败不等于资源为空，防止后续保存绕过容量和文件名检查。
      throw error
    })
  }
  return database
}

/** 资源文件名只保留基名并去掉路径分隔符，避免包内路径穿越。 */
function safeName(value: string): string {
  const base =
    String(value || '')
      .replace(/\\/g, '/')
      .split('/')
      .pop() || ''
  return (
    base
      .replace(/[\u0000-\u001f:*?"<>|]/g, '_')
      .replace(/^\.+/, '')
      .slice(0, 80) || 'file'
  )
}

/** 重名资源自动追加 -1/-2，保证包内路径唯一。 */
function assetPath(name: string, used: Set<string>): string {
  const dot = name.lastIndexOf('.')
  const base = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot) : ''
  let path = 'assets/' + name
  for (let index = 1; used.has(path); index += 1) path = 'assets/' + base + '-' + index + ext
  return path
}

/** 把 bytes 转 base64 解码回二进制，供打包与 GM_readFile 使用。 */
function dataUrlBytes(url: string): Uint8Array {
  const comma = url.indexOf(',')
  if (comma < 0) return new Uint8Array()
  const binary = atob(url.slice(comma + 1))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** 按组件索引读取，避免反序列化其他组件的大体积 Base64 素材。 */
async function readOwner(owner: string): Promise<ScriptResource[]> {
  const db = await openDatabase()
  if (!db) return []
  return new Promise<ScriptResource[]>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readonly')
    transaction.onabort = () => reject(transaction.error || Error('读取资源缓存被中断'))
    const request = transaction.objectStore(STORE_NAME).index('owner').getAll(owner)
    request.onsuccess = () => resolve((request.result as ScriptResource[]) || [])
    request.onerror = () => reject(request.error || Error('读取资源缓存失败'))
  })
}

/** 列出指定组件的资源，按上传时间倒序。 */
export async function listScriptResources(owner: string): Promise<ScriptResource[]> {
  const key = String(owner || '')
  if (!key) return []
  const rows = await readOwner(key)
  return rows.sort((a, b) => b.createdAt - a.createdAt)
}

/** 读取组件资源并转成打包/运行需要的「路径 → 字节」映射。 */
export async function readScriptResourceFiles(owner: string): Promise<Map<string, Uint8Array>> {
  const key = String(owner || '')
  if (!key) return new Map()
  const pending = fileReads.get(key)
  if (pending) return pending
  const task = (async () => {
    const files = new Map<string, Uint8Array>()
    for (const resource of await listScriptResources(key)) files.set(resource.path, dataUrlBytes(resource.url))
    return files
  })()
  fileReads.set(key, task)
  try {
    return await task
  } finally {
    if (fileReads.get(key) === task) fileReads.delete(key)
  }
}

/** 把文件读成 data URL 存入当前组件的资源列表；extraBytes 为入口源码字节数，用于校验组件包总大小。 */
export async function saveScriptResource(owner: string, file: File, extraBytes = 0): Promise<ScriptResource> {
  const key = String(owner || '')
  if (!key) throw Error('组件标识缺失，无法保存资源')
  if (!file || typeof file.arrayBuffer !== 'function') throw Error('资源读取失败')
  const size = Number(file.size) || 0
  if (size > RESOURCE_MAX_FILE) throw Error('单个资源不能超过 5 MB')
  const sourceBytes = Math.max(0, Math.trunc(Number(extraBytes) || 0))
  const current = await listScriptResources(key)
  const total = current.reduce((sum, item) => sum + item.size, 0)
  if (total + size + sourceBytes > RESOURCE_MAX_TOTAL) throw Error('组件包总大小不能超过 20 MB（入口源码与内置资源合计）')
  const name = safeName(file.name)
  const path = assetPath(name, new Set(current.map((item) => item.path)))
  const bytes = new Uint8Array(await file.arrayBuffer())
  const type = file.type || fileMime(name)
  const record: ScriptResource = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    owner: key,
    name,
    path,
    type,
    size: bytes.length,
    url: 'data:' + type + ';base64,' + bytesToBase64(bytes),
    createdAt: Date.now(),
  }
  const db = await openDatabase()
  if (db)
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite')
      transaction.objectStore(STORE_NAME).put(record)
      transaction.oncomplete = () => {
        fileReads.delete(key)
        // 素材属于组件外观，同源码替换图片也必须清掉显示快照。
        invalidatePackageSnapshots(key)
        resolve()
      }
      transaction.onerror = () => reject(transaction.error || Error('缓存资源失败'))
    })
  return record
}

/** 删除单个资源；再次上传同名文件会重新占用原路径。 */
export async function deleteScriptResource(owner: string, id: string): Promise<void> {
  const key = String(owner || '')
  if (!key || !id) return
  const db = await openDatabase()
  if (!db) return
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite')
    transaction.objectStore(STORE_NAME).delete(id)
    transaction.oncomplete = () => {
      fileReads.delete(key)
      invalidatePackageSnapshots(key)
      resolve()
    }
    transaction.onerror = () => reject(transaction.error || Error('删除资源失败'))
  })
}

/** 删除组件的全部资源，用于清理本机草稿。 */
export async function deleteScriptResources(owner: string): Promise<void> {
  for (const resource of await listScriptResources(owner)) await deleteScriptResource(owner, resource.id)
}

/** 提交审核后把草稿键下的资源迁移到云端组件标识，桌面实例按 pluginId 继续可读。 */
export async function migrateScriptResources(from: string, to: string): Promise<void> {
  const source = String(from || ''),
    target = String(to || '')
  if (!source || !target || source === target) return
  const rows = await listScriptResources(source)
  if (!rows.length) return
  const db = await openDatabase()
  if (!db) return
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite')
    const store = transaction.objectStore(STORE_NAME)
    for (const row of rows) store.put({ ...row, owner: target })
    transaction.oncomplete = () => {
      fileReads.delete(source)
      fileReads.delete(target)
      invalidatePackageSnapshots(source)
      invalidatePackageSnapshots(target)
      resolve()
    }
    transaction.onerror = () => reject(transaction.error || Error('迁移资源失败'))
  })
  await deleteScriptResources(source)
}
