import { describe, it, expect } from 'vitest'
import { decideSync } from '../src/sync'
describe('同步决策不会静默丢数据', () => {
  it('新云端可接受本地初次上传', () => expect(decideSync({ dirty: true, baseRevision: 0 }, 0)).toBe('push'))
  it('离线修改遇到其他设备更新必须提示冲突', () => expect(decideSync({ dirty: true, baseRevision: 2 }, 3)).toBe('conflict'))
  it('未修改的本地桌面拉取较新版本', () => expect(decideSync({ dirty: false, baseRevision: 2 }, 3)).toBe('pull'))
  it('版本相同且无修改不重复写入', () => expect(decideSync({ dirty: false, baseRevision: 2 }, 2)).toBe('idle'))
  it('云端消失时不覆盖本地有效数据', () => expect(decideSync({ dirty: false, baseRevision: 3 }, 0)).toBe('conflict'))
})
