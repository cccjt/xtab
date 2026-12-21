import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const store = vi.hoisted(() => new Map<string, unknown>())
vi.mock('../src/storage', () => ({
  readStore: async (key: string) => structuredClone(store.get(key)),
  writeStore: async (key: string, value: unknown) => {
    store.set(key, structuredClone(value))
  },
  removeStore: async (key: string) => {
    store.delete(key)
  },
}))
const session = { token: 'browser-token', profile: { userId: '42', avatar: null } }
const browserKey = 'a'.repeat(64)
const current = (overrides = {}) => ({ browserKey, revision: 'revision-1', session, reason: null, ...overrides })
const response = (data: unknown) => new Response(JSON.stringify({ code: 200, data }))

beforeEach(() => {
  vi.resetModules()
  store.clear()
  vi.stubGlobal('location', { origin: 'https://xtab.ycwlsoft.com' })
  vi.stubGlobal('chrome', undefined)
})
afterEach(() => vi.unstubAllGlobals())

it('网页通过专用 Cookie 接续登录，不向普通接口自动附加 Cookie', async () => {
  const fetcher = vi.fn().mockResolvedValue(response(current()))
  vi.stubGlobal('fetch', fetcher)
  const { checkBrowserSession } = await import('../src/browser-session')
  expect((await checkBrowserSession(null))?.session).toEqual(session)
  expect(fetcher).toHaveBeenCalledWith(
    'https://api.ycwlsoft.com/xtab/auth/browser/status',
    expect.objectContaining({
      credentials: 'include',
      redirect: 'error',
      headers: expect.objectContaining({ 'X-XTab-Browser-Request': '1' }),
    }),
  )
})

it('扩展从当前浏览器 Cookie 读取标识，忽略存储里复制来的其他浏览器标识', async () => {
  store.set('browserSession', { browserKey: 'b'.repeat(64), revision: 'foreign', linked: true })
  const get = vi.fn().mockResolvedValue({ value: browserKey })
  const set = vi.fn().mockResolvedValue({ value: browserKey })
  vi.stubGlobal('chrome', { runtime: { id: 'extension' }, cookies: { get, set } })
  const fetcher = vi.fn().mockResolvedValue(response(current()))
  vi.stubGlobal('fetch', fetcher)
  const { checkBrowserSession } = await import('../src/browser-session')
  await checkBrowserSession(null)
  expect(get).toHaveBeenCalledWith({ url: 'https://api.ycwlsoft.com/', name: '__Host-xtab-browser-v1' })
  expect(fetcher.mock.calls[0][1]).toMatchObject({ credentials: 'omit', headers: { 'X-XTab-Browser': browserKey } })
  // 每次检查都重写 Cookie：有效期跟着服务端记录一起滑动续期
  expect(set).toHaveBeenCalledWith(expect.objectContaining({ name: '__Host-xtab-browser-v1', value: browserKey }))
  expect(set.mock.calls[0][0].expirationDate).toBeGreaterThan(Date.now() / 1000 + 399 * 86400)
})

it('扩展先登录会写入网页可使用的 host-only HttpOnly Cookie', async () => {
  const set = vi.fn().mockResolvedValue({ value: browserKey })
  vi.stubGlobal('chrome', { runtime: { id: 'extension' }, cookies: { get: vi.fn().mockResolvedValue(null), set } })
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(current())))
  const { connectBrowserSession } = await import('../src/browser-session')
  expect(await connectBrowserSession(session)).toEqual(session)
  expect(set).toHaveBeenCalledWith(
    expect.objectContaining({
      url: 'https://api.ycwlsoft.com/',
      name: '__Host-xtab-browser-v1',
      value: browserKey,
      secure: true,
      httpOnly: true,
      path: '/',
      sameSite: 'lax',
    }),
  )
  expect(set.mock.calls[0][0]).not.toHaveProperty('domain')
})

it('已退出的浏览器记录覆盖旧本地登录，不重新发布旧 token', async () => {
  const fetcher = vi.fn().mockResolvedValue(response(current({ session: null, reason: 'logout', revision: 'out' })))
  vi.stubGlobal('fetch', fetcher)
  const { checkBrowserSession } = await import('../src/browser-session')
  expect(await checkBrowserSession(session)).toMatchObject({ session: null, reason: 'logout' })
  expect(fetcher).toHaveBeenCalledTimes(1)
})

it('只有从未关联的旧登录才能在缺少浏览器记录时迁移一次', async () => {
  const missing = { browserKey: null, revision: null, session: null, reason: 'missing' }
  const fetcher = vi.fn().mockResolvedValueOnce(response(missing)).mockResolvedValueOnce(response(current()))
  vi.stubGlobal('fetch', fetcher)
  const { checkBrowserSession } = await import('../src/browser-session')
  expect((await checkBrowserSession(session))?.session).toEqual(session)
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toMatchObject({ bootstrap: true })
  fetcher.mockResolvedValueOnce(response(missing))
  expect(await checkBrowserSession(session)).toMatchObject({ session: null })
  expect(fetcher).toHaveBeenCalledTimes(3)
})

it('网络失败保留本地关联，不伪装成退出', async () => {
  const link = { browserKey, revision: 'revision-1', linked: true }
  store.set('browserSession', link)
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
  const { checkBrowserSession } = await import('../src/browser-session')
  await expect(checkBrowserSession(session)).rejects.toThrow('offline')
  expect(store.get('browserSession')).toEqual(link)
})

it('会话接口返回空正文时提示服务不可用，不暴露 JSON 解析英文错误', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('')))
  const { checkBrowserSession } = await import('../src/browser-session')
  await expect(checkBrowserSession(null)).rejects.toThrow('浏览器会话服务暂不可用，请稍后重试')
})

it('离线退出持久保存旧版本，恢复后只重试该版本并接受新的登录', async () => {
  store.set('browserSession', { browserKey, revision: 'revision-1', linked: true })
  const fetcher = vi
    .fn()
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce(response(current({ revision: 'revision-2' })))
    .mockResolvedValueOnce(response(current({ revision: 'revision-2' })))
  vi.stubGlobal('fetch', fetcher)
  const { endBrowserSession, checkBrowserSession } = await import('../src/browser-session')
  await endBrowserSession(session)
  expect(store.get('browserLogout')).toMatchObject({ expectedRevision: 'revision-1' })
  expect((await checkBrowserSession(null))?.session).toEqual(session)
  expect(JSON.parse(fetcher.mock.calls[1][1].body).expectedRevision).toBe('revision-1')
  expect(store.has('browserLogout')).toBe(false)
})

it('其他网页来源不接入浏览器会话，也不读取或写入生产 Cookie', async () => {
  vi.stubGlobal('location', { origin: 'https://unrelated.example' })
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  const { checkBrowserSession, connectBrowserSession } = await import('../src/browser-session')
  expect(await checkBrowserSession(session)).toBeUndefined()
  expect(await connectBrowserSession(session)).toEqual(session)
  expect(fetcher).not.toHaveBeenCalled()
})

it('首次升级尚未关联时离线退出仍持久记录意图，恢复后提交迁移退出', async () => {
  const fetcher = vi.fn().mockRejectedValue(new TypeError('offline'))
  vi.stubGlobal('fetch', fetcher)
  const { endBrowserSession, checkBrowserSession } = await import('../src/browser-session')
  await endBrowserSession(session)
  expect(store.get('browserLogout')).toMatchObject({ migration: true })
  expect(store.get('browserSession')).toMatchObject({ linked: true })
  fetcher.mockReset().mockImplementation(async () => response(current({ session: null, reason: 'logout', revision: 'migrated-out' })))
  expect(await checkBrowserSession(null)).toMatchObject({ session: null, reason: 'logout' })
  expect(fetcher.mock.calls[0][0]).toContain('/logout')
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toMatchObject({ migration: true })
  expect(store.has('browserLogout')).toBe(false)
})
