import { beforeEach, expect, it, vi } from 'vitest'
import { api, type Session } from '../src/auth'
import { readStore, writeStore } from '../src/storage'
import { scriptStorageService, seedScriptCloudStorage } from '../src/script-storage'

vi.mock('../src/auth', () => ({ api: vi.fn() }))
vi.mock('../src/storage', () => ({ readStore: vi.fn(), writeStore: vi.fn() }))
let records: Map<string, unknown>
const account = (id: string): Session => ({ token: 'token-' + id, profile: { userId: id } })
// 模拟真实落盘副本，检查失败时没有通过内存引用改写旧数据。
beforeEach(() => {
  vi.resetAllMocks()
  records = new Map()
  vi.mocked(readStore).mockImplementation(async (key) => structuredClone(records.get(key)))
  vi.mocked(writeStore).mockImplementation(async (key, value) => {
    records.set(key, structuredClone(value))
  })
})
const call = (kind: string, action: string, extra: Record<string, unknown> = {}, component = 'c1') =>
  scriptStorageService({ key: 'guest', params: { component, kind, action, ...extra } })

it('未登录云端和本地共用数据，持久化按组件隔离并保留 null', async () => {
  await call('cloud', 'set', { key: 'city', value: null })
  expect(await call('local', 'keys')).toEqual(['city'])
  expect(await call('local', 'get', { key: 'city' })).toBeNull()
  expect(await call('local', 'keys', {}, 'c2')).toEqual([])
  expect(await call('cloud', 'poll')).toEqual({ target: 'local', values: { city: null } })
  await call('local', 'remove', { key: 'city' })
  expect(await call('cloud', 'keys')).toEqual([])
  expect(api).not.toHaveBeenCalled()
})

it('并发本地写入不同键不会互相覆盖，失败保留原数据', async () => {
  await Promise.all([call('local', 'set', { key: 'a', value: 1 }), call('local', 'set', { key: 'b', value: 2 })])
  expect(await call('local', 'poll')).toEqual({ target: 'local', values: { a: 1, b: 2 } })
  vi.mocked(writeStore).mockRejectedValueOnce(Error('空间不足'))
  await expect(call('local', 'set', { key: 'a', value: 9 })).rejects.toThrow('空间不足')
  expect(await call('local', 'get', { key: 'a' })).toBe(1)
})

it('登录后绑定当前账号，等待服务端确认且网络失败不回退本地', async () => {
  records.set('session', account('1'))
  vi.mocked(api).mockResolvedValueOnce({ value: { city: '杭州' } })
  expect(await call('cloud', 'get', { key: 'prefs' })).toEqual({ city: '杭州' })
  expect(api).toHaveBeenCalledWith('/xtab/script-storage/item', 'token-1', undefined, { component: 'c1', key: 'prefs' }, { timeout: 60000 })
  vi.mocked(api).mockRejectedValueOnce(Error('网络失败'))
  await expect(call('cloud', 'set', { key: 'prefs', value: 1 })).rejects.toThrow('网络失败')
  expect(writeStore).not.toHaveBeenCalled()
  await call('local', 'set', { key: 'prefs', value: 'local' })
  expect(await call('local', 'get', { key: 'prefs' })).toBe('local')
})

it('迁移种子只写一次云端：已有值不覆盖，未登录直接跳过', async () => {
  await seedScriptCloudStorage('inst', 'notes:v1', { version: 1, notes: [] })
  expect(api).not.toHaveBeenCalled()
  expect(writeStore).not.toHaveBeenCalled()

  records.set('session', account('3'))
  vi.mocked(api).mockResolvedValueOnce({ value: null }).mockResolvedValueOnce({ ok: true })
  await seedScriptCloudStorage('inst', 'notes:v1', { version: 1, notes: [] })
  expect(api).toHaveBeenNthCalledWith(1, '/xtab/script-storage/item', 'token-3', undefined, { component: 'inst', key: 'notes:v1' }, {
    timeout: 60000,
  })
  expect(api).toHaveBeenNthCalledWith(
    2,
    '/xtab/script-storage/item',
    'token-3',
    { component: 'inst', key: 'notes:v1', value: { version: 1, notes: [] } },
    undefined,
    { timeout: 120000 },
  )

  vi.mocked(api).mockReset()
  vi.mocked(api).mockResolvedValueOnce({ value: { version: 1, notes: [{ id: 'a' }] } })
  await seedScriptCloudStorage('inst', 'notes:v1', { version: 1, notes: [] })
  expect(api).toHaveBeenCalledTimes(1)
})

it('云端轮询展开服务端协议并保留缺失键与 null 的差别', async () => {
  records.set('session', account('1'))
  vi.mocked(api)
    .mockResolvedValueOnce({ keys: ['a', 'b'] })
    .mockResolvedValueOnce({ value: null })
  expect(await call('cloud', 'poll', { keys: ['a', 'missing'] })).toEqual({ target: 'cloud:1', values: { a: null } })
  expect(api).toHaveBeenCalledTimes(2)
})

it('云端写入与删除等待确认，并忽略桌面旧命名空间而使用当前登录账号', async () => {
  records.set('session', account('2'))
  vi.mocked(api).mockResolvedValue({ ok: true })
  await expect(call('cloud', 'set', { key: '', value: [null, 1] })).resolves.toBeUndefined()
  expect(api).toHaveBeenLastCalledWith('/xtab/script-storage/item', 'token-2', { component: 'c1', key: '', value: [null, 1] }, undefined, {
    timeout: 120000,
  })
  await expect(call('cloud', 'remove', { key: '' })).resolves.toBeUndefined()
  expect(api).toHaveBeenLastCalledWith('/xtab/script-storage/delete', 'token-2', { component: 'c1', key: '' }, undefined, {
    timeout: 30000,
  })
  expect(writeStore).not.toHaveBeenCalled()
})

it('本地调用固定原始目标，等待落盘期间登录不会将数据上传', async () => {
  let finish!: () => void
  vi.mocked(writeStore).mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      }),
  )
  const pending = call('cloud', 'set', { key: 'city', value: '杭州' })
  await vi.waitFor(() => expect(writeStore).toHaveBeenCalledTimes(1))
  records.set('session', account('1'))
  finish()
  await expect(pending).resolves.toBeUndefined()
  expect(api).not.toHaveBeenCalled()
})

it('账号切换后拒绝旧账号迟到读取，进行中写入不转交新账号', async () => {
  records.set('session', account('1'))
  let finish!: (value: unknown) => void
  vi.mocked(api).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  const pending = call('cloud', 'get', { key: 'private' })
  await vi.waitFor(() => expect(api).toHaveBeenCalledTimes(1))
  records.set('session', account('2'))
  finish({ value: 'old-account' })
  await expect(pending).rejects.toThrow('账号已切换')
  expect(api).toHaveBeenCalledTimes(1)
})

it('普通 JSON 不增加容量额度且原型名称作为普通数据安全保留', async () => {
  const value = JSON.parse('{"__proto__":{"polluted":true},"constructor":null}')
  value.long = '大'.repeat(300000)
  value.rows = Array.from({ length: 3000 }, (_, i) => [i, null, false])
  await call('local', 'set', { key: '__proto__', value })
  expect(await call('local', 'get', { key: '__proto__' })).toEqual(value)
  expect(await call('local', 'keys')).toEqual(['__proto__'])
  expect(({} as Record<string, unknown>).polluted).toBeUndefined()
})

it('拒绝有损 JSON 和循环引用，绝不覆盖现有数据', async () => {
  const cyclic: Record<string, unknown> = {}
  cyclic.self = cyclic
  for (const value of [undefined, NaN, Infinity, 1n, () => 1, new Date(), { value: undefined }, cyclic])
    await expect(call('local', 'set', { key: 'x', value })).rejects.toThrow('JSON')
  expect(writeStore).not.toHaveBeenCalled()
})

it('宿主只在独立本地记录缺失时迁移旧快照，不复活已删除数据', async () => {
  await call('local', 'seed', { value: { city: '杭州' } })
  expect(await call('local', 'get', { key: 'city' })).toBe('杭州')
  await call('local', 'seed', { value: { city: '北京', other: true } })
  expect(await call('local', 'keys')).toEqual(['city'])
  expect(await call('local', 'get', { key: 'city' })).toBe('杭州')
  await call('local', 'remove', { key: 'city' })
  await call('local', 'seed', { value: { city: '杭州' } })
  expect(await call('local', 'keys')).toEqual([])
  await expect(call('cloud', 'seed', { value: {} })).rejects.toThrow('本地')
})

it('内部写入回执返回同一次落盘选定的目标，包括不存在键删除', async () => {
  expect(await call('local', 'set', { key: 'city', value: '杭州', withTarget: true })).toEqual({ target: 'local' })
  expect(await call('cloud', 'remove', { key: 'missing', withTarget: true })).toEqual({ target: 'local' })
  expect(writeStore).toHaveBeenCalledTimes(1)
  vi.mocked(writeStore).mockRejectedValueOnce(Error('保存失败'))
  await expect(call('local', 'set', { key: 'city', value: '北京', withTarget: true })).rejects.toThrow('保存失败')
})

it('匿名写入在落盘中登录后仍回执本地目标，不上传新账号', async () => {
  let finish!: () => void
  vi.mocked(writeStore).mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      }),
  )
  const pending = call('cloud', 'set', { key: 'city', value: '杭州', withTarget: true })
  await vi.waitFor(() => expect(writeStore).toHaveBeenCalledTimes(1))
  records.set('session', account('1'))
  finish()
  expect(await pending).toEqual({ target: 'local' })
  expect(api).not.toHaveBeenCalled()
})

it('云端写入与回执绑定一次捕获的账号，不预读快照或向新账号转交', async () => {
  records.set('session', account('1'))
  let finish!: (value: unknown) => void
  vi.mocked(api).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  const pending = call('cloud', 'set', { key: 'city', value: '杭州', withTarget: true })
  await vi.waitFor(() => expect(api).toHaveBeenCalledTimes(1))
  expect(api).toHaveBeenCalledWith('/xtab/script-storage/item', 'token-1', { component: 'c1', key: 'city', value: '杭州' }, undefined, {
    timeout: 120000,
  })
  records.set('session', account('2'))
  finish({ ok: true })
  expect(await pending).toEqual({ target: 'cloud:1' })
  expect(api).toHaveBeenCalledTimes(1)
  expect(readStore).toHaveBeenCalledTimes(1)
  expect(writeStore).not.toHaveBeenCalled()
})

it('云端删除回执不替代失败确认，普通删除仍保持 void 接口', async () => {
  records.set('session', account('1'))
  vi.mocked(api).mockResolvedValueOnce({ ok: true }).mockRejectedValueOnce(Error('网络失败')).mockResolvedValueOnce({ ok: true })
  expect(await call('cloud', 'remove', { key: 'city', withTarget: true })).toEqual({ target: 'cloud:1' })
  await expect(call('cloud', 'remove', { key: 'city', withTarget: true })).rejects.toThrow('网络失败')
  expect(await call('cloud', 'remove', { key: 'city' })).toBeUndefined()
})

it('预览读取当前本地副本，只在记录缺失时使用旧快照且不写入', async () => {
  expect(await call('local', 'preview', { value: { city: '旧快照' } })).toEqual({ city: '旧快照' })
  expect(writeStore).not.toHaveBeenCalled()
  await call('local', 'set', { key: 'city', value: '当前本地' })
  const copy = (await call('local', 'preview', { value: { city: '旧快照' } })) as Record<string, unknown>
  expect(copy).toEqual({ city: '当前本地' })
  copy.city = '预览修改'
  expect(await call('local', 'get', { key: 'city' })).toBe('当前本地')
  await call('local', 'remove', { key: 'city' })
  expect(await call('local', 'preview', { value: { city: '旧快照' } })).toEqual({})
  expect(writeStore).toHaveBeenCalledTimes(2)
  await expect(call('cloud', 'preview', { value: {} })).rejects.toThrow('本地')
})

it('并发云写在等待前捕获账号，切换后排队请求仍使用原令牌', async () => {
  records.set('session', account('1'))
  let finish!: () => void
  vi.mocked(api)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ ok: true })
        }),
    )
    .mockResolvedValue({ ok: true })
  const first = call('cloud', 'set', { key: 'first', value: 1, withTarget: true })
  const second = call('cloud', 'remove', { key: 'second', withTarget: true })
  try {
    await vi.waitFor(() => expect(readStore).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(api).toHaveBeenCalled())
    expect(api).toHaveBeenCalledTimes(1)
    records.set('session', account('2'))
    finish()
    expect(await Promise.all([first, second])).toEqual([{ target: 'cloud:1' }, { target: 'cloud:1' }])
    expect(api).toHaveBeenNthCalledWith(2, '/xtab/script-storage/delete', 'token-1', { component: 'c1', key: 'second' }, undefined, {
      timeout: 30000,
    })
    expect(readStore).toHaveBeenCalledTimes(2)
  } finally {
    finish?.()
    await Promise.allSettled([first, second])
  }
})

it('同账号组件的同键云写按调用顺序确认，较早请求不会最后覆盖新值', async () => {
  records.set('session', account('1'))
  let finish!: () => void
  let saved: unknown
  vi.mocked(api)
    .mockImplementationOnce(
      (_path, _token, body) =>
        new Promise((resolve) => {
          finish = () => {
            saved = (body as { value: unknown }).value
            resolve({ ok: true })
          }
        }),
    )
    .mockImplementation(async (_path, _token, body) => {
      saved = (body as { value: unknown }).value
      return { ok: true } as never
    })
  const first = call('cloud', 'set', { key: 'same', value: 'old', withTarget: true })
  const second = call('cloud', 'set', { key: 'same', value: 'new', withTarget: true })
  try {
    await vi.waitFor(() => expect(api).toHaveBeenCalled())
    expect(api).toHaveBeenCalledTimes(1)
    finish()
    await Promise.all([first, second])
    expect(saved).toBe('new')
  } finally {
    finish?.()
    await Promise.allSettled([first, second])
  }
})
