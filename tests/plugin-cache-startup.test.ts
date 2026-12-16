import { afterEach, expect, it, vi } from 'vitest'
import { buildPluginPackageZip } from '../src/desktop/plugin-package-export'

afterEach(() => vi.unstubAllGlobals())

it('读取运行源码、并行内联资源和再次挂载共享同一次 ZIP 解析；换包后重新解析', async () => {
  vi.resetModules()
  const make = (content: string, digest: string) => {
    const buffer = buildPluginPackageZip([
      { path: 'main.js', content: 'const icon="assets/icon.png"' },
      { path: 'assets/icon.png', content },
    ])
    const blob = new Blob([buffer])
    return { key: 'startup', blob, digest, entry: 'main.js', version: '1.0.0', savedAt: 1, size: buffer.byteLength, openSource: true }
  }
  let record = make('old-icon', 'first')
  const firstRead = vi.spyOn(record.blob, 'arrayBuffer')
  vi.stubGlobal('indexedDB', {
    open: () => {
      const request: any = {
        result: {
          transaction: () => {
            const tx: any = {
              objectStore: () => ({
                get: () => {
                  const read: any = { result: record }
                  queueMicrotask(() => read.onsuccess())
                  return read
                },
                put: (value: typeof record) => {
                  record = value
                  queueMicrotask(() => tx.oncomplete())
                },
                delete: () => {
                  queueMicrotask(() => tx.oncomplete())
                },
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
  const { readCachedPluginRuntime } = await import('../src/plugin-package-service')
  const { resolvePluginSource, savePluginPackage, deletePluginPackage } = await import('../native/plugin-package-store.js')
  const [runtime, inlined] = await Promise.all([
    readCachedPluginRuntime('startup'),
    resolvePluginSource('startup', 'const icon="assets/icon.png"'),
  ])
  expect(runtime?.source).toContain('assets/icon.png')
  expect(inlined.code).toContain(btoa('old-icon'))
  await readCachedPluginRuntime('startup')
  expect(firstRead).toHaveBeenCalledTimes(1)
  record = make('new-icon', 'second')
  const secondRead = vi.spyOn(record.blob, 'arrayBuffer')
  await readCachedPluginRuntime('startup')
  expect((await resolvePluginSource('startup', 'const icon="assets/icon.png"')).code).toContain(btoa('new-icon'))
  expect(secondRead).toHaveBeenCalledTimes(1)
  // 覆盖时即使摘要相同也清除旧解析；删除后模拟恢复相同记录，确认内存未残留。
  const replacement = make('saved-icon', 'second')
  await savePluginPackage('startup', await replacement.blob.arrayBuffer(), { digest: 'second' })
  const savedRead = vi.spyOn(record.blob, 'arrayBuffer')
  expect((await resolvePluginSource('startup', 'const icon="assets/icon.png"')).code).toContain(btoa('saved-icon'))
  await deletePluginPackage('startup')
  await readCachedPluginRuntime('startup')
  // 已保存解压结果，即使清掉页内缓存仍无需读取 ZIP 字节。
  expect(savedRead).not.toHaveBeenCalled()
})
