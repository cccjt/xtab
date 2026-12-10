import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { avatarImageUrl } from '../src/avatar-url'

// 侧栏头像复用账号头像：预设生成离线 SVG，上传图片原样透传。
it('预设头像生成可直接渲染的图片地址，且包含对应渐变与图形', () => {
  const url = avatarImageUrl('preset:1')
  expect(url).toMatch(/^data:image\/svg\+xml;charset=utf-8,/)
  const svg = decodeURIComponent(url.slice(url.indexOf(',') + 1))
  expect(svg).toContain('#5B8DEF')
  expect(svg).toContain('M8 34 L18 16')
})

it('上传头像原样透传，空值与未知标识不生成图片', () => {
  const data = 'data:image/png;base64,iVBORw0KGgo='
  expect(avatarImageUrl(data)).toBe(data)
  expect(avatarImageUrl(null)).toBe('')
  expect(avatarImageUrl('preset:99')).toBe('')
  expect(avatarImageUrl('https://example.com/a.png')).toBe('')
})

it('宿主初始化与头像更新都向桌面传递图片地址', () => {
  const app = readFileSync('src/App.vue', 'utf8')
  const bridge = readFileSync('native/bridge.js', 'utf8')

  expect(app).toContain("import { avatarImageUrl } from './avatar-url'")
  expect(app).toMatch(/profile: state\.value\.profile[\s\S]{0,220}avatar: avatarImageUrl/)
  expect(app).toContain("send({ type: 'xtab:avatar', avatar: avatarImageUrl(next.profile.avatar) })")
  expect(bridge).toContain("'xtab:avatar'")
  expect(bridge).toContain('useUserInfo().value.avatar')
  expect(bridge).toMatch(/userInfo[\s\S]{0,160}avatar:message\.profile\.avatar/)
  // 退出登录若只删 token，侧栏会残留上一个账号的头像与昵称。
  expect(bridge).toMatch(/else\{localStorage\.removeItem\('userInfo'\);localStorage\.removeItem\('token'\);\}/)
})
