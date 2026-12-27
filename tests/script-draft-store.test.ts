import { afterEach, expect, it, vi } from 'vitest'

/** 只模拟草稿库使用的 IndexedDB 单表读写，验证错误键名恢复且不覆盖已存在的正确草稿。 */
const records = new Map<string, any>()

class FakeTransaction {
  oncomplete: (() => void) | null = null
  onerror: (() => void) | null = null
  objectStore() {
    return {
      get: (key: string) => {
        const request: { result?: any; onsuccess?: () => void; onerror?: () => void } = {}
        queueMicrotask(() => {
          request.result = records.get(key)
          request.onsuccess?.()
        })
        return request
      },
      put: (record: any) => {
        records.set(record.id, record)
        queueMicrotask(() => this.oncomplete?.())
      },
      delete: (key: string) => {
        records.delete(key)
        queueMicrotask(() => this.oncomplete?.())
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
  records.clear()
})

const draft = (id: string, pluginId: string, source = '// ==UserScript==\n// @name 纸牌接龙\n// ==/UserScript==') => ({
  id,
  name: '纸牌接龙',
  description: '',
  category: '娱乐',
  size: '2x4',
  source,
  version: '1.0.0',
  openSource: false,
  pluginId,
  createdAt: 10,
  updatedAt: 20,
})

it('读取本机草稿时把误写到 local-editor-local-* 的记录恢复到原 scriptUid', async () => {
  vi.stubGlobal('indexedDB', indexedDB)
  vi.resetModules()
  const store = await import('../src/script-draft-store')
  records.set('local-editor-local-9bee', draft('local-editor-local-9bee', 'local-9bee'))
  const restored = await store.readScriptDraft('local-9bee')
  expect(restored).toMatchObject({ id: 'local-9bee', pluginId: 'local-9bee', source: draft('local-9bee', 'local-9bee').source })
  expect(records.has('local-editor-local-9bee')).toBe(false)
  expect(await store.readScriptDraft('local-editor-local-9bee')).toBeNull()
})

it('正确键已有草稿时不迁移，关联其他插件的历史草稿也不被冒用', async () => {
  vi.stubGlobal('indexedDB', indexedDB)
  vi.resetModules()
  const store = await import('../src/script-draft-store')
  records.set('local-9bee', draft('local-9bee', 'local-9bee', '// current'))
  records.set('local-editor-local-9bee', draft('local-editor-local-9bee', 'local-9bee', '// legacy'))
  expect((await store.readScriptDraft('local-9bee'))?.source).toBe('// current')
  expect(records.get('local-editor-local-9bee')?.source).toBe('// legacy')
  records.clear()
  records.set('local-editor-local-other', draft('local-editor-local-other', 'p-cloud'))
  expect(await store.readScriptDraft('local-other')).toBeNull()
  expect(records.has('local-editor-local-other')).toBe(true)
})

it('送审回执按快照更新，同一毫秒保存的新源码仍保留未提交状态', async () => {
  vi.stubGlobal('indexedDB', indexedDB)
  vi.resetModules()
  const store = await import('../src/script-draft-store')
  const expected = { ...draft('stable-key', 'local-work'), submitted: false }
  const newer = { ...expected, source: '// newer edit' }
  records.set(expected.id, newer)
  await store.saveScriptDraft({ ...expected, pluginId: 'cloud-work', submitted: true }, expected)
  expect(records.get(expected.id)).toMatchObject({ source: '// newer edit', pluginId: 'cloud-work', submitted: false })
})

it('送审回执不能重建提交期间删除的脚本草稿', async () => {
  vi.stubGlobal('indexedDB', indexedDB)
  vi.resetModules()
  const store = await import('../src/script-draft-store')
  const expected = draft('deleted-key', 'local-work')
  await store.saveScriptDraft({ ...expected, submitted: true }, expected)
  expect(records.has(expected.id)).toBe(false)
})
