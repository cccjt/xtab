import { expect, it } from 'vitest'
import { findScriptItem, type ScriptLookupItem } from '../src/plugin-page-lookup'

const music: ScriptLookupItem = {
  id: '1b9b460e-b4c5-4430-8f05-b058092720e2',
  type: 'component',
  component: 'xtabScript',
  name: '在线听歌 · 画中画 v2',
  size: '2x2',
  config: {
    scriptUid: 'c71bdbb8d3d805b263e40',
    pluginId: 'local-8b73861777474766',
    sourceScript: '// ==UserScript==\n// @name 在线听歌\n// ==/UserScript==',
    scriptEnabled: true,
  },
}
const nested: ScriptLookupItem = {
  id: 'nested-item',
  type: 'component',
  component: 'xtabScript',
  config: { scriptUid: 'nested-uid', scriptEnabled: true },
}
// 实际桌面 navConfig：顶层分组与子文件夹均没有 type 字段，仅靠 children 表达层级。
const navConfig: ScriptLookupItem[] = [
  {
    id: '1',
    name: '主页',
    icon: 'home',
    children: [
      { id: 'link', type: 'icon', name: '网址', size: '1x1' },
      { id: 'folder', name: '子文件夹', children: [nested] },
      music,
    ],
  },
  { id: '2', name: '编程', children: [] },
]

it('独立页按 children 递归查找没有 type 字段的分组与文件夹内脚本组件', () => {
  expect(findScriptItem(navConfig, music.id || '', '')).toBe(music)
  expect(findScriptItem(navConfig, '', music.config?.scriptUid || '')).toBe(music)
  expect(findScriptItem(navConfig, nested.id || '', '')).toBe(nested)
  expect(findScriptItem(navConfig, 'missing', music.config?.scriptUid || '')).toBe(music)
  expect(findScriptItem(navConfig, 'missing', 'unknown')).toBeUndefined()
})

it('兼容历史 type:"folder" 文件夹与空配置', () => {
  const legacy: ScriptLookupItem[] = [
    { id: 'legacy', type: 'folder', children: [music] },
    { id: 'empty', type: 'folder' },
  ]
  expect(findScriptItem(legacy, '', music.config?.scriptUid || '')).toBe(music)
  expect(findScriptItem(undefined, '', '')).toBeUndefined()
  expect(findScriptItem([null as never, { id: 'x', component: 'notes' }], '', '')).toBeUndefined()
})
