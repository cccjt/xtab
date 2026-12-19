import { listStoreKeys, removeStore } from '../storage'
import { clearCardSnapshots } from '../../native/card-snapshot.js'
import { clearIconPreviews } from './icon-preview'
import { wallpaperStartup } from './wallpaper-startup'

/** 清空设置中除默认桌面缓存外，可额外勾选的浏览器端清理范围。 */
export interface ClearSettingsOptions {
  /** 清除本机登录会话（退出登录），不删除账号与云端数据。 */
  session?: boolean
  /** 清除本机组件草稿、草稿资源与商城提交草稿。 */
  drafts?: boolean
  /** 清除本机壁纸文件与壁纸/媒体资源缓存。 */
  media?: boolean
  /** 清除浏览器保存的本机组件备份目录授权与记录，不删除磁盘上的备份文件。 */
  backup?: boolean
}

/** 可选清理范围对应的浏览器存储键，集中维护便于测试与核对。 */
const SESSION_KEYS = ['session', 'browserSession', 'browserLogout', 'browserPreviousUser']
const DRAFT_DATABASES = ['xtab-script-drafts-v1', 'xtab-script-resources-v1']
const MEDIA_DATABASES = [
  'xtab-wallpapers',
  'xtab-wallpaper-v1',
  'xtab-static-media-v1',
  'xtab-remote-media-v1',
  'xtab-assets-v1',
]
const BACKUP_DATABASES = ['xtab-local-backup-v1']
/** 扩展全部本地数据库；用于重置账号时兜底清理未在 databases() 中列出的旧库。 */
const ALL_DATABASES = [
  ...DRAFT_DATABASES,
  ...MEDIA_DATABASES,
  ...BACKUP_DATABASES,
  'xtab-component-updates-v1',
  'xtab-plugin-packages-v1',
]

type RemoveStore = (key: string) => Promise<void>
type ClearDatabase = (name: string) => Promise<void>

export interface ClearScopeDeps {
  remove?: RemoveStore
  clearDatabase?: ClearDatabase
}

export interface FullClearDeps extends ClearScopeDeps {
  listKeys?: () => Promise<string[]>
  clearAllDatabases?: () => Promise<void>
  clearLocalStorage?: () => void
  clearCaches?: () => Promise<void>
}

/** 浏览器端 IndexedDB 逐库清空：已有连接可继续使用，不依赖 reload 关闭连接。 */
export function clearIndexedDatabase(name: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return Promise.resolve()
  return new Promise<void>((resolve) => {
    let finished = false
    const finish = () => {
      if (finished) return
      finished = true
      resolve()
    }
    let request: IDBOpenDBRequest
    try {
      request = indexedDB.open(name)
    } catch {
      finish()
      return
    }
    request.onupgradeneeded = () => {
      // 数据库不存在时中止创建，避免清空操作留下空库。
      try {
        request.transaction?.abort()
      } catch {
        /* 某些实现无法中止时由 onerror 结束。 */
      }
    }
    request.onerror = finish
    request.onblocked = finish
    request.onsuccess = () => {
      const db = request.result
      const stores = Array.from(db.objectStoreNames)
      if (!stores.length) {
        db.close()
        finish()
        return
      }
      try {
        const transaction = db.transaction(stores, 'readwrite')
        for (const store of stores) transaction.objectStore(store).clear()
        transaction.oncomplete = () => {
          db.close()
          finish()
        }
        transaction.onerror = () => {
          db.close()
          finish()
        }
        transaction.onabort = () => {
          db.close()
          finish()
        }
      } catch {
        db.close()
        finish()
      }
    }
  })
}

/** 枚举当前浏览器已存在的扩展数据库；不支持 databases() 时只回退到固定清单。 */
async function ownedIndexedDatabases(): Promise<string[]> {
  if (typeof indexedDB === 'undefined') return []
  const factory = indexedDB as IDBFactory & { databases?: () => Promise<Array<{ name?: string }>> }
  const names = new Set<string>(ALL_DATABASES)
  if (typeof factory.databases === 'function') {
    try {
      for (const item of await factory.databases()) {
        const name = item?.name || ''
        if (name.startsWith('xtab-') || name.startsWith('xtab-native:')) names.add(name)
      }
    } catch {
      /* 数据库枚举不可用时沿用固定清单。 */
    }
  }
  return [...names]
}

/** 清空全部扩展 IndexedDB 数据库中的记录（含内置组件命名空间隔离库）。 */
async function clearAllIndexedDatabases(clear: ClearDatabase = clearIndexedDatabase): Promise<void> {
  for (const name of await ownedIndexedDatabases()) await clear(name)
}

/** 清空浏览器 Cache Storage；失败不影响其他本地数据清理。 */
async function clearCacheStorage(): Promise<void> {
  const storage = (globalThis as { caches?: CacheStorage }).caches
  if (!storage || typeof storage.keys !== 'function') return
  try {
    for (const name of await storage.keys()) await storage.delete(name)
  } catch {
    /* Cache Storage 不可用时忽略。 */
  }
}

/** 清空当前扩展源的全部 localStorage，覆盖配色、退出检查点、卡片快照等页面缓存。 */
function clearLocalStorage(): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.clear()
  } catch {
    /* 隐私模式或存储被禁用时忽略。 */
  }
}

/** 清除本机登录会话相关记录，仅退出当前浏览器登录，不访问云端。 */
export async function clearSessionStorage(remove: RemoveStore = removeStore): Promise<void> {
  for (const key of SESSION_KEYS) await remove(key)
}

/** 清除本机组件草稿、草稿资源与商城提交草稿。 */
export async function clearDraftStorage(
  remove: RemoveStore = removeStore,
  clearDatabase: ClearDatabase = clearIndexedDatabase,
): Promise<void> {
  for (const name of DRAFT_DATABASES) await clearDatabase(name)
  await remove('pluginDrafts')
}

/** 清除本机壁纸文件、壁纸与媒体资源缓存。 */
export async function clearMediaCacheStorage(
  remove: RemoveStore = removeStore,
  clearDatabase: ClearDatabase = clearIndexedDatabase,
): Promise<void> {
  for (const name of MEDIA_DATABASES) await clearDatabase(name)
  await remove('mediaManifestV1')
}

/** 清除浏览器保存的本机备份目录授权与备份元信息，不触碰磁盘上的备份文件。 */
export async function clearLocalBackupStorage(
  remove: RemoveStore = removeStore,
  clearDatabase: ClearDatabase = clearIndexedDatabase,
): Promise<void> {
  for (const name of BACKUP_DATABASES) await clearDatabase(name)
  await remove('localComponentBackup')
}

/** 按勾选范围清理额外的浏览器端数据；未勾选的范围保持不变。 */
export async function clearOptionalLocalData(options: ClearSettingsOptions, deps: ClearScopeDeps = {}): Promise<void> {
  const remove = deps.remove ?? removeStore
  const clearDatabase = deps.clearDatabase ?? clearIndexedDatabase
  if (options.session) await clearSessionStorage(remove)
  if (options.drafts) await clearDraftStorage(remove, clearDatabase)
  if (options.media) await clearMediaCacheStorage(remove, clearDatabase)
  if (options.backup) await clearLocalBackupStorage(remove, clearDatabase)
}

/**
 * 清空设置默认范围：只清本机桌面缓存，保留会话、默认配置缓存与已安装组件；
 * 由宿主在清完后刷新页面，启动流程会用缓存的默认桌面重建当前桌面。
 */
export async function clearDesktopCache(userId?: string, remove: RemoveStore = removeStore): Promise<void> {
  const keys = ['guest']
  if (userId) keys.push(`user:${userId}`, `browserRecovery:${userId}`)
  await Promise.all(keys.map((key) => remove(key)))
  clearCardSnapshots()
  clearIconPreviews()
  wallpaperStartup()?.clear()
  try {
    localStorage.removeItem('sidebarColor')
  } catch {
    /* 隐私模式下存储不可写，忽略即可，不影响桌面缓存清理。 */
  }
}

/**
 * 重置账号的本地清理：删除除登录会话外的全部本地存储与缓存。
 * 保留 `session` 让刷新后仍保持登录，云端数据由后端接口清理。
 */
export async function clearAccountLocalCaches(deps: FullClearDeps = {}): Promise<void> {
  const remove = deps.remove ?? removeStore
  const listKeys = deps.listKeys ?? (() => listStoreKeys(''))
  const clearDatabase = deps.clearDatabase ?? clearIndexedDatabase
  let keys: string[] = []
  try {
    keys = await listKeys()
  } catch {
    keys = []
  }
  for (const key of keys) if (key !== 'session') await remove(key)
  clearCardSnapshots()
  clearIconPreviews()
  wallpaperStartup()?.clear()
  ;(deps.clearLocalStorage ?? clearLocalStorage)()
  await (deps.clearAllDatabases ?? (() => clearAllIndexedDatabases(clearDatabase)))()
  await (deps.clearCaches ?? clearCacheStorage)()
}

/** 清空设置：由宿主清默认桌面缓存、按勾选清理浏览器端数据并刷新。 */
export async function requestClearSettings(
  options: ClearSettingsOptions,
  service?: (name: string, params: Record<string, unknown>) => Promise<unknown>,
): Promise<void> {
  if (!service) throw Error('当前环境不支持清空设置，请重新加载页面后重试')
  await service('clearSettings', {
    options: {
      session: options.session === true,
      drafts: options.drafts === true,
      media: options.media === true,
      backup: options.backup === true,
    },
  })
}

/** 重置账号：由宿主清理本地所有缓存与云端所有数据，只保留登录会话并恢复默认配置。 */
export async function requestResetAccount(service?: (name: string, params: Record<string, unknown>) => Promise<unknown>): Promise<void> {
  if (!service) throw Error('当前环境不支持重置账号，请重新加载页面后重试')
  await service('resetAccount', {})
}
