import { readStore, writeStore, watchStore, withStoreLock, readRecoveryDocuments, listStoreKeys, removeStore } from './storage'
import { listScriptDrafts } from './script-draft-store'
import { deletePluginPackage, listPluginPackageKeys } from '../native/plugin-package-store.js'

const KEY = 'pluginCacheCleanupV1'
const GRACE_MS = 6000
const DAY_MS = 24 * 60 * 60 * 1000
export const CACHE_CLEANUP_ALARM = 'xtab-cache-cleanup'
interface CleanupState {
  references: string[]
  pending: Record<string, number>
  sweepAfter?: string
  sweepAt?: number
  pollAfter?: string
  pollAt?: number
}
let timer: ReturnType<typeof setTimeout> | undefined
let enabled = true
let sweepNotBefore = 0

/** 递归收集桌面和文件夹里的运行包键，同组件多实例只占一份引用。 */
function desktopReferences(value: unknown, keys: Set<string>): void {
  if (!value || typeof value !== 'object') return
  const node = value as Record<string, any>
  if (typeof node.id === 'string') keys.add('instance:' + node.id)
  if (node.component === 'xtabScript') {
    const key = node.config?.pluginId || node.config?.scriptUid || node.config?.packageKey
    if (typeof key === 'string' && key) keys.add(key)
  }
  for (const list of [node.navConfig, node.children]) if (Array.isArray(list)) for (const child of list) desktopReferences(child, keys)
  // 冲突快照同样可被用户选择恢复，不能当成已废弃数据。
  for (const child of [node.snapshot, node.conflict, node.backup, node.accountRecovery, node.exitRecovery])
    if (child) desktopReferences(child, keys)
}

/** 任一引用来源读取失败即中止本轮，不能把读取失败误当成无人使用。 */
async function currentReferences(): Promise<Set<string>> {
  const [document, pages, drafts, legacy, recovery] = await Promise.all([
    readStore<{ snapshot?: unknown }>('guest'),
    readStore<{ id: string }[]>('pagePlugins'),
    listScriptDrafts(true),
    readStore<{ id: string }[]>('pluginDrafts'),
    readRecoveryDocuments(),
  ])
  const keys = new Set<string>()
  desktopReferences(document, keys)
  for (const document of recovery) desktopReferences(document, keys)
  for (const item of [...(pages || []), ...(legacy || []), ...drafts]) {
    if (item.id) keys.add(item.id)
    if ('pluginId' in item && typeof item.pluginId === 'string' && item.pluginId) keys.add(item.pluginId)
  }
  return keys
}

/** 延迟工作仅依赖本地数据；失败后保留持久队列，下一轮继续。 */
function schedule(delay: number): void {
  clearTimeout(timer)
  if (!enabled) return
  timer = setTimeout(
    () => {
      void reconcilePluginCaches().catch(() => schedule(60_000))
    },
    Math.max(1, delay),
  )
}

/** 撤销窗口后复核引用，并分批巡检历史孤包；引用读取失败时整轮中止。 */
export async function reconcilePluginCaches(): Promise<void> {
  await withStoreLock(async () => {
    const references = await currentReferences()
    const previous = await readStore<CleanupState>(KEY)
    const pending: Record<string, number> = Object.assign(Object.create(null), previous?.pending || {})
    const now = Date.now()
    for (const key of previous?.references || [])
      if (!key.startsWith('instance:') && !references.has(key) && !pending[key]) pending[key] = now + GRACE_MS
    for (const key of references) delete pending[key]
    // 先落盘待清理队列，页面中途关闭或 IDB 删除失败时不会遗失清理任务。
    const next: CleanupState = {
      references: [...references].sort(),
      pending,
      sweepAfter: previous?.sweepAfter || '',
      sweepAt: previous?.sweepAt || now + 60_000,
      pollAfter: previous?.pollAfter || '',
      pollAt: previous?.pollAt || now + 60_000,
    }
    if (JSON.stringify(next) !== JSON.stringify(previous)) await writeStore(KEY, next)
    let changed = false
    for (const [key] of Object.entries(pending)
      .filter(([, deadline]) => deadline <= now)
      .slice(0, 8)) {
      try {
        // 不持有设置锁等待下载；包锁忙时立即返回并保留重试任务。
        await deletePluginPackage(key, true)
        delete pending[key]
      } catch {
        pending[key] = now + 60_000
      }
      changed = true
    }
    if (changed) await writeStore(KEY, next)
    // 兜底发现从未进入引用队列的预览/失败导入/历史孤包；首轮延后一分钟，不占首屏。
    if (next.sweepAt! <= now && now >= sweepNotBefore) {
      const batch = await listPluginPackageKeys(next.sweepAfter, 8)
      for (const key of batch.keys) {
        if (references.has(key) || key in pending) continue
        try {
          await deletePluginPackage(key, true, now - DAY_MS)
        } catch {
          /* 使用中或下载中不推进删除队列，下一轮完整巡检重新核对年龄。 */
        }
      }
      next.sweepAfter = batch.next
      next.sweepAt = now + (batch.next ? 60_000 : DAY_MS)
      await writeStore(KEY, next)
    }
    // 轮询响应可重新获取；只回收 30 天未更新且桌面/恢复快照均无引用的实例缓存。
    if (next.pollAt! <= now && now >= sweepNotBefore) {
      const prefix = 'script-schedule:desktop:'
      const keys = (await listStoreKeys(prefix)).filter((key) => key > next.pollAfter!)
      const batch = keys.slice(0, 32)
      for (const key of batch) {
        const owner = key.slice(prefix.length).split(':')[0]
        if (!owner || references.has('instance:' + owner)) continue
        const record = await readStore<{ updatedAt?: number; failedAt?: number }>(key)
        const at = Math.max(record?.updatedAt || 0, record?.failedAt || 0)
        if (at < now - 30 * DAY_MS) await removeStore(key)
      }
      next.pollAfter = keys.length > batch.length ? batch.at(-1)! : ''
      next.pollAt = now + (next.pollAfter ? 60_000 : DAY_MS)
      await writeStore(KEY, next)
    }
    clearTimeout(timer)
    const deadlines = [...Object.values(pending), Math.max(next.sweepAt!, sweepNotBefore), Math.max(next.pollAt!, sweepNotBefore)]
    if (deadlines.length) schedule(Math.min(...deadlines) - Date.now())
  })
}

/** 宿主启动后台清理；桌面/网页插件落盘即跟踪，定期兜底草稿变化及中断任务。 */
export function startPluginCacheCleanup(): () => void {
  enabled = true
  // 已到期的持久巡检也延后；重开页面不能把历史扫描排在账号恢复/首帧之前。
  sweepNotBefore = Date.now() + 60_000
  const run = () => {
    void reconcilePluginCaches().catch(() => schedule(60_000))
  }
  const unwatch = watchStore((key) => {
    if (['guest', 'pagePlugins', 'pluginDrafts'].includes(key)) run()
  })
  const periodic = setInterval(run, 60_000)
  run()
  return () => {
    enabled = false
    unwatch()
    clearInterval(periodic)
    clearTimeout(timer)
  }
}
