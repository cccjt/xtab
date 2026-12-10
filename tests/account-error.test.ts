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
