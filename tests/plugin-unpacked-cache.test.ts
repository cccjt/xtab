import { afterEach, expect, it, vi } from 'vitest'
import { buildPluginPackageZip } from '../src/desktop/plugin-package-export'

vi.mock('../native/plugin-package.js', async (original) => {
  const actual = await original<typeof import('../native/plugin-package.js')>()
  return { ...actual, parsePluginPackage: vi.fn(actual.parsePluginPackage) }
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('反复更新只保留当前文件，删除整条 ZIP/解压记录并通知其他页面失效', async () => {
  const db = database()
  const channels: any[] = []
  vi.stubGlobal('location', { origin: 'https://xtab.test' })
  vi.stubGlobal(
    'BroadcastChannel',
    class {
      onmessage?: (event: any) => void
      constructor() {
        channels.push(this)
      }
      postMessage(data: unknown) {
        for (const other of channels) if (other !== this) other.onmessage?.({ data })
      }
    },
  )
  const first = await page()
  const second = await page()
  const changed = vi.fn()
  second.store.onPluginPackageChange(changed)
  for (let index = 0; index < 4; index++) {
    await first.store.savePluginPackage('p', zip(String(index)))
    expect(db.records.size).toBe(1)
    expect(await second.store.readPluginFile('p', 'assets/icon.png', 'text')).toBe(String(index))
  }
  await first.store.savePluginPackage('p', buildPluginPackageZip([{ path: 'main.js', content: 'empty' }]))
  expect(await second.store.pluginPackageAssets('p')).toEqual([])
  await first.store.deletePluginPackage('p')
  expect(db.records.size).toBe(0)
  expect(changed).toHaveBeenLastCalledWith('p')
})

/** 模拟持久对象仓库；每次读取结构化克隆，重置模块相当于重新打开页面。 */
function database() {
  const records = new Map<string, any>()
  const reads = vi.fn()
  let failWrite = false
  vi.stubGlobal('IDBKeyRange', { lowerBound: (after: string) => ({ after }) })
  vi.stubGlobal('indexedDB', {
    open: () => {
      const request: any = {
        result: {
          transaction: () => {
            const tx: any = {
              error: Error('磁盘写入失败'),
              objectStore: () => ({
                getAllKeys: (range: { after: string } | null, limit: number) => {
                  const request: any = {}
                  queueMicrotask(() => {
                    request.result = [...records.keys()]
                      .sort()
                      .filter((key) => !range || key > range.after)
                      .slice(0, limit)
                    request.onsuccess?.()
                  })
                  return request
                },
                get: (key: string) => {
                  reads(key)
                  const read: any = {}
                  queueMicrotask(() => {
                    read.result = structuredClone(records.get(key))
                    read.onsuccess?.()
                    setImmediate(() => {
                      if (!tx.failed) tx.oncomplete?.()
                    })
                  })
                  return read
                },
                put: (value: any) => {
                  if (failWrite) {
                    tx.failed = true
                    queueMicrotask(() => tx.onerror?.())
                    return
                  }
                  records.set(value.key, structuredClone(value))
                  queueMicrotask(() => tx.oncomplete?.())
                },
                delete: (key: string) => {
                  records.delete(key)
                  queueMicrotask(() => tx.oncomplete?.())
                },
              }),
            }
            return tx
          },
        },
      }
      queueMicrotask(() => request.onsuccess?.())
      return request
    },
  })
  return {
    records,
    reads,
    failWrites: () => {
      failWrite = true
    },
  }
}

it('同一批素材读取只搬运一次组件包，读取完成后不保留额外记录缓存', async () => {
  const db = database()
  const { store } = await page()
  await store.savePluginPackage('p', zip('one'))
  db.reads.mockClear()
  const values = await Promise.all(Array.from({ length: 22 }, () => store.readPluginFile('p', 'assets/icon.png', 'text')))
  expect(values).toEqual(Array(22).fill('one'))
  expect(db.reads).toHaveBeenCalledTimes(1)
  await store.readPluginFile('p', 'assets/icon.png', 'text')
  expect(db.reads).toHaveBeenCalledTimes(2)
})

it('分页巡检仅返回键，活动包和最近更新受保护，释放后可删除旧包', async () => {
  const db = database()
  const { store } = await page()
  await store.savePluginPackage('a', zip('one'))
  await store.savePluginPackage('b', zip('two'))
  await store.savePluginPackage('c', zip('three'))
  expect(await store.listPluginPackageKeys('', 2)).toEqual({ keys: ['a', 'b'], next: 'b' })
  expect(await store.listPluginPackageKeys('b', 2)).toEqual({ keys: ['c'], next: '' })
  const cutoff = Date.now() - 86400000
  expect(await store.deletePluginPackage('a', true, cutoff)).toBe(false)
  db.records.get('a').savedAt = cutoff - 1
  const release = await store.retainPluginPackage('a')
  await expect(store.deletePluginPackage('a', true, cutoff)).rejects.toThrow('运行')
  expect(db.records.has('a')).toBe(true)
  release()
  release()
  expect(await store.deletePluginPackage('a', true, cutoff)).toBe(true)
  expect(db.records.has('a')).toBe(false)
})

it('跨页面共享使用锁：任何页面仍在使用时不可清理，全部释放后才删除', async () => {
  const db = database()
  const holders = new Map<string, { mode: string; count: number }>()
  vi.stubGlobal('navigator', {
    locks: {
      request: async (name: string, options: any, callback?: any) => {
        if (typeof options === 'function') {
          callback = options
          options = {}
        }
        const mode = options.mode || 'exclusive'
        const current = holders.get(name)
        if (current && (mode === 'exclusive' || current.mode === 'exclusive')) return callback(null)
        const holder = current || { mode, count: 0 }
        holders.set(name, holder)
        holder.count++
        try {
          return await callback({ name, mode })
        } finally {
          if (--holder.count === 0) holders.delete(name)
        }
      },
    },
  })
  const first = await page()
  const second = await page()
  await first.store.savePluginPackage('p', zip('one'))
  const a = await first.store.retainPluginPackage('p')
  const b = await second.store.retainPluginPackage('p')
  await expect(first.store.deletePluginPackage('p', true)).rejects.toThrow('运行')
  a()
  await new Promise((resolve) => setImmediate(resolve))
  await expect(first.store.deletePluginPackage('p', true)).rejects.toThrow('运行')
  b()
  await new Promise((resolve) => setImmediate(resolve))
  await first.store.deletePluginPackage('p', true)
  expect(db.records.has('p')).toBe(false)
})
/** 构造具有可辨识源码和图片的运行包。 */
function zip(value: string) {
  return buildPluginPackageZip([
    { path: 'main.js', content: `const version="${value}"; const icon="assets/icon.png"` },
    { path: 'assets/icon.png', content: value },
  ])
}
async function page() {
  vi.resetModules()
  const parser = await import('../native/plugin-package.js')
  vi.mocked(parser.parsePluginPackage).mockClear()
  return { store: await import('../native/plugin-package-store.js'), parser }
}

it('保存后重新打开页面直接读解压文件，源码和资源均不再解压', async () => {
  database()
  const first = await page()
  await first.store.savePluginPackage('p', zip('one'))
  const second = await page()
  const record = await second.store.readPluginPackageRecord('p')
  expect((await second.store.parseCachedPluginPackage('p', record))?.source).toContain('one')
  expect(await second.store.readPluginFile('p', 'assets/icon.png', 'text')).toBe('one')
  expect((await second.store.resolvePluginSource('p', 'const icon="assets/icon.png"')).code).toContain(btoa('one'))
  expect(second.parser.parsePluginPackage).not.toHaveBeenCalled()
})

it('旧 ZIP 首次读取补齐持久缓存，刷新后不重复解压，损坏格式能从 ZIP 恢复', async () => {
  const db = database()
  db.records.set('p', { key: 'p', blob: new Blob([zip('old')]), digest: 'old', savedAt: 1 })
  const first = await page()
  expect(await first.store.readPluginFile('p', 'assets/icon.png', 'text')).toBe('old')
  expect(first.parser.parsePluginPackage).toHaveBeenCalledTimes(1)
  const second = await page()
  expect(await second.store.readPluginFile('p', 'assets/icon.png', 'text')).toBe('old')
  expect(second.parser.parsePluginPackage).not.toHaveBeenCalled()
  db.records.get('p').unpacked = { format: -1 }
  const third = await page()
  expect(await third.store.readPluginFile('p', 'assets/icon.png', 'text')).toBe('old')
  expect(third.parser.parsePluginPackage).toHaveBeenCalledTimes(1)
})

it('补写旧缓存期间换包或删除，不覆盖新版也不复活删除记录', async () => {
  const db = database()
  const { store } = await page()
  for (const action of ['replace', 'delete']) {
    const old = { key: 'p', blob: new Blob([zip('old')]), digest: 'old', savedAt: 1 }
    db.records.set('p', old)
    let finish!: (buffer: ArrayBuffer) => void
    vi.spyOn(old.blob, 'arrayBuffer').mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    const pending = store.parseCachedPluginPackage('p', old as any)
    if (action === 'replace') await store.savePluginPackage('p', zip('new'))
    else await store.deletePluginPackage('p')
    finish(zip('old'))
    await pending
    if (action === 'replace') expect(await store.readPluginFile('p', 'assets/icon.png', 'text')).toBe('new')
    else expect(await store.readPluginPackageRecord('p')).toBeNull()
  }
})

it('旧缓存补写失败仍可运行，保存非法包不会覆盖已有内容', async () => {
  const db = database()
  db.records.set('p', { key: 'p', blob: new Blob([zip('old')]), digest: 'old', savedAt: 1 })
  const { store } = await page()
  db.failWrites()
  expect(await store.readPluginFile('p', 'assets/icon.png', 'text')).toBe('old')
  await expect(store.savePluginPackage('p', new Uint8Array([1, 2]).buffer)).rejects.toThrow()
  await expect(store.savePluginPackage('p', zip('new'))).rejects.toThrow('磁盘写入失败')
  const reopened = await page()
  expect(await reopened.store.readPluginFile('p', 'assets/icon.png', 'text')).toBe('old')
  expect(await store.readPluginFile('p', 'assets/icon.png', 'text')).toBe('old')
})

it('下载路径复用已校验结果，保存不重复解压；跨页面同版本重装仍读取新文件', async () => {
  database()
  const first = await page()
  const buffer = zip('one')
  const parsed = await first.parser.parsePluginPackage(buffer)
  await first.store.savePluginPackage('p', buffer, { version: '1.0.0' }, parsed)
  expect(first.parser.parsePluginPackage).toHaveBeenCalledTimes(1)
  expect(await first.store.readPluginFile('p', 'assets/icon.png', 'text')).toBe('one')
  const second = await page()
  await second.store.savePluginPackage('p', zip('two'), { version: '1.0.0' })
  expect(await first.store.readPluginFile('p', 'assets/icon.png', 'text')).toBe('two')
  await second.store.deletePluginPackage('p')
  await expect(first.store.readPluginFile('p', 'assets/icon.png', 'text')).rejects.toThrow('插件包尚未下载')
})

it('持久文件缺失或清单尺寸损坏时从 ZIP 重建完整资源', async () => {
  const db = database()
  const first = await page()
  await first.store.savePluginPackage('p', zip('one'))
  db.records.get('p').unpacked.data.files.delete('assets/icon.png')
  const second = await page()
  expect(await second.store.readPluginFile('p', 'assets/icon.png', 'text')).toBe('one')
  expect(second.parser.parsePluginPackage).toHaveBeenCalledTimes(1)
  db.records.get('p').unpacked.data.assets[0].size = 999
  const third = await page()
  expect((await third.store.pluginPackageAssets('p'))[0]?.size).toBe(3)
  expect(third.parser.parsePluginPackage).toHaveBeenCalledTimes(1)
})
