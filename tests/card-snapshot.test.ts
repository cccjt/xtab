import { beforeEach, expect, it, vi } from 'vitest'
import { snapshotImage, snapshotSignature, readCardSnapshot, saveCardSnapshot, snapshotLease, reconcileCardSnapshots, clearCardSnapshots, sweepCardSnapshots, invalidatePackageSnapshots, SNAPSHOT_PREFIX } from '../native/card-snapshot.js'

const data = { width: 300, height: 140, tree: { tag: 'div', style: { color: 'rgb(1, 2, 3)' }, children: ['天气'] } }
const card = (id = 'a', source = 'code') => ({ id, component: 'xtabScript', size: '2x2', config: { sourceScript: source, pluginId: 'p', pluginVersion: '1' } })
const desktop = (items: unknown[]) => ({ navConfig: [{ children: items }] })
let values: Map<string, string>
beforeEach(() => {
  values = new Map()
  vi.stubGlobal('localStorage', { get length() { return values.size }, key: (i: number) => [...values.keys()][i], getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v), removeItem: (k: string) => values.delete(k) })
  vi.useRealTimers()
})
function save(id = 'a', owner = 'guest', source = 'code') {
  return saveCardSnapshot(owner, id, snapshotSignature(card(id, source)), 'light', 'p', data, snapshotLease(owner,id,snapshotSignature(card(id,source)),'p'))
}
it('图片只含白名单节点和样式，不接受脚本、事件、外部资源与表单', () => {
  expect(decodeURIComponent(snapshotImage(data).split(',')[1])).toContain('天气')
  for (const tree of [ { tag: 'script', children: ['alert(1)'] }, { tag: 'input', value: 'secret' }, { tag: 'iframe' }, { tag: 'foreignObject' } ]) expect(snapshotImage({ ...data, tree })).toBe('')
  const image = decodeURIComponent(snapshotImage({ ...data, tree: { tag: 'div', onclick: 'evil()', style: { background: 'url(https://evil.test)', color: 'red', position: 'fixed' }, children: ['<script>bad</script>', { tag: 'img', attrs: { src: 'https://evil.test' } }] } }).split(',')[1])
  expect(image).not.toMatch(/https:\/\/evil|onclick|<script>|position:fixed/)
  expect(image).toContain('&lt;script&gt;')
  expect(snapshotImage({ ...data, width: Infinity })).toBe('')
  expect(snapshotImage({ ...data, tree: { tag: 'div', children: ['x'.repeat(300_000)] } })).toBe('')
})
it('首屏同步命中，账号/源码/主题隔离，只保留实例最新项', () => {
  reconcileCardSnapshots('guest', desktop([card()]))
  expect(save()).toBe(true)
  const sig = snapshotSignature(card())
  expect(readCardSnapshot('guest', 'a', sig, 'light')?.width).toBe(300)
  expect(readCardSnapshot('other', 'a', sig, 'light')).toBeNull()
  expect(readCardSnapshot('guest', 'a', sig, 'dark')).toBeNull()
  expect(readCardSnapshot('guest', 'a', snapshotSignature(card('a', 'new')), 'light')).toBeNull()
})
it('删除嵌套实例、更新包及重置均清理，并拒绝已失效实例迟到写回', () => {
  reconcileCardSnapshots('guest', desktop([{ children: [card()] }]))
  const epoch = snapshotLease('guest','a',snapshotSignature(card()),'p')
  expect(save()).toBe(true)
  reconcileCardSnapshots('guest', desktop([]))
  expect(saveCardSnapshot('guest', 'a', snapshotSignature(card()), 'light', 'p', data, epoch)).toBe(false)
  expect([...values.keys()].filter(k => k.startsWith(SNAPSHOT_PREFIX))).toHaveLength(0)
  reconcileCardSnapshots('guest', desktop([card()]))
  save()
  invalidatePackageSnapshots('p')
  expect(readCardSnapshot('guest', 'a', snapshotSignature(card()), 'light')).toBeNull()
  save()
  clearCardSnapshots()
  expect([...values.keys()].filter(k => k.startsWith(SNAPSHOT_PREFIX))).toHaveLength(0)
})
it('过期、损坏、总量与条数有兜底，存储拒绝不影响组件', () => {
  reconcileCardSnapshots('guest', desktop(Array.from({ length: 30 }, (_, i) => card(String(i)))))
  for (let i = 0; i < 30; i++) save(String(i))
  expect([...values.keys()].filter(k => k.startsWith(SNAPSHOT_PREFIX)).length).toBeLessThanOrEqual(24)
  values.set(SNAPSHOT_PREFIX + 'broken', '{')
  sweepCardSnapshots(Date.now() + 8 * 86400_000)
  expect([...values.keys()].filter(k => k.startsWith(SNAPSHOT_PREFIX))).toHaveLength(0)
  vi.stubGlobal('localStorage', { getItem() { throw Error('denied') }, setItem() { throw Error('quota') }, get length() { throw Error('denied') } })
  expect(() => { save(); sweepCardSnapshots(); clearCardSnapshots() }).not.toThrow()
  expect(readCardSnapshot('guest', 'a', snapshotSignature(card()), 'light')).toBeNull()
})

it('尚未生成第一张快照就删除组件，也拒绝该运行实例迟到写回', () => {
  reconcileCardSnapshots('fresh', desktop([card('new')]))
  const epoch = snapshotLease('fresh','new',snapshotSignature(card('new')),'p')
  reconcileCardSnapshots('fresh', desktop([]))
  expect(saveCardSnapshot('fresh', 'new', snapshotSignature(card('new')), 'light', 'p', data, epoch)).toBe(false)
})

it('总量受限且同实例替换不积累，畸形深树不能拖垮显示链路', () => {
  const large = { ...data, tree: { tag: 'div', children: ['x'.repeat(190_000)] } }
  for (let i = 0; i < 20; i++) saveCardSnapshot('large', String(i), 'sig', 'light', 'p', large, snapshotLease('large',String(i),'sig','p'))
  const bytes = [...values].filter(([k]) => k.startsWith(SNAPSHOT_PREFIX)).reduce((n, [,v]) => n + v.length, 0)
  expect(bytes).toBeLessThanOrEqual(2 * 1024 * 1024)
  let tree: any = 'text'
  for (let i = 0; i < 30; i++) tree = { tag: 'div', children: [tree] }
  expect(snapshotImage({ ...data, tree })).toBe('')
  expect(snapshotImage({ ...data, tree: { tag: 'div', children: Array(600).fill('x') } })).toBe('')
})

it('删除或更新 B 不阻止 A 持续保存，B 的旧租约不能覆盖新版本', () => {
  reconcileCardSnapshots('isolated', desktop([card('a'),card('b')]))
  const a = snapshotLease('isolated','a',snapshotSignature(card('a')),'p-a')
  const b = snapshotLease('isolated','b',snapshotSignature(card('b')),'p-b')
  reconcileCardSnapshots('isolated', desktop([card('a')]))
  invalidatePackageSnapshots('p-b')
  expect(saveCardSnapshot('isolated','a',snapshotSignature(card('a')),'light','p-a',data,a)).toBe(true)
  expect(saveCardSnapshot('isolated','b',snapshotSignature(card('b')),'light','p-b',data,b)).toBe(false)
  snapshotLease('isolated','b','new','p-b')
  expect(saveCardSnapshot('isolated','b',snapshotSignature(card('b')),'light','p-b',data,b)).toBe(false)
})

it('时钟语义标签与无网络渐变保留，远程图片不产生破图占位', () => {
  const image = decodeURIComponent(snapshotImage({ ...data, tree: { tag: 'div', style: { 'background-image': 'linear-gradient(rgb(1, 2, 3), rgb(4, 5, 6))' }, children: [{ tag: 'time', children: ['12'] }, { tag: 'img', attrs: { src: 'https://example.com/a.png' } }] } }).split(',')[1])
  expect(image).toContain('<time')
  expect(image).toContain('linear-gradient')
  expect(image).not.toContain('<img')
})
