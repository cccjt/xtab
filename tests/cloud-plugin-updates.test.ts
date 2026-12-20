import { describe, expect, it, vi } from 'vitest'
import type { Desktop } from '../src/native-model'
import { applyPluginRuntime } from '../src/desktop/plugin-runtime'
import { collectCloudPlugins, refreshCloudPlugins } from '../src/cloud-plugin-updates'

function desktopOf(children: Record<string, any>[]): Desktop {
  return {
    schemaVersion: 2,
    baseConfig: {},
    storage: {},
    notes: [],
    navConfig: [{ id: '1', name: '首页', children }],
  }
}
function scriptItem(id: string, pluginId: string, version: string, extra: Record<string, any> = {}) {
  return {
    id,
    type: 'component',
    component: 'xtabScript',
    name: '云组件',
    size: '2x4',
    config: {
      pluginId,
      pluginVersion: version,
      pluginPackage: false,
      scriptEnabled: true,
      scriptStorage: { keep: id },
      scriptData: { keep: true },
      sourceScript: `// ==UserScript==\n// @name 云组件\n// @version ${version}\n// ==/UserScript==\nroot.textContent='${id}'`,
      ...extra,
    },
  }
}

describe('云端脚本组件更新', () => {
  it('同一作品的普通实例更新时不能覆盖作者本机预览，包括已送审的草稿', () => {
    const author = scriptItem('author', 'p-cloud1', '1.0.0', { localDraft: true, sourceScript: '// author editing' })
    const desktop = desktopOf([scriptItem('installed', 'p-cloud1', '1.0.0'), author])
    applyPluginRuntime(desktop, { pluginId: 'p-cloud1', source: '// public', version: '2.0.0' })
    expect((desktop.navConfig[0].children as any[])[0].config.sourceScript).toBe('// public')
    expect((desktop.navConfig[0].children as any[])[1]).toEqual(author)
  })
  it('作者私有草稿不作为已发布版本自动覆盖已安装源码', async () => {
    const desktop = desktopOf([scriptItem('a', 'p-draft', '1.0.0')])
    const result = await refreshCloudPlugins(desktop, {
      lookup: async () => ({ id: 'p-draft', version: '2.0.0', privateDraft: true, source: '// unpublished' }),
      runtime: vi.fn(),
    })
    expect(result.updated).toEqual([])
    expect(result.desktop).toEqual(desktop)
  })
  it('一次更新同一 pluginId 的全部桌面实例，包括文件夹内部，并保留实例设置', () => {
    const desktop = desktopOf([
      scriptItem('a', 'p-cloud1', '1.0.0'),
      {
        id: 'folder',
        type: 'folder',
        name: '文件夹',
        children: [scriptItem('b', 'p-cloud1', '1.0.0'), scriptItem('other', 'p-other', '1.0.0')],
      },
    ])
    const patch = { pluginId: 'p-cloud1', source: '// new source', version: '2.0.0', openSource: false }

    expect(applyPluginRuntime(desktop, patch)).toBe(true)
    expect(applyPluginRuntime(desktop, patch)).toBe(false)
    const items = desktop.navConfig[0].children as Record<string, any>[]
    expect(items[0].config).toMatchObject({
      pluginVersion: '2.0.0',
      sourceScript: '// new source',
      pluginOpenSource: false,
      scriptEnabled: true,
      scriptStorage: { keep: 'a' },
    })
    const folder = items[1].children as Record<string, any>[]
    expect(folder[0].config).toMatchObject({ pluginVersion: '2.0.0', sourceScript: '// new source' })
    expect(folder[1].config.sourceScript).toContain("root.textContent='other'")
  })

  it('云端发布更高版本时刷新无资源包组件的源码，跳过同版本、低版本与本机草稿', async () => {
    const desktop = desktopOf([
      scriptItem('a', 'p-cloud1', '1.0.0'),
      scriptItem('b', 'p-same', '1.0.0'),
      scriptItem('c', 'p-draft', '1.0.0'),
      scriptItem('d', 'p-old', '3.0.0'),
    ])
    const runtime = vi.fn(async () => ({ source: 'unused', version: '' }))
    const result = await refreshCloudPlugins(desktop, {
      lookup: async (id) => {
        if (id === 'p-cloud1') return { id, version: '2.0.0', source: '// cloud 2.0.0', hasPackage: false, openSource: true }
        if (id === 'p-same') return { id, version: '1.0.0', source: '// same', hasPackage: false, openSource: true }
        if (id === 'p-draft') return { id, version: '1.0.0', source: '// local draft', hasPackage: false, openSource: true }
        if (id === 'p-old') return { id, version: '2.0.0', source: '// older cloud', hasPackage: false, openSource: true }
        return null
      },
      runtime,
    })

    expect(result.updated).toEqual(['p-cloud1'])
    expect(runtime).not.toHaveBeenCalled()
    const items = result.desktop.navConfig[0].children as Record<string, any>[]
    expect(items[0].config).toMatchObject({ pluginVersion: '2.0.0', sourceScript: '// cloud 2.0.0' })
    expect(items[1].config.sourceScript).toContain("root.textContent='b'")
    expect(items[2].config.sourceScript).toContain("root.textContent='c'")
    expect(items[3].config.sourceScript).toContain("root.textContent='d'")
  })

  it('带资源包的云端组件通过运行包获取新源码并标记插件包已更新', async () => {
    const desktop = desktopOf([scriptItem('a', 'p-pkg', '1.0.0')])
    const runtime = vi.fn(async () => ({ source: '// runtime 2.0.0', version: '2.0.0' }))
    const result = await refreshCloudPlugins(desktop, {
      lookup: async (id) => ({ id, version: '2.0.0', liveVersion: '2.0.0', hasPackage: true, openSource: false }),
      runtime,
    })

    expect(runtime).toHaveBeenCalledWith('p-pkg', '2.0.0', false)
    expect(result.updated).toEqual(['p-pkg'])
    expect((result.desktop.navConfig[0].children as Record<string, any>[])[0].config).toMatchObject({
      sourceScript: '// runtime 2.0.0',
      pluginVersion: '2.0.0',
      pluginPackage: true,
    })
  })

  it('运行包下载失败时若详情带源码仍更新，否则保留旧实例', async () => {
    const desktop = desktopOf([scriptItem('a', 'p-pkg', '1.0.0')])
    const failed = await refreshCloudPlugins(desktop, {
      lookup: async (id) => ({ id, version: '2.0.0', hasPackage: true, openSource: true }),
      runtime: async () => {
        throw Error('offline')
      },
    })
    expect(failed.updated).toEqual([])
    expect((failed.desktop.navConfig[0].children as Record<string, any>[])[0].config.pluginVersion).toBe('1.0.0')

    const fallback = await refreshCloudPlugins(desktop, {
      lookup: async (id) => ({ id, version: '2.0.0', source: '// detail 2.0.0', hasPackage: true, openSource: true }),
      runtime: async () => {
        throw Error('offline')
      },
    })
    expect(fallback.updated).toEqual(['p-pkg'])
    expect((fallback.desktop.navConfig[0].children as Record<string, any>[])[0].config.sourceScript).toBe('// detail 2.0.0')
  })

  it('脚本头部版本高于实例元数据时按脚本版本判断，不降级也不重复汇总', () => {
    const desktop = desktopOf([
      scriptItem('a', 'p-cloud1', '1.0.0', {
        sourceScript: '// ==UserScript==\n// @version 2.0.0\n// ==/UserScript==',
      }),
      scriptItem('b', 'p-cloud1', '1.0.0'),
    ])
    expect(collectCloudPlugins(desktop)).toEqual([expect.objectContaining({ id: 'p-cloud1', version: '2.0.0', count: 2 })])
  })
})
