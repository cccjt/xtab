import { expect, it } from 'vitest'
import fs from 'node:fs'
import { createDesktop, validateDesktop } from '../src/native-model'

// 动态导入交付源码，确保测试覆盖浏览器实际使用的模板与转换规则。
const modulePath = '../native/builtin-migration.js'
const load = () => import(modulePath)
// 默认桌面已是转换后的原生布局，旧版迁移测试需要显式还原旧组件形态。
const legacyDesktop = () => {
  const d: any = createDesktop()
  d.navConfig = [
    {
      id: 'group-main',
      name: '主页',
      children: [{ id: 'notes-legacy', type: 'component', component: 'notes', name: '便签', size: '2x2', config: {} }],
    },
  ]
  return d
}
it('组件库创建独立原生实例，新增组件不携带脚本源码', async () => {
  const { BUILTINS, createBuiltin } = await load()
  expect(BUILTINS.length).toBeGreaterThanOrEqual(33)
  for (const template of BUILTINS) {
    const a = createBuiltin(template.id),
      b = createBuiltin(template.id)
    expect(a.component).toBe('xtabBuiltin')
    expect(a.config.sourceScript).toBeUndefined()
    a.config.nativeStorage.changed = 'true'
    expect(b.config.nativeStorage).toEqual({})
    expect(template.source).toBeUndefined()
  }
})
it('旧组件转换保留标识、位置、尺寸、范围、配置及完整便签待办', async () => {
  const { migrateBuiltins } = await load(),
    d: any = legacyDesktop()
  d.notes = [{ id: 'n1', title: '旧便签', content: '<p>完整正文</p>' }]
  d.storage['db:todo'] = [{ id: 't1', content: '待办内容', done: true }]
  const item = d.navConfig[0].children.find((i: any) => i.component === 'notes')
  item.pos = { x: 2, y: 3 }
  item.layoutBounds = { min: { w: 2, h: 1 }, max: { w: 4, h: 3 } }
  d.navConfig[0].children.push({
    id: 'todo-test',
    component: 'todo',
    type: 'component',
    name: '待办',
    size: '2x3',
    config: { view: 'list' },
  })
  const before = JSON.stringify(d),
    result = migrateBuiltins(d)
  expect(result.warning).toBe('')
  expect(result.count).toBeGreaterThan(0)
  const n = result.snapshot.navConfig[0].children.find((i: any) => i.id === item.id)
  expect(n).toMatchObject({ id: item.id, size: item.size, pos: item.pos, layoutBounds: item.layoutBounds, component: 'xtabBuiltin' })
  expect(n.config.scriptData.notes).toEqual(d.notes)
  expect(result.snapshot.navConfig[0].children.at(-1).config.scriptData.todos).toEqual(d.storage['db:todo'])
  expect(result.snapshot.notes).toEqual(d.notes)
  expect(JSON.stringify(d)).toBe(before)
  expect(validateDesktop(result.snapshot)).toEqual(result.snapshot)
})
it('重复转换不会覆盖用户脚本与存储，文件夹内的组件也能转换', async () => {
  const { migrateBuiltins } = await load(),
    d: any = createDesktop()
  d.navConfig[0].children.push({
    id: 'folder-test',
    type: 'folder',
    name: '文件夹',
    children: [{ id: 'clock-test', type: 'component', component: 'clock', name: '时钟', size: '2x2' }],
  })
  const first = migrateBuiltins(d).snapshot
  const item = first.navConfig[0].children.at(-1).children[0]
  item.config.sourceScript = 'root.textContent="修改过"'
  item.config.scriptStorage = { count: 3 }
  const second = migrateBuiltins(first)
  expect(second.count).toBe(0)
  expect(second.snapshot).toEqual(first)
})
it('大便签不受独立修改存储的 16 KiB 限制，原始数据保留', async () => {
  const { migrateBuiltins } = await load(),
    d: any = legacyDesktop()
  d.notes = [{ id: 'large', title: '大便签', content: '正文'.repeat(12000) }]
  const result = migrateBuiltins(d)
  expect(result.warning).toBe('')
  const item = result.snapshot.navConfig[0].children.find((i: any) => i.config?.builtinTemplate === 'notes')
  expect(item.config.scriptData.notes).toEqual(d.notes)
  expect(item.config.scriptStorage).toEqual({})
  expect(validateDesktop(result.snapshot)).toEqual(result.snapshot)
})
it('大快照完整转换内置组件且不截断正文', async () => {
  const { migrateBuiltins } = await load(),
    d: any = legacyDesktop()
  d.notes = Array.from({ length: 6 }, (_, i) => ({ id: String(i), title: '大便签', content: 'a'.repeat(800000) }))
  const result = migrateBuiltins(d)
  expect(result.count).toBe(1)
  expect(result.warning).toBe('')
  expect(result.snapshot.notes).toEqual(d.notes)
})
it('组件库和生成脚本接入同一模板来源', () => {
  expect(fs.readFileSync('native/add-dialog.js', 'utf8')).toContain('createBuiltin')
  expect(fs.readFileSync('native/add-dialog.js', 'utf8')).not.toContain('WidgetPreview')
  expect(fs.readFileSync('tools/prepare-itab.mjs', 'utf8')).toContain('builtin-scripts.js')
})
