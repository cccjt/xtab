import fs from 'node:fs'
import vm from 'node:vm'
import { expect, it, vi } from 'vitest'
import * as Vue from 'vue'

/** 运行真实组件，只提供本地存储；任何云存储或账号调用都会失败。 */
async function start(name: string, saved = new Map<string, unknown>()) {
  const mounted: (() => unknown)[] = []
  const disposed: (() => void)[] = []
  let state: any
  const setItem = vi.fn(async (key: string, value: unknown) => {
    saved.set(key, structuredClone(value))
  })
  const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ list: [], class: [], page: 1, pagecount: 1, total: 0 }) }))
  const empty = () => {}
  const context = vm.createContext({
    URL,
    URLSearchParams,
    AbortController,
    setTimeout,
    clearTimeout,
    window: { innerWidth: 1200, innerHeight: 800, addEventListener: empty, removeEventListener: empty },
    document: { addEventListener: empty, removeEventListener: empty, documentElement: { clientWidth: 1200, clientHeight: 800 } },
    root: { addEventListener: empty, removeEventListener: empty },
    Vue: {
      ...Vue,
      onMounted: (callback: () => unknown) => mounted.push(callback),
      onBeforeUnmount: (callback: () => void) => disposed.push(callback),
      createApp: (options: any) => {
        state = options.setup()
        return { mount: empty, unmount: empty }
      },
    },
    GM_info: { view: name === 'movie' ? 'detail' : 'card', size: '2x2', viewport: { width: 1200, height: 800 } },
    GM_addStyle: empty,
    GM_onDispose: (callback: () => void) => disposed.push(callback),
    GM_onViewChange: () => empty,
    GM_onLayoutChange: () => empty,
    GM_onBeforeDetailClose: () => empty,
    GM_onDetailClose: () => empty,
    GM_setDetailOptions: async () => {},
    GM_setDetailData: async () => {},
    GM_storage: {
      getItem: async (key: string) => saved.get(key) ?? null,
      setItem,
      removeItem: async (key: string) => {
        saved.delete(key)
      },
    },
    GM_fetch: fetch,
  })
  vm.runInContext(fs.readFileSync(`plugins/${name}/main.js`, 'utf8'), context)
  for (const callback of mounted) await callback()
  return { state, saved, setItem, fetch, dispose: () => disposed.forEach((callback) => callback()) }
}

it('电影只读本地设置，修改主题立即落盘且失败保留修改', async () => {
  const plugin = await start('movie')
  expect(plugin.state.settingsReady.value).toBe(true)
  plugin.state.updatePreference('theme', 'light')
  await new Promise((resolve) => setImmediate(resolve))
  expect((plugin.saved.get('movie:settings') as any).preferences.theme).toBe('light')
  plugin.setItem.mockRejectedValueOnce(Error('disk unavailable'))
  plugin.state.updatePreference('theme', 'dark')
  await new Promise((resolve) => setImmediate(resolve))
  expect(plugin.state.preferences.value.theme).toBe('dark')
  expect(plugin.state.settingsDirty.value).toBe(true)
  expect(plugin.state.storageInfo.value).toContain('保存失败')
  plugin.dispose()
})

it('翻译初始化不联网，语言及接口设置只写本地并可恢复', async () => {
  const plugin = await start('translate')
  expect(plugin.fetch).not.toHaveBeenCalled()
  plugin.state.from.value = 'en'
  plugin.state.to.value = 'zh'
  await plugin.state.saveLanguages()
  plugin.state.appid.value = 'test-app'
  plugin.state.secret.value = 'test-secret'
  await plugin.state.saveApiSettings()
  const restored = await start('translate', plugin.saved)
  expect(restored.state.from.value).toBe('en')
  expect(restored.state.configured.value).toBe(true)
  await restored.state.clearApiSettings()
  expect(plugin.saved.has('secret')).toBe(false)
  plugin.dispose()
  restored.dispose()
})

it('当前全部云端组件不引用实时云存储', () => {
  for (const name of ['weather', 'news', 'calendar', 'notes', 'movie', 'translate', 'bilibili-grid']) {
    expect(fs.readFileSync(`plugins/${name}/main.js`, 'utf8')).not.toContain('GM_cloudStorage')
  }
})
