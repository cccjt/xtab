import { afterEach, expect, it, vi } from 'vitest'
const dispatch = vi.hoisted(() => vi.fn())
vi.mock('../src/coordinator', () => ({ dispatch }))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
  vi.resetModules()
})
// 网页与扩展使用同一认证协调器，不再将真实登录按钮阻挡在预览模式。
it('网页端可发送验证码并提交登录，不模拟会话', async () => {
  vi.stubGlobal('chrome', undefined)
  const { request } = await import('../src/bridge')
  dispatch.mockResolvedValue({ key: 'user:42' })
  await request({ type: 'sendSms', account: '13800000000' })
  expect(await request({ type: 'login', mode: 'sms', account: '13800000000', secret: '123456' })).toEqual({ key: 'user:42' })
  expect(dispatch).toHaveBeenCalledTimes(2)
})
