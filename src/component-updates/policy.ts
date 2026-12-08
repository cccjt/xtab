import type { UpdateCheckState, UpdateTrigger } from './types'

export const HOUR = 3600000
export const DAY = 24 * HOUR
export const COOLDOWN = 60000
export const START_SPREAD = 300000
export const MAX_SERVER_DELAY = 30 * DAY

/** 注入随机值，使错峰策略可重复验证。 */
export function boundedRandom(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0.5
}
/** 无效系统时间直接拒绝，避免持久化 NaN 形成忙循环。 */
function validNow(now: number): number {
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('无效检查时间')
  return now
}
/** 新装状态不包含任何虚构的成功记录。 */
export function emptyCheckState(): UpdateCheckState {
  return { lastAttempt: 0, lastSuccess: 0, nextCheckAt: 0, retryAfterUntil: 0, failureCount: 0 }
}
/** 成功后全局约六小时检查一次，客户端各自错峰。 */
export function nextAutomaticAt(now: number, random: number): number {
  return validNow(now) + Math.round(6 * HOUR * (0.8 + 0.4 * boundedRandom(random)))
}
/** 失败逐级退避；客户端间隔上限一天，服务器要求可更长。 */
export function retryAt(now: number, failures: number, random: number, retryAfter = 0): number {
  const steps = [300000, 900000, HOUR, 6 * HOUR, DAY]
  const count = Number.isFinite(failures) ? Math.max(1, Math.floor(failures)) : 1
  const delay = Math.min(DAY, Math.round(steps[Math.min(count - 1, 4)] * (0.8 + 0.4 * boundedRandom(random))))
  return Math.max(validNow(now) + delay, Number.isFinite(retryAfter) ? retryAfter : 0)
}
/** 所有触发入口共用门控；手动仅能提前正常周期。 */
export function canCheck(state: UpdateCheckState, trigger: UpdateTrigger, now: number, online: boolean): boolean {
  if (!online || !Number.isSafeInteger(now) || now < 0) return false
  if (state.lastAttempt > 0 && now - state.lastAttempt < COOLDOWN) return false
  if (now < state.retryAfterUntil) return false
  return (trigger === 'manual' && state.failureCount === 0) || now >= state.nextCheckAt
}
/** 显著时钟倒退/损坏期限只修正一次；调用方必须原子持久化结果。 */
export function repairClock<T extends UpdateCheckState>(state: T, now: number, random: number): T {
  validNow(now)
  const times = [state.lastAttempt, state.lastSuccess, state.nextCheckAt, state.retryAfterUntil]
  const broken =
    times.some((t) => !Number.isSafeInteger(t) || t < 0) ||
    state.lastAttempt > now + COOLDOWN ||
    state.lastSuccess > now + COOLDOWN ||
    state.nextCheckAt > now + MAX_SERVER_DELAY + DAY ||
    state.retryAfterUntil > now + MAX_SERVER_DELAY + DAY
  if (!broken) return state
  return {
    ...state,
    lastAttempt: now,
    lastSuccess: Math.min(now, Math.max(0, state.lastSuccess || 0)),
    nextCheckAt: now + Math.max(COOLDOWN, Math.round(START_SPREAD * boundedRandom(random))),
    retryAfterUntil: 0,
    failureCount: 0,
  }
}
