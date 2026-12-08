import { beforeEach, afterEach, it, expect, vi } from 'vitest'
import { createDesktop } from '../src/native-model'
import { writeExitCheckpoint, clearExitCheckpoint, readExitCheckpoints } from '../src/exit-checkpoint'
const values = new Map<string, string>()
// 模拟同步持久层，验证关闭时无需等待网络或异步回调。
beforeEach(() => {
  values.clear()
  vi.stubGlobal('localStorage', {
    get length() {
      return values.size
    },
    key: (i: number) => [...values.keys()][i],
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => values.set(k, v),
    removeItem: (k: string) => values.delete(k),
  })
})
afterEach(() => vi.unstubAllGlobals())
it('退出记录隔离账号和标签页，重新读取可恢复完整快照', () => {
  const base = createDesktop(),
    changed = createDesktop()
  changed.navConfig[0].name = '退出前修改'
  writeExitCheckpoint('tab-1', 'user:42', 1, base, changed)
  writeExitCheckpoint('tab-2', 'user:84', 0, base, base)
  writeExitCheckpoint('tab-3', 'user:42', 1, base, base)
  expect(readExitCheckpoints('guest')).toEqual([])
  expect(readExitCheckpoints('user:42')).toHaveLength(2)
  expect(readExitCheckpoints('user:42')[0].snapshot).toEqual(changed)
})
it('旧保存确认不能删除更新后的恢复记录', () => {
  const base = createDesktop(),
    old = writeExitCheckpoint('tab', 'guest', 0, base, base),
    latest = writeExitCheckpoint('tab', 'guest', 1, base, base)
  clearExitCheckpoint(old)
  expect(readExitCheckpoints('guest')[0].token).toBe(latest.token)
  clearExitCheckpoint(latest)
  expect(readExitCheckpoints('guest')).toEqual([])
})
it('存储失败立即报错，损坏记录不静默清空', () => {
  values.set('xtab:exit:guest:broken', 'bad-json')
  expect(() => readExitCheckpoints('guest')).toThrow()
  expect(values.size).toBe(1)
  vi.stubGlobal('localStorage', {
    setItem: () => {
      throw new DOMException('quota', 'QuotaExceededError')
    },
  })
  expect(() => writeExitCheckpoint('tab', 'guest', 0, createDesktop(), createDesktop())).toThrow('quota')
})
