import { it, expect, vi } from 'vitest'
import { api, encryptFields, login, registerEmail, sendEmailCode, validateLogin, validateRegister } from '../src/auth'
// 关闭请求按 UTF-8 字节数选择 keepalive，避免大快照超过浏览器配额而直接失败。
it('关闭提交只为小请求启用 keepalive，普通同步不受影响', async () => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ code: 200, data: {} })))
  vi.stubGlobal('fetch', fetchMock)
  try {
    await api('/xtab/sync', 'test-only', { text: '设置' }, undefined, { keepalive: true })
    await api('/xtab/sync', 'test-only', { text: '中'.repeat(20000) }, undefined, { keepalive: true })
    await api('/xtab/config', 'test-only')
    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][]
    expect(calls.map((call) => call[1].keepalive)).toEqual([true, false, false])
    expect(calls[0][1].headers).toMatchObject({
      Authorization: 'Bearer test-only',
      'X-XTab-Client': 'web',
      'X-XTab-Version': expect.stringMatching(/^\d+\.\d+\.\d+$/),
    })
  } finally {
    vi.unstubAllGlobals()
  }
})
// 版本头只属于 xTab 接口；共用账号接口不因客户端升级而增加字段。
it('只有 xTab 接口携带客户端版本头', async () => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ code: 200, data: {} })))
  vi.stubGlobal('fetch', fetchMock)
  try {
    await api('/xtab/config', 'test-only')
    await api('/app/auth/initialize', undefined, {})
    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][]
    expect(calls[0][1].headers).toHaveProperty('X-XTab-Version')
    expect(calls[1][1].headers).not.toHaveProperty('X-XTab-Version')
  } finally {
    vi.unstubAllGlobals()
  }
})
it('账号输入在请求前校验邮箱、手机号、密码和验证码', () => {
  expect(() => validateLogin('email', 'User@Example.com', '123456')).not.toThrow()
  expect(() => validateLogin('password', '13800000000', 'a secure password')).not.toThrow()
  expect(() => validateLogin('email', '123', '123456')).toThrow('邮箱')
  expect(() => validateLogin('email', 'user@example.com', '12345')).toThrow('6 位')
  expect(() => validateLogin('password', '13800000000', '')).toThrow('密码')
})
// 管理员用环境账号登录 xTab 维护默认配置：密码入口允许管理员账号、手机号与邮箱，邮箱验证码登录只接受邮箱。
it('密码登录允许管理员账号、手机号与邮箱，邮箱验证码登录只接受邮箱', () => {
  expect(() => validateLogin('password', 'admin', 'a secure password')).not.toThrow()
  expect(() => validateLogin('password', 'admin_01', 'a secure password')).not.toThrow()
  expect(() => validateLogin('password', 'admin@example.com', 'a secure password')).not.toThrow()
  expect(() => validateLogin('password', 'ad', 'a secure password')).toThrow('请输入正确的邮箱或手机号')
  expect(() => validateLogin('email', 'admin', '123456')).toThrow('邮箱')
})
it('邮箱注册校验昵称 2-20 字、密码 6-64 位与 6 位验证码', () => {
  expect(() => validateRegister('user@example.com', '123456', '小明', 'secret1')).not.toThrow()
  expect(() => validateRegister('bad', '123456', '小明', 'secret1')).toThrow('邮箱')
  expect(() => validateRegister('user@example.com', '12345', '小明', 'secret1')).toThrow('6 位')
  expect(() => validateRegister('user@example.com', '123456', '小', 'secret1')).toThrow('昵称')
  expect(() => validateRegister('user@example.com', '123456', '小明', '12345')).toThrow('密码')
  expect(() => validateRegister('user@example.com', '123456', '小明', 'x'.repeat(65))).toThrow('密码')
})
it('密码登录走 xTab 专用入口，管理员与普通用户共用同一响应校验', async () => {
  const pair = await crypto.subtle.generateKey(
    { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['encrypt', 'decrypt'],
  )
  const publicKey = Buffer.from(await crypto.subtle.exportKey('spki', pair.publicKey)).toString('base64')
  const paths: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: any) => {
      const path = new URL(url).pathname
      paths.push(path)
      return new Response(
        JSON.stringify({
          code: 200,
          data: path.endsWith('initialize')
            ? { publicKey }
            : { token: 'test-only', userId: 'super-admin', nickname: '超级管理员', role: 'admin' },
        }),
      )
    }),
  )
  try {
    const session = await login('password', 'admin', 'a secure password')
    expect(paths).toContain('/xtab/auth/password-login')
    expect(paths).not.toContain('/app/auth/password-login')
    expect(session.profile.userId).toBe('super-admin')
  } finally {
    vi.unstubAllGlobals()
  }
})
it('邮箱注册、验证码登录与发码均通过自有后端且不发送明文凭据', async () => {
  const pair = await crypto.subtle.generateKey(
    { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['encrypt', 'decrypt'],
  )
  const publicKey = Buffer.from(await crypto.subtle.exportKey('spki', pair.publicKey)).toString('base64')
  const bodies: Record<string, any> = {}
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: any) => {
      const path = new URL(url).pathname
      bodies[path] = JSON.parse(init.body)
      return new Response(
        JSON.stringify({
          code: 200,
          data: path.endsWith('initialize')
            ? { publicKey }
            : path.endsWith('/login') || path.endsWith('/register')
              ? { token: 'test-only', userId: '42', nickname: '新用户', email: 'user@example.com' }
              : null,
        }),
      )
    }),
  )
  try {
    await sendEmailCode('User@Example.com')
    const session = await login('email', 'User@Example.com', '123456')
    expect(session.profile.userId).toBe('42')
    expect(session.profile.email).toBe('user@example.com')
    expect(bodies['/xtab/auth/email/send'].email).not.toContain('User@Example.com')
    expect(
      new TextDecoder().decode(
        await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, pair.privateKey, Buffer.from(bodies['/xtab/auth/email/send'].email, 'base64')),
      ),
    ).toBe('user@example.com')
    const fields = bodies['/xtab/auth/email/login']
    expect(
      new TextDecoder().decode(
        await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, pair.privateKey, Buffer.from(fields.emailCode, 'base64')),
      ),
    ).toBe('123456')
    expect(fields).not.toHaveProperty('password')
    const registered = await registerEmail('User@Example.com', '654321', ' 小明 ', 'secret123')
    expect(registered.token).toBe('test-only')
    const reg = bodies['/xtab/auth/email/register']
    expect(
      new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, pair.privateKey, Buffer.from(reg.emailCode, 'base64'))),
    ).toBe('654321')
    expect(
      new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, pair.privateKey, Buffer.from(reg.nickname, 'base64'))),
    ).toBe('小明')
    expect(
      new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, pair.privateKey, Buffer.from(reg.password, 'base64'))),
    ).toBe('secret123')
  } finally {
    vi.unstubAllGlobals()
  }
})
it('RSA-OAEP SHA-256 密文可由同算法私钥解密，支持中文', async () => {
  const pair = await crypto.subtle.generateKey(
    { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['encrypt', 'decrypt'],
  )
  const spki = await crypto.subtle.exportKey('spki', pair.publicKey)
  const publicKey = '-----BEGIN PUBLIC KEY-----\n' + Buffer.from(spki).toString('base64') + '\n-----END PUBLIC KEY-----'
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: 200, data: { publicKey } }))))
  try {
    const result = await encryptFields({ username: '测试用户', password: 'test-password-only' })
    expect(result.password).not.toContain('test-password')
    const decrypted = await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, pair.privateKey, Buffer.from(result.username, 'base64'))
    expect(new TextDecoder().decode(decrypted)).toBe('测试用户')
  } finally {
    vi.unstubAllGlobals()
  }
})
