import { updateManager } from './manager'
import { updateStore, type UpdateStore, LEASE_MS } from './store'
import { boundedRandom, DAY, repairClock, START_SPREAD } from './policy'
import { INSTALLED_COMPONENTS_KEY, readInstalledComponents } from './registry'
import { watchStore } from '../storage'
import type { InstalledComponent, UpdateResult, UpdateStatePatch } from './types'

export const UPDATE_ALARM = 'xtab-component-updates'
export type UpdateRequest = { type: 'componentUpdates'; action: 'status' | 'check' }
export type UpdateWakeRequest = { type: 'componentUpdatesOnline' }
interface SchedulerOptions {
  store: UpdateStore
  manager: typeof updateManager
  readInstalled: () => Promise<InstalledComponent[]>
  now: () => number
  random: () => number
  online: () => boolean
  arm: (when: number) => Promise<void>
  cancel: () => Promise<void>
}
/** 将恢复/到期/手动事件串行化；页面之间仍使用数据库租约。 */
export function createUpdateScheduler(options: SchedulerOptions) {
  const { store, manager, now, random, arm, cancel, online } = options
  let queue: Promise<unknown> = Promise.resolve()
  let disposed = false
  /** 生命周期末尾不再创建新 timer/alarm，已发出的请求仍按原租约完成。 */
  function serial<T>(operation: () => Promise<T>): Promise<T> {
    const pending = queue.then(operation)
    queue = pending.catch(() => undefined)
    return pending
  }
  /** 只修复/恢复一次性期限，不在启动或可见性回调里直接联网。 */
  async function restoreDeadline(reason: 'startup' | 'online'): Promise<void> {
    if (disposed) return
    if (!manager.enabled || !(await options.readInstalled()).length) {
      await cancel()
      return
    }
    const owner = crypto.randomUUID()
    let acquired = false
    let when = now() + LEASE_MS
    try {
      acquired = await store.acquireUpdateLease(owner, now())
      const state = await store.readUpdateState()
      if (!acquired) {
        when = Math.max(now() + 1000, state.lease?.expiresAt ?? when)
      } else if (!online()) {
        // 后台没有页面 online 通知时，也能在下一次恢复 alarm 识别新的联网周期。
        if (!state.offlineObserved && !(await store.commitUpdateResult(owner, state.revision, { offlineObserved: true })))
          throw new Error('离线状态未持久化')
        when = now() + START_SPREAD
      } else {
        const repaired = repairClock(state, now(), random())
        const patch: UpdateStatePatch = state.offlineObserved ? { offlineObserved: false } : {}
        if (repaired !== state)
          Object.assign(patch, {
            lastAttempt: repaired.lastAttempt,
            lastSuccess: repaired.lastSuccess,
            failureCount: 0,
            retryAfterUntil: 0,
            nextCheckAt: repaired.nextCheckAt,
            wakeScheduled: true,
          })
        else if (state.nextCheckAt <= now() && (!state.wakeScheduled || reason === 'online' || state.offlineObserved)) {
          // 标记持久化后，worker 在到期 alarm 唤醒时不会反复重新错峰。
          patch.nextCheckAt = Math.max(now() + Math.max(1000, Math.round(START_SPREAD * boundedRandom(random()))), state.retryAfterUntil)
          patch.wakeScheduled = true
        }
        if (Object.keys(patch).length && !(await store.commitUpdateResult(owner, state.revision, patch))) throw new Error('调度租约已失效')
        when = Math.max(now() + 1000, patch.nextCheckAt ?? state.nextCheckAt)
      }
    } finally {
      if (acquired) await store.releaseUpdateLease(owner).catch(() => undefined)
    }
    if (!disposed) await arm(when)
  }
  /** 事件错误只延后调度，不向组件界面抛网络错误。 */
  async function safeRestore(reason: 'startup' | 'online' = 'startup'): Promise<void> {
    try {
      await restoreDeadline(reason)
    } catch {
      if (!disposed) await arm(now() + START_SPREAD).catch(() => undefined)
    }
  }
  /** 一次性 alarm 被消费后先预留恢复唤醒，再允许管理器写租约或联网。 */
  async function prepareCheck(): Promise<InstalledComponent[]> {
    const installed = await options.readInstalled()
    if (manager.enabled && installed.length && !disposed) await arm(now() + LEASE_MS)
    return installed
  }
  return {
    restore: (reason: 'startup' | 'online' = 'startup') => serial(() => safeRestore(reason)),
    /** alarm/timer 到期仍通过统一门控；离线不请求也不清空旧索引。 */
    fire: () =>
      serial(async () => {
        if (disposed) return
        try {
          const installed = await prepareCheck()
          if (manager.enabled && installed.length && online() && (await store.readUpdateState()).offlineObserved)
            await restoreDeadline('online')
          await manager.checkUpdates('automatic', installed)
        } finally {
          await safeRestore()
        }
      }),
    /** 手动检查复用冷却和服务器退避，完成后同步下一次 alarm。 */
    check: () =>
      serial(async (): Promise<UpdateResult> => {
        try {
          return await manager.checkUpdates('manual', await prepareCheck())
        } finally {
          await safeRestore()
        }
      }),
    /** 查询不触发联网或重置期限。 */
    status: async () => manager.readUpdateStatus(await options.readInstalled()),
    dispose: async () => {
      disposed = true
      await queue
      await cancel()
    },
  }
}

/** sender.id 不能区分内容脚本/沙箱，更新入口额外限定宿主页面。 */
export function isTrustedUpdateSender(
  sender: chrome.runtime.MessageSender,
  runtime: Pick<typeof chrome.runtime, 'id' | 'getURL'>,
): boolean {
  if (sender.id !== runtime.id || !sender.url || sender.origin === 'null') return false
  try {
    const url = new URL(sender.url)
    url.search = ''
    url.hash = ''
    return ['newtab.html', 'popup.html'].some((path) => url.href === runtime.getURL(path))
  } catch {
    return false
  }
}
let scheduler: ReturnType<typeof createUpdateScheduler> | undefined
let cleanup: (() => void) | undefined
/** 扩展使用 alarm，网页使用一次性 timer；二者共享相同的持久化期限。 */
function currentScheduler() {
  if (scheduler) return scheduler
  let timer: ReturnType<typeof setTimeout> | undefined
  const extension = !!globalThis.chrome?.runtime?.id && !!globalThis.chrome?.alarms
  scheduler = createUpdateScheduler({
    store: updateStore,
    manager: updateManager,
    readInstalled: readInstalledComponents,
    now: Date.now,
    random: Math.random,
    online: () => globalThis.navigator?.onLine !== false,
    arm: async (when) => {
      if (extension) {
        await chrome.alarms.create(UPDATE_ALARM, { when })
        return
      }
      if (timer) clearTimeout(timer)
      timer = setTimeout(
        () => {
          void scheduler?.fire().catch(() => undefined)
        },
        Math.min(DAY, Math.max(1000, when - Date.now())),
      )
    },
    cancel: async () => {
      if (extension) await chrome.alarms.clear(UPDATE_ALARM)
      else if (timer) {
        clearTimeout(timer)
        timer = undefined
      }
    },
  })
  return scheduler
}
/** 顶层 alarm listener 调用此入口，不依赖异步初始化是否完成。 */
export async function handleUpdateAlarm(): Promise<void> {
  await currentScheduler().fire()
}
/** 接收可信页面请求；不接受组件列表、URL、公钥或期限等调用方参数。 */
export async function handleUpdateRequest(action: 'status' | 'check'): Promise<UpdateResult> {
  try {
    if (action === 'status') return await currentScheduler().status()
    if (action === 'check') return await currentScheduler().check()
  } catch {
    /* 注册表/存储暂不可读也不进入无锁联网路径。 */
  }
  return { status: 'unavailable', nextCheckAt: 0, candidates: [] }
}
/** 恢复启动期限并订阅已安装列表；网页卸载时由 stop 统一解绑。 */
export async function startUpdateScheduler(reason: 'startup' | 'online' = 'startup'): Promise<void> {
  const instance = currentScheduler()
  if (!cleanup) {
    const restore = () => {
      void instance.restore()
    }
    const online = () => {
      void instance.restore('online')
    }
    const visibility = () => {
      if (document.visibilityState === 'visible') restore()
    }
    const unwatch = watchStore((key) => {
      if (key === INSTALLED_COMPONENTS_KEY) restore()
    })
    globalThis.addEventListener?.('online', online)
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', visibility)
    cleanup = () => {
      unwatch()
      globalThis.removeEventListener?.('online', online)
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', visibility)
    }
  }
  await instance.restore(reason)
}
/** 页面卸载/HMR 释放监听和 timer；不清除持久化检查状态。 */
export async function stopUpdateScheduler(): Promise<void> {
  cleanup?.()
  cleanup = undefined
  const previous = scheduler
  scheduler = undefined
  await previous?.dispose()
}
