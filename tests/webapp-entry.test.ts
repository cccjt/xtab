import { expect, it } from 'vitest'
import { isWebAppEntry, parseWebAppPageParams, validWebAppId, webAppPageUrl } from '../src/webapp-entry'

it('仅将带 webApp 标记的 xtabScript 组件识别为 Web 应用入口', () => {
  expect(isWebAppEntry({ type: 'component', component: 'xtabScript', config: { webApp: true } })).toBe(true)
  expect(isWebAppEntry({ type: 'component', component: 'xtabScript', config: {} })).toBe(false)
  expect(isWebAppEntry({ type: 'icon', config: { webApp: true } })).toBe(false)
  expect(isWebAppEntry({ type: 'component', component: 'xtabBuiltin', config: { webApp: true } })).toBe(false)
})

it('生成并解析应用整页地址，非法标识不会进入查询参数', () => {
  expect(validWebAppId('local-abc_1')).toBe('local-abc_1')
  expect(validWebAppId('../x')).toBe('')
  const url = webAppPageUrl('https://xtab.ycwlsoft.com/app.html', 'instance-1', 'uid_2')
  expect(url).toBe('https://xtab.ycwlsoft.com/app.html?i=instance-1&u=uid_2')
  expect(parseWebAppPageParams(url)).toEqual({ instanceId: 'instance-1', uid: 'uid_2' })
  expect(webAppPageUrl('chrome-extension://abcdefghijklmnop/app.html', 'instance-1', 'uid_2')).toBe(
    'chrome-extension://abcdefghijklmnop/app.html?i=instance-1&u=uid_2',
  )
  expect(parseWebAppPageParams('https://xtab.ycwlsoft.com/app.html?i=bad*value&u=../x')).toEqual({ instanceId: '', uid: '' })
})
