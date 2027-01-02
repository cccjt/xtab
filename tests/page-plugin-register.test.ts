import { beforeEach, expect, it, vi } from 'vitest'
import { readStore, writeStore } from '../src/storage'
import { syncRegistrations, userScriptApi, userScriptCapability } from '../src/page-plugins/register'

vi.mock('../src/storage', () => ({
  readStore: vi.fn(),
  writeStore: vi.fn(),
  withStoreLock: (run: () => unknown) => run(),
}))

const state = new Map<string, unknown>()
const source =
  '// ==UserScript==\n// @name 页面脚本\n// @description 演示\n// @match https://a.test/*\n// @exclude https://a.test/private/*\n// @run-at document-start\n// ==/UserScript==\nroot.textContent="1";'

beforeEach(() => {
  state.clear()
  vi.mocked(readStore).mockImplementation(async (key) => structuredClone(state.get(key)) as never)
  vi.mocked(writeStore).mockImplementation(async (key, value) => {
    state.set(key, structuredClone(value))
  })
})

it('读取已安装脚本失败不能先撤回浏览器里的旧注册', async () => {
  const { api } = apiOf()
  vi.mocked(readStore).mockRejectedValueOnce(Error('本地读取失败'))
  await expect(syncRegistrations({ userScripts: api })).rejects.toThrow('本地读取失败')
  expect(api.unregister).not.toHaveBeenCalled()
})

function apiOf() {
  const calls = { world: [] as unknown[], unregister: [] as Array<{ ids: string[] }>, register: [] as any[][] }
  const api = {
    configureWorld: vi.fn(async (options: unknown) => {
      calls.world.push(options)
    }),
    getScripts: vi.fn(async () => [{ id: 'xtab-page-old' }, { id: 'other-extension' }]),
    unregister: vi.fn(async (filter: { ids: string[] }) => {
      if (Array.isArray(filter) || !Array.isArray(filter.ids)) throw Error('No matching signature')
      calls.unregister.push(filter)
    }),
    register: vi.fn(async (scripts: any[]) => {
      calls.register.push(scripts)
    }),
  }
  return { api, calls }
}

it('缺少 userScripts 接口时给出可操作的权限说明', async () => {
  expect(userScriptApi({})).toBeNull()
  expect(await userScriptCapability({})).toMatchObject({ available: false })
  expect(await userScriptCapability({ userScripts: apiOf().api })).toMatchObject({ available: true, reason: '' })
})

it.each(['throw', 'reject'])('接口存在但用户脚本未授权（%s）时不误报可用、不修改注册', async (mode) => {
  const { api } = apiOf()
  api.getScripts.mockImplementation(() => {
    if (mode === 'throw') throw Error('User scripts are not allowed')
    return Promise.reject(Error('User scripts are not allowed'))
  })
  expect(await userScriptCapability({ userScripts: api })).toMatchObject({
    available: false,
    reason: expect.stringContaining('允许用户脚本'),
  })
  expect(await syncRegistrations({ userScripts: api })).toMatchObject({ available: false, registered: 0 })
  expect(api.unregister).not.toHaveBeenCalled()
  expect(api.register).not.toHaveBeenCalled()
})

it('注册前撤回本扩展旧脚本，只注册启用的插件并保留匹配规则', async () => {
  state.set('pagePlugins', [
    { id: 'p1', name: '页面脚本', version: '1.0.0', source, enabled: true, siteDisabled: [], installedAt: 1, updatedAt: 1 },
    { id: 'p2', name: '停用插件', version: '1.0.0', source, enabled: false, siteDisabled: [], installedAt: 1, updatedAt: 1 },
  ])
  const { api, calls } = apiOf()
  const result = await syncRegistrations({ userScripts: api })
  expect(result).toMatchObject({ available: true, registered: 1 })
  expect(calls.world[0]).toEqual({ messaging: true })
  expect(calls.unregister[0]).toEqual({ ids: ['xtab-page-old'] })
  expect(calls.register[0]![0]).toMatchObject({
    id: 'xtab-page-p1',
    matches: ['https://a.test/*'],
    excludeMatches: ['https://a.test/private/*'],
    runAt: 'document_start',
    allFrames: false,
  })
  expect(calls.register[0]![0].js[0].code).toContain('GM_registerMenuCommand')
})

it('全部停用时只清理不注册，浏览器回收后台后可重复同步', async () => {
  state.set('pagePlugins', [
    { id: 'p1', name: '页面脚本', version: '1.0.0', source, enabled: false, siteDisabled: [], installedAt: 1, updatedAt: 1 },
  ])
  const { api, calls } = apiOf()
  expect(await syncRegistrations({ userScripts: api })).toMatchObject({ available: true, registered: 0 })
  expect(calls.register).toEqual([])
  expect(calls.unregister[0]).toEqual({ ids: ['xtab-page-old'] })
})

it('本站停用的站点写入排除范围，刷新后不再注入脚本', async () => {
  state.set('pagePlugins', [
    {
      id: 'p1',
      name: '页面脚本',
      version: '1.0.0',
      source,
      enabled: true,
      siteDisabled: ['a.test'],
      installedAt: 1,
      updatedAt: 1,
    },
  ])
  const { api, calls } = apiOf()
  await syncRegistrations({ userScripts: api })
  expect(calls.register[0]![0].excludeMatches).toEqual([
    'https://a.test/private/*',
    'http://a.test/*',
    'https://a.test/*',
  ])
})

it('all_urls 展开为已授权的 http 与 https，注册失败原因会回传', async () => {
  state.set('pagePlugins', [
    {
      id: 'p1',
      name: '页面脚本',
      version: '1.0.0',
      source: source.replace('// @match https://a.test/*', '// @match <all_urls>'),
      enabled: true,
      siteDisabled: [],
      installedAt: 1,
      updatedAt: 1,
    },
  ])
  const { api, calls } = apiOf()
  await syncRegistrations({ userScripts: api })
  expect(calls.register[0]![0].matches).toEqual(['http://*/*', 'https://*/*'])
  api.register.mockRejectedValueOnce(Error('Invalid match pattern'))
  expect(await syncRegistrations({ userScripts: api })).toMatchObject({ available: true, registered: 0, reason: 'Invalid match pattern' })
})
