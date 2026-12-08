import { describe, it, expect } from 'vitest'
import { createUpdateStore } from '../src/component-updates/store'
import { memoryTransactions } from './helpers/component-update-store'

describe('检查状态事务和租约', () => {
  it('两个管理器竞争仅一个获得租约，六十秒后接管', async () => {
    let now = 100000
    const adapter = memoryTransactions()
    const a = createUpdateStore(adapter, () => now),
      b = createUpdateStore(adapter, () => now)
    expect(await Promise.all([a.acquireUpdateLease('a', now), b.acquireUpdateLease('b', now)])).toEqual([true, false])
    now = 159999
    expect(await b.acquireUpdateLease('b', now)).toBe(false)
    now = 160000
    expect(await b.acquireUpdateLease('b', now)).toBe(true)
    expect((await a.readUpdateState()).lease?.owner).toBe('b')
  })
  it('旧持有者、错误 revision 和过期租约无法提交', async () => {
    let now = 100000
    const store = createUpdateStore(memoryTransactions(), () => now)
    await store.acquireUpdateLease('a', now)
    const revision = (await store.readUpdateState()).revision
    expect(await store.commitUpdateResult('wrong', revision, { etag: 'bad' })).toBe(false)
    expect(await store.commitUpdateResult('a', revision - 1, { etag: 'bad' })).toBe(false)
    now += 60000
    expect(await store.commitUpdateResult('a', revision, { etag: 'bad' })).toBe(false)
    await store.acquireUpdateLease('b', now)
    expect(await store.commitUpdateResult('a', revision, { etag: 'bad' })).toBe(false)
    await store.releaseUpdateLease('a')
    expect((await store.readUpdateState()).lease?.owner).toBe('b')
  })
  it('重建实例保留缓存/期限且提交自动提高 revision', async () => {
    const adapter = memoryTransactions()
    const store = createUpdateStore(adapter, () => 100000)
    await store.acquireUpdateLease('a', 100000)
    const revision = (await store.readUpdateState()).revision
    expect(await store.commitUpdateResult('a', revision, { etag: 'valid', nextCheckAt: 21600000 })).toBe(true)
    expect(await store.commitUpdateResult('a', revision, { etag: 'old' })).toBe(false)
    await store.releaseUpdateLease('a')
    expect(await createUpdateStore(adapter).readUpdateState()).toMatchObject({ etag: 'valid', nextCheckAt: 21600000 })
  })
  it('拒绝 patch 注入 owner/revision，失败释放不清除缓存', async () => {
    const adapter = memoryTransactions({ etag: 'last-good' })
    const store = createUpdateStore(adapter, () => 100000)
    await store.acquireUpdateLease('a', 100000)
    const revision = (await store.readUpdateState()).revision
    await expect(store.commitUpdateResult('a', revision, { revision: 999 } as never)).rejects.toThrow()
    await expect(
      createUpdateStore(async () => {
        throw new Error('disk')
      }).releaseUpdateLease('a'),
    ).rejects.toThrow('disk')
    expect((await store.readUpdateState()).etag).toBe('last-good')
  })
  it('系统时间倒退可接管异常远期租约但保留缓存', async () => {
    const store = createUpdateStore(memoryTransactions({ etag: 'good', lease: { owner: 'dead', expiresAt: 99999999 } }))
    expect(await store.acquireUpdateLease('new', 100000)).toBe(true)
    expect((await store.readUpdateState()).etag).toBe('good')
  })
})
