import { beforeEach, expect, it, vi } from 'vitest'
import { readStore, writeStore } from '../src/storage'
import {
  DEFAULT_BALL_SETTINGS,
  clearSiteDisabled,
  installPagePlugin,
  MAX_PAGE_PLUGINS,
  readBallSettings,
  readPagePlugins,
  saveBallSettings,
  setPagePluginEnabled,
  setSiteDisabled,
  siteDisabled,
  uninstallPagePlugin,
} from '../src/page-plugins/store'

vi.mock('../src/storage', () => ({
  readStore: vi.fn(),
  writeStore: vi.fn(),
  withStoreLock: (run: () => unknown) => run(),
}))

const state = new Map<string, unknown>()
const pageSource = (match = 'https://a.test/*') =>
  `// ==UserScript==\n// @name 页面脚本\n// @description 在网页运行\n// @match ${match}\n// @exclude https://a.test/private/*\n// @run-at document-start\n// ==/UserScript==\nroot.textContent="1";`

beforeEach(() => {
  state.clear()
  vi.mocked(readStore).mockImplementation(async (key) => structuredClone(state.get(key)) as never)
  vi.mocked(writeStore).mockImplementation(async (key, value) => {
    state.set(key, structuredClone(value))
  })
})

it('安装网页插件时解析匹配规则并默认启用', async () => {
  const plugin = await installPagePlugin({ id: 'p1', name: '页面脚本', version: '1.2.0', source: pageSource() })
  expect(plugin).toMatchObject({
    id: 'p1',
    name: '页面脚本',
    version: '1.2.0',
    matches: ['https://a.test/*'],
    excludes: ['https://a.test/private/*'],
    runAt: 'document_start',
    enabled: true,
    siteDisabled: [],
  })
  const saved = state.get('pagePlugins') as any[]
  expect(saved[0].matches).toBeUndefined()
  expect((await readPagePlugins())[0]).toMatchObject({ id: 'p1', matches: ['https://a.test/*'] })
})

it('没有 @match 的脚本不能作为网页插件安装，重复安装保留用户状态', async () => {
  await expect(installPagePlugin({ id: 'p1', name: '卡片', version: '1.0.0', source: '// ==UserScript==\n// @name 卡片\n// @description 只做卡片\n// ==/UserScript==\nroot.textContent=1' })).rejects.toThrow(
    '@match',
  )
  await installPagePlugin({ id: 'p1', name: '页面脚本', version: '1.0.0', source: pageSource() })
  await setPagePluginEnabled('p1', false)
  await setSiteDisabled('p1', 'A.Test', true)
  const installedAt = (await readPagePlugins())[0]!.installedAt
  const updated = await installPagePlugin({ id: 'p1', name: '页面脚本', version: '1.1.0', source: pageSource('https://b.test/*') })
  expect(updated).toMatchObject({ matches: ['https://b.test/*'], enabled: false, siteDisabled: ['a.test'], installedAt })
  expect(siteDisabled(updated, 'A.TEST')).toBe(true)
})

it('站点停用可逐条恢复，也能一键清空', async () => {
  await installPagePlugin({ id: 'p1', name: '页面脚本', version: '1.0.0', source: pageSource() })
  await setSiteDisabled('p1', 'a.test', true)
  await setSiteDisabled('p1', 'b.test', true)
  expect((await readPagePlugins())[0]!.siteDisabled).toEqual(['a.test', 'b.test'])
  await setSiteDisabled('p1', 'a.test', false)
  expect((await readPagePlugins())[0]!.siteDisabled).toEqual(['b.test'])
  await clearSiteDisabled('p1')
  expect((await readPagePlugins())[0]!.siteDisabled).toEqual([])
  await expect(setSiteDisabled('p1', 'https://a.test', true)).rejects.toThrow('网站域名无效')
})

it('数量上限、重复标识与损坏记录都不会破坏已安装列表', async () => {
  state.set(
    'pagePlugins',
    (Array.from({ length: MAX_PAGE_PLUGINS + 2 }, (_, index) => ({
      id: 'p' + index,
      name: '插件' + index,
      version: '1.0.0',
      source: pageSource('https://a.test/*'),
      enabled: true,
      siteDisabled: [],
      installedAt: index,
      updatedAt: index,
    })) as unknown[]).concat([{ id: '坏数据', name: 1 }]),
  )
  expect(await readPagePlugins()).toHaveLength(MAX_PAGE_PLUGINS)
  state.clear()
  for (let index = 0; index < MAX_PAGE_PLUGINS; index++)
    await installPagePlugin({ id: 'p' + index, name: '插件' + index, version: '1.0.0', source: pageSource() })
  await expect(installPagePlugin({ id: 'extra', name: '超出', version: '1.0.0', source: pageSource() })).rejects.toThrow('最多')
  expect(await uninstallPagePlugin('p0')).toBe(true)
  expect(await uninstallPagePlugin('p0')).toBe(false)
})

it('外观设置只接受范围值，非法输入回落到默认', async () => {
  expect(await readBallSettings()).toEqual(DEFAULT_BALL_SETTINGS)
  const saved = await saveBallSettings({ side: 'left', size: 900, opacity: 0, expand: 'click', theme: 'dark', accent: 'red' })
  expect(saved).toMatchObject({ side: 'left', size: 56, opacity: 0.4, expand: 'click', theme: 'dark', accent: DEFAULT_BALL_SETTINGS.accent })
  const clamped = await saveBallSettings({ offsetY: -20, size: 2, badge: false })
  expect(clamped).toMatchObject({ offsetY: 0, size: 32, badge: false, side: 'left' })
})
