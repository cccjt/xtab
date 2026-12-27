import { afterEach, expect, it, vi } from 'vitest'
const dispatch = vi.hoisted(() => vi.fn())
vi.mock('../src/coordinator', () => ({ dispatch }))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
  vi.resetModules()
})
// 网页与扩展使用同一认证协调器，不再将真实登录按钮阻挡在预览模式。
it('网页端可发送邮箱验证码并提交登录与注册，不模拟会话', async () => {
  vi.stubGlobal('chrome', undefined)
  const { request } = await import('../src/bridge')
  dispatch.mockResolvedValue({ key: 'user:42' })
  await request({ type: 'sendEmail', account: 'user@example.com' })
  expect(await request({ type: 'login', mode: 'email', account: 'user@example.com', secret: '123456' })).toEqual({ key: 'user:42' })
  expect(
    await request({ type: 'register', account: 'user@example.com', secret: '654321', nickname: '小明', password: 'secret1' }),
  ).toEqual({ key: 'user:42' })
  expect(dispatch).toHaveBeenCalledTimes(3)
})
