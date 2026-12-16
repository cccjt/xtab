/**
 * 本机草稿库：保存按钮只写当前浏览器，提交审核才上传服务端。
 *
 * 草稿键与桌面实例的 scriptUid 一致，资源列表按同一键归属；
 * 未添加到桌面的新建组件也能在「我的组件 → 本机草稿」里找回。
 */
export interface ScriptDraft {
  /** 草稿键，同时作为组件的 scriptUid。 */
  id: string
  name: string
  description: string
  /** 独立于简介的图文说明，提交审核时一并上传。 */
  introduction?: string
  /** 原云端包元数据，离线草稿重开后仍能补齐旧资源。 */
  hasPackage?: boolean
  packageSha256?: string
  category: string
  /** 桌面协议的行x列，例如 1x2。 */
  size: string
  source: string
  version: string
  openSource: boolean
  /** 已提交过的云端组件标识；空表示纯本机草稿。 */
  pluginId: string
  createdAt: number
  updatedAt: number
}

const DB_NAME = 'xtab-script-drafts-v1'
const STORE_NAME = 'drafts'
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
      request.onerror = () => reject(request.error || Error('打开草稿库失败'))
    }).catch(() => null)
  }
  return database
}

/** 列出全部本机草稿，按最近修改时间倒序。 */
export async function listScriptDrafts(): Promise<ScriptDraft[]> {
  const db = await openDatabase()
  if (!db) return []
  return new Promise<ScriptDraft[]>((resolve, reject) => {
    const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAll()
    request.onsuccess = () => resolve(((request.result as ScriptDraft[]) || []).sort((a, b) => b.updatedAt - a.updatedAt))
    request.onerror = () => reject(request.error || Error('读取草稿失败'))
  })
}

/** 保存或覆盖本机草稿；同样的草稿键只保留一条记录。 */
export async function saveScriptDraft(input: Omit<ScriptDraft, 'createdAt' | 'updatedAt'>): Promise<ScriptDraft> {
  if (!input.id) throw Error('草稿标识缺失')
  const db = await openDatabase()
  const previous = db ? await readScriptDraft(input.id) : null
  const record: ScriptDraft = {
    ...input,
    ...(input.introduction === undefined && previous?.introduction !== undefined ? { introduction: previous.introduction } : {}),
    createdAt: previous?.createdAt || Date.now(),
    updatedAt: Date.now(),
  }
  if (db)
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite')
      transaction.objectStore(STORE_NAME).put(record)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error || Error('保存草稿失败'))
    })
  return record
}

/** 读取单个草稿；不存在时返回 null。 */
export async function readScriptDraft(id: string): Promise<ScriptDraft | null> {
  const key = String(id || '')
  if (!key) return null
  const db = await openDatabase()
  if (!db) return null
  return new Promise<ScriptDraft | null>((resolve, reject) => {
    const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(key)
    request.onsuccess = () => resolve((request.result as ScriptDraft) || null)
    request.onerror = () => reject(request.error || Error('读取草稿失败'))
  })
}

/** 删除本机草稿；不影响云端组件与桌面实例。 */
export async function deleteScriptDraft(id: string): Promise<void> {
  const key = String(id || '')
  if (!key) return
  const db = await openDatabase()
  if (!db) return
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite')
    transaction.objectStore(STORE_NAME).delete(key)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error || Error('删除草稿失败'))
  })
}
