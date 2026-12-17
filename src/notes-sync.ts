import { api, ApiError } from './auth'
import { createDesktop, validateDesktop, LEGACY_NOTES_MIGRATED, type Desktop, type Json } from './native-model'
import type { LocalDocument } from './sync'
import { withoutLocalDraftPreviews } from './local-draft-desktop'

export interface NotesRemote {
  revision: number
  notes: Json[] | null
  md5?: string | null
  unchanged?: boolean
  updatedAt?: string | null
}
export interface NotesSync {
  initialized: boolean
  baseRevision: number
  dirty: boolean
  cloudMd5?: string
  legacyFingerprint?: string
  /** 旧云端正文已接入本地，但独立数据接口尚未确认保存，期间禁止清理配置副本。 */
  legacyPending?: boolean
  error?: string
  conflict?: NotesRemote
  lastSynced?: string
}
/** 对象字段排序后比较，后端 JSON 键顺序变化不算用户编辑。 */
export function stable(value: unknown): string {
  return JSON.stringify(value, (_key, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
      : item,
  )
}
/** 稳定摘要用于去重迁移，不保存另一份完整的旧正文。 */
async function fingerprint(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(stable(value)))
  return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('')
}
/** 本地表内部同步标记不属于用户备忘录文件。 */
export function noteRows(snapshot: Desktop): Json[] {
  return snapshot.notes.filter((row) => row && typeof row === 'object' && !Array.isArray(row) && row._meta !== 'sync')
}
/** 桌面云快照只保留布局；清理已经迁移过的旧备忘录副本和摘要。 */
export function withoutNotes(snapshot: Desktop): Desktop {
  const value = validateDesktop(snapshot)
  value.notes = []
  delete value.storage['db:notes']
  const visit = (items: Json[]) => {
    for (const item of items) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      if (Array.isArray(item.children)) visit(item.children)
      const c = item.config
      if (
        !c ||
        typeof c !== 'object' ||
        Array.isArray(c) ||
        !(
          c.pluginId === 'p-32d72fc788094a7ca827f910' ||
          (c.builtinTemplate === 'notes' && (c.xtabNotesMigrated || c[LEGACY_NOTES_MIGRATED]))
        )
      )
        continue
      for (const name of ['scriptData', 'scriptStorage', 'nativeStorage']) {
        const data = c[name]
        if (!data || typeof data !== 'object' || Array.isArray(data)) continue
        for (const key of Object.keys(data))
          if (['notes:v1', 'notes', 'addedNotes', 'newtab:v2:notes'].includes(key) || key.startsWith('note:')) delete data[key]
      }
    }
  }
  for (const group of value.navConfig) if (Array.isArray(group.children)) visit(group.children)
  return value
}
/** 只有实际正文或元数据变化才标记备忘录待同步。 */
export function notesChanged(before: Desktop, after: Desktop): boolean {
  return stable(noteRows(before)) !== stable(noteRows(after))
}
/** 本地编辑判断保留有效桌面状态；废弃标记已由快照校验统一清理。 */
function localContent(snapshot: Desktop): Desktop {
  return withoutNotes(snapshot)
}
/** 天气数据（包括手动选城）不属于配置编辑，不触发云冲突或骨架上传。 */
function layoutContent(snapshot: Desktop): Desktop {
  const value = withoutLocalDraftPreviews(localContent(snapshot))
  for (const key of ['weather', 'weather-list', 'weather-default-city', 'xtab-city']) delete value.storage[key]
  return value
}
/** 配置摘要沿用实际编辑判断，跨重启识别改回原样的配置，只存摘要不复制整份桌面。 */
export async function layoutFingerprint(snapshot: Desktop): Promise<string> {
  return fingerprint(layoutContent(snapshot))
}
/** 判断需要本地保存的变化；云同步是否待上传由配置基线单独判断。 */
export function desktopChanged(before: Desktop, after: Desktop): boolean {
  return notesChanged(before, after) || stable(localContent(before)) !== stable(localContent(after))
}
/** 所有修改入口使用同一规则，备忘录编辑不把桌面布局标记为待上传。 */
export async function markChanges(document: LocalDocument, next: Desktop): Promise<void> {
  if (notesChanged(document.snapshot, next)) {
    document.notesSync ??= { initialized: false, baseRevision: 0, dirty: false }
    document.notesSync.dirty = true
  }
  // 旧文档只有明确无修改时才能建立基线，不能把未知的待上传编辑当作已同步。
  if (!document.dirty && !document.syncedLayoutFingerprint) document.syncedLayoutFingerprint = await layoutFingerprint(document.snapshot)
  if (document.syncedLayoutFingerprint) document.dirty = (await layoutFingerprint(next)) !== document.syncedLayoutFingerprint
  else if (stable(layoutContent(document.snapshot)) !== stable(layoutContent(next))) document.dirty = true
}
/** 校验独立响应，禁止把异常空正文或旧版错误响应当作迁移成功。 */
function valid(value: NotesRemote, state: NotesSync): NotesRemote {
  if (!value || !Number.isSafeInteger(value.revision) || value.revision < 0) throw Error('备忘录接口响应无效')
  if (value.notes === null) {
    if (
      value.unchanged !== true ||
      value.revision !== state.baseRevision ||
      value.md5 !== state.cloudMd5 ||
      !value.md5 ||
      !/^[a-f0-9]{32}$/.test(value.md5)
    )
      throw Error('备忘录摘要响应无效')
  } else {
    const sample = createDesktop()
    sample.notes = value.notes
    value.notes = noteRows(validateDesktop(sample))
  }
  if (value.revision === 0 && value.notes?.length) throw Error('备忘录版本无效')
  return value
}
/** 迁移旧桌面中的正文；同 ID 不同内容生成副本，不能静默丢掉其中一份。 */
async function mergeLegacy(local: Json[], legacy: Json[]): Promise<Json[]> {
  const rows = new Map(local.map((row) => [String((row as Record<string, Json>).id), row]))
  for (const row of legacy) {
    const note = row as Record<string, Json>,
      id = String(note.id),
      current = rows.get(id)
    if (!current) rows.set(id, row)
    else if (stable(current) !== stable(row)) {
      // 用原内容摘要生成稳定副本 ID，重试迁移不能重复生成副本。
      const copyId = 'migration-' + (await fingerprint(row))
      if (!rows.has(copyId)) rows.set(copyId, { ...note, id: copyId, title: String(note.title || '') + '（旧桌面副本）' })
    }
  }
  return [...rows.values()]
}
/** 独立同步备忘录，失败只更新错误状态，正文继续留在本地。 */
export async function syncNotes(
  document: LocalDocument,
  token: string,
  legacy: Json[] = [],
  choice?: 'local' | 'cloud',
  overwriteCloud = false,
): Promise<void> {
  const state = (document.notesSync ??= { initialized: false, baseRevision: 0, dirty: noteRows(document.snapshot).length > 0 })
  const call = (body?: unknown, query?: Record<string, string>) => api<NotesRemote>('/xtab/notes', token, body, query)
  try {
    // 先保留旧正文，再访问独立接口；网络失败后的直接提交也不能丢失唯一副本。
    let rows = noteRows(document.snapshot)
    if (legacy.length) {
      const digest = await fingerprint(legacy)
      if (state.legacyFingerprint !== digest) {
        state.legacyPending = true
        // 本地已有相同正文也必须确认独立云端已保存，不能仅凭 initialized 清理旧副本。
        state.dirty = true
        rows = await mergeLegacy(rows, legacy)
        if (stable(rows) !== stable(noteRows(document.snapshot))) {
          const next = validateDesktop({ ...document.snapshot, notes: rows })
          document.backup = validateDesktop(document.snapshot)
          document.snapshot = next
          document.version++
          state.dirty = true
        }
        state.legacyFingerprint = digest
      }
    }
    const remote = valid(
      await call(
        undefined,
        !choice && state.initialized && state.cloudMd5
          ? { knownMd5: state.cloudMd5, knownRevision: String(state.baseRevision) }
          : undefined,
      ),
      state,
    )
    let action: 'push' | 'pull' | 'idle' | 'conflict'
    if (state.initialized && remote.revision < state.baseRevision) action = 'conflict'
    else if (remote.notes && stable(rows) === stable(remote.notes)) action = 'idle'
    else if (!state.initialized) action = remote.revision === 0 ? 'push' : rows.length ? 'conflict' : 'pull'
    else
      action =
        remote.revision < state.baseRevision
          ? 'conflict'
          : state.dirty
            ? remote.revision === state.baseRevision
              ? 'push'
              : 'conflict'
            : remote.revision > state.baseRevision
              ? 'pull'
              : 'idle'
    // 登录时云端有配置：云端有便签才覆盖本机，云端为空时保留本机便签并上传，避免丢失个人内容。
    if (overwriteCloud && !choice) action = remote.notes?.length ? 'pull' : rows.length ? 'push' : 'idle'
    if (choice) {
      if (choice === 'cloud' && !remote.notes) throw Error('没有可恢复的云端备忘录')
      document.backup = validateDesktop(document.snapshot)
      action = choice === 'local' ? 'push' : 'pull'
    }
    if (action === 'conflict') {
      state.conflict = remote
      state.error = '备忘录在其他设备上也有修改，请选择保留本机或云端'
      return
    }
    let confirmed = remote
    if (action === 'push') {
      confirmed = valid(await call({ baseRevision: remote.revision, notes: rows }), { ...state, cloudMd5: undefined })
      if (confirmed.revision !== remote.revision + 1 || stable(confirmed.notes) !== stable(rows))
        throw Error('备忘录保存回执与本次提交不一致')
    }
    if (action === 'pull') {
      const candidate = { ...document.snapshot, notes: remote.notes!, storage: { ...document.snapshot.storage } }
      delete candidate.storage['db:notes']
      const next = validateDesktop(candidate)
      document.backup = validateDesktop(document.snapshot)
      document.snapshot = next
      document.version++
      document.localSavedAt = new Date().toISOString()
    }
    state.initialized = true
    delete state.legacyPending
    state.baseRevision = confirmed.revision
    state.cloudMd5 = confirmed.md5 || undefined
    state.dirty = false
    state.lastSynced = new Date().toISOString()
    delete state.error
    delete state.conflict
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) document.authExpired = true
    state.error = '备忘录同步失败：' + (e instanceof Error ? e.message : '服务不可用')
    if (e instanceof ApiError && e.status === 409) {
      try {
        state.conflict = valid(await call(), state)
      } catch {
        /* 下次读取时继续检测冲突。 */
      }
    }
  }
}
