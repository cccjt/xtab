import { readStore, writeStore } from './storage'

interface RequestWindow {
  nextAt: number
  retryAt: number
  failures: number
  version?: number
  pendingUntil?: number
  owner?: string
}
const PREFIX = 'requestWindow:'
/** config 只合并正在进行的请求；成功或失败后下一次打开都可重新请求，不保留五分钟窗口。 */
export async function claimStartupRequest(): Promise<string | undefined> {
  const previous = await readStore<RequestWindow>(PREFIX + 'config')
  const now = Date.now()
  if (previous?.pendingUntil && previous.pendingUntil > now && previous.pendingUntil <= now + 30000) return undefined
  const owner = crypto.randomUUID()
  await writeStore(PREFIX + 'config', { nextAt: 0, retryAt: 0, failures: previous?.failures ?? 0, pendingUntil: now + 30000, owner })
  return owner
}
/** 只接纳当前持有者的结果，防止后台重启后旧响应清除新请求租约或回滚配置。 */
export async function ownsStartupRequest(owner: string): Promise<boolean> {
  return (await readStore<RequestWindow>(PREFIX + 'config'))?.owner === owner
}
/** 重试前在存储锁内续租，避免慢请求跨过原租约后被其他标签重复启动。 */
export async function renewStartupRequest(owner: string): Promise<boolean> {
  const previous = await readStore<RequestWindow>(PREFIX + 'config')
  if (previous?.owner !== owner) return false
  await writeStore(PREFIX + 'config', { ...previous, pendingUntil: Date.now() + 30000 })
  return true
}
/** 必须在协调器存储锁内完成；旧失败回执不能释放新标签页的请求。 */
export async function finishStartupRequest(owner: string, success: boolean): Promise<void> {
  if (await ownsStartupRequest(owner)) await finishRequestWindow('config', success, 0)
}
/** 在协调器队列/存储锁内预留请求，时间落盘后跨标签和后台重启仍共享。 */
export async function claimRequestWindow(key: string, force = false, dirtyVersion?: number): Promise<boolean> {
  const previous = await readStore<RequestWindow>(PREFIX + key)
  const now = Date.now()
  const newEdit = dirtyVersion !== undefined && dirtyVersion !== previous?.version
  // 系统时钟回拨不永久阻塞；未完成的请求最多保留三十秒租约。
  if (!force && !newEdit && previous) {
    if (previous.retryAt > now && previous.retryAt - now <= 300000) return false
    if (dirtyVersion === undefined && previous.nextAt > now && previous.nextAt - now <= 300000) return false
  }
  await writeStore(PREFIX + key, {
    nextAt: previous?.nextAt ?? 0,
    retryAt: now + 30000,
    failures: previous?.failures ?? 0,
    version: dirtyVersion,
  } satisfies RequestWindow)
  return true
}

/** 成功刷新共享窗口；失败指数退避，新的本地编辑和显式操作可立即再试。 */
export async function finishRequestWindow(key: string, success: boolean, interval: number): Promise<void> {
  const previous = await readStore<RequestWindow>(PREFIX + key)
  const failures = success ? 0 : Math.min((previous?.failures ?? 0) + 1, 5)
  await writeStore(PREFIX + key, {
    nextAt: success ? Date.now() + interval : 0,
    retryAt: success ? 0 : Date.now() + Math.min(300000, 30000 * 2 ** (failures - 1)),
    failures,
    version: previous?.version,
  } satisfies RequestWindow)
}
