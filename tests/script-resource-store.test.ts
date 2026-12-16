import { afterEach, expect, it, vi } from 'vitest'
import { deleteScriptResource, listScriptResources, readScriptResourceFiles, saveScriptResource } from '../src/script-resource-store'

type Row = { id: string; owner: string; name: string; path: string; type: string; size: number; url: string; createdAt: number }
const rows = new Map<string, Row>()
const scans = vi.fn()

/** 只模拟编辑器用到的 IndexedDB 读写接口，验证资源按组件隔离与打包数据流。 */
class FakeTransaction {
  oncomplete: (() => void) | null = null
  onerror: (() => void) | null = null
  objectStore() {
    return {
      put: (record: Row) => {
        rows.set(record.id, record)
        queueMicrotask(() => this.oncomplete?.())
      },
      delete: (id: string) => {
        rows.delete(id)
        queueMicrotask(() => this.oncomplete?.())
      },
      getAll: () => {
        scans()
        const request: { result?: Row[]; onsuccess?: () => void; onerror?: () => void } = {}
        queueMicrotask(() => {
          request.result = [...rows.values()]
          request.onsuccess?.()
        })
        return request
      },
    }
  }
}

const database = {
  objectStoreNames: { contains: () => true },
  createObjectStore() {},
  transaction: () => new FakeTransaction(),
}

const indexedDB = {
  open: () => {
    const request: { result?: typeof database; onsuccess?: () => void; onerror?: () => void } = {}
    queueMicrotask(() => {
      request.result = database
      request.onsuccess?.()
    })
    return request
  },
}

afterEach(() => {
  vi.unstubAllGlobals()
  rows.clear()
  scans.mockClear()
})

it('同一批组件素材读取共享磁盘查询与解码，后续写入和删除立即可读', async () => {
  vi.stubGlobal('indexedDB', indexedDB)
  const first = await saveScriptResource('own', new File(['one'], 'logo.txt'))
  await saveScriptResource('other', new File(['other'], 'other.txt'))
  scans.mockClear()
  const results = await Promise.all(Array.from({ length: 22 }, () => readScriptResourceFiles('own')))
  expect(scans).toHaveBeenCalledTimes(1)
  expect([...results[0].keys()]).toEqual(['assets/logo.txt'])
  await deleteScriptResource('own', first.id)
  expect((await readScriptResourceFiles('own')).size).toBe(0)
  await saveScriptResource('own', new File(['two'], 'logo.txt'))
  expect(new TextDecoder().decode((await readScriptResourceFiles('own')).get('assets/logo.txt'))).toBe('two')
})

it('资源按组件隔离保存，重名自动加序号，并能读出打包文件', async () => {
  vi.stubGlobal('indexedDB', indexedDB)
  const first = await saveScriptResource('script-a', new File(['hello'], 'logo.txt', { type: 'text/plain' }))
  expect(first).toMatchObject({ owner: 'script-a', name: 'logo.txt', path: 'assets/logo.txt' })
  expect(first.url).toBe('data:text/plain;base64,aGVsbG8=')

  const second = await saveScriptResource('script-a', new File(['{}'], 'logo.txt', { type: 'application/json' }))
  expect(second.path).toBe('assets/logo-1.txt')

  await saveScriptResource('script-b', new File(['x'], 'only.txt'))
  expect(await listScriptResources('script-a')).toHaveLength(2)
  expect(await listScriptResources('script-b')).toHaveLength(1)

  const files = await readScriptResourceFiles('script-a')
  expect(new TextDecoder().decode(files.get('assets/logo.txt'))).toBe('hello')
  expect(new TextDecoder().decode(files.get('assets/logo-1.txt'))).toBe('{}')

  await deleteScriptResource('script-a', first.id)
  expect(await listScriptResources('script-a')).toHaveLength(1)
})

it('超过单个与合计上限时拒绝保存，并剔除路径分隔符', async () => {
  vi.stubGlobal('indexedDB', indexedDB)
  const big = new File([new Uint8Array(6 * 1024 * 1024)], 'big.bin')
  await expect(saveScriptResource('script-a', big)).rejects.toThrow('5 MB')
  const saved = await saveScriptResource('script-a', new File(['a'], '../evil/type file.css'))
  expect(saved.path).toBe('assets/type file.css')
})
