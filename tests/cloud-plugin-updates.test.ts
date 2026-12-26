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
      ...extra,
    },
  }
}

describe('云端脚本组件更新', () => {
  it('同一作品的普通实例更新时不能覆盖作者本机预览，包括已送审的草稿', () => {
    const author = scriptItem('author', 'p-cloud1', '1.0.0', { localDraft: true })
    const desktop = desktopOf([scriptItem('installed', 'p-cloud1', '1.0.0'), author])
    applyPluginRuntime(desktop, { pluginId: 'p-cloud1', version: '2.0.0' })
    const items = desktop.navConfig[0].children as any[]
    expect(items[0].config).toMatchObject({ pluginVersion: '2.0.0' })
    expect('sourceScript' in items[0].config).toBe(false)
    expect(items[1]).toEqual(author)
  })
  it('作者私有草稿不作为已发布版本自动覆盖已安装配置', async () => {
    const desktop = desktopOf([scriptItem('a', 'p-draft', '1.0.0')])
    const result = await refreshCloudPlugins(desktop, {
      lookup: async () => ({ id: 'p-draft', version: '2.0.0', privateDraft: true, source: '// unpublished' }),
      runtime: vi.fn(),
    })
    expect(result.updated).toEqual([])
    expect(result.desktop).toEqual(desktop)
  })
  it('服务器端删除组件后不清理桌面实例与业务配置，只从商城清单移除', async () => {
    const desktop = desktopOf([scriptItem('installed', 'p-removed', '1.0.0')])
    const result = await refreshCloudPlugins(desktop, {
      lookup: async () => null,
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
    const patch = { pluginId: 'p-cloud1', version: '2.0.0', openSource: false }

    expect(applyPluginRuntime(desktop, patch)).toBe(true)
    expect(applyPluginRuntime(desktop, patch)).toBe(false)
    const items = desktop.navConfig[0].children as Record<string, any>[]
    expect(items[0].config).toMatchObject({
      pluginVersion: '2.0.0',
      pluginOpenSource: false,
      scriptEnabled: true,
      scriptStorage: { keep: 'a' },
    })
    expect('sourceScript' in items[0].config).toBe(false)
    const folder = items[1].children as Record<string, any>[]
    expect(folder[0].config).toMatchObject({ pluginVersion: '2.0.0', pluginOpenSource: false })
    expect(folder[1].config).toMatchObject({ pluginVersion: '1.0.0', pluginId: 'p-other' })
  })

  it('云端发布更高版本时只更新版本元数据，跳过同版本、低版本与本机草稿', async () => {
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
    expect(items[0].config).toMatchObject({ pluginVersion: '2.0.0' })
    expect('sourceScript' in items[0].config).toBe(false)
    expect(items[1].config.pluginVersion).toBe('1.0.0')
    expect(items[2].config.pluginVersion).toBe('1.0.0')
    expect(items[3].config.pluginVersion).toBe('3.0.0')
  })

  it('带资源包的云端组件只标记插件包与版本，源码按需下载不写入配置', async () => {
    const desktop = desktopOf([scriptItem('a', 'p-pkg', '1.0.0')])
    const runtime = vi.fn(async () => ({ source: '// runtime 2.0.0', version: '2.0.0' }))
    const result = await refreshCloudPlugins(desktop, {
      lookup: async (id) => ({ id, version: '2.0.0', liveVersion: '2.0.0', hasPackage: true, openSource: false }),
      runtime,
    })

    expect(runtime).not.toHaveBeenCalled()
    expect(result.updated).toEqual(['p-pkg'])
    const config = (result.desktop.navConfig[0].children as Record<string, any>[])[0].config
    expect(config).toMatchObject({ pluginVersion: '2.0.0', pluginPackage: true, pluginOpenSource: false })
    expect('sourceScript' in config).toBe(false)
  })

  it('运行包暂不可用时仍更新版本元数据，源码由后续按需加载', async () => {
    const desktop = desktopOf([scriptItem('a', 'p-pkg', '1.0.0')])
    const result = await refreshCloudPlugins(desktop, {
      lookup: async (id) => ({ id, version: '2.0.0', hasPackage: true, openSource: true }),
      runtime: async () => {
        throw Error('offline')
      },
    })
    expect(result.updated).toEqual(['p-pkg'])
    const config = (result.desktop.navConfig[0].children as Record<string, any>[])[0].config
    expect(config).toMatchObject({ pluginVersion: '2.0.0', pluginPackage: true })
    expect('sourceScript' in config).toBe(false)
  })

  it('汇总云端插件只读取配置版本号并统计实例数量', () => {
    const desktop = desktopOf([scriptItem('a', 'p-cloud1', '1.0.0'), scriptItem('b', 'p-cloud1', '1.0.0')])
    expect(collectCloudPlugins(desktop)).toEqual([expect.objectContaining({ id: 'p-cloud1', version: '1.0.0', count: 2 })])
  })
})
