import { expect, it, vi } from 'vitest'
// 单元夹具使用固定骨架，避免完整默认分组干扰编辑场景。
import { createBootstrapDesktop as createDesktop, type Json } from '../src/native-model'
import { syncComponentsFromInit, type CachedComponentRuntime } from '../src/plugin-init-sync'

function desktopWith(...plugins: { id: string; version: string; source: string }[]) {
  const desktop = createDesktop()
  desktop.navConfig[0]!.children = plugins.map((plugin) => ({
    id: plugin.id,
    type: 'component',
    component: 'xtabScript',
    name: plugin.id,
    size: '2x2',
    config: {
      scriptEnabled: true,
      scriptStorage: {},
      scriptData: {},
      pluginId: plugin.id,
      pluginVersion: plugin.version,
      pluginOpenSource: true,
      pluginPackage: true,
    },
  }))
  return desktop
}
const source = (name: string, version: string) => `// ==UserScript==\n// @name ${name}\n// @version ${version}\n// ==/UserScript==\n`
const runtime = (version: string, digest: string): CachedComponentRuntime => ({
  version,
  digest,
  source: source('插件', version),
})
const configOf = (desktop: ReturnType<typeof createDesktop>, index: number) =>
  ((desktop.navConfig[0]!.children as unknown[])[index] as { config: Record<string, unknown> }).config

it('清单缺失且服务端确认删除后移除全部桌面实例，保护文件夹内其他卡片与本机草稿', async () => {
  const desktop = desktopWith({ id: 'deleted', version: '1.0.0', source: source('已删除', '1.0.0') })
  const card = structuredClone((desktop.navConfig[0].children as Json[])[0]) as any
  desktop.navConfig.push({
    id: 'hidden',
    name: '隐藏组',
    children: [
      {
        id: 'folder',
        type: 'folder',
        children: [
          { ...card, id: 'nested' },
          { id: 'link', type: 'link', name: '保留' },
          { ...card, id: 'draft', config: { ...card.config, localDraft: true } },
        ],
      },
    ],
  })
  const deleted = vi.fn(async () => true)
  const cached = vi.fn(),
    download = vi.fn()
  const result = await syncComponentsFromInit(desktop, [], { cached, download, deleted })
  expect(result.removed).toEqual(['deleted'])
  expect(result.desktop.navConfig[0].children).toEqual([])
  expect(((result.desktop.navConfig[1].children as Json[])[0] as any).children.map((item: any) => item.id)).toEqual(['link', 'draft'])
  expect(desktop.navConfig[0].children).toHaveLength(1)
  expect(deleted).toHaveBeenCalledOnce()
  expect(cached).not.toHaveBeenCalled()
  expect(download).not.toHaveBeenCalled()
})

it.each(['unavailable', 'error'])('清单缺失但删除未确认（%s）仍保留缓存卡片', async (mode) => {
  const desktop = desktopWith({ id: 'missing', version: '1.0.0', source: source('保留', '1.0.0') })
  const result = await syncComponentsFromInit(desktop, [], {
    cached: vi.fn(),
    download: vi.fn(),
    deleted: async () => {
      if (mode === 'error') throw Error('offline')
      return false
    },
  })
  expect(result.removed).toEqual([])
  expect(result.desktop).toEqual(desktop)
})

it('只更新版本或包摘要不一致的已安装组件，清单外的组件保持本机版本', async () => {
  const desktop = desktopWith(
    { id: 'same', version: '1.0.0', source: source('插件', '1.0.0') },
    { id: 'changed', version: '1.0.0', source: source('待升级', '1.0.0') },
    { id: 'local-only', version: '1.0.0', source: source('本机', '1.0.0') },
  )
  const cached = vi.fn(async (id: string) =>
    id === 'same' ? runtime('1.0.0', 'a'.repeat(64)) : id === 'changed' ? runtime('1.0.0', 'b'.repeat(64)) : null,
  )
  const download = vi.fn(async () => runtime('2.0.0', 'c'.repeat(64)))
  const result = await syncComponentsFromInit(
    desktop,
    [
      { id: 'same', version: '1.0.0', sha256: 'a'.repeat(64), hasPackage: true, openSource: true },
      { id: 'changed', version: '2.0.0', sha256: 'c'.repeat(64), hasPackage: true, openSource: true },
    ],
    { cached, download },
  )
  expect(result.updated).toEqual(['changed'])
  expect(download).toHaveBeenCalledWith('changed', '2.0.0', true, 'c'.repeat(64))
  expect(configOf(result.desktop, 1).pluginVersion).toBe('2.0.0')
  expect(configOf(result.desktop, 2).pluginVersion).toBe('1.0.0')
})

it('本地无缓存时下载；下载失败保留本机版本', async () => {
  const desktop = desktopWith({ id: 'missing', version: '1.0.0', source: source('缺包', '1.0.0') })
  const download = vi.fn(async () => runtime('2.0.0', 'd'.repeat(64)))
  const first = await syncComponentsFromInit(
    desktop,
    [{ id: 'missing', version: '2.0.0', sha256: 'd'.repeat(64), hasPackage: true, openSource: true }],
    { cached: async () => null, download },
  )
  expect(first.updated).toEqual(['missing'])

  const failed = await syncComponentsFromInit(
    desktop,
    [{ id: 'missing', version: '3.0.0', sha256: 'e'.repeat(64), hasPackage: true, openSource: true }],
    {
      cached: async () => null,
      download: async () => {
        throw Error('离线')
      },
    },
  )
  expect(failed.updated).toEqual([])
  expect(configOf(failed.desktop, 0).pluginVersion).toBe('1.0.0')
})

it('无资源包时只比较版本号，版本一致不联网', async () => {
  const desktop = desktopWith({ id: 'source-only', version: '1.2.0', source: source('源码', '1.2.0') })
  const download = vi.fn(async () => runtime('1.2.0', 'f'.repeat(64)))
  const result = await syncComponentsFromInit(
    desktop,
    [{ id: 'source-only', version: '1.2.0', sha256: '', hasPackage: false, openSource: true }],
    { cached: async () => null, download },
  )
  expect(result.updated).toEqual([])
  expect(download).not.toHaveBeenCalled()
})

it('另一页面已下载新版本时只应用缓存，不再下载', async () => {
  const desktop = desktopWith({ id: 'cached', version: '1.0.0', source: source('旧版', '1.0.0') })
  const download = vi.fn()
  const result = await syncComponentsFromInit(
    desktop,
    [{ id: 'cached', version: '2.0.0', sha256: '', hasPackage: true, openSource: true }],
    { cached: async () => runtime('2.0.0', ''), download },
  )
  expect(result.updated).toEqual(['cached'])
  expect(configOf(result.desktop, 0).pluginVersion).toBe('2.0.0')
  expect(download).not.toHaveBeenCalled()
})

it.each([false, true])('源码组件同版本哈希变化也更新；已缓存=%s 时不重复下载', async (alreadyCached) => {
  const desktop = desktopWith({ id: 'source', version: '1.0.0', source: source('旧源码', '1.0.0') })
  const latest = { ...runtime('1.0.0', 'b'.repeat(64)), source: source('新源码', '1.0.0') }
  const download = vi.fn(async () => latest)
  const result = await syncComponentsFromInit(
    desktop,
    [{ id: 'source', version: '1.0.0', sha256: latest.digest, hasPackage: false, openSource: true }],
    { cached: async () => (alreadyCached ? latest : runtime('1.0.0', 'a'.repeat(64))), download },
  )
  expect(result.updated).toEqual(['source'])
  expect(configOf(result.desktop, 0)).toMatchObject({ pluginVersion: '1.0.0', pluginPackage: false })
  expect('sourceScript' in configOf(result.desktop, 0)).toBe(false)
  expect(download).toHaveBeenCalledTimes(alreadyCached ? 0 : 1)
})
