import { portableDesktop, validateDesktop, type Desktop, type Json } from './native-model'
import { scriptStorageKey } from './script-storage'
import { readStore, writeStore, removeStore } from './storage'

type Item = Record<string, Json>

/** 只沿桌面分组和文件夹查找真实脚本，不能把业务数据里的伪组件当作存储目标。 */
function scripts(snapshot: Desktop): Item[] {
  const result: Item[] = []
  const visit = (children: Json | undefined) => {
    if (!Array.isArray(children)) return
    for (const value of children) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue
      if (value.type === 'component' && value.component === 'xtabScript') result.push(value)
      else if (value.type === 'folder') visit(value.children)
    }
  }
  for (const group of snapshot.navConfig) visit(group.children)
  return result
}

/** 独立记录必须保持 JSON 对象；损坏记录不能退回旧快照而导出过期数据。 */
function values(value: unknown): Record<string, Json> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('脚本本地存储数据损坏，已保留原数据')
  return value as Record<string, Json>
}

/** 按稳定顺序取得组件锁，与脚本本地读改写串行，避免导入中途相互覆盖。 */
async function locked<T>(keys: string[], operation: () => Promise<T>): Promise<T> {
  const locks = globalThis.navigator?.locks
  if (!locks) return operation()
  const enter = async (index: number): Promise<T> =>
    index === keys.length ? operation() : await locks.request(keys[index]!, () => enter(index + 1))
  return enter(0)
}

/** 仅补入本机组件数据；不读取会话、令牌、云存储或轮询缓存。 */
async function hydrate(snapshot: Desktop, componentNotesMigrated: readonly string[] = []): Promise<Desktop> {
  const migrated = new Set(componentNotesMigrated)
  for (const item of scripts(snapshot)) {
    const component = String(item.scriptStorageId || item.id)
    const saved = await readStore(scriptStorageKey(component))
    const config = item.config && typeof item.config === 'object' && !Array.isArray(item.config) ? item.config : {}
    config.scriptStorage = values(saved === undefined ? (config.scriptStorage === undefined ? {} : config.scriptStorage) : saved)
    // 已迁移正文以独立数据为准，空列表也覆盖旧记录，避免备份恢复时复活已删除条目。
    if (migrated.has(component)) {
      const prefix = component + ':'
      const notes = snapshot.notes
        .filter((row): row is Item => Boolean(row && typeof row === 'object' && !Array.isArray(row) && String(row.id).startsWith(prefix)))
        .map((row) => ({ ...row, id: String(row.id).slice(prefix.length) }))
      config.scriptStorage = { ...config.scriptStorage, 'notes:v1': { version: 1, notes } }
    }
    item.config = config
  }
  return validateDesktop(snapshot)
}

/** 导出副本保留现有可移植桌面规则，并嵌入最新独立本地记录。 */
export async function exportScriptBackup(snapshot: Desktop, componentNotesMigrated: readonly string[] = []): Promise<Desktop> {
  const copy = portableDesktop(snapshot)
  // 多页入口可能引用同一存储，重复取得同名锁会死锁。
  const keys = [...new Set(scripts(copy).map((item) => scriptStorageKey(String(item.scriptStorageId || item.id))))].sort()
  return locked(keys, () => hydrate(copy, componentNotesMigrated))
}

/** 扩展以一次写入替换全部记录；网页逐项写入并由外层事务负责回滚。 */
async function writeRecords(records: Record<string, unknown>): Promise<void> {
  if (!Object.keys(records).length) return
  if (globalThis.chrome?.storage?.local) {
    await chrome.storage.local.set(records)
    return
  }
  for (const [key, value] of Object.entries(records)) await writeStore(key, value)
}

/** 恢复原有记录和原本不存在的键，不能把缺失状态变成空对象。 */
async function rollback(records: Record<string, unknown>): Promise<void> {
  const existing = Object.fromEntries(Object.entries(records).filter(([, value]) => value !== undefined))
  const missing = Object.keys(records).filter((key) => records[key] === undefined)
  const errors: unknown[] = []
  if (globalThis.chrome?.storage?.local) {
    try {
      await writeRecords(existing)
    } catch (error) {
      errors.push(error)
    }
  } else {
    for (const [key, value] of Object.entries(existing)) {
      try {
        await writeStore(key, value)
      } catch (error) {
        errors.push(error)
      }
    }
  }
  if (missing.length) {
    try {
      if (globalThis.chrome?.storage?.local) await chrome.storage.local.remove(missing)
      else for (const key of missing) await removeStore(key)
    } catch (error) {
      errors.push(error)
    }
  }
  if (errors.length) throw Error('导入失败，原脚本数据未能完整恢复；请保留备份并检查浏览器存储空间或权限。')
}

/** 记录恢复和桌面提交作为一次操作；任一步失败时恢复独立数据并向调用者抛错。 */
export async function restoreScriptBackup<T>(
  snapshot: Desktop,
  commit: (snapshot: Desktop, previous?: Desktop) => Promise<T>,
  current?: Desktop,
): Promise<T> {
  const copy = validateDesktop(snapshot)
  const previous = current ? validateDesktop(current) : undefined
  const records: Record<string, unknown> = {}
  for (const item of scripts(copy)) {
    const config = item.config && typeof item.config === 'object' && !Array.isArray(item.config) ? item.config : {}
    records[scriptStorageKey(String(item.scriptStorageId || item.id))] = values(
      config.scriptStorage === undefined ? {} : config.scriptStorage,
    )
  }
  const keys = [
    ...new Set([
      ...Object.keys(records),
      ...scripts(previous ?? copy).map((item) => scriptStorageKey(String(item.scriptStorageId || item.id))),
    ]),
  ].sort()
  return locked(keys, async () => {
    const old: Record<string, unknown> = {}
    for (const key of Object.keys(records)) old[key] = await readStore(key)
    const backup = previous ? await hydrate(previous) : undefined
    try {
      await writeRecords(records)
      return await commit(copy, backup)
    } catch (error) {
      await rollback(old)
      throw error
    }
  })
}
