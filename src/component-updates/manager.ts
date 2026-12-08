import { HOST_COMPONENT_SDK, MAX_INDEX_BYTES, UPDATE_INDEX_URL, UPDATE_KEYS } from './config'
import { canCheck, emptyCheckState, MAX_SERVER_DELAY, nextAutomaticAt, repairClock, retryAt } from './policy'
import { selectUpdates, verifyIndex } from './manifest'
import { updateStore, type UpdateStore } from './store'
import type {
  ComponentIndex,
  InstalledComponent,
  SignedIndex,
  TrustedKey,
  UpdateResult,
  UpdateState,
  UpdateStatePatch,
  UpdateTrigger,
} from './types'

interface ManagerOptions {
  store: UpdateStore
  keys: TrustedKey[]
  url: string
  hostSdk: number
  fetch: typeof fetch
  now: () => number
  random: () => number
  online: () => boolean
}
interface Outcome {
  status: UpdateResult['status']
  state: UpdateState
  index?: ComponentIndex
}
/** 尊重有效 Retry-After，同时拒绝异常远期值破坏本机调度。 */
export function parseRetryAfter(value: string | null, now: number): number {
  if (!value) return 0
  const until = /^\d+$/.test(value.trim()) ? now + Number(value) * 1000 : Date.parse(value)
  return Number.isFinite(until) ? Math.max(now, Math.min(now + MAX_SERVER_DELAY, until)) : 0
}
/** 流式读取有界信封，不能依赖服务器提供正确 Content-Length。 */
async function readEnvelope(response: Response): Promise<SignedIndex> {
  if (Number(response.headers.get('Content-Length')) > MAX_INDEX_BYTES || !response.body) throw new Error('清单响应过大或为空')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > MAX_INDEX_BYTES) throw new Error('清单响应过大')
      chunks.push(value)
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined)
    throw error
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
}
/** 所有页面共用同一门控，跨上下文由存储租约保护，进程内再合并 Promise。 */
export function createUpdateManager(options: ManagerOptions) {
  const { store, keys, url, hostSdk, now, random, online } = options
  const enabled =
    url === UPDATE_INDEX_URL &&
    keys.some((key) => key.keyId && key.jwk.kty === 'EC' && key.jwk.crv === 'P-256' && key.jwk.x && key.jwk.y && !key.jwk.d)
  let inFlight: Promise<Outcome> | undefined
  /** 重新验证缓存，数据库里的裸 index 不能单独成为信任根。 */
  async function cached(state: UpdateState): Promise<ComponentIndex | undefined> {
    if (!state.envelope) return undefined
    try {
      return await verifyIndex(state.envelope, keys, state.index?.revision ?? 0)
    } catch {
      return undefined
    }
  }
  /** 存储暂不可读时保持静默，不降级为无锁网络请求。 */
  async function snapshot(status: UpdateResult['status']): Promise<Outcome> {
    try {
      const state = await store.readUpdateState()
      return { status, state, index: await cached(state) }
    } catch {
      return { status: 'unavailable', state: { ...emptyCheckState(), revision: 0 } }
    }
  }
  /** 候选按每个调用者的已安装快照筛选，不共享第一个调用者的组件列表。 */
  function result(outcome: Outcome, installed: InstalledComponent[]): UpdateResult {
    const candidates = outcome.index ? selectUpdates(outcome.index, installed, hostSdk) : []
    const status = outcome.status === 'current' && candidates.length ? 'available' : outcome.status
    return { status, nextCheckAt: outcome.state.nextCheckAt, candidates }
  }
  /** 一轮网络工作只持有一个租约；提前写入退避期限以覆盖 worker 突然终止。 */
  async function run(trigger: UpdateTrigger): Promise<Outcome> {
    const owner = crypto.randomUUID()
    let acquired = false
    let state: UpdateState | undefined
    let valid: ComponentIndex | undefined
    let revision = 0
    let retryAfter = 0
    try {
      acquired = await store.acquireUpdateLease(owner, now())
      if (!acquired) return snapshot('deferred')
      state = await store.readUpdateState()
      revision = state.revision
      valid = await cached(state)
      const repaired = repairClock(state, now(), random())
      if (repaired !== state) {
        const patch: UpdateStatePatch = {
          lastAttempt: repaired.lastAttempt,
          lastSuccess: repaired.lastSuccess,
          nextCheckAt: repaired.nextCheckAt,
          retryAfterUntil: repaired.retryAfterUntil,
          failureCount: repaired.failureCount,
        }
        if (!(await store.commitUpdateResult(owner, revision, patch))) throw new Error('检查租约已失效')
        return { status: 'deferred', state: repaired, index: valid }
      }
      if (!canCheck(state, trigger, now(), online())) return { status: online() ? 'deferred' : 'offline', state, index: valid }
      const failures = Math.min(5, state.failureCount + 1)
      const attempt: UpdateStatePatch = {
        lastAttempt: now(),
        failureCount: failures,
        nextCheckAt: retryAt(now(), failures, random(), state.retryAfterUntil),
        wakeScheduled: false,
      }
      if (!(await store.commitUpdateResult(owner, revision, attempt))) throw new Error('检查状态未持久化')
      state = { ...state, ...attempt }
      revision++
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 20000)
      let envelope: SignedIndex | undefined
      let etag = state.etag
      try {
        // 仅 304 且缓存缺失时允许一次无条件恢复，不添加随机 query。
        for (let recovery = 0; recovery < 2; recovery++) {
          const headers: Record<string, string> = { Accept: 'application/json' }
          if (recovery === 0 && valid && state.etag) headers['If-None-Match'] = state.etag
          const response = await options.fetch(url, {
            method: 'GET',
            credentials: 'omit',
            redirect: 'error',
            headers,
            signal: controller.signal,
          })
          if (response.status === 304) {
            if (valid) break
            if (recovery === 0) continue
            throw new Error('缺少有效缓存')
          }
          if (!response.ok) {
            if (response.status === 429 || response.status === 503) retryAfter = parseRetryAfter(response.headers.get('Retry-After'), now())
            void response.body?.cancel().catch(() => undefined)
            throw new Error('组件索引不可用')
          }
          envelope = await readEnvelope(response)
          valid = await verifyIndex(envelope, keys, state.index?.revision ?? 0)
          etag = response.headers.get('ETag') ?? undefined
          break
        }
      } finally {
        clearTimeout(timer)
      }
      if (!valid) throw new Error('没有可信组件索引')
      const success: UpdateStatePatch = {
        lastSuccess: now(),
        nextCheckAt: nextAutomaticAt(now(), random()),
        failureCount: 0,
        retryAfterUntil: 0,
        index: valid,
        etag,
        ...(envelope ? { envelope } : {}),
      }
      if (!(await store.commitUpdateResult(owner, revision, success))) throw new Error('检查结果未持久化')
      return { status: 'current', state: { ...state, ...success }, index: valid }
    } catch {
      if (acquired && state) {
        // 异常不能清除旧清单；只尝试延后期限，失败时仍有请求前的持久化保护。
        const patch: UpdateStatePatch = {
          retryAfterUntil: Math.max(state.retryAfterUntil, retryAfter),
          nextCheckAt: Math.max(state.nextCheckAt, retryAfter),
        }
        await store.commitUpdateResult(owner, revision, patch).catch(() => false)
      }
      return snapshot('unavailable')
    } finally {
      if (acquired) await store.releaseUpdateLease(owner).catch(() => undefined)
    }
  }
  return {
    enabled,
    /** 状态查询只读，不偷偷发起版本请求。 */
    async readUpdateStatus(installed: InstalledComponent[] = []): Promise<UpdateResult> {
      if (!enabled) return { status: 'disabled', nextCheckAt: 0, candidates: [] }
      return result(await snapshot('current'), installed)
    },
    /** 没有动态组件时不检查；显式市场目录加载是独立接口。 */
    async checkUpdates(trigger: UpdateTrigger, installed: InstalledComponent[]): Promise<UpdateResult> {
      if (!enabled) return { status: 'disabled', nextCheckAt: 0, candidates: [] }
      if (!installed.length) return result(await snapshot('current'), installed)
      if (!online()) return result(await snapshot('offline'), installed)
      if (!inFlight)
        inFlight = run(trigger).finally(() => {
          inFlight = undefined
        })
      return result(await inFlight, installed)
    },
  }
}
export const updateManager = createUpdateManager({
  store: updateStore,
  keys: UPDATE_KEYS,
  url: UPDATE_INDEX_URL,
  hostSdk: HOST_COMPONENT_SDK,
  fetch: (...args) => fetch(...args),
  now: Date.now,
  random: Math.random,
  online: () => globalThis.navigator?.onLine !== false,
})
export const { checkUpdates, readUpdateStatus } = updateManager
