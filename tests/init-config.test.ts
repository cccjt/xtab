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
const config = () => ({ version: '1', desktop: desktop() })
/** 默认桌面在服务端快照基础上为缺失的分组补入官方开源内置组件与迁移标记。 */
const defaultWithWidgets = (source: any) => {
  const value = JSON.parse(JSON.stringify(source))
  value.notes = []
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
        { timeJson: JSON.stringify(value.componentConfig?.clock ?? value.baseConfig.time ?? {}) },
        'native-clock' + suffix,
      )
      group.children.push(clock)
    }
    if (!has('native-search', 'xtab-open-search')) {
      const search = createOfficialWidgetEntry(
        'native-search',
        {
          searchJson: JSON.stringify({
            searchEngine: value.componentConfig?.search?.searchEngine ?? value.baseConfig.searchEngine ?? [],
            useSearch: value.componentConfig?.search?.useSearch ?? value.baseConfig.useSearch ?? '',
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
  it('服务端配置通过校验并成为新建桌面默认值，忽略已废弃的目录字段', () => {
    const value = normalizeInitConfig({ ...config(), catalog: [{ id: 'clock' }] })
    expect(value.version).toBe('1')
    expect(value).not.toHaveProperty('catalog')
    expect(validateDesktop(createDesktop())).toEqual(defaultWithWidgets(desktop()))
  })
  it('拒绝缺版本与非法桌面，不写入半份配置', () => {
    expect(() => normalizeInitConfig({ ...config(), version: '' })).toThrow()
    expect(() => normalizeInitConfig({ ...config(), desktop: { schemaVersion: 2 } })).toThrow()
    // 校验失败的响应不能把默认值改坏。
    expect(validateDesktop(createDesktop())).toEqual(defaultWithWidgets(desktop()))
  })
  it('缓存命中后不再请求接口，缓存损坏时返回未初始化', async () => {
    expect(await readInitConfig()).toBeUndefined()
    await persistInitConfig(normalizeInitConfig(config()))
    expect((await readInitConfig())?.version).toBe('1')
    store.data.set(INIT_CONFIG_KEY, { version: '1', desktop: {} })
    expect(await readInitConfig()).toBeUndefined()
  })
  it('只请求公开配置接口，不携带会话', async () => {
    const api = vi.fn().mockResolvedValue(config())
    vi.doMock('../src/auth', () => ({ api }))
    vi.resetModules()
    const { fetchInitConfig: load } = await import('../src/init-config')
    const value = await load()
    expect(api).toHaveBeenCalledWith('/xtab/config')
    expect(value.desktop.navConfig.length).toBe(4)
  })
  it('云端桌面快照损坏时不阻断登录，去掉该字段并暂停自动上传', async () => {
    const api = vi.fn().mockResolvedValue({
      ...config(),
      auth: { status: 'authenticated', profile: { userId: 'u1' } },
      // 热榜偏好缺少必需字段，属于无法解析的历史云桌面。
      userDesktop: { revision: 2, schemaVersion: 2, snapshot: { componentConfig: { hotSearch: {} } }, updatedAt: null },
    })
    vi.doMock('../src/auth', async (original) => ({ ...(await original<object>()), api }))
    vi.resetModules()
    const { fetchInitConfig: load, USER_DESKTOP_BROKEN } = await import('../src/init-config')
    const value = await load('token-1')
    expect(api).toHaveBeenCalledWith('/xtab/config', 'token-1')
    expect(value.userDesktop).toBeUndefined()
    expect(value.userDesktopError).toBe(USER_DESKTOP_BROKEN)
    // 公共配置仍然可用，登录不会被整笔阻断。
    expect(value.desktop.navConfig.length).toBe(4)
    await (await import('../src/init-config')).persistInitConfig(value)
    expect(store.data.get(INIT_CONFIG_KEY)).not.toHaveProperty('userDesktopError')
  })
  it('公共配置自身无效时仍按初始化失败上报', async () => {
    const api = vi.fn().mockResolvedValue({ ...config(), desktop: { schemaVersion: 2 } })
    vi.doMock('../src/auth', () => ({ api }))
    vi.resetModules()
    const { fetchInitConfig: load, ConfigValidationError } = await import('../src/init-config')
    await expect(load('token-1')).rejects.toBeInstanceOf(ConfigValidationError)
  })
  it('统一缓存保留组件哈希与源码包标记，移除身份和旧列表缓存', async () => {
    store.data.set('componentVersionsV1', { components: [] })
    const components = [{ id: 'source', version: '1.0.0', sha256: 'a'.repeat(64), hasPackage: false, openSource: true }]
    await persistInitConfig(normalizeInitConfig({ ...config(), components, auth: { status: 'expired' } }))
    expect((await readInitConfig())?.components).toEqual(components)
    expect(store.data.get(INIT_CONFIG_KEY)).not.toHaveProperty('auth')
    expect(store.data.has('componentVersionsV1')).toBe(false)
  })
  it('消息随本次配置消费，但不写入本地配置缓存', async () => {
    const message = {
      count: 2,
      list: [
        { id: 3, type: 'activity', title: '活动标题', content: '活动正文', link: 'https://xtab.ycwlsoft.com/site/', time: '2026-12-18T06:00:00Z' },
        { id: 'bad', type: 'unknown', title: '', content: '' },
      ],
    }
    const value = normalizeInitConfig({ ...config(), message })
    expect(value.message?.count).toBe(2)
    expect(value.message?.list.map((item) => item.id)).toEqual([3])
    await persistInitConfig(value)
    expect(store.data.get(INIT_CONFIG_KEY)).not.toHaveProperty('message')
    expect((await readInitConfig())?.message).toBeUndefined()
  })
})
