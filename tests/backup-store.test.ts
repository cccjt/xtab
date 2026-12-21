import { beforeEach, expect, it, vi } from 'vitest'

/** 只实现备份库用到的 IndexedDB 子集：对象仓库、getAll/put/delete 与事务完成回调。 */
class FakeRequest<T> {
  result!: T
  error?: unknown
  onsuccess?: () => void
  onerror?: () => void
  complete(value: T) {
    this.result = value
    queueMicrotask(() => this.onsuccess?.())
  }
  fail(error: unknown) {
    this.error = error
    queueMicrotask(() => this.onerror?.())
  }
}

const rows = new Map<string, any>()
const objectStore = {
  getAll() {
    const request = new FakeRequest<any[]>()
    request.complete([...rows.values()])
    return request
  },
  put(record: any) {
    rows.set(record.key, structuredClone(record))
    queueMicrotask(() => transaction.oncomplete?.())
    return new FakeRequest<void>()
  },
  delete(key: string) {
    rows.delete(key)
    queueMicrotask(() => transaction.oncomplete?.())
    return new FakeRequest<void>()
  },
}
const transaction: {
  objectStore: () => typeof objectStore
  oncomplete?: () => void
  onerror?: () => void
  onabort?: () => void
} = {
  objectStore: () => objectStore,
}
const database = {
  objectStoreNames: { contains: () => true },
  transaction: () => {
    transaction.oncomplete = undefined
    return transaction
  },
}
vi.stubGlobal('indexedDB', {
  open: () => {
    const request = new FakeRequest<typeof database>()
    request.result = database
    queueMicrotask(() => request.onsuccess?.())
    return request
  },
})

const uploaded: Array<{ at: number; components: number }> = []
const apiCalls: string[] = []
let deleteError: Error | undefined
class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message)
  }
}
vi.mock('../src/auth', () => ({
  ApiError,
  api: async (path: string, _token?: string, body?: unknown) => {
    apiCalls.push(path)
    if (path === '/xtab/backups/delete') {
      if (deleteError) throw deleteError
      cloud = cloud.filter((item) => item.id !== (body as { id: string }).id)
      return {}
    }
    return cloud
  },
  apiForm: async (_path: string, _token: string, form: FormData) => {
    const at = Number(form.get('createdAt')),
      components = Number(form.get('components'))
    uploaded.push({ at, components })
    const record = { id: 'c-' + at, createdAt: at, size: 8, components }
    cloud.push(record)
    return record
  },
  apiBinary: async () => ({ buffer: new Uint8Array([0x50, 0x4b, 0x03, 0x04]).buffer, type: 'application/zip' }),
}))
vi.mock('../src/backup-archive', () => ({
  readBackupArchive: async (buffer: ArrayBuffer) => ({ buffer }),
}))
vi.mock('../src/storage', () => ({
  withStoreLock: <T>(operation: () => Promise<T>): Promise<T> => operation(),
}))

let cloud: Array<{ id: string; createdAt: number; size: number; components: number }> = []
const store = await import('../src/backup-store')

beforeEach(() => {
  rows.clear()
  cloud = []
  uploaded.length = 0
  apiCalls.length = 0
  deleteError = undefined
})

const buffer = () => new Uint8Array([0x50, 0x4b, 0x03, 0x04]).buffer

it('未登录创建备份只写本机，列表按时间倒序', async () => {
  await store.createBackup(buffer(), 1)
  await store.createBackup(buffer(), 2)
  const list = await store.listBackups()
  expect(list).toHaveLength(2)
  expect(list[0].components).toBe(2)
  expect(list.every((item) => !item.synced)).toBe(true)
  expect(uploaded).toHaveLength(0)
})

it('本机最多十条，创建第十一条时删除最早一条', async () => {
  for (let i = 1; i <= 11; i++) await store.createBackup(buffer(), i)
  const list = await store.listBackups()
  expect(list).toHaveLength(10)
  expect(list[9].components).toBe(2)
})

it('登录后把本机未同步备份按时间顺序补传云端并合并列表', async () => {
  await store.createBackup(buffer(), 1)
  await store.createBackup(buffer(), 2)
  expect(await store.syncLocalBackups('token')).toBe(2)
  expect(uploaded.map((item) => item.components)).toEqual([1, 2])
  const list = await store.listBackups('token')
  expect(list).toHaveLength(2)
  expect(list.every((item) => item.synced)).toBe(true)
})

it('云端已有备份时不再重复展示同一条同步记录', async () => {
  const local = await store.createBackup(buffer(), 1)
  await store.syncLocalBackups('token')
  const list = await store.listBackups('token')
  expect(list.filter((item) => item.cloudId === 'c-' + local.createdAt)).toHaveLength(1)
})

it('云端已不存在的旧同步记录不再出现在列表', async () => {
  await store.createBackup(buffer(), 1)
  await store.syncLocalBackups('token')
  // 模拟服务端按上限淘汰最早的备份后，本机还留着旧的「已同步」标记。
  cloud = []
  const list = await store.listBackups('token')
  expect(list).toHaveLength(0)
  expect(await store.listLocalBackups()).toHaveLength(0)
})

it('云端已删除的备份仍能清掉本机记录，不会卡在删除失败', async () => {
  await store.createBackup(buffer(), 1)
  await store.syncLocalBackups('token')
  const record = (await store.listBackups('token'))[0]
  deleteError = new ApiError('备份不存在', 404)
  await store.removeBackup(record, 'token')
  expect(await store.listLocalBackups()).toHaveLength(0)
})

it('每条备份都能下载：本机用缓存，已同步用云端原文', async () => {
  const local = await store.createBackup(buffer(), 1)
  expect(await store.backupBuffer(local)).toBeInstanceOf(ArrayBuffer)
  await store.syncLocalBackups('token')
  const synced = (await store.listBackups('token'))[0]
  expect(await store.backupBuffer(synced, 'token')).toBeInstanceOf(ArrayBuffer)
  expect(apiCalls).toContain('/xtab/backups')
})

it('恢复云端备份时按标识下载，本机备份直接用缓存', async () => {
  const local = await store.createBackup(buffer(), 1)
  await store.readBackup(local)
  await store.syncLocalBackups('token')
  const synced = (await store.listBackups('token'))[0]
  const archive = await store.readBackup(synced, 'token')
  expect(archive).toBeTruthy()
  expect(apiCalls).toContain('/xtab/backups')
})
