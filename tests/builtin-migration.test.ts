import { expect, it } from 'vitest'
const path = '../native/builtin-data.js'
it('业务桥接合并待办修改、新增及删除，保留便签差量链', async () => {
  const { initialNativeStorage } = await import(path)
  const todo = {
    config: {
      builtinTemplate: 'todo',
      scriptData: {
        todos: [
          { id: 'a', content: '完成我', done: false },
          { id: 'b', content: '删除我' },
        ],
      },
      scriptStorage: { 'todo:a': { done: true }, 'todo:b': { deleted: true }, addedTodos: [{ id: 'c', content: '新建' }] },
    },
  }
  const before = JSON.stringify(todo),
    state = JSON.parse(initialNativeStorage(todo)['newtab:v2:todos'])
  expect(state.items.map((row: any) => [row.id, row.text, row.isCompleted])).toEqual([
    ['a', '完成我', true],
    ['c', '新建', false],
  ])
  expect(JSON.stringify(todo)).toBe(before)
  const notes = {
    config: {
      builtinTemplate: 'notes',
      scriptData: { notes: [{ id: 'n', title: '原题', content: '<p>abcdef</p>' }] },
      scriptStorage: {
        'note:n': {
          title: '新题',
          contentPatches: [
            { start: 1, remove: 2, insert: 'X' },
            { start: 2, remove: 1, insert: 'Y' },
          ],
        },
      },
    },
  }
  expect(JSON.parse(initialNativeStorage(notes)['newtab:v2:notes']).notes[0]).toMatchObject({ title: '新题', content: 'aXYef' })
})
it('已有原生存储优先，倒数日、时区与打卡历史按参考格式初始化', async () => {
  const { initialNativeStorage } = await import(path)
  const nativeStorage = { 'newtab:v2:clock': 'already saved' }
  expect(initialNativeStorage({ config: { builtinTemplate: 'clock', nativeStorage } })).toEqual(nativeStorage)
  expect(
    JSON.parse(
      initialNativeStorage({
        name: '周年',
        config: {
          builtinTemplate: 'daysMatter',
          scriptData: { config: { target: '2027-01-01', repeat: 'year' } },
          scriptStorage: { target: '2028-02-01' },
        },
      })['newtab:v2:countdowns'],
    ).events[0],
  ).toMatchObject({ title: '周年', date: '2028-02-01', repeat: 'yearly' })
  expect(
    JSON.parse(
      initialNativeStorage({ config: { builtinTemplate: 'worldClock', scriptStorage: { zones: ['Asia/Tokyo', 'Europe/London'] } } })[
        'newtab:v2:world-clock'
      ],
    ).ids,
  ).toEqual(['tokyo', 'london'])
  const habits = JSON.parse(
    initialNativeStorage({
      config: {
        builtinTemplate: 'pandaHabits',
        scriptStorage: { state: { items: [{ id: 'walk', name: '散步' }], days: { '2026-12-04': ['walk'] } } },
      },
    })['newtab:v2:habits'],
  )
  expect(habits.habits[0]).toMatchObject({
    id: 'walk',
    title: '散步',
    schedules: [{ from: '2026-12-04', weekdays: [1, 2, 3, 4, 5, 6, 7] }],
  })
  expect(habits.completions.walk['2026-12-04']).toBe(Date.parse('2026-12-04T00:00:00Z'))
})

it('快捷链接、书签与当日木鱼计数映射参考结构，已有原生修改优先', async () => {
  const { initialNativeStorage } = await import(path),
    items = [{ id: 'one', name: '工作站', url: 'https://example.com/' }]
  expect(JSON.parse(initialNativeStorage({ config: { builtinTemplate: 'pandaLinks', scriptStorage: { state: { items } } } }).apps)).toEqual(
    [{ type: 0, id: 'one', name: '工作站', href: 'https://example.com/', imgPath: '' }],
  )
  const bookmarks = JSON.parse(
    initialNativeStorage({ config: { builtinTemplate: 'pandaBookmarks', scriptStorage: { state: { items } } } })['newtab:native:bookmarks'],
  )
  expect(bookmarks.library.items[0]).toMatchObject({
    kind: 'link',
    parentId: null,
    title: '工作站',
    url: 'https://example.com/',
    tags: [],
    addedAt: 0,
    openedAt: null,
  })
  expect(
    initialNativeStorage({
      config: { builtinTemplate: 'pandaLinks', nativeStorage: { apps: 'saved' }, scriptStorage: { state: { items } } },
    }).apps,
  ).toBe('saved')
  const now = new Date(),
    today = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-')
  expect(
    JSON.parse(
      initialNativeStorage({ config: { builtinTemplate: 'pandaWoodfish', scriptStorage: { state: { total: 9, days: { [today]: 3 } } } } })[
        'newtab:v2:wooden-fish-merit'
      ],
    ),
  ).toMatchObject({ total: 9, today: 3, totalTaps: 9, day: today })
})
it('不能等价显示的自定义词库、书籍、棋局与多日木鱼历史不转换', async () => {
  const { canMigrateBuiltinData } = await import(path)
  for (const builtinTemplate of ['pandaWords', 'pandaBooks', 'pandaAnimation', 'pandaRandom', 'pandaGames', 'pandaBoard']) {
    expect(canMigrateBuiltinData({ config: { builtinTemplate, scriptStorage: { state: { custom: '保留' } } } })).toBe(false)
    expect(canMigrateBuiltinData({ config: { builtinTemplate, scriptStorage: {} } })).toBe(true)
  }
  expect(
    canMigrateBuiltinData({
      config: { builtinTemplate: 'pandaWoodfish', scriptStorage: { state: { total: 9, days: { '2020-01-01': 9 } } } },
    }),
  ).toBe(false)
})
it('不可等价迁移的数据保持旧脚本，已知 v6 预览恢复旧脚本且不丢配置', async () => {
  const sourcePath = '../native/builtin-scripts.js',
    migrationPath = '../native/builtin-migration.js'
  const { BUILTINS } = await import(sourcePath),
    { migrateBuiltins } = await import(migrationPath),
    source = BUILTINS.find((row: any) => row.id === 'pandaBooks').source
  const base = {
    id: 'book',
    type: 'component',
    component: 'xtabScript',
    name: '我的书架',
    size: '2x4',
    config: {
      builtinTemplate: 'pandaBooks',
      templateVersion: 5,
      sourceScript: source,
      scriptStorage: { state: { books: [{ id: 'b', name: '原书', text: '完整正文', page: 0 }] } },
    },
  }
  const desktop = { navConfig: [{ children: [base] }] }
  expect(migrateBuiltins(desktop)).toEqual({ snapshot: desktop, count: 0, warning: '' })
  const native: any = structuredClone(base)
  native.component = 'xtabBuiltin'
  native.config.templateVersion = 6
  native.config.legacyTemplateVersion = 5
  native.config.nativeStorage = {}
  delete native.config.sourceScript
  const result = migrateBuiltins({ navConfig: [{ children: [native] }] })
  expect(result.count).toBe(1)
  const restored = result.snapshot.navConfig[0].children[0]
  expect(restored.component).toBe('xtabScript')
  expect(restored.config.sourceScript).toBe(source)
  expect(restored.config.scriptStorage).toEqual(base.config.scriptStorage)
  expect(migrateBuiltins(result.snapshot).count).toBe(0)
  native.config.sourceScript = '用户修改'
  expect(migrateBuiltins({ navConfig: [{ children: [native] }] }).count).toBe(0)
  delete native.config.sourceScript
  delete native.config.legacyTemplateVersion
  expect(migrateBuiltins({ navConfig: [{ children: [native] }] }).count).toBe(0)
})
