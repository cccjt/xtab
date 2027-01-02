import { beforeEach, expect, it, vi } from 'vitest'
import { readStore, writeStore } from '../src/storage'
import { activePagePluginCount, applyTabBadge, refreshPagePluginBadges, startPagePluginBadgeSync } from '../src/page-plugins/badge'

vi.mock('../src/storage', () => ({
  readStore: vi.fn(),
  writeStore: vi.fn(),
  withStoreLock: (run: () => unknown) => run(),
}))

const state = new Map<string, unknown>()
const source =
  '// ==UserScript==\n// @name 页面脚本\n// @description 演示\n// @match https://a.test/*\n// ==/UserScript==\nroot.textContent="1";'

beforeEach(() => {
  state.clear()
  vi.mocked(readStore).mockImplementation(async (key) => structuredClone(state.get(key)) as never)
  vi.mocked(writeStore).mockImplementation(async (key, value) => {
    state.set(key, structuredClone(value))
  })
  state.set('pagePlugins', [
    { id: 'p1', name: '启用', version: '1', source, enabled: true, siteDisabled: [], installedAt: 1, updatedAt: 1 },
    { id: 'p2', name: '停用', version: '1', source, enabled: false, siteDisabled: [], installedAt: 1, updatedAt: 1 },
    { id: 'p3', name: '本站停用', version: '1', source, enabled: true, siteDisabled: ['a.test'], installedAt: 1, updatedAt: 1 },
  ])
})

const capable = { userScripts: { getScripts: async () => [], register: async () => undefined, unregister: async () => undefined } }

it('图标提醒只统计真实注入的网页插件，权限不可用或非网页地址为空', async () => {
  expect(await activePagePluginCount('https://a.test/home', capable)).toBe(1)
  expect(await activePagePluginCount('https://b.test/', capable)).toBe(0)
  expect(await activePagePluginCount('chrome://newtab/', capable)).toBe(0)
  expect(await activePagePluginCount('https://a.test/home', {})).toBe(0)
  state.set('pagePlugins', [
    { id: 'p1', name: '启用', version: '1', source, enabled: true, siteDisabled: [], installedAt: 1, updatedAt: 1 },
  ])
  expect(await activePagePluginCount('https://a.test/home', capable)).toBe(1)
})

it('按标签页写入红色数量徽标，无注入时清空', async () => {
  const texts: Array<{ tabId?: number; text: string }> = []
  const colors: Array<{ tabId?: number; color: string }> = []
  const target = {
    ...capable,
    action: {
      setBadgeText: async (details: { tabId?: number; text: string }) => {
        texts.push(details)
      },
      setBadgeBackgroundColor: async (details: { tabId?: number; color: string }) => {
        colors.push(details)
      },
    },
  }
  expect(await applyTabBadge(7, 'https://a.test/home', target)).toBe(1)
  expect(texts.at(-1)).toEqual({ tabId: 7, text: '1' })
  expect(colors.at(-1)).toEqual({ tabId: 7, color: '#d93025' })
  expect(await applyTabBadge(7, 'https://b.test/', target)).toBe(0)
  expect(texts.at(-1)).toEqual({ tabId: 7, text: '' })
})

it('标签页与插件变化时刷新所有标签页徽标', async () => {
  const texts: Array<{ tabId?: number; text: string }> = []
  const target = {
    ...capable,
    action: {
      setBadgeText: async (details: { tabId?: number; text: string }) => {
        texts.push(details)
      },
    },
    tabs: { query: async () => [{ id: 1, url: 'https://a.test/home' }, { id: 2, url: 'https://b.test/' }] },
  }
  await refreshPagePluginBadges(target)
  expect(texts).toEqual([
    { tabId: 1, text: '1' },
    { tabId: 2, text: '' },
  ])
  texts.length = 0
  const listeners: Array<(changes: Record<string, unknown>, area: string) => void> = []
  const synced = {
    ...target,
    action: { setBadgeText: target.action.setBadgeText },
    tabs: {
      query: target.tabs.query,
      onUpdated: {
        addListener: (callback: (tabId: number, change: { url?: string }, tab?: { url?: string }) => void) => {
          listeners.push((changes) => callback(1, changes as { url?: string }))
        },
      },
      onActivated: { addListener() {} },
    },
    storage: {
      onChanged: {
        addListener(callback: (changes: Record<string, unknown>, area: string) => void) {
          listeners.push(callback)
        },
      },
    },
  }
  startPagePluginBadgeSync(synced as never)
  await vi.waitFor(() => expect(texts.length).toBe(2))
  texts.length = 0
  listeners[0]!({ url: 'https://a.test/home' }, 'local')
  await vi.waitFor(() => expect(texts).toContainEqual({ tabId: 1, text: '1' }))
})
