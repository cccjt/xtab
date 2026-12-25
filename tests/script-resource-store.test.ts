import { afterEach, expect, it, vi } from 'vitest'
import { deleteScriptResource, listScriptResources, readScriptResourceFiles, saveScriptResource } from '../src/script-resource-store'

type Row = { id: string; owner: string; name: string; path: string; type: string; size: number; url: string; createdAt: number }
const rows = new Map<string, Row>()
const scans = vi.fn()
const materialized: string[] = []

/** 只模拟编辑器用到的 IndexedDB 读写接口，验证资源按组件隔离与打包数据流。 */
class FakeTransaction {
  oncomplete: (() => void) | null = null
  onerror: (() => void) | null = null
  objectStore() {
    const query = (owner?: string) => {
      scans()
      const request: { result?: Row[]; onsuccess?: () => void; onerror?: () => void } = {}
      queueMicrotask(() => {
        request.result = [...rows.values()].filter((row) => owner === undefined || row.owner === owner)
        materialized.push(...request.result.map((row) => row.id))
        request.onsuccess?.()
      })
      return request
    }
    return {
      put: (record: Row) => {
        rows.set(record.id, record)
        queueMicrotask(() => this.oncomplete?.())
      },
      delete: (id: string) => {
        rows.delete(id)
        queueMicrotask(() => this.oncomplete?.())
      },
      getAll: () => query(),
      index: (name: string) => {
        if (name !== 'owner') throw Error('未知索引')
        return { getAll: (owner: string) => query(owner) }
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
  materialized.length = 0
})

it('读取单个组件时不把其他组件的 Base64 素材载入内存', async () => {
  vi.stubGlobal('indexedDB', indexedDB)
  const own = await saveScriptResource('own', new File(['one'], 'own.txt'))
  await saveScriptResource('other', new File(['unrelated'], 'other.txt'))
  materialized.length = 0
  expect(await listScriptResources('own')).toEqual([own])
  expect(materialized).toEqual([own.id])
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

it('升级阻塞不会伪装成空资源，关闭迟到连接后允许重试', async () => {
  vi.resetModules()
  const store = await import('../src/script-resource-store')
  const close = vi.fn()
  const connection = { ...database, close, onversionchange: null as (() => void) | null }
  let blocked!: { result: typeof connection; onblocked?: () => void; onsuccess?: () => void }
  const open = vi
    .fn()
    .mockImplementationOnce(() => {
      blocked = { result: connection }
      queueMicrotask(() => blocked.onblocked?.())
      return blocked
    })
    .mockImplementation(() => {
      const request = { result: connection, onsuccess: null as (() => void) | null }
      queueMicrotask(() => request.onsuccess?.())
      return request
    })
  vi.stubGlobal('indexedDB', { open })
  await expect(store.saveScriptResource('own', new File(['preserved'], 'image.txt'))).rejects.toThrow('旧页面')
  expect(rows.size).toBe(0)
  blocked.onsuccess?.()
  expect(close).toHaveBeenCalledTimes(1)
  const saved = await store.saveScriptResource('own', new File(['preserved'], 'image.txt'))
  expect(await store.listScriptResources('own')).toEqual([saved])
  expect(open).toHaveBeenCalledTimes(2)
  connection.onversionchange?.()
  expect(close).toHaveBeenCalledTimes(2)
  expect(await store.listScriptResources('own')).toEqual([saved])
  expect(open).toHaveBeenCalledTimes(3)
})

it('保存资源时把入口源码字节计入组件包总大小上限', async () => {
  vi.stubGlobal('indexedDB', indexedDB)
  const { COMPONENT_PACKAGE_MAX_BYTES } = await import('../src/component-package-limit')
  const owner = 'package-limit-' + Date.now()
  await expect(
    saveScriptResource(owner, new File(['x'], 'data.txt'), COMPONENT_PACKAGE_MAX_BYTES + 1),
  ).rejects.toThrow('组件包总大小不能超过 20 MB')
  const saved = await saveScriptResource(owner, new File(['ok'], 'data.txt'), COMPONENT_PACKAGE_MAX_BYTES - 2)
  expect(saved.size).toBe(2)
  expect((await listScriptResources(owner)).length).toBe(1)
  await expect(
    saveScriptResource(owner, new File(['y'], 'more.txt'), COMPONENT_PACKAGE_MAX_BYTES - 1),
  ).rejects.toThrow('组件包总大小不能超过 20 MB')
  expect((await listScriptResources(owner)).length).toBe(1)
})
