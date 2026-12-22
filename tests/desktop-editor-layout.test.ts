import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'
import { createDesktop } from '../src/native-model'
import { findEntry } from '../src/desktop/model'
import { placeEntries, readEntries } from '../src/desktop/layout'
import { writePosition } from '../src/desktop/drag-model'
import { resizeDesktopEntry } from '../src/desktop/resize-model'
// @ts-expect-error 原生尺寸模块没有声明文件。
import { parseSize, fitLayout } from '../native/icon-size.js'

/** 提取编辑器实际保存函数，隔离弹窗 DOM，保留真实布局与尺寸算法。 */
async function saveEditor(fixed: boolean, size = '2x2', columns = 26, locked = false) {
  const source = readFileSync('src/desktop/DesktopAddDialog.vue', 'utf8').match(/<script[^>]*>([\s\S]*?)<\/script>/)![1]
  const ast = ts.createSourceFile('editor.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  let code = ''
  const visit = (node: ts.Node) => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === 'writeBack') code = node.getText(ast)
    ts.forEachChild(node, visit)
  }
  visit(ast)
  expect(code).not.toBe('')
  const desktop = createDesktop()
  desktop.baseConfig.icon = { autoSort: fixed }
  desktop.navConfig = [
    {
      id: 'home',
      children: [
        { id: 'clock', type: 'component', size: '2x6', pos: '17:6,2', gridPosition: '17:6,2' },
        {
          id: 'script',
          type: 'component',
          component: 'xtabScript',
          size: '2x2',
          pos: '17:12,7',
          gridPosition: '17:12,7',
          freePosition: { x: 100, y: 600 },
          config: { scriptUid: 'custom', scriptStorage: { keep: 1 } },
        },
        { id: 'link', type: 'icon', size: '1x1', pos: '17:3,9', gridPosition: '17:3,9', freePosition: { x: 333, y: 777 } },
      ],
    },
  ]
  const before = structuredClone(desktop)
  const publish = vi.fn()
  const context = vm.createContext({
    disposed: false,
    snapshot: { value: desktop },
    editorItem: { value: findEntry(desktop, 'script')!.node },
    measure() {},
    currentBounds: () => ({ min: { w: 1, h: 1 }, max: { w: 26, h: 20 } }),
    parseSize,
    fitLayout,
    draftKey: { value: 'custom' },
    newScriptUid: () => 'custom',
    form: { value: { size, openSource: true } },
    source: { value: 'new source' },
    props: { grid: { column: columns }, placementColumns: 17 },
    findEntry,
    placeEntries,
    readEntries,
    writePosition,
    resizeDesktopEntry,
    isLayoutLocked: () => locked,
    publish,
  })
  vm.runInContext(code, context)
  await context.writeBack({ name: 'new name', description: 'new description' })
  return { before, after: publish.mock.calls[0][0] }
}

it.each([true, false])('仅保存组件内容不改任何位置，固定布局=%s', async (fixed) => {
  const { before, after } = await saveEditor(fixed)
  for (const node of before.navConfig[0].children as any[]) {
    const updated = findEntry(after, node.id)!.node
    for (const key of ['pos', 'gridPosition', 'freePosition']) expect(updated[key]).toEqual(node[key])
  }
  const config = findEntry(after, 'script')!.node.config as Record<string, unknown>
  expect(config).toMatchObject({ scriptUid: 'custom', scriptStorage: { keep: 1 } })
  expect('sourceScript' in config).toBe(false)
})

it('固定布局编辑尺寸使用实际画布列数，不按全屏列数重排邻居', async () => {
  const { before, after } = await saveEditor(true, '3x2')
  expect(findEntry(after, 'script')!.node.size).toBe('3x2')
  expect(findEntry(after, 'script')!.node.pos).toBe('17:12,7')
  expect(findEntry(after, 'clock')!.node).toEqual(findEntry(before, 'clock')!.node)
  expect(findEntry(after, 'link')!.node).toEqual(findEntry(before, 'link')!.node)
})

it('自由布局编辑尺寸保留像素与网格坐标', async () => {
  const { before, after } = await saveEditor(false, '3x2')
  expect(findEntry(after, 'script')!.node.size).toBe('3x2')
  for (const node of before.navConfig[0].children as any[]) {
    const updated = findEntry(after, node.id)!.node
    for (const key of ['pos', 'gridPosition', 'freePosition']) expect(updated[key]).toEqual(node[key])
  }
})

it('布局锁定时编辑器保存脚本不改变桌面卡片尺寸', async () => {
  const { before, after } = await saveEditor(true, '3x2', 26, true)
  const updated = findEntry(after, 'script')!.node
  expect(updated.size).toBe('2x2')
  expect(updated.name).toBe('new name')
  expect(updated.pos).toBe(findEntry(before, 'script')!.node.pos)
})
