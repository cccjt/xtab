import { describe, it, expect } from 'vitest'
import { nextAutomaticAt, retryAt, canCheck, repairClock, emptyCheckState } from '../src/component-updates/policy'

describe('全局组件更新门控', () => {
  it.each([
    [0, 17280000],
    [0.5, 21600000],
    [1, 25920000],
  ])('正常周期随机值 %s', (random, delay) => {
    expect(nextAutomaticAt(100000, random)).toBe(100000 + delay)
  })
  it('离线禁止请求，手动冷却到边界才允许', () => {
    const state = { ...emptyCheckState(), lastAttempt: 100000, nextCheckAt: 900000 }
    expect(canCheck(state, 'manual', 159999, true)).toBe(false)
    expect(canCheck(state, 'manual', 160000, true)).toBe(true)
    expect(canCheck(state, 'manual', 160000, false)).toBe(false)
    expect(canCheck(state, 'automatic', 160000, true)).toBe(false)
  })
  it('手动不能绕过退避及 Retry-After', () => {
    const state = { ...emptyCheckState(), lastAttempt: 100000, failureCount: 1, nextCheckAt: 400000, retryAfterUntil: 500000 }
    expect(canCheck(state, 'manual', 399999, true)).toBe(false)
    expect(canCheck(state, 'manual', 499999, true)).toBe(false)
    expect(canCheck(state, 'manual', 500000, true)).toBe(true)
  })
  it.each([
    [1, 300000],
    [2, 900000],
    [3, 3600000],
    [4, 21600000],
    [5, 86400000],
    [99, 86400000],
  ])('第 %s 次失败按序退避', (failures, delay) => {
    expect(retryAt(100000, failures, 0.5)).toBe(100000 + delay)
  })
  it('退避遵守服务器期限并限制随机数和异常输入', () => {
    expect(retryAt(100000, 1, 0.5, 900000)).toBe(900000)
    expect(retryAt(100000, 5, 1)).toBe(86500000)
    expect(nextAutomaticAt(100000, NaN)).toBe(21700000)
    expect(nextAutomaticAt(100000, -2)).toBe(17380000)
    expect(() => nextAutomaticAt(NaN, 0.5)).toThrow()
  })
  it('时间倒退只修复一次，保留有效清单之外的时间状态', () => {
    const old = { ...emptyCheckState(), lastAttempt: 500000, nextCheckAt: 900000 }
    const fixed = repairClock(old, 100000, 0.5)
    expect(fixed.nextCheckAt).toBe(250000)
    expect(fixed.lastAttempt).toBe(100000)
    expect(repairClock(fixed, 100001, 0.5)).toEqual(fixed)
    expect(repairClock({ ...old, lastAttempt: 0, nextCheckAt: Number.MAX_SAFE_INTEGER }, 100000, 0.5).nextCheckAt).toBe(250000)
  })
})
