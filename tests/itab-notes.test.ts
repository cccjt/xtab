import { expect, it } from 'vitest'

it('旧版 v4 原样备忘录进入原生入口，用户编辑脚本继续保留', async () => {
  const scripts = '../native/builtin-scripts.js',
    migration = '../native/builtin-migration.js'
  const { BUILTINS } = await import(scripts),
    { migrateBuiltins } = await import(migration)
  const source = BUILTINS.find((row: any) => row.id === 'notes').source
  const item = {
    id: 'memo',
    type: 'component',
    component: 'xtabScript',
    config: { builtinTemplate: 'notes', templateVersion: 4, sourceScript: source },
  }
  expect(migrateBuiltins({ navConfig: [{ children: [item] }] }).snapshot.navConfig[0].children[0].component).toBe('xtabBuiltin')
  item.config.sourceScript += '\n// 用户修改'
  expect(migrateBuiltins({ navConfig: [{ children: [item] }] }).snapshot.navConfig[0].children[0].component).toBe('xtabScript')
})

it('便签迁移保留 HTML、差量编辑和原生 Markdown，重复迁移不覆盖新编辑', async () => {
  const module = '../native/itab-notes-data.js',
    { migrateItabNotes } = await import(module)
  const snapshot: any = {
    notes: [{ id: 'a', title: '旧题', content: '<p>旧内容</p>' }],
    storage: {},
    navConfig: [
      {
        children: [
          {
            id: 'memo',
            component: 'xtabBuiltin',
            config: {
              builtinTemplate: 'notes',
              scriptData: {
                notes: [
                  { id: 'a', title: '旧题', content: '<p>旧内容</p>' },
                  { id: 'b', title: '富文本', content: '<h2>原文</h2>' },
                ],
              },
              scriptStorage: { 'note:a': { title: '改题', contentPatches: [{ start: 0, remove: 3, insert: '新内容' }] } },
            },
          },
          {
            id: 'native',
            component: 'xtabBuiltin',
            config: {
              builtinTemplate: 'notes',
              nativeStorage: {
                'newtab:v2:notes': JSON.stringify({
                  notes: [{ id: 'n', title: '便签', content: '**正文**', attachments: [{ id: 'file' }] }],
                }),
              },
            },
          },
        ],
      },
    ],
  }
  migrateItabNotes(snapshot)
  expect(snapshot.notes.find((n: any) => n.id === 'a')).toMatchObject({ title: '改题', content: '新内容' })
  expect(snapshot.notes.find((n: any) => n.id === 'b').content).toBe('<h2>原文</h2>')
  expect(snapshot.notes.find((n: any) => n.title === '便签').content).toBe('**正文**')
  expect(snapshot.navConfig[0].children[1].config.nativeStorage).toBeTruthy()
  snapshot.notes[0].content = '后来编辑'
  migrateItabNotes(snapshot)
  expect(snapshot.notes[0].content).toBe('后来编辑')
  expect(snapshot.notes).toHaveLength(3)
})
