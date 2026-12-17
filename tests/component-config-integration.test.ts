import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { createDesktop, validateDesktop, type Desktop, type Json } from '../src/native-model'
import { runtimeDesktopChanged } from '../src/component-config-view'
import type { LocalDocument } from '../src/sync'

const fixtures = vi.hoisted(() => ({ store: new Map<string, unknown>(), api: vi.fn(), beforeWrite: vi.fn() }))

vi.mock('../src/storage', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readStore: async (key: string) => structuredClone(fixtures.store.get(key)),
  writeStore: async (key: string, value: unknown) => {
    await fixtures.beforeWrite(key)
    fixtures.store.set(key, structuredClone(value))
  },
  removeStore: async (key: string) => {
    fixtures.store.delete(key)
  },
}))
vi.mock('../src/auth', async (importOriginal) => ({ ...(await importOriginal<object>()), api: fixtures.api }))
vi.mock('../src/browser-session', () => ({
  browserSessionEnabled: () => false,
  connectBrowserSession: async (session: unknown) => session,
  endBrowserSession: async () => undefined,
}))

/** 保留真实协调器、快照校验、版本与脏标记，仅替换持久化和网络边界。 */
beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  fixtures.store.clear()
  fixtures.api.mockReset()
  fixtures.beforeWrite.mockReset()
  fixtures.store.set('initConfig', { version: 'test', desktop: createDesktop() })
  vi.stubGlobal('chrome', { alarms: { create: vi.fn().mockResolvedValue(undefined) } })
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** 每个真实安装实例使用独立宿主身份；组件种类来自已安装插件标识。 */
function install(kind: 'weather' | 'hotSearch' | 'notes' | 'translate', ids = ['one']): Desktop {
  const plugins = {
    weather: 'p-7b98e5524bd64d52bbcb80bb',
    hotSearch: 'p-7f967b23ab974582b38566ae',
    notes: 'p-32d72fc788094a7ca827f910',
    translate: 'p-e8aa2714d7d449c29266a116',
  }
  const snapshot = createDesktop()
  snapshot.navConfig = [
    {
      id: 'main',
      name: '主页',
      children: ids.map((id) => ({
        id,
        type: 'component',
        component: 'xtabScript',
        name: kind,
        config: { pluginId: plugins[kind] },
      })),
    },
  ]
  fixtures.store.set('guest', {
    snapshot,
    version: 1,
    baseRevision: 0,
    dirty: false,
    notesSync: { initialized: true, baseRevision: 0, dirty: false },
  } satisfies LocalDocument)
  return structuredClone(snapshot)
}

it('默认初始化只写一次，持续读取和通知检查不会递增版本或重建组件', async () => {
  const before = install('weather')
  const { dispatch } = await import('../src/coordinator')
  const first = await dispatch({
    type: 'componentStorage',
    componentStorage: { component: 'one', kind: 'config', action: 'get', key: 'preferences' },
  })
  expect(first.document.version).toBe(2)
  expect(first.storageResult).toMatchObject({ autoLocate: true, autoLocateChosen: false, cacheTtlMs: 7200000 })
  expect(runtimeDesktopChanged(before, first.document.snapshot)).toBe(false)
  const writes = fixtures.beforeWrite.mock.calls.filter(([key]) => key === 'guest').length
  for (const action of ['poll', 'keys', 'get', 'poll']) {
    const next = await dispatch({
      type: 'componentStorage',
      componentStorage: { component: 'one', kind: 'config', action, key: 'preferences' },
    })
    expect(next.document.version).toBe(2)
  }
  expect(fixtures.beforeWrite.mock.calls.filter(([key]) => key === 'guest')).toHaveLength(writes)
  expect(fixtures.api).not.toHaveBeenCalled()
})

it('并行配置修改串行合并，读取返回副本且不写旧配置存储', async () => {
  install('translate', ['one', 'two'])
  const { dispatch } = await import('../src/coordinator')
  await Promise.all([
    dispatch({ type: 'componentStorage', componentStorage: { component: 'one', kind: 'config', action: 'set', key: 'from', value: 'en' } }),
    dispatch({ type: 'componentStorage', componentStorage: { component: 'one', kind: 'config', action: 'set', key: 'to', value: 'ja' } }),
    dispatch({
      type: 'componentStorage',
      componentStorage: { component: 'two', kind: 'config', action: 'set', key: 'secret', value: 'separate' },
    }),
  ])
  const next = await dispatch({ type: 'componentStorage', componentStorage: { component: 'one', kind: 'config', action: 'poll' } })
  expect(next.storageResult).toEqual({ target: 'config', values: { from: 'en', to: 'ja', appid: '', secret: '' } })
  ;(next.storageResult as { values: Record<string, Json> }).values.secret = 'modified response'
  const repeated = await dispatch({
    type: 'componentStorage',
    componentStorage: { component: 'one', kind: 'config', action: 'get', key: 'secret' },
  })
  expect(repeated.storageResult).toBe('')
  expect((fixtures.store.get('guest') as LocalDocument).snapshot.componentConfig?.instances).toMatchObject({ two: { secret: 'separate' } })
  expect(fixtures.beforeWrite.mock.calls.some(([key]) => String(key).startsWith('script-storage:'))).toBe(false)
  expect(fixtures.api).not.toHaveBeenCalled()
})

it('两个备忘录实例使用相同条目ID仍隔离，正文只标记独立数据待保存', async () => {
  const before = install('notes', ['one', 'two'])
  const { dispatch } = await import('../src/coordinator')
  for (const component of ['one', 'two'])
    await dispatch({
      type: 'componentStorage',
      componentStorage: {
        component,
        kind: 'notes',
        action: 'set',
        key: 'notes:v1',
        value: { version: 1, notes: [{ id: 'same', title: component, content: component + '正文', ct: 1, ut: 2 }] },
      },
    })
  const first = await dispatch({
    type: 'componentStorage',
    componentStorage: { component: 'one', kind: 'notes', action: 'get', key: 'notes:v1' },
  })
  expect(first.storageResult).toMatchObject({ notes: [{ id: 'same', content: 'one正文' }] })
  expect(first.document.snapshot.notes).toMatchObject([{ id: 'one:same' }, { id: 'two:same' }])
  const stored = fixtures.store.get('guest') as LocalDocument
  expect(stored.dirty).toBe(false)
  expect(stored.notesSync?.dirty).toBe(true)
  expect(JSON.stringify(stored.snapshot.componentConfig)).not.toContain('正文')
  expect(runtimeDesktopChanged(before, stored.snapshot)).toBe(false)
  await dispatch({ type: 'componentStorage', componentStorage: { component: 'one', kind: 'notes', action: 'remove', key: 'notes:v1' } })
  const second = await dispatch({
    type: 'componentStorage',
    componentStorage: { component: 'two', kind: 'notes', action: 'get', key: 'notes:v1' },
  })
  expect(second.storageResult).toMatchObject({ notes: [{ id: 'same', content: 'two正文' }] })
})

it.each(['embedded', 'empty-local', 'migrated'])('迁移快照正文只在独立记录缺失且未迁移时生效：%s', async (source) => {
  install('notes')
  const document = fixtures.store.get('guest') as LocalDocument
  const item = (document.snapshot.navConfig[0].children as Json[])[0] as Record<string, Json>
  item.config = {
    ...(item.config as Record<string, Json>),
    scriptStorage: { 'notes:v1': { version: 1, notes: [{ id: 'old', title: '历史', content: '保留的正文' }] } },
  }
  if (source === 'empty-local') fixtures.store.set('script-storage:one', { 'notes:v1': { version: 1, notes: [] } })
  if (source === 'migrated') fixtures.store.set('component-notes-migrated:one', true)
  const { dispatch } = await import('../src/coordinator')
  const next = await dispatch({
    type: 'componentStorage',
    componentStorage: { component: 'one', kind: 'notes', action: 'get', key: 'notes:v1' },
  })
  const notes = source === 'embedded' ? [{ id: 'old', title: '历史', content: '保留的正文' }] : []
  expect(next.storageResult).toEqual({ version: 1, notes })
  expect(next.document.componentNotesMigrated).toContain('one')
  const repeated = await dispatch({
    type: 'componentStorage',
    componentStorage: { component: 'one', kind: 'notes', action: 'get', key: 'notes:v1' },
  })
  expect(repeated.storageResult).toEqual(next.storageResult)
  expect(repeated.document.version).toBe(next.document.version)
  expect(fixtures.api).not.toHaveBeenCalled()
})

it('配置或正文已更新后保存旧运行桌面的布局，保留最新组件独立区域', async () => {
  const stale = install('notes')
  const { dispatch } = await import('../src/coordinator')
  await dispatch({
    type: 'componentStorage',
    componentStorage: { component: 'one', kind: 'config', action: 'set', key: 'preferences', value: { sourceMode: true } },
  })
  const current = await dispatch({
    type: 'componentStorage',
    componentStorage: {
      component: 'one',
      kind: 'notes',
      action: 'set',
      key: 'notes:v1',
      value: { version: 1, notes: [{ id: 'note', title: '最新标题', content: '最新正文' }] },
    },
  })
  expect(runtimeDesktopChanged(stale, current.document.snapshot)).toBe(false)
  stale.navConfig[0].name = '拖动后布局'
  const app = readFileSync('src/App.vue', 'utf8')
  const code = ts.transpileModule(app.slice(app.indexOf('function commitDesktop('), app.indexOf('/** 账号操作返回后')), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText
  let saved: Promise<unknown> | undefined
  const helpers = await import('../src/component-config-view')
  const context = vm.createContext({
    ...helpers,
    validateDesktop,
    busy: { value: false },
    state: { value: current },
    ownDraft: { value: stale },
    error: { value: '' },
    draft: undefined,
    pending: undefined,
    flush: () => {
      saved = dispatch({ type: 'save', key: current.key, version: current.document.version, desktop: context.pending })
      return saved
    },
  })
  vm.runInContext(code, context)
  context.incoming = stale
  vm.runInContext('commitDesktop(incoming)', context)
  await saved
  expect(context.error.value).toBe('')
  const persisted = fixtures.store.get('guest') as LocalDocument
  expect(persisted.snapshot.navConfig[0].name).toBe('拖动后布局')
  expect(persisted.snapshot.componentConfig?.instances).toEqual({ one: { preferences: { sourceMode: true } } })
  expect(persisted.snapshot.notes).toEqual([{ id: 'one:note', title: '最新标题', content: '最新正文' }])
})

it.each([
  ['hotSearch', { subscriptions: [{ title: '整条新闻', url: 'https://example.com' }], active: '', layout: 'list', cacheTtlMs: 14400000 }],
  ['notes', { sourceMode: { content: '整篇正文' } }],
  ['weather', { location: { name: { now: { tmp: 20 } } } }],
] as const)('已知%s组件不能把业务响应嵌入合法偏好键', async (kind, value) => {
  install(kind)
  const before = structuredClone(fixtures.store.get('guest'))
  const { dispatch } = await import('../src/coordinator')
  await expect(
    dispatch({
      type: 'componentStorage',
      componentStorage: { component: 'one', kind: 'config', action: 'set', key: 'preferences', value },
    }),
  ).rejects.toThrow()
  expect(fixtures.store.get('guest')).toEqual(before)
})

it('移除实例后的旧请求与账号切换前发出的请求均不能写入', async () => {
  install('translate')
  const { dispatch } = await import('../src/coordinator')
  fixtures.store.set('session', { token: 'new-session', profile: { userId: 'new-user', nickname: '新账号' } })
  await expect(
    dispatch({
      type: 'componentStorage',
      componentStorage: { component: 'one', kind: 'config', action: 'set', key: 'secret', value: 'old', expectedSession: 'old-session' },
    }),
  ).rejects.toThrow('账号已切换')
  ;(fixtures.store.get('guest') as LocalDocument).snapshot.navConfig[0].children = []
  await expect(
    dispatch({
      type: 'componentStorage',
      componentStorage: {
        component: 'one',
        kind: 'config',
        action: 'set',
        key: 'secret',
        value: 'removed',
        expectedSession: 'new-session',
      },
    }),
  ).rejects.toThrow('组件')
  expect((fixtures.store.get('guest') as LocalDocument).snapshot.componentConfig?.instances).toEqual({})
})
