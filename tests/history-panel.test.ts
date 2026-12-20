import { referencePath } from '../tools/reference-path.mjs'
import { afterEach, expect, it, vi } from 'vitest'
import path from 'node:path'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import {
  normalizeHistory,
  groupHistory,
  displayHost,
  isOpenable,
  entryInitial,
  loadHistory,
  removeHistoryUrl,
  clearHistory,
  historySupported,
} from '../src/history-service'
// @ts-expect-error 适配生成器为 JavaScript 模块。
import { patchXtabHistory } from '../tools/patch-xtab-history.mjs'

afterEach(() => {
  delete (globalThis as { chrome?: unknown }).chrome
})

it('桌面内置页面图标改由宿主历史面板打开，补丁可重复执行', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'xtab-history-'))
  mkdirSync(path.join(dir, 'chunks'), { recursive: true })
  const file = path.join(dir, 'chunks/urlTo-B-ZNaSf5.js')
  writeFileSync(file, 'const d=t();function m(t,m,c){var p,v;if("folder"==m.type)return;return m.url?void 0:void 0;}')
  try {
    await patchXtabHistory(dir)
    const patched = readFileSync(file, 'utf8')
    expect(patched).toContain('__XTAB_OPEN("history")')
    expect(patched).toContain('^chrome:\\/\\/history')
    // 重复生成不能叠加拦截分支。
    await patchXtabHistory(dir)
    expect(readFileSync(file, 'utf8')).toBe(patched)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  // 交付产物本身必须已带补丁，否则点击图标仍然走 chrome.tabs.create。
  expect(readFileSync(referencePath('public/xtab/chunks/urlTo-B-ZNaSf5.js'), 'utf8')).toContain('__XTAB_OPEN("history")')
})

it('扩展声明历史权限，宿主与工具栏都能打开历史面板', () => {
  const manifest = JSON.parse(readFileSync('public/manifest.json', 'utf8')) as { permissions: string[] }
  expect(manifest.permissions).toContain('history')
  const app = readFileSync('src/App.vue', 'utf8')
  expect(app).toContain('@history="panel = \'history\'"')
  expect(app).toContain('<HistoryPanel')
  // #history 首次入口与重建行为由 desktop-shell-state 执行真实 initialize 验证。
  expect(readFileSync('src/popup.ts', 'utf8')).toContain("open('history')")
})

it('历史记录按最近访问倒序、同一地址去重', () => {
  const items = normalizeHistory([
    { url: 'https://a.example/1', title: 'A', lastVisitTime: 1000, visitCount: 2 },
    { url: 'https://a.example/1', title: 'A 旧', lastVisitTime: 900, visitCount: 1 },
    { url: 'https://b.example/2', title: 'B', lastVisitTime: 2000 },
    { url: '', title: '空地址', lastVisitTime: 3000 },
  ])
  expect(items.map((item) => item.url)).toEqual(['https://b.example/2', 'https://a.example/1'])
  expect(items[1].title).toBe('A')
  expect(items[0].visitCount).toBe(0)
})

it('按本地自然日分组并标注今天与昨天', () => {
  const now = new Date()
  now.setHours(12, 0, 0, 0)
  const today = now.getTime() - 3600000,
    yesterday = today - 86400000,
    older = today - 3 * 86400000
  const groups = groupHistory(
    [
      { url: 'https://a.example', title: 'A', lastVisitTime: today, visitCount: 1 },
      { url: 'https://b.example', title: 'B', lastVisitTime: yesterday, visitCount: 1 },
      { url: 'https://c.example', title: 'C', lastVisitTime: older, visitCount: 1 },
      { url: 'https://d.example', title: 'D', lastVisitTime: 0, visitCount: 0 },
    ],
    now.getTime(),
  )
  expect(groups.map((group) => group.label).slice(0, 2)).toEqual(['今天', '昨天'])
  expect(groups).toHaveLength(3)
  expect(groups[2].label).toMatch(/月\d+日 周[一二三四五六日]/)
})

it('域名展示与可打开判断只接受 http 地址', () => {
  expect(displayHost('https://www.example.com/a?b=1')).toBe('example.com')
  // 无法解析的地址原样返回，避免列表里出现空标题。
  expect(displayHost('不是网址')).toBe('不是网址')
  expect(isOpenable('https://example.com')).toBe(true)
  expect(isOpenable('chrome://settings')).toBe(false)
  expect(entryInitial({ url: 'https://example.com', title: '', lastVisitTime: 1, visitCount: 1 })).toBe('E')
})

it('读取、删除与清空都调用扩展 API 并传递参数', async () => {
  expect(historySupported()).toBe(false)
  const search = vi.fn((query: unknown, callback: (items: unknown[]) => void) =>
    callback([{ url: 'https://example.com/a', title: '示例', lastVisitTime: Date.now(), visitCount: 3 }]),
  )
  const deleteUrl = vi.fn((_query: unknown, callback?: () => void) => callback?.())
  const deleteAll = vi.fn((callback?: () => void) => callback?.())
  ;(globalThis as { chrome?: unknown }).chrome = { history: { search, deleteUrl, deleteAll } }
  expect(historySupported()).toBe(true)
  const items = await loadHistory('示例', 200)
  expect(search).toHaveBeenCalledWith(expect.objectContaining({ text: '示例', maxResults: 200 }), expect.any(Function))
  expect(items).toHaveLength(1)
  await removeHistoryUrl('https://example.com/a')
  expect(deleteUrl).toHaveBeenCalledWith({ url: 'https://example.com/a' }, expect.any(Function))
  await clearHistory()
  expect(deleteAll).toHaveBeenCalled()
})

it('补丁后的图标打开逻辑把 chrome://history 交给宿主，且不调用 tabs.create', async () => {
  const vm = await import('node:vm')
  // 去掉模块导入后直接在隔离上下文执行真实产物，避免只做文本断言。
  const code = readFileSync(referencePath('public/xtab/chunks/urlTo-B-ZNaSf5.js'), 'utf8')
    .replace(/import(?:\{[^}]*\}from)?"[^"]*";?/g, '')
    .replace(/export\{[^}]*\};?/g, '')
  const open = vi.fn(),
    create = vi.fn(),
    external = vi.fn(),
    navigate = vi.fn()
  const ctx = vm.createContext({
    e: () => Promise.resolve({ googleAnalytics() {} }),
    t: () => ({ value: { open: { iconBlank: false } } }),
    o: {},
    i: vi.fn(),
    r: {},
    n: vi.fn(),
    l: () => 'chrome',
    a: () => false,
    s: vi.fn(() => ({})),
    u: vi.fn(),
    window: { __XTAB_OPEN: open, chrome: { tabs: { create } }, open: navigate },
  })
  vm.runInContext(code + ';this.__openIcon=m;', ctx)
  // 内置历史记录图标只发送面板意图，不再走被浏览器拒绝的 tabs.create。
  ctx.__openIcon({ ctrlKey: false, button: 0 }, { url: 'chrome://history/', type: 'website', name: '历史记录' }, null)
  expect(open).toHaveBeenCalledWith('history')
  expect(create).not.toHaveBeenCalled()
  expect(external).not.toHaveBeenCalled()
  // 普通网站图标仍按原逻辑在新窗口打开。
  ctx.__openIcon({ ctrlKey: false, button: 0 }, { url: 'https://example.com', type: 'website', name: '示例' }, null)
  expect(navigate).toHaveBeenCalledWith('https://example.com', '_self')
  expect(create).not.toHaveBeenCalled()
})

it('没有扩展权限时明确拒绝而不是静默返回空列表', async () => {
  await expect(loadHistory()).rejects.toThrow('当前环境无法读取浏览器历史')
  await expect(clearHistory()).rejects.toThrow('当前环境无法读取浏览器历史')
})
