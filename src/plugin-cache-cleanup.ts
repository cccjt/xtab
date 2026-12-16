import { readStore, writeStore, watchStore, withStoreLock } from './storage'
import { listScriptDrafts } from './script-draft-store'
import { deletePluginPackage } from '../native/plugin-package-store.js'

const KEY = 'pluginCacheCleanupV1'
const GRACE_MS = 6000
interface CleanupState {
  references: string[]
  pending: Record<string, number>
}
let timer: ReturnType<typeof setTimeout> | undefined
let enabled = true

/** 递归收集桌面和文件夹里的运行包键，同组件多实例只占一份引用。 */
function desktopReferences(value: unknown, keys: Set<string>): void {
  if (!value || typeof value !== 'object') return
  const node = value as Record<string, any>
  if (node.component === 'xtabScript') {
    const key = node.config?.pluginId || node.config?.scriptUid || node.config?.packageKey
    if (typeof key === 'string' && key) keys.add(key)
  }
  for (const list of [node.navConfig, node.children]) if (Array.isArray(list)) for (const child of list) desktopReferences(child, keys)
}

/** 任一引用来源读取失败即中止本轮，不能把读取失败误当成无人使用。 */
async function currentReferences(): Promise<Set<string>> {
  const [document, pages, drafts, legacy] = await Promise.all([
    readStore<{ snapshot?: unknown }>('guest'),
    readStore<{ id: string }[]>('pagePlugins'),
    listScriptDrafts(true),
    readStore<{ id: string }[]>('pluginDrafts'),
  ])
  const keys = new Set<string>()
  desktopReferences(document?.snapshot, keys)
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

/** 只清理曾被使用、现已无引用的包；六秒撤销窗口后重新核对所有引用。 */
export async function reconcilePluginCaches(): Promise<void> {
  await withStoreLock(async () => {
    const references = await currentReferences()
    const previous = await readStore<CleanupState>(KEY)
    const pending: Record<string, number> = Object.assign(Object.create(null), previous?.pending || {})
    const now = Date.now()
    for (const key of previous?.references || []) if (!references.has(key) && !pending[key]) pending[key] = now + GRACE_MS
    for (const key of references) delete pending[key]
    // 先落盘待清理队列，页面中途关闭或 IDB 删除失败时不会遗失清理任务。
    const next = { references: [...references].sort(), pending }
    if (JSON.stringify(next) !== JSON.stringify(previous)) await writeStore(KEY, next)
    let changed = false
    for (const [key, deadline] of Object.entries(pending)) {
      if (deadline > now) continue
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
    clearTimeout(timer)
    const deadlines = Object.values(pending)
    if (deadlines.length) schedule(Math.min(...deadlines) - Date.now())
  })
}

/** 宿主启动后台清理；桌面/网页插件落盘即跟踪，定期兜底草稿变化及中断任务。 */
export function startPluginCacheCleanup(): () => void {
  enabled = true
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
