import { expect, it } from 'vitest'
import { createDesktop, validateDesktop } from '../src/native-model'
const modulePath = '../native/builtin-migration.js',
  sourcePath = '../native/builtin-scripts.js'
it('v3 原模板升级外观，保留布局及原数据，第二次初始化幂等', async () => {
  const { LEGACY_BUILTINS } = await import(sourcePath),
    { migrateBuiltins, createBuiltin } = await import(modulePath)
  const old = LEGACY_BUILTINS.find((t: any) => t.id === 'notes'),
    desktop: any = createDesktop()
  desktop.navConfig[0].children = [
    {
      id: 'existing-note',
      name: '我的便签',
      type: 'component',
      component: 'xtabScript',
      size: '2x4',
      pos: { x: 2, y: 3 },
      layoutBounds: { min: { w: 1, h: 1 }, max: { w: 5, h: 4 } },
      config: {
        builtinTemplate: 'notes',
        templateVersion: 3,
        sourceScript: old.source,
        scriptData: { notes: [{ id: '1', title: '旧标题', content: '完整正文' }] },
        scriptStorage: { 'note:1': { title: '新标题' } },
        scriptEnabled: false,
      },
    },
  ]
  const original = structuredClone(desktop.navConfig[0].children[0]),
    result = migrateBuiltins(desktop),
    item = result.snapshot.navConfig[0].children[0]
  expect(result.count).toBe(1)
  expect(item.component).toBe('xtabBuiltin')
  expect(item.config.sourceScript).toBeUndefined()
  expect(item.config.legacyTemplateVersion).toBe(3)
  expect({
    ...item.config,
    nativeStorage: undefined,
    legacyTemplateVersion: undefined,
    sourceScript: old.source,
    templateVersion: 3,
  }).toEqual({ ...original.config, nativeStorage: undefined, legacyTemplateVersion: undefined })
  expect({ ...item, component: original.component, config: original.config }).toEqual(original)
  expect(validateDesktop(result.snapshot)).toEqual(result.snapshot)
  expect(migrateBuiltins(result.snapshot)).toEqual({ snapshot: result.snapshot, count: 0, warning: '' })
})
it('手工修改过的 v3 源码即使只加一个空格也不覆盖', async () => {
  const { LEGACY_BUILTINS } = await import(sourcePath),
    { migrateBuiltins } = await import(modulePath),
    desktop: any = createDesktop()
  desktop.navConfig[0].children = [
    {
      id: 'my-clock',
      name: '我的时钟',
      type: 'component',
      component: 'xtabScript',
      size: '2x2',
      config: {
        builtinTemplate: 'clock',
        templateVersion: 3,
        sourceScript: LEGACY_BUILTINS.find((t: any) => t.id === 'clock').source + ' ',
        scriptStorage: { seconds: true },
      },
    },
  ]
  const result = migrateBuiltins(desktop)
  expect(result.count).toBe(0)
  expect(result.snapshot).toEqual(desktop)
})
it('早期 v2 未改源码及 Windows 换行同样升级，不误判为自定义脚本', async () => {
  const { LEGACY_BUILTINS } = await import(sourcePath),
    { migrateBuiltins } = await import(modulePath),
    desktop: any = createDesktop()
  const source = LEGACY_BUILTINS.find((t: any) => t.id === 'weather').source.replace(/\r?\n/g, '\r\n')
  desktop.navConfig[0].children = [
    {
      id: 'old-weather',
      name: '天气',
      type: 'component',
      component: 'xtabScript',
      size: '2x2',
      config: { builtinTemplate: 'weather', templateVersion: 2, sourceScript: source, scriptStorage: { city: '成都' } },
    },
  ]
  const result = migrateBuiltins(desktop)
  expect(result.count).toBe(1)
  expect(result.snapshot.navConfig[0].children[0].config).toMatchObject({
    templateVersion: 6,
    nativeStorage: {},
    scriptStorage: { city: '成都' },
  })
})
it('已知 v4 预览模板修复对比度，但任何手动修改都保留', async () => {
  const { readFileSync } = await import('node:fs'),
    { migrateBuiltins, createBuiltin } = await import(modulePath),
    desktop: any = createDesktop()
  const source = readFileSync(new URL('./fixtures/panda-v4-days.txt', import.meta.url), 'utf8')
  desktop.navConfig[0].children = [
    {
      id: 'old-days',
      name: '纪念日',
      type: 'component',
      component: 'xtabScript',
      size: '2x2',
      config: {
        builtinTemplate: 'daysMatter',
        templateVersion: 4,
        sourceScript: source,
        scriptData: { config: { textColor: '#fff', target: '1997-10-01' } },
        scriptStorage: { target: '2027-01-01' },
      },
    },
  ]
  const result = migrateBuiltins(desktop)
  expect(result.count).toBe(1)
  expect(result.snapshot.navConfig[0].children[0].component).toBe('xtabBuiltin')
  expect(result.snapshot.navConfig[0].children[0].config.sourceScript).toBeUndefined()
  expect(result.snapshot.navConfig[0].children[0].config.scriptStorage).toEqual({ target: '2027-01-01' })
  expect(migrateBuiltins(result.snapshot).count).toBe(0)
  desktop.navConfig[0].children[0].config.sourceScript += ' '
  expect(migrateBuiltins(desktop)).toEqual({ snapshot: desktop, count: 0, warning: '' })
})

it('v5 完整原模板转换，带标记的手改脚本与普通自定义脚本保持不变', async () => {
  const { BUILTINS } = await import(sourcePath),
    { migrateBuiltins } = await import(modulePath),
    desktop: any = createDesktop()
  const source = BUILTINS.find((t: any) => t.id === 'todo').source
  const base = {
    id: 'original',
    name: '我的列表',
    type: 'component',
    component: 'xtabScript',
    size: '2x4',
    config: {
      builtinTemplate: 'todo',
      templateVersion: 5,
      sourceScript: source,
      scriptData: { todos: [] },
      scriptStorage: { addedTodos: [{ id: 'a', content: '保留' }] },
    },
  }
  desktop.navConfig[0].children = [
    base,
    { ...structuredClone(base), id: 'edited', config: { ...base.config, sourceScript: source + ' ' } },
    { ...structuredClone(base), id: 'custom', config: { sourceScript: source } },
  ]
  const result = migrateBuiltins(desktop)
  expect(result.count).toBe(1)
  expect(result.snapshot.navConfig[0].children[0]).toMatchObject({
    component: 'xtabBuiltin',
    config: { templateVersion: 6, scriptStorage: base.config.scriptStorage, scriptData: base.config.scriptData },
  })
  expect(result.snapshot.navConfig[0].children[0].config.sourceScript).toBeUndefined()
  expect(result.snapshot.navConfig[0].children.slice(1)).toEqual(desktop.navConfig[0].children.slice(1))
  expect(migrateBuiltins(result.snapshot).count).toBe(0)
})

it('已转换 v6 仅清理完整已知源码，业务数据和原生存储不变', async () => {
  const { BUILTINS } = await import(sourcePath),
    { migrateBuiltins } = await import(modulePath),
    desktop: any = createDesktop(),
    source = BUILTINS.find((t: any) => t.id === 'notes').source
  const config = {
    builtinTemplate: 'notes',
    templateVersion: 6,
    sourceScript: source,
    scriptData: { notes: [{ id: 'a', content: '原数据' }] },
    scriptStorage: { 'note:a': { title: '修改' } },
    nativeStorage: { 'newtab:v2:notes': '原生数据' },
    legacyBuiltin: { component: 'notes', config: { date: '2026-12-05' } },
  }
  desktop.navConfig[0].children = [
    { id: 'clean', type: 'component', component: 'xtabBuiltin', config },
    { id: 'preserve', type: 'component', component: 'xtabBuiltin', config: { ...config, sourceScript: source + ' ' } },
  ]
  const before = structuredClone(config),
    result = migrateBuiltins(desktop)
  expect(result.count).toBe(1)
  const expected: any = { ...before }
  delete expected.sourceScript
  expect(result.snapshot.navConfig[0].children[0].config).toEqual(expected)
  expect(result.snapshot.navConfig[0].children[1]).toEqual(desktop.navConfig[0].children[1])
  expect(migrateBuiltins(result.snapshot).count).toBe(0)
  expect(config).toEqual(before)
})
