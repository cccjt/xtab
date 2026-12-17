import fs from 'node:fs'
import vm from 'node:vm'
import { expect, it, vi } from 'vitest'
import * as Vue from 'vue'

/** 运行真实组件，配置与业务缓存使用隔离的宿主入口。 */
async function start(name: string, saved = new Map<string, unknown>(), readError = false) {
  let changed = (_event: { key: string }) => {}
  const mounted: (() => unknown)[] = []
  const disposed: (() => void)[] = []
  let state: any
  const setItem = vi.fn(async (key: string, value: unknown) => {
    saved.set(key, structuredClone(value))
    changed({ key })
  })
  const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ list: [], class: [], page: 1, pagecount: 1, total: 0 }) }))
  const empty = () => {}
  const localData = new Map<string, unknown>([
    ['lastResult', '旧译文'],
    ['detailHandoff', { text: '旧输入' }],
  ])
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
      removeItem: async (key: string) => {
        localData.delete(key)
      },
    },
    GM_cloudStorage: {
      getItem: async (key: string) => {
        if (readError) throw Error('读取中断')
        return saved.get(key) ?? null
      },
      onChange: (callback: typeof changed) => {
        changed = callback
        return empty
      },
      setItem,
      removeItem: async (key: string) => {
        saved.delete(key)
      },
    },
    GM_fetch: fetch,
  })
  vm.runInContext(fs.readFileSync(`plugins/${name}/main.js`, 'utf8'), context)
  for (const callback of mounted) await callback()
  return {
    state,
    saved,
    setItem,
    fetch,
    localData,
    change: (key: string, value: unknown) => {
      saved.set(key, value)
      changed({ key })
    },
    dispose: () => disposed.forEach((callback) => callback()),
  }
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
  expect(plugin.localData.size).toBe(0)
  expect(plugin.saved.has('lastResult')).toBe(false)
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

it('翻译配置通知保留用户尚未提交的接口草稿', async () => {
  const plugin = await start(
    'translate',
    new Map([
      ['appid', 'saved-app'],
      ['secret', 'saved-secret'],
    ]),
  )
  plugin.state.appid.value = 'draft-app'
  plugin.state.secret.value = 'draft-secret'
  plugin.change('to', 'en')
  await new Promise((resolve) => setImmediate(resolve))
  expect(plugin.state.appid.value).toBe('draft-app')
  expect(plugin.state.secret.value).toBe('draft-secret')
  await plugin.state.saveApiSettings()
  await new Promise((resolve) => setImmediate(resolve))
  expect(plugin.saved.get('appid')).toBe('draft-app')
  expect(plugin.saved.get('secret')).toBe('draft-secret')
  plugin.dispose()
})

it('当前全部组件通过统一配置入口保存偏好', () => {
  for (const name of ['weather', 'news', 'calendar', 'notes', 'movie', 'translate', 'bilibili-grid']) {
    expect(fs.readFileSync(`plugins/${name}/main.js`, 'utf8')).toContain('GM_cloudStorage')
  }
})

it('翻译配置读取失败时不保存默认语言与接口设置', async () => {
  const plugin = await start('translate', new Map(), true)
  await plugin.state.saveLanguages()
  plugin.state.appid.value = 'new-app'
  plugin.state.secret.value = 'new-secret'
  await plugin.state.saveApiSettings()
  await plugin.state.clearApiSettings()
  expect(plugin.setItem).not.toHaveBeenCalled()
  expect(plugin.state.notice.value).toContain('读取偏好失败')
  plugin.dispose()
})

it('电影与翻译响应配置变化且不将接口数据写入配置', async () => {
  const movie = await start('movie')
  movie.change('movie:settings', {
    version: 1,
    sites: [{ id: 'custom', name: '测试源', base: 'https://example.com/api' }],
    siteId: 'custom',
    preferences: { theme: 'light' },
  })
  await new Promise((resolve) => setImmediate(resolve))
  expect(movie.state.siteId.value).toBe('custom')
  expect(movie.state.preferences.value.theme).toBe('light')
  expect(movie.setItem).not.toHaveBeenCalled()
  const translate = await start('translate')
  translate.change('to', 'en')
  await new Promise((resolve) => setImmediate(resolve))
  expect(translate.state.to.value).toBe('en')
  expect(translate.setItem).not.toHaveBeenCalled()
  movie.dispose()
  translate.dispose()
})
