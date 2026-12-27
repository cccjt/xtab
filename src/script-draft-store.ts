/**
 * 本机草稿库：保存按钮只写当前浏览器，提交审核才上传服务端。
 *
 * 草稿键与桌面实例的 scriptUid 一致，资源列表按同一键归属；
 * 未添加到桌面的新建组件也能在「我的组件 → 本机草稿」里找回。
 */
import { withStoreLock } from './storage'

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
  /** 作者声明的额外支持尺寸，行x列；推荐尺寸仍以 size 为准。 */
  sizes?: string[]
  source: string
  version: string
  openSource: boolean
  /** 已提交过的云端组件标识；空表示纯本机草稿。 */
  pluginId: string
  /** 已送审版本的本机备份；复制新稿、撤回或驳回审核后可编辑。 */
  submitted?: boolean
  /** 由 AI 桥接创建或更新：源码由 AI 自行保留，保存时不再要求本机备份目录。 */
  aiManaged?: boolean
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
export async function listScriptDrafts(strict = false): Promise<ScriptDraft[]> {
  const db = await openDatabase()
  // 缓存回收不能把打开失败当作空草稿库，避免误删草稿仍引用的资源。
  if (!db && strict && typeof indexedDB !== 'undefined') throw Error('读取草稿库失败，暂缓清理组件缓存')
  if (!db) return []
  return new Promise<ScriptDraft[]>((resolve, reject) => {
    const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAll()
    request.onsuccess = () => resolve(((request.result as ScriptDraft[]) || []).sort((a, b) => b.updatedAt - a.updatedAt))
    request.onerror = () => reject(request.error || Error('读取草稿失败'))
  })
}

/** 保存或覆盖本机草稿；同样的草稿键只保留一条记录。 */
export async function saveScriptDraft(
  input: Omit<ScriptDraft, 'createdAt' | 'updatedAt'>,
  expected?: ScriptDraft | null,
): Promise<ScriptDraft> {
  // 草稿增加引用与缓存回收共用设置锁，防止最终检查后出现未受保护的新引用。
  const record = await withStoreLock(async () => {
    if (expected !== undefined && typeof indexedDB !== 'undefined') {
      const current = await readScriptDraft(input.id)
      // 回执仅更新其提交快照；同毫秒的新编辑也按完整内容识别，删除后的记录不能复活。
      if (JSON.stringify(current) !== JSON.stringify(expected)) {
        if (!current) return { ...expected!, submitted: false }
        if (expected && current.pluginId === expected.pluginId && input.pluginId !== current.pluginId)
          return saveScriptDraftLocked({ ...current, pluginId: input.pluginId, submitted: false })
        return current
      }
    }
    return saveScriptDraftLocked(input)
  })
  // 桌面卡片需要重读草稿源码与送审标记（已提交审核的卡片不再显示草稿）。
  notifyDraftChanged(record.id)
  return record
}

/** 通知桌面卡片与桌面壳刷新草稿；仅在保存成功后派发，测试与 SSR 没有 window 时跳过。 */
function notifyDraftChanged(id: string) {
  if (typeof window === 'undefined' || typeof window.CustomEvent !== 'function') return
  try {
    window.dispatchEvent(new window.CustomEvent('xtab:local-draft-changed', { detail: { id } }))
  } catch {
    /* 事件派发失败不影响草稿已保存 */
  }
}

/** 已持有引用锁时保存草稿。 */
async function saveScriptDraftLocked(input: Omit<ScriptDraft, 'createdAt' | 'updatedAt'>): Promise<ScriptDraft> {
  if (!input.id) throw Error('草稿标识缺失')
  const db = await openDatabase()
  const previous = db ? await readScriptDraft(input.id) : null
  // 商城卡片的数据来自 Vue 响应式状态，代理数组直接写入 IndexedDB 会抛 DataCloneError。
  const record: ScriptDraft = JSON.parse(
    JSON.stringify({
      ...input,
      ...(input.introduction === undefined && previous?.introduction !== undefined ? { introduction: previous.introduction } : {}),
      createdAt: previous?.createdAt || Date.now(),
      updatedAt: Date.now(),
    }),
  )
  if (db)
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite')
      transaction.objectStore(STORE_NAME).put(record)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error || Error('保存草稿失败'))
    })
  return record
}

/** 读取指定键的草稿库单条记录。 */
function readDraftRecord(db: IDBDatabase, key: string): Promise<ScriptDraft | null> {
  return new Promise<ScriptDraft | null>((resolve, reject) => {
    const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(key)
    request.onsuccess = () => resolve((request.result as ScriptDraft) || null)
    request.onerror = () => reject(request.error || Error('读取草稿失败'))
  })
}

/** 写入完整草稿记录，事务完成后才视为落盘成功。 */
function putDraftRecord(db: IDBDatabase, record: ScriptDraft): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite')
    transaction.objectStore(STORE_NAME).put(record)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error || Error('保存草稿失败'))
  })
}

/** 删除草稿记录，仅在确认恢复副本已落盘后清理旧键。 */
function deleteDraftRecord(db: IDBDatabase, key: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite')
    transaction.objectStore(STORE_NAME).delete(key)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error || Error('删除草稿失败'))
  })
}

/**
 * 恢复历史版本误写到 local-editor-local-* 的本机草稿键：
 * 桌面实例仍引用 local-*（未加前缀），按原标识复制回正确键并核对源码一致后再清理旧键。
 */
async function restoreMiskeyedDraft(db: IDBDatabase, key: string): Promise<ScriptDraft | null> {
  if (!key.startsWith('local-') || key.startsWith('local-editor-')) return null
  const legacyKey = 'local-editor-' + key
  const legacy = await readDraftRecord(db, legacyKey).catch(() => null)
  if (!legacy || legacy.pluginId !== key || !legacy.source) return null
  const restored: ScriptDraft = { ...legacy, id: key }
  await putDraftRecord(db, restored).catch(() => undefined)
  const verified = await readDraftRecord(db, key).catch(() => null)
  if (!verified || verified.source !== legacy.source) return null
  // 新键已确认写入同一份源码后才清理错误键，避免失败时丢失原草稿。
  await deleteDraftRecord(db, legacyKey).catch(() => undefined)
  return verified
}

/** 读取单个草稿；不存在时返回 null。 */
export async function readScriptDraft(id: string): Promise<ScriptDraft | null> {
  const key = String(id || '')
  if (!key) return null
  const db = await openDatabase()
  if (!db) return null
  const draft = await readDraftRecord(db, key)
  if (draft) return draft
  return restoreMiskeyedDraft(db, key).catch(() => null)
}

/** 删除本机草稿；不影响云端组件与桌面实例。 */
export async function deleteScriptDraft(id: string): Promise<void> {
  // 删除引用同样串行，清理只观察已提交的草稿集合。
  return withStoreLock(() => deleteScriptDraftLocked(id))
}

/** 已持有引用锁时删除草稿。 */
async function deleteScriptDraftLocked(id: string): Promise<void> {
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
