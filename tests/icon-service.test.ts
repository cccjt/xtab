import { beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ apiForm: vi.fn(), readStore: vi.fn() }))
vi.mock('../src/auth', () => ({ apiForm: mocks.apiForm }))
vi.mock('../src/storage', () => ({ readStore: mocks.readStore }))

/** 只实现本机图标库用到的 IndexedDB 子集：get/getAll/put/delete 与事务回调。 */
class FakeRequest<T> {
  result!: T
  error?: unknown
  onsuccess?: () => void
  onerror?: () => void
  complete(value: T) {
    this.result = value
    queueMicrotask(() => this.onsuccess?.())
  }
}
const rows = new Map<string, any>()
const objectStore = {
  get(key: string) {
    const request = new FakeRequest<any>()
    request.complete(rows.get(key))
    return request
  },
  getAll() {
    const request = new FakeRequest<any[]>()
    request.complete([...rows.values()])
    return request
  },
  put(record: any) {
    rows.set(record.id, structuredClone(record))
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
} = { objectStore: () => objectStore }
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
vi.stubGlobal('URL', { ...URL, createObjectURL: vi.fn(() => 'blob:local-icon') })

const {
  dataUrlToBlob,
  isLocalIconSource,
  listLocalIcons,
  localIconSource,
  remapLocalIconReferences,
  resolveLocalIconSource,
  saveLocalIcon,
  syncLocalIcons,
  uploadDesktopIcon,
} = await import('../src/icon-service')
const dataUrl = 'data:image/png;base64,iVBORw0KGgo='

beforeEach(() => {
  vi.clearAllMocks()
  rows.clear()
})

it('游客上传图标直接拒绝，不发起网络请求', async () => {
  mocks.readStore.mockResolvedValue(null)
  await expect(uploadDesktopIcon(dataUrl)).rejects.toThrow('请先登录后上传图标')
  expect(mocks.apiForm).not.toHaveBeenCalled()
})

it('登录用户上传图标返回永久公开地址，配置只保存该 URL', async () => {
  mocks.readStore.mockResolvedValue({ token: 'token' })
  mocks.apiForm.mockResolvedValue({ url: '/xtab/icons/' + 'a'.repeat(64) })
  await expect(uploadDesktopIcon(dataUrl)).resolves.toBe('https://api.ycwlsoft.com/xtab/icons/' + 'a'.repeat(64))
  expect(mocks.apiForm).toHaveBeenCalledOnce()
  const [path, token, form] = mocks.apiForm.mock.calls[0]
  expect(path).toBe('/xtab/icons/upload')
  expect(token).toBe('token')
  expect(form).toBeInstanceOf(FormData)
  expect((form as FormData).get('file')).toBeInstanceOf(Blob)
})

it('上传返回非图标地址时视为失败，拒绝写进配置', async () => {
  mocks.readStore.mockResolvedValue({ token: 'token' })
  mocks.apiForm.mockResolvedValue({ url: 'javascript:alert(1)' })
  await expect(uploadDesktopIcon(dataUrl)).rejects.toThrow('无效')
})

it('data URL 只接受合法图片 base64', () => {
  expect(dataUrlToBlob(dataUrl).size).toBe(8)
  expect(() => dataUrlToBlob('data:text/html;base64,AAAA')).toThrow('格式无效')
  expect(() => dataUrlToBlob('data:image/png;base64,***')).toThrow('格式无效')
})

it('图标按 256 KB 上限校验，超限直接拒绝且不发起请求', async () => {
  mocks.readStore.mockResolvedValue({ token: 'token' })
  mocks.apiForm.mockResolvedValue({ url: '/xtab/icons/' + 'a'.repeat(64) })
  const oversized = new Blob([new Uint8Array(256 * 1024 + 1)], { type: 'image/png' })
  await expect(uploadDesktopIcon(oversized)).rejects.toThrow('图标不能超过 256 KB')
  expect(mocks.apiForm).not.toHaveBeenCalled()
  const allowed = new Blob([new Uint8Array(256 * 1024)], { type: 'image/png' })
  await expect(uploadDesktopIcon(allowed)).resolves.toBe('https://api.ycwlsoft.com/xtab/icons/' + 'a'.repeat(64))
})

it('未登录上传只写入本机图标库并返回可解析的 local-icon 引用', async () => {
  const source = await saveLocalIcon(dataUrl)
  expect(isLocalIconSource(source)).toBe(true)
  expect(await listLocalIcons()).toHaveLength(1)
  expect(await resolveLocalIconSource(source)).toBe('blob:local-icon')
  expect(mocks.apiForm).not.toHaveBeenCalled()
})

it('登录后补传全部本机图标并生成桌面引用映射，失败保留待同步', async () => {
  const first = await saveLocalIcon(dataUrl)
  const second = await saveLocalIcon('data:image/png;base64,iVBORw0KGgoB')
  const firstId = first.slice('local-icon:'.length)
  const secondId = second.slice('local-icon:'.length)
  mocks.apiForm.mockImplementation(async (_path: string, _token: string, form: FormData) => {
    const bytes = new Uint8Array(await (form.get('file') as Blob).arrayBuffer())
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('')
    return { url: '/xtab/icons/' + digest }
  })
  mocks.apiForm.mockRejectedValueOnce(Error('网络暂不可用'))
  const remap = await syncLocalIcons('token')
  expect(Object.keys(remap)).toEqual([second])
  expect(remap[second]).toBe('https://api.ycwlsoft.com/xtab/icons/' + secondId)
  expect(rows.get(firstId).synced).toBe(false)
  expect(rows.get(secondId).synced).toBe(true)
  const secondRemap = await syncLocalIcons('token')
  expect(secondRemap).toEqual({ [first]: 'https://api.ycwlsoft.com/xtab/icons/' + firstId })
  expect(await syncLocalIcons('token')).toEqual({})
})

it('桌面快照引用替换只改匹配的 local-icon 地址并标记变化', () => {
  const id = 'a'.repeat(64)
  const source = localIconSource(id)
  const original = { navConfig: [{ id: 'g', children: [{ src: source, url: 'https://example.com' }] }] }
  const result = remapLocalIconReferences(original, { [source]: 'https://api.ycwlsoft.com/xtab/icons/' + id })
  expect(result.changed).toBe(true)
  expect(result.value.navConfig[0].children[0].src).toBe('https://api.ycwlsoft.com/xtab/icons/' + id)
  expect(result.value.navConfig[0].children[0].url).toBe('https://example.com')
  expect(remapLocalIconReferences(original, {}).changed).toBe(false)
})
