/** 编辑器里上传的脚本资源；url 是自包含 data URL，写进脚本后不依赖本地缓存。 */
export interface ScriptResource {
  id: string
  name: string
  type: string
  size: number
  url: string
  createdAt: number
}

const DB_NAME = 'xtab-script-resources-v1'
const STORE_NAME = 'resources'
let database: Promise<IDBDatabase | null> | null = null

/** 打开浏览器 IndexedDB；非浏览器环境直接返回空，避免影响测试与服务端构建。 */
function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  if (!database) {
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1)
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME, { keyPath: 'id' })
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error || Error('打开资源缓存失败'))
    }).catch(() => null)
  }
  return database
}

/** 把任意文件读成 data URL 并缓存到浏览器，本次不发送到服务端。 */
export async function saveScriptResource(file: File): Promise<ScriptResource> {
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(reader.error || Error('读取资源失败'))
    reader.readAsDataURL(file)
  })
  const record: ScriptResource = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    name: file.name,
    type: file.type || 'application/octet-stream',
    size: file.size,
    url,
    createdAt: Date.now(),
  }
  const db = await openDatabase()
  if (db)
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite')
      transaction.objectStore(STORE_NAME).put(record)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error || Error('缓存资源失败'))
    })
  return record
}

/** 列出已缓存的脚本资源，按上传时间倒序，供编辑器展示可复制 URL。 */
export async function listScriptResources(): Promise<ScriptResource[]> {
  const db = await openDatabase()
  if (!db) return []
  return new Promise<ScriptResource[]>((resolve, reject) => {
    const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAll()
    request.onsuccess = () => resolve((request.result as ScriptResource[]).sort((a, b) => b.createdAt - a.createdAt))
    request.onerror = () => reject(request.error || Error('读取资源缓存失败'))
  })
}
