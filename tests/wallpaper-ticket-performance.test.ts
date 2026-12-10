import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { api, ApiError } from '../src/auth'
vi.mock('../src/auth', () => ({
  api: vi.fn(),
  ApiError: class ApiError extends Error {
    constructor(
      message: string,
      public status: number,
    ) {
      super(message)
    }
  },
}))
beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
})
afterEach(() => vi.unstubAllGlobals())
const id = '0123456789abcdef0123456789abcdef'
const ticket = (value: string) => ({ ticket: value, expires: Math.floor(Date.now() / 1000) + 1800 })

it('十个官方壁纸并发请求共用一次领票，完成后复用有效票据', async () => {
  let finish!: (value: unknown) => void
  const pending = new Promise((resolve) => {
    finish = resolve
  })
  vi.mocked(api).mockImplementation(async (path) => (path.endsWith('/ticket') ? pending : { url: '/video', thumb: '/cover' }))
  const { wallpaperService } = await import('../src/wallpaper-service')
  const tasks = Array.from({ length: 10 }, () => wallpaperService({ action: 'officialResolve', id }))
  await vi.waitFor(() => expect(vi.mocked(api).mock.calls.filter(([path]) => path.endsWith('/ticket'))).toHaveLength(1))
  finish(ticket('shared'))
  await Promise.all(tasks)
  await wallpaperService({ action: 'officialResolve', id })
  expect(vi.mocked(api).mock.calls.filter(([path]) => path.endsWith('/ticket'))).toHaveLength(1)
})

it('领票失败后重新领取，禁用本地存储时指纹仍保持稳定', async () => {
  vi.stubGlobal('localStorage', {
    getItem() {
      throw Error('disabled')
    },
    setItem() {
      throw Error('disabled')
    },
  })
  let count = 0
  vi.mocked(api).mockImplementation(async (path) => {
    if (!path.endsWith('/ticket')) return { url: '/video' }
    if (++count === 1) throw Error('离线')
    return ticket('retry')
  })
  const { wallpaperService } = await import('../src/wallpaper-service')
  await expect(wallpaperService({ action: 'officialResolve', id })).rejects.toThrow('离线')
  await expect(wallpaperService({ action: 'officialResolve', id })).resolves.toMatchObject({ url: '/video' })
  const calls = vi.mocked(api).mock.calls.filter(([path]) => path.endsWith('/ticket'))
  expect(calls).toHaveLength(2)
  // 每次重试都需要新密文；指纹稳定与 nonce 更新由真实解密互通用例验证。
  expect(calls[0][2]).toMatchObject({ proof: expect.any(String) })
  expect(calls[0][2]).not.toEqual(calls[1][2])
})

it('迟到的旧票据 401 不清空其他请求已经刷新的票据', async () => {
  let lateReject!: (error: Error) => void,
    issued = 0,
    oldRequests = 0
  const late = new Promise((_resolve, reject) => {
    lateReject = reject
  })
  vi.mocked(api).mockImplementation(async (path, _token, _body, _query, options) => {
    if (path.endsWith('/ticket')) return ticket(++issued === 1 ? 'old' : 'new')
    if (options?.headers?.['X-Xtab-Ticket'] === 'old') {
      if (++oldRequests === 1) return { url: '/video', thumb: '/cover' }
      if (oldRequests === 2) throw new ApiError('expired', 401)
      return late
    }
    return { url: '/video', thumb: '/cover' }
  })
  const { wallpaperService } = await import('../src/wallpaper-service')
  // 先填充旧票据，使两次并发请求确定使用同一旧票据。
  await wallpaperService({ action: 'officialResolve', id })
  const first = wallpaperService({ action: 'officialResolve', id })
  const second = wallpaperService({ action: 'officialResolve', id })
  await first
  lateReject(new ApiError('expired', 401))
  await second
  expect(issued).toBe(2)
})
