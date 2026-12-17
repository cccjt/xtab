import { expect, it, vi } from 'vitest'
import { createDesktop } from '../src/native-model'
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
      sourceScript: plugin.source,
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
  expect(configOf(result.desktop, 0)).toMatchObject({ sourceScript: latest.source, pluginPackage: false })
  expect(download).toHaveBeenCalledTimes(alreadyCached ? 0 : 1)
})
