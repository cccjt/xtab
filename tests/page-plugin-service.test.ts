import { beforeEach, expect, it, vi } from 'vitest'
import { readStore, writeStore, watchStore } from '../src/storage'
import { handlePagePluginPort, pagePluginService } from '../src/page-plugins/service'

vi.mock('../src/storage', () => ({
  readStore: vi.fn(),
  writeStore: vi.fn(),
  watchStore: vi.fn(),
  withStoreLock: (run: () => unknown) => run(),
}))
vi.mock('../src/auth', () => ({
  api: vi.fn(),
  ApiError: class ApiError extends Error {
    status = 400
  },
}))

const state = new Map<string, unknown>()
const tabMessages: Array<{ tabId: number; message: any }> = []
const sessionStore = new Map<string, unknown>()
const storageListeners = new Set<(key: string) => void>()
const source =
  '// ==UserScript==\n// @name 页面脚本\n// @description 演示\n// @match https://a.test/*\n// ==/UserScript==\nroot.textContent="1";'
const extensionSender = {}
const contentSender = { tab: { id: 1, url: 'https://a.test/home' } }

it('已启用网页插件只读取 config 的定位，不暴露整个配置或原始 IP', async () => {
  await pagePluginService(
    { type: 'pagePlugin', action: 'install', params: { id: 'p1', name: '页面脚本', version: '1.0.0', source } },
    extensionSender,
  )
  state.set('initConfig', {
    auth: { token: 'secret' },
    location: { status: 'ok', source: 'ip', ip: '1.2.3.4', city: { name: '深圳', latitude: 22.5, longitude: 114 } },
  })
  const listeners: Array<(message: any) => void> = [],
    replies: any[] = []
  handlePagePluginPort({
    name: 'xtab-page-plugin:p1',
    sender: { tab: { id: 1 }, url: 'https://a.test/home' },
    onMessage: { addListener: (fn: (message: any) => void) => listeners.push(fn) },
    onDisconnect: { addListener() {} },
    postMessage: (message: any) => replies.push(message),
    disconnect() {},
  })
  listeners[0]!({ id: 1, type: 'location' })
  await vi.waitFor(() => expect(replies).toHaveLength(1))
  expect(replies[0]).toMatchObject({ ok: true, data: { status: 'ok', city: { name: '深圳' } } })
  expect(JSON.stringify(replies)).not.toContain('secret')
  expect(JSON.stringify(replies)).not.toContain('1.2.3.4')
})

beforeEach(() => {
  state.clear()
  tabMessages.length = 0
  sessionStore.clear()
  storageListeners.clear()
  vi.mocked(watchStore).mockImplementation((callback) => {
    storageListeners.add(callback)
    return () => {
      storageListeners.delete(callback)
    }
  })
  vi.mocked(readStore).mockImplementation(async (key) => structuredClone(state.get(key)) as never)
  vi.mocked(writeStore).mockImplementation(async (key, value) => {
    state.set(key, structuredClone(value))
  })
  ;(globalThis as any).chrome = {
    runtime: { getURL: (path: string) => 'chrome-extension://test/' + path },
    tabs: {
      sendMessage: async (tabId: number, message: any) => {
        tabMessages.push({ tabId, message })
      },
      query: async () => [{ id: 1 }],
      get: async (id: number) => ({ id, url: id === 1 ? 'https://a.test/home' : 'https://b.test/' }),
      create: async () => ({}),
    },
    storage: {
      session: {
        get: async (key: any) => (key === null ? Object.fromEntries(sessionStore) : { [key]: sessionStore.get(key) }),
        set: async (items: any) => {
          for (const [name, value] of Object.entries(items)) sessionStore.set(name, value)
        },
        remove: async (keys: string[]) => {
          for (const key of keys) sessionStore.delete(key)
        },
      },
    },
  }
})

it('网页插件收到配置与独立正文变化通知，断开后停止转发', async () => {
  await pagePluginService(
    { type: 'pagePlugin', action: 'install', params: { id: 'p1', name: '页面脚本', version: '1.0.0', source } },
    extensionSender,
  )
  ;(globalThis as any).chrome.storage.onChanged = {}
  const replies: unknown[] = []
  let disconnected!: () => void
  handlePagePluginPort({
    name: 'xtab-page-plugin:p1',
    sender: { tab: { id: 1 }, url: 'https://a.test/home' },
    onMessage: { addListener() {} },
    onDisconnect: {
      addListener: (callback: () => void) => {
        disconnected = callback
      },
    },
    postMessage: (message: unknown) => replies.push(message),
    disconnect() {},
  })
  for (const callback of storageListeners) callback('guest')
  expect(replies).toEqual([
    { type: 'storageChange', kind: 'config', event: { key: null, remote: true } },
    { type: 'storageChange', kind: 'notes', event: { key: null, remote: true } },
  ])
  for (const callback of storageListeners) callback('unrelated-key')
  expect(replies).toHaveLength(2)
  disconnected()
  for (const callback of storageListeners) callback('guest')
  expect(replies).toHaveLength(2)
  expect(storageListeners.size).toBe(0)
})

it('安装后状态只返回匹配页面的插件，站点停用按域名独立生效', async () => {
  await pagePluginService(
    { type: 'pagePlugin', action: 'install', params: { id: 'p1', name: '页面脚本', version: '1.0.0', source } },
    extensionSender,
  )
  const first = (await pagePluginService({ type: 'pagePlugin', action: 'state' }, contentSender)) as any
  expect(first.plugins).toHaveLength(1)
  expect(first.plugins[0]).toMatchObject({ id: 'p1', siteDisabled: false })
  await pagePluginService({ type: 'pagePlugin', action: 'siteToggle', params: { id: 'p1', disabled: true } }, contentSender)
  const second = (await pagePluginService({ type: 'pagePlugin', action: 'state' }, contentSender)) as any
  expect(second.plugins[0].siteDisabled).toBe(true)
  const other = (await pagePluginService({ type: 'pagePlugin', action: 'state' }, { tab: { id: 2, url: 'https://b.test/' } })) as any
  expect(other.plugins).toEqual([])
})

it('网页上下文不能安装或全局启停，只能处理本页状态', async () => {
  await expect(
    pagePluginService(
      { type: 'pagePlugin', action: 'install', params: { id: 'p1', name: '页面脚本', version: '1.0.0', source } },
      contentSender,
    ),
  ).rejects.toThrow('只能在扩展页面')
  await expect(
    pagePluginService({ type: 'pagePlugin', action: 'toggle', params: { id: 'p1', enabled: false } }, contentSender),
  ).rejects.toThrow('只能在扩展页面')
})

it('扩展图标面板按标签页读取生效插件、设置菜单与错误，并可直接停用与执行设置', async () => {
  await pagePluginService(
    { type: 'pagePlugin', action: 'install', params: { id: 'p1', name: '页面脚本', version: '1.0.0', source } },
    extensionSender,
  )
  const replies: any[] = []
  const listeners: Array<(message: any) => void> = []
  handlePagePluginPort({
    name: 'xtab-page-plugin:p1',
    sender: { tab: { id: 1 }, url: 'https://a.test/home' },
    onMessage: { addListener: (fn: (message: any) => void) => listeners.push(fn) },
    onDisconnect: { addListener() {} },
    postMessage: (message: any) => replies.push(message),
    disconnect() {},
  })
  listeners[0]!({
    id: 1,
    type: 'menu',
    payload: {
      command: 3,
      label: '主题',
      control: { type: 'select', value: 'light', options: [{ value: 'light', label: '浅色' }, { value: 'dark', label: '深色' }] },
    },
  })
  await vi.waitFor(() => expect(replies).toHaveLength(1))
  const popup = (await pagePluginService(
    { type: 'pagePlugin', action: 'popupState', params: { tabId: 1 } },
    extensionSender,
  )) as any
  expect(popup).toMatchObject({ host: 'a.test', plugins: [{ id: 'p1', siteDisabled: false }] })
  expect(popup.plugins[0].menus).toEqual([
    { command: 3, label: '主题', control: { type: 'select', value: 'light', options: [{ value: 'light', label: '浅色' }, { value: 'dark', label: '深色' }] } },
  ])
  expect(popup.settings).toBeUndefined()
  await pagePluginService(
    { type: 'pagePlugin', action: 'command', params: { tabId: 1, pluginId: 'p1', command: 3, value: 'dark' } },
    extensionSender,
  )
  expect(replies.at(-1)).toEqual({ type: 'command', command: 3, value: 'dark' })
  const disabled = (await pagePluginService(
    { type: 'pagePlugin', action: 'siteToggle', params: { id: 'p1', disabled: true, tabId: 1 } },
    extensionSender,
  )) as any
  expect(disabled.plugins[0].siteDisabled).toBe(true)
  await expect(
    pagePluginService({ type: 'pagePlugin', action: 'popupState', params: { tabId: 1 } }, contentSender),
  ).rejects.toThrow('只能在扩展页面')
  await expect(pagePluginService({ type: 'pagePlugin', action: 'popupState' }, extensionSender)).rejects.toThrow('无法读取当前标签页')
})

it('未匹配当前页面的用户脚本连接无法调用宿主能力', async () => {
  await pagePluginService(
    { type: 'pagePlugin', action: 'install', params: { id: 'p1', name: '页面脚本', version: '1.0.0', source } },
    extensionSender,
  )
  const replies: any[] = []
  const listeners: Array<(message: any) => void> = []
  handlePagePluginPort({
    name: 'xtab-page-plugin:p1',
    sender: { tab: { id: 1 }, url: 'https://b.test/' },
    onMessage: { addListener: (fn: (message: any) => void) => listeners.push(fn) },
    onDisconnect: { addListener() {} },
    postMessage: (message: any) => replies.push(message),
    disconnect() {},
  })
  listeners[0]!({ id: 1, type: 'storage', payload: { kind: 'local', action: 'keys' } })
  await vi.waitFor(() => expect(replies).toHaveLength(1))
  expect(replies[0]).toMatchObject({ id: 1, ok: false })
})

it('匹配页面的连接可以读写存储并登记菜单', async () => {
  await pagePluginService(
    { type: 'pagePlugin', action: 'install', params: { id: 'p1', name: '页面脚本', version: '1.0.0', source } },
    extensionSender,
  )
  const replies: any[] = []
  const listeners: Array<(message: any) => void> = []
  handlePagePluginPort({
    name: 'xtab-page-plugin:p1',
    sender: { tab: { id: 1 }, url: 'https://a.test/home' },
    onMessage: { addListener: (fn: (message: any) => void) => listeners.push(fn) },
    onDisconnect: { addListener() {} },
    postMessage: (message: any) => replies.push(message),
    disconnect() {},
  })
  listeners[0]!({ id: 1, type: 'storage', payload: { kind: 'local', action: 'set', key: 'city', value: '杭州' } })
  await vi.waitFor(() => expect(replies).toHaveLength(1))
  expect(replies[0]).toMatchObject({ id: 1, ok: true })
  listeners[0]!({ id: 2, type: 'storage', payload: { kind: 'local', action: 'get', key: 'city' } })
  await vi.waitFor(() => expect(replies).toHaveLength(2))
  expect(replies[1]).toMatchObject({ id: 2, ok: true, data: '杭州' })
  listeners[0]!({ id: 3, type: 'menu', payload: { command: 7, label: '打开设置' } })
  await vi.waitFor(() => expect(replies).toHaveLength(3))
  expect(sessionStore.get('pp:menu:1:p1')).toEqual([{ command: 7, label: '打开设置' }])
  expect(tabMessages.some(({ message }) => message.type === 'pagePlugin:menus')).toBe(false)
  // 同一组件会一次登记多个设置，并在切换选项后批量移除、重新登记。
  listeners[0]!({ id: 4, type: 'menu', payload: { command: 8, label: '弹窗播放' } })
  listeners[0]!({ id: 5, type: 'menu', payload: { command: 9, label: '新页面打开' } })
  await vi.waitFor(() => expect(replies).toHaveLength(5))
  const registered = (await pagePluginService({ type: 'pagePlugin', action: 'state' }, contentSender)) as any
  expect(registered.plugins[0].menus.map((item: any) => item.command)).toEqual([7, 8, 9])
  listeners[0]!({ id: 6, type: 'menuRemove', payload: { command: 8 } })
  listeners[0]!({ id: 7, type: 'menuRemove', payload: { command: 9 } })
  listeners[0]!({ id: 8, type: 'menu', payload: { command: 10, label: '✓ 新页面打开' } })
  await vi.waitFor(() => expect(replies).toHaveLength(8))
  const replaced = (await pagePluginService({ type: 'pagePlugin', action: 'state' }, contentSender)) as any
  expect(replaced.plugins[0].menus.map((item: any) => item.command)).toEqual([7, 10])
  // 控件值必须属于已注册选项或数字范围，不能借内容脚本发送非法设置。
  listeners[0]!({
    id: 9,
    type: 'menu',
    payload: {
      command: 11,
      label: '布局',
      control: {
        type: 'select',
        value: 'original',
        options: [
          { value: 'original', label: '原版' },
          { value: 'douyin', label: '仿抖音' },
        ],
      },
    },
  })
  listeners[0]!({
    id: 10,
    type: 'menu',
    payload: { command: 12, label: '宽度', control: { type: 'number', value: 360, min: 200, max: 800, unit: 'px' } },
  })
  await vi.waitFor(() => expect(replies).toHaveLength(10))
  await pagePluginService(
    { type: 'pagePlugin', action: 'command', params: { pluginId: 'p1', command: 11, value: 'douyin' } },
    contentSender,
  )
  expect(replies.at(-1)).toEqual({ type: 'command', command: 11, value: 'douyin' })
  await pagePluginService({ type: 'pagePlugin', action: 'command', params: { pluginId: 'p1', command: 12, value: 420 } }, contentSender)
  expect(replies.at(-1)).toEqual({ type: 'command', command: 12, value: 420 })
  await expect(
    pagePluginService({ type: 'pagePlugin', action: 'command', params: { pluginId: 'p1', command: 11, value: 'bad' } }, contentSender),
  ).rejects.toThrow('下拉设置值无效')
  await expect(
    pagePluginService({ type: 'pagePlugin', action: 'command', params: { pluginId: 'p1', command: 12, value: 0 } }, contentSender),
  ).rejects.toThrow('数字设置值无效')
})

it('权限开启后扩展页可重新注册，普通网页不能触发全局注册', async () => {
  const register = vi.fn(async () => undefined)
  ;(globalThis as any).chrome.userScripts = { getScripts: async () => [], unregister: async () => undefined, register }
  state.set('pagePlugins', [
    { id: 'p1', name: '页面脚本', version: '1.0.0', source, enabled: true, siteDisabled: [], installedAt: 1, updatedAt: 1 },
  ])
  await expect(pagePluginService({ type: 'pagePlugin', action: 'retryRegistration' }, contentSender)).rejects.toThrow('只能在扩展页面')
  expect(register).not.toHaveBeenCalled()
  const result = await pagePluginService({ type: 'pagePlugin', action: 'retryRegistration' }, extensionSender)
  expect(result).toMatchObject({ capability: { available: true }, registered: 1 })
  expect(register).toHaveBeenCalledOnce()
})
