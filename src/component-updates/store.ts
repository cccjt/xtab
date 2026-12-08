import { emptyCheckState } from './policy'
import type { UpdateState, UpdateStatePatch } from './types'

export const LEASE_MS = 60000
export type StateTransaction<T> = (state: UpdateState) => { state?: UpdateState; value: T }
export type TransactionAdapter = <T>(change: StateTransaction<T>) => Promise<T>
const PATCH_KEYS = new Set([
  'lastAttempt',
  'lastSuccess',
  'nextCheckAt',
  'retryAfterUntil',
  'failureCount',
  'index',
  'envelope',
  'etag',
  'wakeScheduled',
  'offlineObserved',
])

/** 数据库独立于个人配置；每个浏览器配置文件/扩展来源自然隔离。 */
export function indexedTransactions(name = 'xtab-component-updates-v1'): TransactionAdapter {
  return async <T>(change: StateTransaction<T>): Promise<T> => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name, 1)
      request.onupgradeneeded = () => request.result.createObjectStore('state')
      request.onerror = () => reject(request.error)
      request.onblocked = () => reject(new Error('组件更新存储被占用'))
      request.onsuccess = () => resolve(request.result)
    })
    // 回调中只做同步状态变换；事务提交后才对外返回成功。
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction('state', 'readwrite')
        const records = tx.objectStore('state')
        const request = records.get('global')
        let value: T
        let failure: unknown
        request.onsuccess = () => {
          try {
            const result = change(request.result ?? { ...emptyCheckState(), revision: 0 })
            value = result.value
            if (result.state) records.put(result.state, 'global')
          } catch (error) {
            failure = error
            tx.abort()
          }
        }
        tx.oncomplete = () => resolve(value)
        tx.onabort = () => reject(failure ?? tx.error ?? new Error('组件更新存储事务失败'))
        tx.onerror = () => {
          /* 由 abort 统一处理，避免提前报告提交完成。 */
        }
      })
    } finally {
      db.close()
    }
  }
}

/** 注入事务边界便于验证租约逻辑，生产始终使用原生 IndexedDB。 */
export function createUpdateStore(transaction: TransactionAdapter = indexedTransactions(), clock: () => number = Date.now) {
  return {
    /** 读取的是已提交快照，不在网络请求期间保留事务。 */
    readUpdateState(): Promise<UpdateState> {
      return transaction((state) => ({ value: state }))
    },
    /** 同源上下文竞争同一条记录；过期或时钟异常的租约可恢复。 */
    acquireUpdateLease(owner: string, now: number): Promise<boolean> {
      if (!owner || !Number.isSafeInteger(now) || now < 0) return Promise.resolve(false)
      return transaction((state) => {
        if (state.lease && state.lease.expiresAt > now && state.lease.expiresAt <= now + LEASE_MS) return { value: false }
        return { state: { ...state, revision: state.revision + 1, lease: { owner, expiresAt: now + LEASE_MS } }, value: true }
      })
    },
    /** revision 和租约双重校验，旧网络结果不能覆盖接管者的新结果。 */
    commitUpdateResult(owner: string, revision: number, patch: UpdateStatePatch): Promise<boolean> {
      return transaction((state) => {
        if (Object.keys(patch).some((key) => !PATCH_KEYS.has(key))) throw new Error('无效更新状态字段')
        if (state.lease?.owner !== owner || state.lease.expiresAt <= clock() || state.revision !== revision) return { value: false }
        return { state: { ...state, ...patch, revision: state.revision + 1 }, value: true }
      })
    },
    /** 只释放自己的租约；失败也不删除有效清单或退避时间。 */
    releaseUpdateLease(owner: string): Promise<void> {
      return transaction((state) => {
        if (state.lease?.owner !== owner) return { value: undefined }
        const next = { ...state, revision: state.revision + 1 }
        delete next.lease
        return { state: next, value: undefined }
      })
    },
  }
}
export type UpdateStore = ReturnType<typeof createUpdateStore>
export const updateStore = createUpdateStore()
export const { readUpdateState, acquireUpdateLease, commitUpdateResult, releaseUpdateLease } = updateStore
