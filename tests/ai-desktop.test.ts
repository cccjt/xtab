import { expect, it } from 'vitest'
import {
  createScriptItem,
  createUrlItem,
  describeItem,
  findItem,
  insertItem,
  listDesktop,
  normalizeSize,
  readScriptMeta,
  removeItem,
  scriptItemSize,
  updateItem,
  updatePluginItems,
} from '../src/ai-desktop'

const source = `// ==UserScript==
// @name 测试组件
// @description 用于测试的组件
// @version 1.2.0
// @category 工具
// @size 2x3
// ==/UserScript==

root.textContent = 'ok'
`

function desktop(): any {
  return {
    schemaVersion: 2,
    baseConfig: {},
    navConfig: [
      { id: 'g1', name: '主页', children: [] },
      { id: 'g2', name: '工作', children: [] },
    ],
    storage: {},
    notes: [],
  }
}

it('尺寸按桌面“行x列”协议校验', () => {
  expect(normalizeSize('2x3')).toEqual({ rows: 2, cols: 3, label: '2x3' })
  expect(scriptItemSize('2x3')).toBe('2x3')
  for (const size of ['1x1', '1x3', '3x1']) {
    expect(scriptItemSize(size)).toBe(size)
    expect(readScriptMeta(source, { size }).size).toBe(size)
  }
  expect(() => normalizeSize('1x2', '2x2', 2)).toThrow('尺寸')
  expect(() => normalizeSize('10x2')).toThrow('尺寸')
})

it('从 UserScript 头部提取声明支持尺寸', () => {
  const declared = source.replace('// ==/UserScript==', '// @sizes 2x3,4x2\n// ==/UserScript==')
  expect(readScriptMeta(declared).sizes).toEqual(['2x3', '4x2'])
  expect(readScriptMeta(source).sizes).toEqual([])
})

it('从 UserScript 头部提取名称、简介、分类和推荐尺寸', () => {
  expect(readScriptMeta(source)).toMatchObject({
    name: '测试组件',
    description: '用于测试的组件',
    category: '工具',
    size: '2x3',
    version: '1.2.0',
  })
  expect(readScriptMeta(source, { name: '覆盖名称', size: '3x3' })).toMatchObject({ name: '覆盖名称', size: '3x3' })
  expect(
    readScriptMeta(source.replace('// @name 测试组件', '// @name').replace('// @description 用于测试的组件', '// @description')),
  ).toMatchObject({ name: '', description: '' })
  expect(() => readScriptMeta('root.textContent = 1')).toThrow()
})

it('按分组内顺序插入、查找和移除图标', () => {
  const snapshot = desktop()
  const item = createScriptItem({ name: '一', description: '一', size: '2x2' })
  const mutation = insertItem(snapshot, { groupId: 'g2' }, item)
  expect(mutation.group.id).toBe('g2')
  expect(mutation.index).toBe(0)
  expect(findItem(snapshot, item.id)?.item).toBe(item)
  expect(listDesktop(snapshot).groups[1].children[0].name).toBe('一')
  const removed = removeItem(snapshot, item.id)
  expect(removed.removed.id).toBe(item.id)
  expect(findItem(snapshot, item.id)).toBeUndefined()
})

it('插入位置支持索引和 beforeId，并拒绝越界', () => {
  const snapshot = desktop()
  const first = createScriptItem({ name: '一', description: '一', size: '2x2' })
  const second = createScriptItem({ name: '二', description: '二', size: '2x2' })
  insertItem(snapshot, { groupId: 'g1' }, first)
  insertItem(snapshot, { groupId: 'g1', beforeId: first.id }, second)
  expect(snapshot.navConfig[0].children.map((item: any) => item.name)).toEqual(['二', '一'])
  expect(() =>
    insertItem(snapshot, { groupId: 'g1', index: 9 }, createScriptItem({ name: '三', description: '三', size: '2x2' })),
  ).toThrow('插入位置')
  expect(() =>
    insertItem(snapshot, { groupId: 'missing' }, createScriptItem({ name: '四', description: '四', size: '2x2' })),
  ).toThrow('分组')
})

it('AI 新增图标接在桌面末尾，不占用顶部空位', () => {
  const snapshot = desktop()
  const existing = createUrlItem({ url: 'https://a.example', name: '已有' })
  existing.pos = '16:1,9'
  snapshot.navConfig[0].children.push(existing)
  const first = createUrlItem({ url: 'https://b.example', name: '新增一' })
  const second = createUrlItem({ url: 'https://c.example', name: '新增二' })
  insertItem(snapshot, { groupId: 'g1' }, first)
  insertItem(snapshot, { groupId: 'g1' }, second)
  expect(first.pos).toBe('16:2,9')
  expect(second.pos).toBe('16:3,9')
  expect(snapshot.navConfig[0].children.map((item: any) => item.name)).toEqual(['已有', '新增一', '新增二'])

  const wrapped = createUrlItem({ url: 'https://d.example', name: '换行' })
  const lastColumn = createUrlItem({ url: 'https://e.example', name: '末列' })
  lastColumn.pos = '16:16,9'
  snapshot.navConfig[1].children.push(lastColumn)
  insertItem(snapshot, { groupId: 'g2' }, wrapped)
  expect(wrapped.pos).toBe('16:1,10')

  const forced = createUrlItem({ url: 'https://f.example', name: '指定顺序' })
  insertItem(snapshot, { groupId: 'g1', index: 0 }, forced)
  expect(forced.pos).toBeUndefined()
})

it('更新单个组件元数据并同步同款插件卡片，源码不写入配置', () => {
  const snapshot = desktop()
  const item = createScriptItem({ name: '旧名', description: '旧', size: '2x2', pluginId: 'p1', pluginVersion: '1.0.0' })
  insertItem(snapshot, { groupId: 'g1' }, item)
  updateItem(snapshot, item.id, { name: '新名', description: '新', size: '2x3' })
  expect(item.name).toBe('新名')
  expect(item.size).toBe('2x3')
  expect('sourceScript' in (item.config || {})).toBe(false)
  updatePluginItems(snapshot, 'p1', { name: '同步名', pluginVersion: '1.1.0' })
  expect(item.name).toBe('同步名')
  expect(item.config?.pluginVersion).toBe('1.1.0')
  const migrated = updatePluginItems(snapshot, 'p2', { name: '迁移名', pluginVersion: '2.0.0' }, 'p1')
  expect(migrated.items).toHaveLength(1)
  expect(item.config?.pluginId).toBe('p2')
})

it('网址图标支持文字和图片，拒绝危险协议', () => {
  const text = createUrlItem({ url: 'example.com', name: '示例', iconText: '示' })
  expect(text).toMatchObject({ type: 'text', url: 'https://example.com/', iconText: '示', size: '1x1' })
  const image = createUrlItem({
    url: 'https://example.com',
    name: '示例',
    iconSrc: 'https://api.ycwlsoft.com/xtab/icons/' + 'a'.repeat(64),
    backgroundColor: '#ff0000',
    size: '2x1',
  })
  expect(image).toMatchObject({ type: 'icon', size: '2x1', backgroundColor: '#ff0000' })
  expect(() => createUrlItem({ url: 'javascript:alert(1)', name: '坏' })).toThrow()
  expect(() => createUrlItem({ url: 'https://example.com', name: '坏', iconSrc: 'data:image/png;base64,AAAA' })).toThrow('图标')
  expect(() => createUrlItem({ url: 'https://example.com', name: '坏', iconSrc: 'data:text/html;base64,xxx' })).toThrow('图标')
  expect(describeItem(image, 0)).toMatchObject({ type: 'icon', size: '2x1' })
})
