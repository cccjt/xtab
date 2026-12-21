import { beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ apiForm: vi.fn(), readStore: vi.fn() }))
vi.mock('../src/auth', () => ({ apiForm: mocks.apiForm }))
vi.mock('../src/storage', () => ({ readStore: mocks.readStore }))

const { dataUrlToBlob, uploadDesktopIcon } = await import('../src/icon-service')
const dataUrl = 'data:image/png;base64,iVBORw0KGgo='

beforeEach(() => {
  vi.clearAllMocks()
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

it('图标按 512 KB 上限校验，超限直接拒绝且不发起请求', async () => {
  mocks.readStore.mockResolvedValue({ token: 'token' })
  mocks.apiForm.mockResolvedValue({ url: '/xtab/icons/' + 'a'.repeat(64) })
  const oversized = new Blob([new Uint8Array(512 * 1024 + 1)], { type: 'image/png' })
  await expect(uploadDesktopIcon(oversized)).rejects.toThrow('图标不能超过 512 KB')
  expect(mocks.apiForm).not.toHaveBeenCalled()
  const allowed = new Blob([new Uint8Array(512 * 1024)], { type: 'image/png' })
  await expect(uploadDesktopIcon(allowed)).resolves.toBe('https://api.ycwlsoft.com/xtab/icons/' + 'a'.repeat(64))
})
