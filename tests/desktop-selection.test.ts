import { referencePath } from '../tools/reference-path.mjs'
import { expect, it } from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'

// 直接运行框选与批量变更逻辑，覆盖误选、数据保留和撤销边界。
function model() {
  const ctx = vm.createContext({ URL, Set })
  vm.runInContext(fs.readFileSync('native/desktop-selection-model.js', 'utf8').replaceAll('export function', 'function'), ctx)
  return ctx
}
it('框选支持反向拖动，边缘擦过不误选，追加选择保留原项', () => {
  const m = model(),
    items = [
      { id: 'a', left: 10, top: 10, right: 30, bottom: 30 },
      { id: 'b', left: 40, top: 10, right: 60, bottom: 30 },
    ]
  expect(m.selectInRect(items, { x: 35, y: 35 }, { x: 5, y: 5 }, ['c'])).toEqual(['c', 'a'])
  expect(m.selectInRect(items, { x: 30, y: 0 }, { x: 40, y: 40 }, [])).toEqual([])
})
it('打开全部只收集合法网址，展开文件夹并跳过组件和系统入口', () => {
  const m = model()
  expect(
    m.collectUrls([
      { url: 'https://a.test' },
      { type: 'folder', children: [{ url: 'https://a.test' }, { url: 'http://b.test' }] },
      { component: 'xtabBuiltin', url: 'https://c.test' },
      { url: 'xtab://setting' },
      { url: 'javascript:alert(1)' },
    ]),
  ).toEqual(['https://a.test/', 'http://b.test/'])
})
it('合并文件夹保留子图标顺序、尺寸与配置，不嵌套文件夹或丢失未选项', () => {
  const m = model(),
    a = { id: 'a', type: 'icon', size: '2x3', config: { x: 1 } },
    b = { id: 'b', type: 'text' },
    folder = { id: 'f', type: 'folder', children: [b] },
    other = { id: 'c', type: 'icon' }
  const result = m.mergeItems([a, other, folder], ['a', 'f'], 'new')
  expect(result.map((x: any) => x.id)).toEqual(['new', 'c'])
  expect(result[0].children).toEqual([a, b])
  expect(a.size).toBe('2x3')
  expect(m.canMergeSelection([a, { id: 'widget', component: 'xtabBuiltin', type: 'component' }])).toBe(true)
  expect(m.mergeItems([a, other], ['a'], 'new')).toBeNull()
})
it('组件与网址混合合并保留原生数据、脚本源码和独立尺寸', () => {
  const m = model(),
    native = { id: 'n', type: 'component', component: 'xtabBuiltin', size: '2x4', config: { nativeStorage: { newtabMemo: '记录' } } },
    script = {
      id: 's',
      type: 'component',
      component: 'xtabScript',
      size: '3x2',
      config: { sourceScript: 'render()', scriptStorage: { count: 3 } },
    },
    url = { id: 'u', type: 'icon', url: 'https://example.com' }
  const result = m.mergeItems([native, { id: 'f', type: 'folder', children: [script, url] }], ['n', 'f'], 'merged')
  expect(result[0].children).toEqual([native, script, url])
  expect(result[0].children[0]).toBe(native)
  expect(result[0].children[1]).toBe(script)
  expect(m.canMergeSelection([native, script])).toBe(true)
  expect(m.canMergeSelection([native, { type: 'icon', url: 'xtab://add' }])).toBe(false)
})
it('批量操作提示 3 秒后自动关闭，撤销与手动关闭都清掉计时器', () => {
  const src = fs.readFileSync('native/desktop-selection.js', 'utf8')
  // 提示必须自己定时消失，否则删除/合并后一直挂在桌面上。
  expect(src).toContain('toastTimer=setTimeout(dismissToast,3000)')
  expect(src).toMatch(/function dismissToast\(\)\{clearTimeout\(toastTimer\)/)
  // 撤销与关闭按钮都要走 dismissToast，避免残留计时器误删后续提示。
  expect(src).toContain('button.onclick=()=>{action();dismissToast();}')
  expect(src).toContain('close.onclick=dismissToast')
  // 生成产物需与源同步，防止只改一处导致线上仍不自动关闭。
  const norm = (s: string) => s.replace(/\r\n/g, '\n').replace(/\?v=[\w.-]*/g, '')
  expect(norm(fs.readFileSync(referencePath('public/xtab/chunks/desktop-selection.js'), 'utf8'))).toBe(norm(src))
})
it('删除仅移除选中项，撤销按原位置插回且不覆盖后来新增数据', () => {
  const m = model(),
    a = { id: 'a' },
    b = { id: 'b' },
    c = { id: 'c' },
    d = { id: 'd' }
  const result = m.removeItems([a, b, c], ['a', 'c'])
  expect(result.items).toEqual([b])
  expect(m.restoreItems([b, d], result.removed)).toEqual([a, b, c, d])
  expect(m.restoreItems([a, b, d], result.removed).filter((x: any) => x.id === 'a')).toHaveLength(1)
})
