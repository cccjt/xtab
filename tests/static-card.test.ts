import { expect, it } from 'vitest'
import { validateStaticCard, validateStaticAction, renderStaticCard, createStaticCardCache } from '../native/static-card.js'
const card = (tree: any) => ({ width: 200, height: 120, theme: 'light', tree })
it('拒绝脚本、事件、外链、越界定位和 CSS 资源，不把文本当 HTML', () => {
  for (const tree of [
    { tag: 'script', children: ['bad()'] }, { tag: 'iframe' }, { tag: 'foreignObject' },
    { tag: 'img', attrs: { onerror: 'bad()' } }, { tag: 'a', attrs: { href: 'https://example.com' } },
    { tag: 'div', style: { position: 'fixed' } }, { tag: 'div', style: { background: 'url(https://example.com)' } },
    { tag: 'input', attrs: { type: 'password' } }, { tag: 'div', attrs: { contenteditable: 'true' } },
  ]) expect(validateStaticCard(card(tree))).toBeNull()
  const safe = validateStaticCard(card({ tag: 'div', children: ['<img onerror=bad()>'] }))!
  const doc: any = { createElement: (tag: string) => ({ tag, style: { setProperty() {} }, setAttribute() {}, children: [] as any[], append(node: any) { this.children.push(node) } }), createTextNode: (text: string) => ({ text }) }
  const root: any = { ownerDocument: doc, children: [], replaceChildren(...nodes: any[]) { this.children = nodes } }
  const clear = renderStaticCard(root, safe)
  expect(root.children[0].children[0].text).toBe('<img onerror=bad()>')
  clear(); expect(root.children).toEqual([])
})
it('严格计算 UTF-8、节点与深度，拒绝任意动作代码', () => {
  expect(validateStaticCard(card({ tag: 'div', children: ['中'.repeat(90000)] }))).toBeNull()
  expect(validateStaticCard(card({ tag: 'div', children: Array(500).fill('x') }))).toBeNull()
  let tree: any = 'x'; for (let i = 0; i < 26; i++) tree = { tag: 'div', children: [tree] }
  expect(validateStaticCard(card(tree))).toBeNull()
  expect(validateStaticAction({ type: 'page', route: 'today' })).toEqual({ type: 'page', route: 'today' })
  expect(() => validateStaticAction({ type: 'eval', code: 'bad()' })).toThrow()
  expect(() => validateStaticAction({ type: 'page', route: 'x', onclick: 'bad()' })).toThrow()
  expect(validateStaticAction({ type: 'url', url: 'https://www.bilibili.com/#xtab' })).toEqual({ type: 'url', url: 'https://www.bilibili.com/#xtab' })
  for (const url of ['javascript:alert(1)', 'data:text/html,test', 'https://user:pass@example.com']) expect(() => validateStaticAction({ type: 'url', url })).toThrow()
})
it('显示缓存隔离身份、过期代次不能覆盖，容量受限且存储失败保留旧值', () => {
  const values = new Map<string, string>()
  const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v) }, removeItem: (k: string) => { values.delete(k) }, key: (i: number) => [...values.keys()][i], get length() { return values.size } }
  const cache = createStaticCardCache(storage)
  const record = { card: card({ tag: 'div', children: ['晴'] }), action: { type: 'detail' }, nextRefreshAt: 123 }
  const first = cache.begin('alice:weather:city1'), newer = cache.begin('alice:weather:city1')
  expect(cache.write('alice:weather:city1', record, first)).toBe(false)
  expect(cache.write('alice:weather:city1', record, newer)).toBe(true)
  expect(cache.read('bob:weather:city1')).toBeNull()
  expect(cache.read('alice:weather:city2')).toBeNull()
  for (let i = 0; i < 30; i++) { const key = 'item' + i; cache.write(key, record, cache.begin(key)) }
  expect(values.size).toBeLessThanOrEqual(24)
  const before = cache.read('item29')
  storage.setItem = () => { throw Error('quota') }
  expect(cache.write('item29', record, cache.begin('item29'))).toBe(false)
  expect(cache.read('item29')).toEqual(before)
})

it('首屏可同步读取同账号和源码的最近显示，配置确认后仍按完整身份取数', () => {
  const values = new Map<string, string>()
  const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v) }, removeItem: (k: string) => { values.delete(k) }, key: (i: number) => [...values.keys()][i], get length() { return values.size } }
  const cache = createStaticCardCache(storage), identity = ['alice', 'weather', 'source1', 'light', 'city1', 'package1']
  const key = JSON.stringify(identity), record = { card: card({ tag: 'div', children: ['上次天气'] }), mode: 'cover' }
  expect(cache.write(key, record, cache.begin(key))).toBe(true)
  expect(cache.findLatest([...identity.slice(0, 4), '', 'package1'])?.record.mode).toBe('cover')
  expect(cache.read(JSON.stringify([...identity.slice(0, 4), 'city2', 'package1']))).toBeNull()
  for (const index of [0, 1, 2, 3, 5]) {
    const other = [...identity]; other[index] = 'different'
    expect(cache.findLatest(other)).toBeNull()
  }
})

it('月历重复样式只存一份，经过校验和缓存仍保持紧凑，非法样式引用拒绝', () => {
  const style = { 'font-family': 'x'.repeat(900), 'font-variant': 'y'.repeat(900), color: 'rgb(20, 20, 20)' }
  const source = { ...card({ tag: 'div', children: Array.from({length: 200}, (_, i) => ({ tag: 'span', style: 0, children: [String(i)] })) }), styles: [style] }
  const safe = validateStaticCard(source)
  expect(safe).not.toBeNull()
  expect(JSON.stringify(safe).length).toBeLessThan(50000)
  expect(validateStaticCard(safe)).toEqual(safe)
  for (const index of [-1, 9]) expect(validateStaticCard({...source, tree: {tag:'div',style:index}})).toBeNull()
})
