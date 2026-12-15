import { afterEach, expect, it, vi } from 'vitest'
import { listScriptResources, saveScriptResource } from '../src/script-resource-store'

type Row = { id: string; name: string; type: string; size: number; url: string; createdAt: number }
const rows = new Map<string, Row>()

/** 只模拟编辑器用到的 IndexedDB 读写接口，验证资源缓存的实际数据流。 */
class FakeTransaction {
  oncomplete: (() => void) | null = null
  onerror: (() => void) | null = null
  objectStore() {
    return {
      put: (record: Row) => {
        rows.set(record.id, record)
        queueMicrotask(() => this.oncomplete?.())
      },
      getAll: () => {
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

/** 用最小 FileReader 模拟浏览器读取，确认任意文件都会得到自包含 data URL。 */
class FakeFileReader {
  result = ''
  error: unknown = null
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  async readAsDataURL(file: File) {
    const bytes = new Uint8Array(await file.arrayBuffer())
    const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join('')
    this.result = `data:${file.type};base64,${btoa(binary)}`
    queueMicrotask(() => this.onload?.())
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  rows.clear()
})

it('任意文件读成 data URL 存入浏览器缓存，并按上传时间倒序列出', async () => {
  vi.stubGlobal('indexedDB', indexedDB)
  vi.stubGlobal('FileReader', FakeFileReader)
  const first = await saveScriptResource(new File(['hello'], 'a.txt', { type: 'text/plain' }))
  expect(first.name).toBe('a.txt')
  expect(first.url).toBe('data:text/plain;base64,aGVsbG8=')
  await new Promise((resolve) => setTimeout(resolve, 2))
  const second = await saveScriptResource(new File(['{}'], 'data.json', { type: 'application/json' }))

  const list = await listScriptResources()
  expect(list).toHaveLength(2)
  expect(list[0].id).toBe(second.id)
  expect(list[1].url).toBe(first.url)
})
