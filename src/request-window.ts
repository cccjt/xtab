import { readStore, writeStore } from './storage'

interface RequestWindow {
  nextAt: number
  retryAt: number
  failures: number
  version?: number
}
const PREFIX = 'requestWindow:'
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
