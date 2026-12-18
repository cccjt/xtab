import type { Desktop } from './native-model'
import type { NotesSync } from './notes-sync'
export interface Remote {
  revision: number
  schemaVersion: 1 | 2
  snapshot: Desktop | null
  updatedAt: string | null
  md5?: string | null
  unchanged?: boolean
}
// 本地落盘时间独立于云端同步时间；本地元数据不进入远端快照协议。
export interface LocalDocument {
  snapshot: Desktop
  version: number
  baseRevision: number
  dirty: boolean
  seed?: boolean
  localSavedAt?: string
  lastSynced?: string
  /** 云端内容实际应用到本机的事件标记，仅供宿主弱提示去重。 */
  cloudUpdateId?: string
  error?: string
  /** 云端桌面快照无法解析：保留登录与本机内容，但暂停自动上传，避免覆盖仍可能恢复的云端数据。 */
  cloudBroken?: boolean
  authExpired?: boolean
  authNotice?: { id: string; message: string }
  loginSyncPending?: boolean
  /** 显式登录时的本机版本，后续编辑不能再被登录优先策略覆盖。 */
  loginSyncVersion?: number
  accountRecovery?: Desktop
  exitRecovery?: Desktop
  conflict?: Remote
  backup?: Desktop
  cloudMd5?: string
  /** 上次确认无本地编辑的配置摘要，不包含天气等运行数据，也不上传云端。 */
  syncedLayoutFingerprint?: string
  notesSync?: NotesSync
  /** 旧插件正文只迁移一次，标记不进入配置云快照。 */
  componentNotesMigrated?: string[]
}
/** 云端回退或双方同时变化均需要人工解决，不能以时间戳覆盖。 */
export function decideSync(
  local: Pick<LocalDocument, 'dirty' | 'baseRevision'>,
  remoteRevision: number,
): 'push' | 'pull' | 'conflict' | 'idle' {
  if (remoteRevision < local.baseRevision) return 'conflict'
  if (local.dirty) return remoteRevision === local.baseRevision ? 'push' : 'conflict'
  return remoteRevision > local.baseRevision ? 'pull' : 'idle'
}
