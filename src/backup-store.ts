/**
 * 统一备份列表：未登录时备份保存在浏览器本机，登录后同步到云端。
 *
 * 本机记录保留压缩包内容供离线恢复；同步成功后只保留云端标识与元数据，
 * 恢复时按需从云端下载。每个用户最多十条，按备份时间淘汰最早的一条。
 */
import { ApiError, api, apiBinary, apiForm } from './auth'
import { readBackupArchive, type BackupArchive } from './backup-archive'
import { withStoreLock } from './storage'

/** 云端备份元数据，与后端 XtabBackupController 的返回字段一致。 */
export interface CloudBackupRecord {
  id: string
  createdAt: number
  size: number
  components: number
}

/** 统一列表中的一条备份；buffer 只在本机备份或尚未同步成功时存在。 */
export interface BackupRecord extends CloudBackupRecord {
  /** 本机记录键：本机备份用本地 ID，云端备份用云端 ID。 */
  key: string
  /** 是否已同步到云端；未登录的本机备份始终为 false。 */
  synced: boolean
  /** 云端标识；同步成功的记录才有值。 */
  cloudId?: string
  /** 本机压缩包内容；同步成功后释放，恢复时按需下载。 */
  buffer?: ArrayBuffer
}

interface StoredBackup extends BackupRecord {}

const DB_NAME = 'xtab-backups-v1'
const STORE_NAME = 'backups'
/** 与后端一致的单用户备份上限。 */
export const BACKUP_LIMIT = 10
let database: Promise<IDBDatabase | null> | null = null
/** 备份时间必须严格递增，后端按 createdAt 去重；同一毫秒连续备份也要可区分。 */
let lastCreatedAt = 0
/** 本机记录键在时间戳后附加序号，避免极端情况下的键冲突。 */
let localSequence = 0

/** 打开备份库；非浏览器环境返回空，避免测试与服务端构建失败。 */
function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  if (!database) {
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1)
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME, { keyPath: 'key' })
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error || Error('打开备份库失败'))
    }).catch(() => null)
  }
  return database
}

/** 事务封装：把 IndexedDB 请求转为 Promise。 */
function requestDone<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || Error('读取备份失败'))
  })
}

/** 读取全部本机备份记录，按备份时间从新到旧。 */
export async function listLocalBackups(): Promise<BackupRecord[]> {
  const db = await openDatabase()
  if (!db) return []
  const records = await requestDone(db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAll() as IDBRequest<StoredBackup[]>)
  return records.sort((a, b) => b.createdAt - a.createdAt)
}

/** 写入或覆盖一条本机备份记录。 */
async function putLocal(record: StoredBackup): Promise<void> {
  const db = await openDatabase()
  if (!db) throw Error('本机备份库不可用')
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite')
    transaction.objectStore(STORE_NAME).put(record)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error || Error('保存备份失败'))
    transaction.onabort = () => reject(transaction.error || Error('保存备份失败'))
  })
}

/** 删除一条本机备份记录。 */
async function removeLocal(key: string): Promise<void> {
  const db = await openDatabase()
  if (!db) return
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite')
    transaction.objectStore(STORE_NAME).delete(key)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error || Error('删除备份失败'))
    transaction.onabort = () => reject(transaction.error || Error('删除备份失败'))
  })
}

/** 本机最多保留十条备份；满额时删除最早的一条。 */
async function pruneLocal(): Promise<void> {
  const records = await listLocalBackups()
  for (const record of records.slice(BACKUP_LIMIT)) await removeLocal(record.key)
}

/** 读取云端备份列表；未登录时调用方不应进入此分支。 */
export async function listCloudBackups(token: string): Promise<CloudBackupRecord[]> {
  const records = await api<CloudBackupRecord[]>('/xtab/backups', token)
  return Array.isArray(records) ? records : []
}

/** 上传一份备份压缩包，返回服务端落库后的元数据。 */
export async function uploadCloudBackup(
  token: string,
  buffer: ArrayBuffer,
  createdAt: number,
  components: number,
): Promise<CloudBackupRecord> {
  const form = new FormData()
  form.append('file', new Blob([buffer], { type: 'application/zip' }), 'xtab-backup.zip')
  form.append('createdAt', String(createdAt))
  form.append('components', String(components))
  return apiForm<CloudBackupRecord>('/xtab/backups/upload', token, form, { timeout: 120000 })
}

/** 下载云端备份压缩包；响应必须是 ZIP，避免把错误页当备份解析。 */
export async function downloadCloudBackup(token: string, id: string): Promise<ArrayBuffer> {
  const result = await apiBinary('/xtab/backups/download', token, { id }, { timeout: 120000 })
  const bytes = new Uint8Array(result.buffer)
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw Error('云端备份内容无效')
  return result.buffer
}

/** 删除云端备份；本机记录由调用方随后清理。 */
export async function deleteCloudBackup(token: string, id: string): Promise<void> {
  await api('/xtab/backups/delete', token, { id })
}

/** 统一列表：登录时合并云端记录与尚未同步的本机记录，未登录时只列本机。 */
export async function listBackups(token?: string): Promise<BackupRecord[]> {
  const local = await listLocalBackups()
  if (!token) return local.slice(0, BACKUP_LIMIT)
  const remote = await listCloudBackups(token)
  // 登录同步后本机记录仍保留原键；列表要带出该键，删除时才能同时清掉本机副本。
  const synced = new Set(remote.map((item) => item.id))
  const localByCloud = new Map(local.filter((item) => item.cloudId).map((item) => [item.cloudId!, item.key]))
  const merged: BackupRecord[] = remote.map((item) => ({
    ...item,
    key: localByCloud.get(item.id) || item.id,
    synced: true,
    cloudId: item.id,
  }))
  for (const record of local) {
    // 已同步但云端已不存在（被淘汰、换账号或后端重置）时清掉本机残留，避免点恢复/删除报「备份不存在」。
    if (record.synced) {
      if (!record.cloudId || !synced.has(record.cloudId)) await removeLocal(record.key)
      continue
    }
    merged.push(record)
  }
  return merged.sort((a, b) => b.createdAt - a.createdAt).slice(0, BACKUP_LIMIT)
}

/**
 * 创建一次备份：登录时优先上传云端，失败则保留本机待下次登录重试；
 * 未登录时只写本机。满十条时按时间删除最早的一条。
 */
export async function createBackup(buffer: ArrayBuffer, components: number, token?: string): Promise<BackupRecord> {
  return withStoreLock(async () => {
    // 时间只增不减，避免服务端把连续两次备份当成同一次同步而丢弃。
    lastCreatedAt = Math.max(Date.now(), lastCreatedAt + 1)
    const createdAt = lastCreatedAt
    const localId = 'local-' + createdAt + '-' + ++localSequence
    if (token) {
      try {
        const cloud = await uploadCloudBackup(token, buffer, createdAt, components)
        await putLocal({
          ...cloud,
          key: cloud.id,
          synced: true,
          cloudId: cloud.id,
        })
        await pruneLocal()
        return { ...cloud, key: cloud.id, synced: true, cloudId: cloud.id }
      } catch (error) {
        // 云端失败不能丢备份：保留本机压缩包，登录后会自动重试同步。
        const record: BackupRecord = {
          id: localId,
          key: localId,
          createdAt,
          size: buffer.byteLength,
          components,
          synced: false,
          buffer,
        }
        await putLocal(record)
        await pruneLocal()
        throw Object.assign(error instanceof Error ? error : Error('备份失败'), { localSaved: true })
      }
    }
    const record: BackupRecord = {
      id: localId,
      key: localId,
      createdAt,
      size: buffer.byteLength,
      components,
      synced: false,
      buffer,
    }
    await putLocal(record)
    await pruneLocal()
    return record
  })
}

/** 登录后将本机未同步备份按时间从早到晚上传，服务端只保留最新的十条。 */
export async function syncLocalBackups(token: string): Promise<number> {
  return withStoreLock(async () => {
    const local = (await listLocalBackups()).filter((record) => !record.synced && record.buffer).sort((a, b) => a.createdAt - b.createdAt)
    let count = 0
    for (const record of local) {
      try {
        const cloud = await uploadCloudBackup(token, record.buffer!, record.createdAt, record.components)
        const synced: BackupRecord = {
          ...cloud,
          key: record.key,
          synced: true,
          cloudId: cloud.id,
        }
        await putLocal(synced)
        count++
      } catch (error) {
        // 单条失败不影响其他备份继续同步，记录仍保留本机内容。
        if (error instanceof Error) continue
      }
    }
    await pruneLocal()
    return count
  })
}

/** 取得备份压缩包原文：本机记录用缓存，云端记录按标识下载，供恢复与下载共用。 */
export async function backupBuffer(record: BackupRecord, token?: string): Promise<ArrayBuffer> {
  if (record.buffer) return record.buffer
  if (!token || !record.cloudId) throw Error('该备份仅保存在云端，请登录后再下载')
  return downloadCloudBackup(token, record.cloudId)
}

/** 读取备份归档：本机记录直接用缓存，云端记录按标识下载。 */
export async function readBackup(record: BackupRecord, token?: string): Promise<BackupArchive> {
  return readBackupArchive(await backupBuffer(record, token))
}

/** 删除一条备份：先删云端，再删本机；云端不存在视为已删除，其他失败保留本机记录供重试。 */
export async function removeBackup(record: BackupRecord, token?: string): Promise<void> {
  if (record.cloudId && token) {
    try {
      await deleteCloudBackup(token, record.cloudId)
    } catch (error) {
      // 云端已删除（404）时继续清理本机，避免残留条目反复报错；网络/鉴权错误仍需重试。
      if (!(error instanceof ApiError && error.status === 404)) throw error
    }
  }
  await removeLocal(record.key)
}
