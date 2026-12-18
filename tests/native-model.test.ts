import { referencePath } from '../tools/reference-path.mjs'
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import {
  createDesktop,
  createBootstrapDesktop,
  setDefaultDesktop,
  validateDesktop,
  migrateLegacy,
  portableDesktop,
  legacyKey,
  legacyResourceRoot,
  LEGACY_NOTES_META,
} from '../src/native-model'
import { legacyDesktop } from './fixtures/legacy'
import { OFFICIAL_WIDGETS_VERSION, createOfficialWidgetEntry } from '../src/desktop/official-widgets'
import { hotSearchComponentConfig } from '../src/desktop/component-config'

/** 默认桌面 = 服务端默认桌面 + 缺失分组的官方开源内置组件与迁移标记。 */
function defaultWithWidgets(source: Record<string, any>) {
  const value = structuredClone(source)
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

/** 服务端默认桌面资源放在后端仓库；测试直接从该文件读取，不再维护第二份内置副本。 */
const remoteDefault = fs.existsSync('../ycwlsoft-java/xtab/src/main/resources/xtab/default-desktop.json')
  ? JSON.parse(fs.readFileSync('../ycwlsoft-java/xtab/src/main/resources/xtab/default-desktop.json', 'utf8'))
  : null

describe('原版结构与账号边界', () => {
  it('新闻偏好对象保持订阅顺序、空订阅和界面偏好，旧列表仍可读取', () => {
    const desktop = createBootstrapDesktop()
    const preferences = { subscriptions: ['board-b', 'board-a'], active: 'board-b', layout: 'list', cacheTtlMs: 14400000 }
    desktop.componentConfig = { hotSearch: preferences }
    expect(validateDesktop(desktop).componentConfig?.hotSearch).toEqual(preferences)
    expect(hotSearchComponentConfig(desktop)).toEqual([
      { id: 'board-b', name: 'board-b' },
      { id: 'board-a', name: 'board-a' },
    ])
    preferences.subscriptions = []
    preferences.active = ''
    expect(validateDesktop(desktop).componentConfig?.hotSearch).toEqual(preferences)
    expect(hotSearchComponentConfig(desktop)).toEqual([])
  })
  it('实例配置接受隔离的普通 JSON，不将其中的字段解释为宿主凭据或资源路径', () => {
    const desktop = createBootstrapDesktop()
    const stored = {
      appid: 'custom',
      secret: 'custom-secret',
      password: 'widget-value',
      url: 'javascript:example',
      path: legacyResourceRoot() + 'opaque',
      nested: [null, true, 2],
    }
    desktop.componentConfig = { instances: { 'widget-1': { preferences: stored } } }
    expect(validateDesktop(desktop).componentConfig?.instances).toEqual({ 'widget-1': { preferences: stored } })
    expect((desktop.componentConfig.instances as any)['widget-1'].preferences.path).toBe(legacyResourceRoot() + 'opaque')
    desktop.baseConfig.instances = { 'widget-1': { password: 'host-secret' } }
    expect(() => validateDesktop(desktop)).toThrow('凭据')
  })
  it('实例配置拒绝非对象命名空间、非 JSON 与危险实例标识', () => {
    const desktop = createBootstrapDesktop()
    for (const invalid of [
      [],
      null,
      { widget: [] },
      { widget: null },
      { widget: { value: Infinity } },
      { widget: { value: new Date() } },
      JSON.parse('{"__proto__":{}}'),
    ]) {
      desktop.componentConfig = { instances: invalid as any }
      expect(() => validateDesktop(desktop)).toThrow()
    }
    desktop.componentConfig = { instances: {} }
    expect(validateDesktop(desktop).componentConfig?.instances).toEqual({})
  })
  it('新闻偏好不接受损坏订阅或类型', () => {
    const desktop = createBootstrapDesktop()
    for (const invalid of [
      { subscriptions: [1], active: '', layout: 'list', cacheTtlMs: 1 },
      { subscriptions: [], active: 1, layout: 'list', cacheTtlMs: 1 },
      { subscriptions: [], active: '', layout: '', cacheTtlMs: 1 },
      { subscriptions: [], active: '', layout: 'list', cacheTtlMs: -1 },
    ]) {
      desktop.componentConfig = { hotSearch: invalid as any }
      expect(() => validateDesktop(desktop)).toThrow('搜索配置')
    }
  })
  it('热榜使用 hotSearch，顶层组件配置可独立往返', () => {
    const desktop = JSON.parse(fs.readFileSync('src/bootstrap-defaults.json', 'utf8'))
    const subscriptions = [{ id: 'board', name: '热榜' }]
    desktop.componentConfig = { hotSearch: subscriptions }
    delete desktop.baseConfig.hotSearch
    expect(validateDesktop(desktop).componentConfig?.hotSearch).toEqual(subscriptions)
    desktop.componentConfig = { topSearch: subscriptions }
    const migrated = validateDesktop(desktop)
    expect(migrated.componentConfig?.hotSearch).toEqual(subscriptions)
    expect(migrated.componentConfig).not.toHaveProperty('topSearch')
  })
  it('原版快照的 baseConfig.topSearch 迁移为 hotSearch，已存在新字段时保留新字段', () => {
    const legacy = JSON.parse(fs.readFileSync('src/bootstrap-defaults.json', 'utf8'))
    const subscriptions = [{ id: 'board', name: '热榜' }]
    delete legacy.baseConfig.hotSearch
    legacy.baseConfig.topSearch = subscriptions
    const migrated = validateDesktop(legacy)
    expect(migrated.baseConfig.hotSearch).toEqual(subscriptions)
    expect(migrated.baseConfig).not.toHaveProperty('topSearch')
    // 新旧字段同时存在时保留 hotSearch，旧副本直接丢弃。
    legacy.baseConfig.hotSearch = [{ id: 'keep', name: '保留' }]
    legacy.baseConfig.topSearch = subscriptions
    const kept = validateDesktop(legacy)
    expect(kept.baseConfig.hotSearch).toEqual([{ id: 'keep', name: '保留' }])
    expect(kept.baseConfig).not.toHaveProperty('topSearch')
  })
  it('hotSearch 存在时必须校验其内容，不回退骨架热榜掩盖错误', () => {
    const desktop = JSON.parse(fs.readFileSync('src/bootstrap-defaults.json', 'utf8'))
    for (const invalid of [null, {}, [], [{ id: 'board' }]]) {
      desktop.componentConfig = { hotSearch: invalid }
      expect(() => validateDesktop(desktop)).toThrow('搜索配置无效')
    }
  })
  it('天气城市与状态进入本地及云端快照，刷新后不丢失选择', () => {
    const desktop = createDesktop()
    desktop.storage.weather = { location: { id: '1', name: '成都', coords: '104.06667,30.66667' }, now: { tmp: 15 } }
    expect(validateDesktop(desktop).storage.weather).toEqual(desktop.storage.weather)
    expect(portableDesktop(desktop).storage.weather).toEqual(desktop.storage.weather)
  })
  it('加载骨架只带时钟与搜索框组件，完整默认桌面由独立副本提供', () => {
    const d = validateDesktop(createBootstrapDesktop())
    expect(d.navConfig.map((g) => g.name)).toEqual(['主页'])
    expect((d.navConfig[0].children as Record<string, any>[]).map((item) => item.id)).toEqual(['native-clock', 'native-search'])
    expect(d.baseConfig.search).toMatchObject({ show: true })
    expect(d.baseConfig.icon).toMatchObject({ iconSize: 60, iconX: 30, iconY: 30, iconRadius: 18, width: 1540 })
  })
  it('服务端默认桌面通过同一套校验', () => {
    if (!remoteDefault) return
    const d = validateDesktop(remoteDefault)
    expect(d.navConfig.map((g) => g.name)).toEqual(['主页', '编程', '设计', '产品'])
    expect(d.componentConfig).toMatchObject({
      clock: expect.objectContaining({ show: true, size: 94 }),
      search: expect.objectContaining({ show: true, searchEngine: expect.any(Array), useSearch: 'baidu' }),
      hotSearch: expect.objectContaining({ subscriptions: expect.any(Array), layout: 'list' }),
    })
    expect(d.componentConfig).not.toHaveProperty('topSearch')
    expect(d.baseConfig).not.toHaveProperty('time')
    expect(d.baseConfig).not.toHaveProperty('search')
    expect(d.baseConfig).not.toHaveProperty('searchEngine')
    expect(d.baseConfig).not.toHaveProperty('useSearch')
    expect(d.baseConfig).not.toHaveProperty('topSearch')
    // 服务端下发的默认桌面仍带旧资源目录，客户端校验时统一换到新路径。
    expect(JSON.parse(JSON.stringify(d))).toEqual(JSON.parse(JSON.stringify(remoteDefault).replaceAll(legacyResourceRoot(), '/xtab/')))
  })
  it('配置到达后默认桌面只影响后续新建，不覆盖已有桌面', () => {
    if (!remoteDefault) return
    const normalized = validateDesktop(remoteDefault)
    setDefaultDesktop(normalized)
    expect(validateDesktop(createDesktop())).toEqual(defaultWithWidgets(normalized))
    setDefaultDesktop(validateDesktop(JSON.parse(fs.readFileSync('src/bootstrap-defaults.json', 'utf8'))))
  })
  it('历史快照里的旧资源路径迁移到新目录', () => {
    const d = createDesktop()
    ;(d.baseConfig.wallpaper as Record<string, unknown>).src = legacyResourceRoot() + 'catalog/000.webp'
    d.navConfig[0].children = [{ id: 'icon-1', name: '淘宝', type: 'icon', src: legacyResourceRoot() + 'catalog/005.svg' }]
    const next = validateDesktop(d)
    expect((next.baseConfig.wallpaper as Record<string, unknown>).src).toBe('/xtab/catalog/000.webp')
    expect((next.navConfig[0].children as Record<string, unknown>[])[0].src).toBe('/xtab/catalog/005.svg')
  })
  it('旧版城市键与便签元数据标识升级到新键，且不覆盖已有新值', () => {
    const legacyCity = legacyKey('-city')
    const d = createDesktop()
    d.storage[legacyCity] = 'cd'
    d.notes.push({ id: LEGACY_NOTES_META, _meta: 'sync', since: 1 })
    const next = validateDesktop(d)
    expect(next.storage['xtab-city']).toBe('cd')
    expect(next.storage).not.toHaveProperty(legacyCity)
    const meta = next.notes.find((n) => n && typeof n === 'object' && !Array.isArray(n) && n._meta === 'sync') as
      { id?: string } | undefined
    expect(meta?.id).toBe('__xtabNotesMeta__')
    const both = createDesktop()
    both.storage[legacyCity] = 'old'
    both.storage['xtab-city'] = 'new'
    expect(validateDesktop(both).storage['xtab-city']).toBe('new')
    expect(validateDesktop(both).storage).not.toHaveProperty(legacyCity)
  })
  it('拒绝凭据混入组件配置', () => {
    const d = createDesktop()
    d.navConfig[0].token = 'secret'
    expect(() => validateDesktop(d)).toThrow('凭据')
  })
  it('拒绝脚本网址和原型污染', () => {
    const d = createDesktop()
    d.navConfig[0].children = [{ id: 'unsafe', type: 'icon', name: '危险', url: 'javascript:alert(1)' }]
    expect(() => validateDesktop(d)).toThrow()
    expect(() =>
      validateDesktop(JSON.parse(JSON.stringify(createDesktop()).replace('"schemaVersion":2', '"__proto__":{},"schemaVersion":2'))),
    ).toThrow()
  })
  it('拒绝未知组件存储项，完整大快照可保存', () => {
    const d = createDesktop()
    d.storage.userInfo = { phone: '123' }
    expect(() => validateDesktop(d)).toThrow()
    delete d.storage.userInfo
    d.notes = [{ id: 'large', title: '完整正文', content: 'x'.repeat(4194305) }]
    expect(validateDesktop(d).notes).toEqual(d.notes)
  })
  it('普通桌面字段不能冒用脚本存储名绕过校验', () => {
    const d = createDesktop()
    d.baseConfig.scriptStorage = { url: 'javascript:alert(1)' }
    expect(() => validateDesktop(d)).toThrow('执行型网址')
    delete d.baseConfig.scriptStorage
    d.navConfig[0].children = [
      { id: 'fake', type: 'component', component: 'other', name: '其他', config: { scriptData: { password: 'value' } } },
    ]
    expect(() => validateDesktop(d)).toThrow('凭据')
  })
  it('便签保留全文并拒绝执行型 HTML', () => {
    const d = createDesktop()
    d.notes = [{ id: 'note1', title: '我的便签', content: '<p>正文</p>' }]
    expect(validateDesktop(d).notes).toEqual(d.notes)
    d.notes = [{ id: 'note1', content: '<img onerror="alert(1)">' }]
    expect(() => validateDesktop(d)).toThrow()
  })
  it('旧版站点和便签可迁移且不修改原备份', () => {
    const old = legacyDesktop()
    const before = JSON.stringify(old)
    const d = migrateLegacy(old)
    expect(d.navConfig[0].name).toBe(old.groups[0].name)
    expect(d.notes.length).toBeGreaterThan(0)
    expect(JSON.stringify(old)).toBe(before)
  })
  it('原版自定义文字图标可保存', () => {
    const d = createDesktop()
    ;(d.navConfig[0].children as unknown[]).push({ id: 'custom', type: 'text', name: '自建站', url: 'https://example.com', iconText: '自' })
    expect(validateDesktop(d)).toEqual(d)
  })
  it('拒绝导致原版组件崩溃的搜索配置和无效尺寸', () => {
    const d = createDesktop()
    d.baseConfig.hotSearch = []
    expect(() => validateDesktop(d)).toThrow('搜索配置')
    const other = createDesktop()
    ;(other.baseConfig.icon as Record<string, number>).iconSize = 0
    expect(() => validateDesktop(other)).toThrow('布局尺寸')
  })
  it('拒绝会导致初始化失败或被覆盖的便签', () => {
    const d = createDesktop()
    d.notes = [null]
    expect(() => validateDesktop(d)).toThrow()
    d.notes = [
      { id: 'same', title: '1', content: '1' },
      { id: 'same', title: '2', content: '2' },
    ]
    expect(() => validateDesktop(d)).toThrow('重复')
  })
  it('本机壁纸地址不进入备份且不改变本地选择', () => {
    const d = createDesktop()
    d.baseConfig.wallpaper = { src: 'opfs:xtab-wallpaper-guest/example', source: 'local-image' }
    expect(portableDesktop(d).baseConfig.wallpaper).toEqual(createDesktop().baseConfig.wallpaper)
    expect(d.baseConfig.wallpaper).toMatchObject({ source: 'local-image' })
  })
  it('旧版待办迁移为原版 content 字段', () => {
    const old = legacyDesktop()
    old.widgets = [{ id: 'todo', kind: 'todo', title: '待办', size: 'wide', todos: [{ id: 't1', text: '迁移内容', done: false }] }]
    expect(migrateLegacy(old).storage['db:todo']).toMatchObject([{ content: '迁移内容', folderId: '', done: false }])
  })
})

it('旧参考包仍使用轻量骨架，不额外携带废弃目录与壁纸快照', async () => {
  const { readFile, access } = await import('node:fs/promises')
  for (const file of [referencePath('public/xtab/defaults.json'), referencePath('public/xtab/data/wallhaven.json')])
    await expect(access(file)).rejects.toBeTruthy()
  const module = await readFile(referencePath('public/xtab/chunks/native-defaults.js'), 'utf8')
  expect(module).toContain('globalThis.__XTAB_DEFAULTS')
  // Windows 检出可能使用 CRLF，资源内容校验不依赖行尾格式。
  expect(JSON.parse(module.replace(/^const fallback=/, '').split(/;\r?\nexport default/)[0])).toEqual(
    JSON.parse(await readFile('src/bootstrap-defaults.json', 'utf8')),
  )
  const storageModule = await readFile(referencePath('public/xtab/chunks/globStorageState-Ci2MglOw.js'), 'utf8')
  const base = JSON.parse(storageModule.split('},h=')[1].split(',d=Object.freeze')[0])
  expect(base.navConfig).toBeUndefined()
  const skeleton = JSON.parse(await readFile('src/bootstrap-defaults.json', 'utf8'))
  expect(base).toEqual(skeleton.baseConfig)
})

describe('旧跨页固定位置迁移清理', () => {
  /** 模拟旧版固定后的两页快照：源条目与副本共用关联标识和业务存储身份。 */
  function pinnedFixture() {
    const desktop = createDesktop()
    const source: Record<string, any> = {
      id: 'source',
      name: '便签',
      type: 'component',
      component: 'xtabScript',
      size: '2x2',
      pos: '8:2,3',
      pinnedId: 'pin-1',
      pinnedSourceId: 'source',
      pinnedPosition: '8:2,3',
      pinnedOffset: { x: 10, y: 120 },
      pinnedPixel: { x: 137, y: 83 },
      pinned: true,
      scriptStorageId: 'source',
      config: { scriptStorage: { count: 1 } },
    }
    desktop.navConfig = [
      {
        id: 'a',
        name: '页面一',
        children: [source, { id: 'plain', name: '网址', type: 'text', url: 'https://example.com', size: '1x1' }],
      },
      {
        id: 'b',
        name: '页面二',
        children: [
          { ...structuredClone(source), id: 'copy' },
          { id: 'other', name: '其他', type: 'text', url: 'https://example.org', size: '1x1' },
        ],
      },
    ]
    return desktop
  }

  it('旧固定项只保留源条目并转为普通图标，清除固定字段并恢复自由坐标', () => {
    const next = validateDesktop(pinnedFixture())
    expect((next.navConfig[0].children as Record<string, any>[]).map((item) => item.id)).toEqual(['source', 'plain'])
    expect((next.navConfig[1].children as Record<string, any>[]).map((item) => item.id)).toEqual(['other'])
    const kept = (next.navConfig[0].children as Record<string, any>[])[0]
    expect(kept.pos).toBe('8:2,3')
    expect(kept.freePosition).toEqual({ x: 137, y: 83 })
    expect(kept.scriptStorageId).toBe('source')
    expect(kept).not.toHaveProperty('pinned')
    expect(kept).not.toHaveProperty('pinnedId')
    expect(kept).not.toHaveProperty('pinnedSourceId')
    expect(kept).not.toHaveProperty('pinnedPosition')
    expect(kept).not.toHaveProperty('pinnedOffset')
    expect(kept).not.toHaveProperty('pinnedPixel')
  })

  it('源条目已删除时保留第一页副本，迁移可重复执行', () => {
    const desktop = pinnedFixture()
    ;(desktop.navConfig[0].children as Record<string, any>[]).splice(0, 1)
    const next = validateDesktop(desktop)
    expect((next.navConfig[0].children as Record<string, any>[]).map((item) => item.id)).toEqual(['plain'])
    expect((next.navConfig[1].children as Record<string, any>[]).map((item) => item.id)).toEqual(['copy', 'other'])
    expect((next.navConfig[1].children as Record<string, any>[])[0]).not.toHaveProperty('pinned')
    expect(validateDesktop(next)).toEqual(next)
  })
})
it('默认配置缺省正文时初始化独立空正文，清理旧标记但保留已有正文', () => {
  const desktop: any = createDesktop()
  delete desktop.notes
  desktop.storage.notesEnableV2 = true
  desktop.storage.showAddIconFlag = true
  desktop.storage.isNotesInited = true
  const next = validateDesktop(desktop)
  expect(next.notes).toEqual([])
  for (const key of ['notesEnableV2', 'showAddIconFlag', 'isNotesInited']) expect(next.storage).not.toHaveProperty(key)
  desktop.notes = [{ id: 'keep', title: '保留', content: '已有正文' }]
  expect(validateDesktop(desktop).notes).toEqual(desktop.notes)
  desktop.notes = null
  expect(() => validateDesktop(desktop)).toThrow()
})
