import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => vi.unstubAllGlobals())

/** 模拟现有缓存，清理只能读取键并删除，不需要下载或解析素材。 */
async function setup(assets: unknown[], schema = 1) {
  vi.resetModules()
  const keys = new Set(['/current.png', '/old.png'])
  vi.stubGlobal('location', { protocol: 'chrome-extension:' })
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, json: async () => ({ schema, assets }) })),
  )
  vi.stubGlobal('indexedDB', {
    open: () => {
      const request: any = {
        result: {
          transaction: () => {
            const tx: any = {
              objectStore: () => ({
                getAllKeys: () => {
                  const read: any = { result: [...keys] }
                  queueMicrotask(() => {
                    read.onsuccess()
                    tx.oncomplete()
                  })
                  return read
                },
                delete: (key: string) => keys.delete(key),
              }),
            }
            return tx
          },
        },
      }
      queueMicrotask(() => request.onsuccess())
      return request
    },
  })
  return { keys, store: await import('../native/asset-store.js') }
}

it('有效清单仅清理已移除路径，失败/空白/部分损坏清单不删离线缓存', async () => {
  const current = { path: '/current.png', sha256: 'a'.repeat(64), size: 1 }
  const valid = await setup([current])
  expect(await valid.store.pruneStoredAssets()).toBe(1)
  expect([...valid.keys]).toEqual(['/current.png'])
  for (const assets of [[], [current, { path: '/bad.png' }]]) {
    const invalid = await setup(assets)
    expect(await invalid.store.pruneStoredAssets()).toBe(0)
    expect(invalid.keys.size).toBe(2)
  }
  const unknown = await setup([current], 99)
  expect(await unknown.store.pruneStoredAssets()).toBe(0)
  expect(unknown.keys.size).toBe(2)
})
