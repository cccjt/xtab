import { beforeEach, expect, it, vi } from 'vitest'
import { readStore, writeStore, watchStore } from '../src/storage'
import { readCachedPluginRuntime, fetchPluginRuntimeDirect } from '../src/plugin-package-service'
import { prepareInstalledComponents, startComponentPreparation } from '../src/component-preparation'
import { pagePluginService } from '../src/page-plugins/service'
import { readPagePlugins, installPagePlugin, setPagePluginEnabled, setSiteDisabled, uninstallPagePlugin } from '../src/page-plugins/store'
import { readScriptDraft } from '../src/script-draft-store'

vi.mock('../src/storage', () => ({
  readStore: vi.fn(),
  writeStore: vi.fn(),
  watchStore: vi.fn(() => () => {}),
  withStoreLock: (run: () => unknown) => run(),
}))
vi.mock('../src/plugin-package-service', () => ({ readCachedPluginRuntime: vi.fn(), fetchPluginRuntimeDirect: vi.fn() }))
vi.mock('../src/script-draft-store', () => ({ readScriptDraft: vi.fn() }))
const state = new Map<string, any>()
const scripts = new Map<string, any>()
const source =
  '// ==UserScript==\n// @name 网页增强\n// @version 1.0.0\n// @match https://www.bilibili.com/*\n// ==/UserScript==\nif(location.hash === "#entry") document.title="生效";'
const card = (id = 'p-test', config: Record<string, unknown> = {}) => ({
  id: 'instance-' + id,
  component: 'xtabScript',
  name: '网页增强',
  config: { pluginId: id, pluginVersion: '1.0.0', scriptEnabled: true, ...config },
})
const desktop = (children: any[]) => ({ navConfig: [{ id: 'home', children }] })
function save(children: any[]) {
  state.set('guest', { snapshot: desktop(children) })
}

beforeEach(() => {
  vi.clearAllMocks()
  state.clear()
  scripts.clear()
  vi.mocked(readStore).mockImplementation(async (key) => structuredClone(state.get(key)))
  vi.mocked(writeStore).mockImplementation(async (key, value) => {
    state.set(key, structuredClone(value))
  })
  vi.mocked(readCachedPluginRuntime).mockResolvedValue(null)
  vi.mocked(fetchPluginRuntimeDirect).mockResolvedValue({ source, version: '1.0.0' } as any)
  vi.mocked(readScriptDraft).mockResolvedValue(null)
  vi.stubGlobal('chrome', {
    userScripts: {
      getScripts: vi.fn(async () => [...scripts.values()]),
      configureWorld: vi.fn(async () => {}),
      unregister: vi.fn(async ({ ids }) => {
        ids.forEach((id: string) => scripts.delete(id))
      }),
      register: vi.fn(async (items) => {
        items.forEach((item: any) => scripts.set(item.id, item))
      }),
    },
  })
})

it('云端组件按需下载运行包后登记网页能力，不修改唯一配置文档', async () => {
  save([card()])
  const before = structuredClone(state.get('guest'))
  await prepareInstalledComponents()
  expect(scripts.get('xtab-page-p-test')).toMatchObject({ matches: ['https://www.bilibili.com/*'] })
  expect((await readPagePlugins())[0]).toMatchObject({ id: 'p-test', source, enabled: true })
  expect(fetchPluginRuntimeDirect).toHaveBeenCalledOnce()
  expect(state.get('guest')).toEqual(before)
})

it('账号同步或导入的隐藏文件夹组件按身份去重，本机草稿从草稿库读取源码', async () => {
  vi.mocked(readScriptDraft).mockImplementation(async (id) => (id === 'local-draft' ? ({ id, source, version: '1.0.0' } as any) : null))
  save([
    {
      type: 'folder',
      children: [card(), card(), card('local-draft', { pluginId: 'published', localDraft: true, scriptUid: 'local-draft' })],
    },
  ])
  await prepareInstalledComponents()
  expect([...scripts.keys()].sort()).toEqual(['xtab-page-local-draft', 'xtab-page-p-test'])
})

it('同版包复用本地运行缓存，缺少的包只下载一次；没有网页规则的组件不登记', async () => {
  const plain = '// ==UserScript==\n// @name 普通卡片\n// ==/UserScript==\n'
  save([card('cached', { pluginPackage: true }), card('missing', { pluginPackage: true }), card('plain')])
  vi.mocked(readCachedPluginRuntime).mockImplementation(async (id) =>
    id === 'cached' ? ({ source, version: '1.0.0' } as any) : id === 'plain' ? ({ source: plain, version: '1.0.0' } as any) : null,
  )
  await prepareInstalledComponents()
  expect(fetchPluginRuntimeDirect).toHaveBeenCalledTimes(1)
  expect(vi.mocked(fetchPluginRuntimeDirect).mock.calls[0][0]).toBe('missing')
  expect([...scripts.keys()].sort()).toEqual(['xtab-page-cached', 'xtab-page-missing'])
})

it('启动补偿和源码更新保留全局停用与站点停用', async () => {
  save([card()])
  await prepareInstalledComponents()
  await setPagePluginEnabled('p-test', false)
  await setSiteDisabled('p-test', 'www.bilibili.com', true)
  vi.mocked(fetchPluginRuntimeDirect).mockResolvedValue({ source: source.replace('1.0.0', '1.1.0'), version: '1.1.0' } as any)
  save([card('p-test', { pluginVersion: '1.1.0' })])
  await prepareInstalledComponents()
  expect((await readPagePlugins())[0]).toMatchObject({ enabled: false, siteDisabled: ['www.bilibili.com'], version: '1.1.0' })
  expect(scripts.size).toBe(0)
})

it('桌面暂停与恢复不改变用户启停；失去引用停止运行但保留记录和配置', async () => {
  save([card()])
  await prepareInstalledComponents()
  save([card('p-test', { scriptEnabled: false })])
  await prepareInstalledComponents()
  expect(scripts.size).toBe(0)
  save([card()])
  await prepareInstalledComponents()
  expect(scripts.size).toBe(1)
  save([])
  await prepareInstalledComponents()
  expect(scripts.size).toBe(0)
  expect(state.get('pagePlugins')).toHaveLength(1)
})

it('主动移除网页能力后，启动补偿不悄悄恢复', async () => {
  save([card()])
  await prepareInstalledComponents()
  await uninstallPagePlugin('p-test')
  await prepareInstalledComponents()
  expect(scripts.size).toBe(0)
  expect(await readPagePlugins()).toEqual([])
})

it('下载失败清楚报告组件名称，仍准备其它离线可用组件', async () => {
  save([card('missing', { pluginPackage: true }), card('ready')])
  vi.mocked(readCachedPluginRuntime).mockImplementation(async (id) => (id === 'ready' ? ({ source, version: '1.0.0' } as any) : null))
  vi.mocked(fetchPluginRuntimeDirect).mockRejectedValue(Error('网络不可用'))
  const result = await prepareInstalledComponents()
  expect(result.errors).toEqual([
    expect.objectContaining({ id: 'missing', name: '网页增强', message: expect.stringContaining('网络不可用') }),
  ])
  expect(scripts.has('xtab-page-ready')).toBe(true)
})

it('下载期间切换桌面，迟到源码不得恢复旧组件', async () => {
  save([card('old', { sourceScript: '', pluginPackage: true })])
  vi.mocked(fetchPluginRuntimeDirect).mockImplementation(async () => {
    save([card('new')])
    return { source, version: '1.0.0' } as any
  })
  await prepareInstalledComponents()
  expect(scripts.has('xtab-page-old')).toBe(false)
  expect(scripts.has('xtab-page-new')).toBe(true)
})

it('存储读取失败保留原注册，报告失败而不是清空组件', async () => {
  save([card()])
  await prepareInstalledComponents()
  vi.mocked(readStore).mockRejectedValueOnce(Error('读取失败'))
  const result = await prepareInstalledComponents()
  expect(result.errors[0].message).toContain('读取失败')
  expect(scripts.has('xtab-page-p-test')).toBe(true)
})

it('浏览器不允许用户脚本时保留准备记录并报告权限问题', async () => {
  save([card()])
  vi.mocked(chrome.userScripts.getScripts).mockRejectedValue(Error('not allowed'))
  const result = await prepareInstalledComponents()
  expect(result.reason).toContain('允许用户脚本')
  expect((await readPagePlugins())[0].id).toBe('p-test')
})

it('重复准备相同源码不撤回或重复注册现有脚本', async () => {
  save([card()])
  await prepareInstalledComponents()
  vi.mocked(chrome.userScripts.register).mockClear()
  vi.mocked(chrome.userScripts.unregister).mockClear()
  await prepareInstalledComponents()
  expect(chrome.userScripts.register).not.toHaveBeenCalled()
  expect(chrome.userScripts.unregister).not.toHaveBeenCalled()
})

it('网页端只准备资源，不能注册网页脚本', async () => {
  save([card('package', { pluginPackage: true })])
  await prepareInstalledComponents({ web: true })
  expect(fetchPluginRuntimeDirect).toHaveBeenCalledOnce()
  expect(chrome.userScripts.register).not.toHaveBeenCalled()
  expect(state.has('pagePlugins')).toBe(false)
})

it('慢速资源下载不能阻塞本机草稿网页增强就绪', async () => {
  vi.mocked(readScriptDraft).mockImplementation(async (id) => (id === 'b-ready' ? ({ id, source, version: '1.0.0' } as any) : null))
  save([
    card('a-package', { pluginPackage: true }),
    card('b-ready', { pluginId: undefined, localDraft: true, scriptUid: 'b-ready' }),
  ])
  let finish!: (value: any) => void
  vi.mocked(fetchPluginRuntimeDirect).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  const pending = prepareInstalledComponents()
  await vi.waitFor(() => expect(fetchPluginRuntimeDirect).toHaveBeenCalledOnce())
  const ready = scripts.has('xtab-page-b-ready')
  finish({ source, version: '1.0.0' })
  await pending
  expect(ready).toBe(true)
})

it('旧桌面快照不能回滚已经登记的新版网页源码', async () => {
  vi.mocked(fetchPluginRuntimeDirect).mockImplementation(async (_id, version) => ({
    source: source.replace('1.0.0', version || '1.0.0'),
    version: version || '1.0.0',
  }) as any)
  save([card('p-test', { pluginVersion: '2.0.0' })])
  await prepareInstalledComponents()
  save([card()])
  await prepareInstalledComponents()
  expect((await readPagePlugins())[0].version).toBe('2.0.0')
  expect(scripts.get('xtab-page-p-test').js[0].code).toContain('@version 2.0.0')
})

it('独立安装的网页插件不因同款桌面卡片消失而停用', async () => {
  await installPagePlugin({ id: 'p-test', name: '独立安装', version: '1.0.0', source })
  save([card()])
  await prepareInstalledComponents()
  save([])
  await prepareInstalledComponents()
  expect(scripts.has('xtab-page-p-test')).toBe(true)
})

it('单个网页组件无效时报告归属，其他组件仍可登记', async () => {
  save([{ ...card('a-invalid'), name: '过长名称'.repeat(30) }, card('b-valid')])
  const result = await prepareInstalledComponents()
  expect(result.errors).toEqual([expect.objectContaining({ id: 'a-invalid' })])
  expect(scripts.has('xtab-page-b-valid')).toBe(true)
})

it('单个非法身份不妨碍有效组件自动准备', async () => {
  save([card('a'.repeat(65)), card('valid')])
  const result = await prepareInstalledComponents()
  expect(result.errors).toHaveLength(1)
  expect(scripts.has('xtab-page-valid')).toBe(true)
})

it('启动监听覆盖默认配置稍后到达、同步与添加后的落盘，偏好变化不重复登记', async () => {
  save([])
  let changed!: (key: string) => void
  const unwatch = vi.fn()
  vi.mocked(watchStore).mockImplementation((callback) => {
    changed = callback
    return unwatch
  })
  const stop = startComponentPreparation()
  await vi.waitFor(() => expect(state.has('componentPreparation')).toBe(true))
  save([card()])
  changed('guest')
  await vi.waitFor(() => expect(scripts.has('xtab-page-p-test')).toBe(true))
  vi.mocked(chrome.userScripts.register).mockClear()
  state.get('guest').snapshot.componentConfig = { bilibili: { cardWidth: 420 } }
  changed('guest')
  await prepareInstalledComponents()
  expect(chrome.userScripts.register).not.toHaveBeenCalled()
  stop()
  expect(unwatch).toHaveBeenCalledOnce()
})

it('准备中的显式重试会传递到下一轮下载，解除首次失败冷却', async () => {
  save([card('missing', { pluginPackage: true })])
  let fail!: (reason: unknown) => void
  vi.mocked(fetchPluginRuntimeDirect).mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        fail = reject
      }),
  )
  vi.mocked(fetchPluginRuntimeDirect).mockResolvedValue({ source, version: '1.0.0' } as any)
  const first = prepareInstalledComponents()
  await vi.waitFor(() => expect(fetchPluginRuntimeDirect).toHaveBeenCalledOnce())
  const retry = prepareInstalledComponents({ retry: true })
  fail(Error('网络中断'))
  await first
  await retry
  expect(vi.mocked(fetchPluginRuntimeDirect).mock.calls[1][4]).toBe(true)
})

it('显式重新添加可恢复已移除的网页能力，同时保留启停和站点偏好', async () => {
  save([card()])
  await prepareInstalledComponents()
  await setPagePluginEnabled('p-test', false)
  await setSiteDisabled('p-test', 'www.bilibili.com', true)
  await uninstallPagePlugin('p-test')
  await prepareInstalledComponents()
  expect(await readPagePlugins()).toEqual([])
  await expect(
    pagePluginService(
      { type: 'pagePlugin', action: 'restoreDesktop', params: { id: 'p-test' } },
      { tab: { id: 1 }, url: 'https://www.bilibili.com/' },
    ),
  ).rejects.toThrow('只能在扩展页面')
  await pagePluginService({
    type: 'pagePlugin',
    action: 'restoreDesktop',
    params: { id: 'p-test', instanceId: 'new-instance' },
  })
  expect(await readPagePlugins()).toEqual([])
  save([card(), { ...card(), id: 'new-instance' }])
  await prepareInstalledComponents()
  expect((await readPagePlugins())[0]).toMatchObject({ enabled: false, siteDisabled: ['www.bilibili.com'] })
  expect(scripts.has('xtab-page-p-test')).toBe(false)
})

it('重新添加未保存时不恢复脚本，慢速保存的恢复意图保留在运行记录', async () => {
  save([card()])
  await prepareInstalledComponents()
  await uninstallPagePlugin('p-test')
  await pagePluginService({ type: 'pagePlugin', action: 'restoreDesktop', params: { id: 'p-test', instanceId: 'not-saved' } })
  await prepareInstalledComponents()
  expect(await readPagePlugins()).toEqual([])
  expect((await readPagePlugins(true))[0]).toMatchObject({ removed: true, restoreInstance: 'not-saved' })
  save([card(), { ...card(), id: 'not-saved' }])
  await prepareInstalledComponents()
  expect(scripts.has('xtab-page-p-test')).toBe(true)
  expect((await readPagePlugins())[0].restoreInstance).toBeUndefined()
})

it('等待新增实例落盘期间的再次移除优先于旧恢复请求', async () => {
  save([card()])
  await prepareInstalledComponents()
  await uninstallPagePlugin('p-test')
  await pagePluginService({
    type: 'pagePlugin',
    action: 'restoreDesktop',
    params: { id: 'p-test', instanceId: 'new-instance' },
  })
  await uninstallPagePlugin('p-test')
  save([card(), { ...card(), id: 'new-instance' }])
  await prepareInstalledComponents()
  expect(await readPagePlugins()).toEqual([])
  expect(scripts.has('xtab-page-p-test')).toBe(false)
})

it('服务器端删除组件后，商城清单不再包含它，已缓存在本地的组件继续运行', async () => {
  save([card('deleted-server', { pluginPackage: true })])
  // 模拟云端 init/config 清单已不含该组件，且远端运行包返回 410 已删除。
  state.set('initConfig', { componentVersions: [] })
  const before = structuredClone(state.get('guest'))
  vi.mocked(readCachedPluginRuntime).mockResolvedValue({ source, version: '1.0.0' } as any)
  vi.mocked(fetchPluginRuntimeDirect).mockRejectedValue(new Error('组件已删除'))
  const status = await prepareInstalledComponents()
  expect(status.errors).toEqual([])
  expect(fetchPluginRuntimeDirect).not.toHaveBeenCalled()
  expect(scripts.get('xtab-page-deleted-server')).toMatchObject({ matches: ['https://www.bilibili.com/*'] })
  expect((await readPagePlugins())[0]).toMatchObject({ id: 'deleted-server', source, enabled: true })
  expect(state.get('guest')).toEqual(before)
})
