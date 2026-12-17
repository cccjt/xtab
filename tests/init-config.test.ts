import { beforeEach, describe, it, expect, vi } from 'vitest'
import fs from 'node:fs'
import { normalizeInitConfig, readInitConfig, fetchInitConfig, persistInitConfig, INIT_CONFIG_KEY } from '../src/init-config'
import { createDesktop, legacyResourceRoot, validateDesktop } from '../src/native-model'
import { OFFICIAL_WIDGETS_VERSION, createOfficialWidgetEntry } from '../src/desktop/official-widgets'

/** 直接读取后端资源构造响应；前端仓库不再维护完整默认桌面副本。 */
const resource = new URL('../../ycwlsoft-java/xtab/src/main/resources/xtab/', import.meta.url)
const hasBackendResources = fs.existsSync(new URL('default-desktop.json', resource))
// 后端默认桌面仍带旧资源目录，客户端校验会统一换到新路径，断言按迁移后的结果比对。
const desktop = () =>
  JSON.parse(fs.readFileSync(new URL('default-desktop.json', resource), 'utf8').replaceAll(legacyResourceRoot(), '/xtab/'))
const catalog = () => JSON.parse(fs.readFileSync(new URL('component-catalog.json', resource), 'utf8'))
const wallhaven = () => JSON.parse(fs.readFileSync(new URL('wallhaven.json', resource), 'utf8'))
const config = () => ({ version: '1', desktop: desktop(), catalog: catalog(), wallhaven: wallhaven() })
/** 默认桌面在服务端快照基础上为缺失的分组补入官方开源内置组件与迁移标记。 */
const defaultWithWidgets = (source: any) => {
  const value = JSON.parse(JSON.stringify(source))
  value.baseConfig.officialWidgets = OFFICIAL_WIDGETS_VERSION
  value.navConfig.forEach((group: any, index: number) => {
    if (!Array.isArray(group.children) || group.children.length > 198) return
    // 已有内置源码也按当前扩展刷新，避免依赖后端资源的检出换行。
    for (const item of group.children) {
      const template =
        item?.config?.scriptUid === 'xtab-open-clock'
          ? 'native-clock'
          : item?.config?.scriptUid === 'xtab-open-search'
            ? 'native-search'
            : null
      if (template) item.config.sourceScript = (createOfficialWidgetEntry(template).config as Record<string, unknown>).sourceScript
    }
    const suffix =
      index === 0
        ? ''
        : '-' +
          String(group.id)
            .replace(/[^A-Za-z0-9_-]/g, '_')
            .slice(0, 60)
    const has = (template: string, uid: string) =>
      group.children.some((item: any) => item?.config?.scriptUid === uid || item?.config?.builtinTemplate === template)
    if (!has('native-clock', 'xtab-open-clock')) {
      const clock = createOfficialWidgetEntry(
        'native-clock',
        { timeJson: JSON.stringify(value.baseConfig.time ?? {}) },
        'native-clock' + suffix,
      )
      group.children.push(clock)
    }
    if (!has('native-search', 'xtab-open-search')) {
      const search = createOfficialWidgetEntry(
        'native-search',
        {
          searchJson: JSON.stringify({
            searchEngine: value.baseConfig.searchEngine ?? [],
            useSearch: value.baseConfig.useSearch ?? '',
          }),
        },
        'native-search' + suffix,
      )
      group.children.push(search)
    }
  })
  return value
}
const store = vi.hoisted(() => ({ data: new Map<string, unknown>() }))
vi.mock('../src/storage', () => ({
  readStore: async (key: string) => structuredClone(store.data.get(key)),
  writeStore: async (key: string, value: unknown) => {
    store.data.set(key, structuredClone(value))
  },
  removeStore: async (key: string) => {
    store.data.delete(key)
  },
}))

beforeEach(() => {
  store.data.clear()
})

describe.skipIf(!hasBackendResources)('初始化配置', () => {
  it('服务端配置通过校验并成为新建桌面默认值', () => {
    const value = normalizeInitConfig(config())
    expect(value.catalog.length).toBeGreaterThanOrEqual(33)
    expect(value.catalog[0]).toMatchObject({ id: expect.any(String), name: expect.any(String), size: expect.any(String) })
    expect(validateDesktop(createDesktop())).toEqual(defaultWithWidgets(desktop()))
  })
  it('拒绝缺字段、超大目录与非法尺寸，不写入半份配置', () => {
    expect(() => normalizeInitConfig({ desktop: desktop(), catalog: [], wallhaven: {} })).toThrow()
    expect(() =>
      normalizeInitConfig({ ...config(), catalog: [{ id: 'x', name: 'x', size: 'bad', description: '', category: '', component: 'x' }] }),
    ).toThrow('尺寸')
    expect(() => normalizeInitConfig({ ...config(), catalog: [{ id: 'x', size: '2x2' }] })).toThrow()
    expect(() => normalizeInitConfig({ ...config(), desktop: { schemaVersion: 2 } })).toThrow()
    // 校验失败的响应不能把默认值改坏。
    expect(validateDesktop(createDesktop())).toEqual(defaultWithWidgets(desktop()))
  })
  it('缓存命中后不再请求接口，缓存损坏时返回未初始化', async () => {
    expect(await readInitConfig()).toBeUndefined()
    await persistInitConfig(normalizeInitConfig(config()))
    expect((await readInitConfig())?.version).toBe('1')
    store.data.set(INIT_CONFIG_KEY, { version: '1', desktop: {}, catalog: [] })
    expect(await readInitConfig()).toBeUndefined()
  })
  it('只请求公开配置接口，不携带会话', async () => {
    const api = vi.fn().mockResolvedValue(config())
    vi.doMock('../src/auth', () => ({ api }))
    vi.resetModules()
    const { fetchInitConfig: load } = await import('../src/init-config')
    const value = await load()
    expect(api).toHaveBeenCalledWith('/xtab/config')
    expect(value.desktop.navConfig.length).toBe(5)
  })
  it('统一缓存保留组件哈希与源码包标记，移除身份和旧列表缓存', async () => {
    store.data.set('componentVersionsV1', { components: [] })
    const components = [{ id: 'source', version: '1.0.0', sha256: 'a'.repeat(64), hasPackage: false, openSource: true }]
    await persistInitConfig(normalizeInitConfig({ ...config(), components, auth: { status: 'expired' } }))
    expect((await readInitConfig())?.components).toEqual(components)
    expect(store.data.get(INIT_CONFIG_KEY)).not.toHaveProperty('auth')
    expect(store.data.has('componentVersionsV1')).toBe(false)
  })
})
