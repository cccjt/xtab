import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

// 账号面板不再自行渲染错误，统一上报宿主顶部通用消息条。
it('账号面板错误上报宿主顶部，不在卡片内渲染', () => {
  const panel = readFileSync('src/components/AccountPanel.vue', 'utf8')
  const app = readFileSync('src/App.vue', 'utf8')
  const css = readFileSync('src/native.css', 'utf8')

  expect(panel).toContain('error: [message: string]')
  expect(panel).not.toContain('const error = ref')
  expect(panel).not.toContain('error.value')
  expect(panel).not.toContain('class="form-error"')
  // 发码失败、登录校验失败、头像保存失败都要经同一事件上报。
  expect(panel.match(/emit\('error'/g)?.length).toBeGreaterThanOrEqual(6)

  // 父级把账号错误并入顶部通用消息，且消息条固定在桌面顶部。
  expect(app).toContain('@error="error = $event"')
  expect(app).toContain('class="native-error"')
  const nativeError = css.slice(css.indexOf('.native-error'), css.indexOf('.native-error > button'))
  expect(nativeError).toContain('top: 24px')
  expect(nativeError).not.toContain('bottom:')
})

// 登录表单支持密码登录与邮箱验证码登录/注册，不出现管理员账号字样，但后端入口能力保留。
it('登录表单文案统一为邮箱或手机号，不出现管理员账号与短信入口', () => {
  const panel = readFileSync('src/components/AccountPanel.vue', 'utf8')
  const auth = readFileSync('src/auth.ts', 'utf8')

  expect(panel).not.toContain('管理员账号')
  expect(panel).not.toContain('短信')
  expect(panel).toContain('placeholder="请输入邮箱或手机号"')
  expect(panel).toContain('placeholder="请输入邮箱"')
  expect(panel).toContain('还没有账号？立即注册')
  expect(panel).toContain(':maxlength="100"')
  expect(auth).not.toContain('请输入正确的手机号或管理员账号')
  // 密码登录仍接受字母账号，仅界面不再提示；管理员可继续维护默认配置。
  expect(auth).toContain('[A-Za-z0-9_.-]{3,32}')
})
