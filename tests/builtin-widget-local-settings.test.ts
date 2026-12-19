import fs from 'node:fs'
import vm from 'node:vm'
import { expect, it, vi } from 'vitest'
import * as Vue from 'vue'

/** 执行内置组件，隔离配置与搜索历史，验证初始化与交互无需配置网络调用。 */
async function start(name: 'clock' | 'search', saved: Map<string, unknown>, readError = false) {
  const empty = () => {}
  let changed = (_event: { key: string }) => {}
  const historyStore = new Map<string, unknown>([['history', saved.get('history')]])
  let state: any
  const getItem = vi.fn(async (key: string) => {
    if (readError) throw Error('local read failed')
    return saved.get(key) ?? null
  })
  const setItem = vi.fn(async (key: string, value: unknown) => {
    saved.set(key, structuredClone(value))
  })
  const network = vi.fn(() => {
    throw Error('unexpected network request')
  })
  const scope = vm.createContext({
    URL,
    URLSearchParams,
    Intl,
    setInterval: () => 1,
    clearInterval: empty,
    setTimeout: () => 1,
    clearTimeout: empty,
    window: { addEventListener: empty, removeEventListener: empty },
    document: { addEventListener: empty, removeEventListener: empty },
    root: {},
    Vue: {
      ...Vue,
      onBeforeUnmount: empty,
      createApp: (options: any) => {
        state = options.setup()
        return { config: {}, mount: empty, unmount: empty }
      },
    },
    GM_info: { view: 'card', data: {} },
    GM_cloudStorage: {
      getItem,
      setItem,
      onChange: (callback: typeof changed) => {
        changed = callback
        return empty
      },
    },
    GM_storage: {
      getItem: async (key: string) => historyStore.get(key),
      setItem: async (key: string, value: unknown) => {
        historyStore.set(key, value)
      },
    },
    GM_fetch: network,
    fetch: network,
    GM_getCard: () => ({ style: { setProperty: empty }, menu: { add: empty } }),
    GM_addStyle: empty,
    GM_onDispose: empty,
    GM_onViewChange: () => empty,
    GM_onLayoutChange: () => empty,
    GM_setSurfaces: empty,
  })
  vm.runInContext(fs.readFileSync(`src/desktop/open-widgets/${name}.js`, 'utf8'), scope)
  await new Promise((resolve) => setImmediate(resolve))
  return {
    state,
    getItem,
    setItem,
    network,
    historyStore,
    change: (key: string, value: unknown) => {
      saved.set(key, value)
      changed({ key })
    },
  }
}

it('时间只读取本地设置，初始化不回写，修改后重开可以恢复', async () => {
  const saved = new Map<string, unknown>([['settings', { hour24: false, color: '#123456' }]])
  const clock = await start('clock', saved)
  expect(clock.state.settings.value).toMatchObject({ hour24: false, color: '#123456' })
  expect(clock.setItem).not.toHaveBeenCalled()
  clock.state.toggleFlag('hour24')
  expect(saved.get('settings')).toMatchObject({ hour24: true, color: '#123456' })
  const reopened = await start('clock', saved)
  expect(reopened.state.settings.value.hour24).toBe(true)
  expect(clock.network).not.toHaveBeenCalled()
})

it('搜索从本地恢复引擎、外观和历史，修改设置后本地保存', async () => {
  const saved = new Map<string, unknown>([
    [
      'engines',
      {
        engines: [{ key: 'custom', title: '自定义', href: 'https://example.com/?q=' }],
        active: 'custom',
        height: 52,
        history: true,
        openInNewTab: false,
      },
    ],
    ['history', ['本地记录']],
  ])
  const search = await start('search', saved)
  expect(search.state.engines.value[0].key).toBe('custom')
  expect(search.state.appearance.value.height).toBe(52)
  expect(search.state.historyItems.value).toEqual(['本地记录'])
  expect(search.setItem).not.toHaveBeenCalled()
  search.state.toggleHistory()
  expect(saved.get('engines')).toMatchObject({ active: 'custom', history: false, openInNewTab: false })
  const reopened = await start('search', saved)
  expect(reopened.state.historyEnabled.value).toBe(false)
  expect(search.network).not.toHaveBeenCalled()
})

it('搜索加载并保存结果增强设置与顶部设置标签', async () => {
  const saved = new Map<string, unknown>([
    [
      'engines',
      {
        engines: [{ key: 'baidu', title: '百度', href: 'https://www.baidu.com/s?wd=' }],
        active: 'baidu',
        enhance: {
          updatedAt: 123,
          redirect: true,
          blockRules: ['zhihu.com', '# 注释'],
          customCss: '#content_left{max-width:960px}',
        },
      },
    ],
    ['history', []],
  ])
  const search = await start('search', saved)
  expect(search.state.settingsTab.value).toBe('engines')
  expect(search.state.settingsTabs.map((tab: { key: string }) => tab.key)).toEqual(['engines', 'appearance', 'enhance', 'history'])
  expect(search.state.enhance.value).toMatchObject({
    updatedAt: 123,
    redirect: true,
    favicon: false,
    blockHide: true,
    blockRules: ['zhihu.com', '# 注释'],
    customCss: '#content_left{max-width:960px}',
  })
  expect(search.state.blockRulesText.value).toBe('zhihu.com\n# 注释')
  expect(search.state.customCssText.value).toBe('#content_left{max-width:960px}')
  search.state.selectTab('enhance')
  expect(search.state.settingsTab.value).toBe('enhance')
  search.state.selectTab('unknown')
  expect(search.state.settingsTab.value).toBe('enhance')
  search.state.toggleEnhance('favicon')
  const first = saved.get('engines') as { enhance: Record<string, any> }
  expect(first.enhance).toMatchObject({ redirect: true, favicon: true, blockHide: true })
  expect(first.enhance.updatedAt).not.toBe(123)
  expect(typeof first.enhance.updatedAt).toBe('number')
  search.state.onBlockRulesInput({ target: { value: 'a.com\nB.com\na.com\n# 说明\n' } })
  expect(search.state.enhance.value.blockRules).toEqual(['a.com', 'B.com', '# 说明'])
  search.state.onCustomCssInput({ target: { value: '#content_left{color:red}' } })
  expect(search.state.enhance.value.customCss).toBe('#content_left{color:red}')
  search.state.toggleEnhance('counter')
  const second = saved.get('engines') as { enhance: Record<string, any> }
  expect(second.enhance).toMatchObject({
    counter: true,
    blockRules: ['a.com', 'B.com', '# 说明'],
    customCss: '#content_left{color:red}',
  })
  expect(search.network).not.toHaveBeenCalled()
})

it.each(['clock', 'search'] as const)('%s 本地读取失败时不写默认值覆盖旧设置', async (name) => {
  const saved = new Map<string, unknown>([
    ['settings', { color: '#123456' }],
    ['engines', { active: 'custom' }],
  ])
  const widget = await start(name, saved, true)
  if (name === 'clock') widget.state.toggleFlag('hour24')
  else widget.state.toggleHistory()
  expect(widget.setItem).not.toHaveBeenCalled()
  expect(saved.get('settings')).toEqual({ color: '#123456' })
  expect(saved.get('engines')).toEqual({ active: 'custom' })
})

it('配置通知更新时钟与搜索，搜索关键词不进入配置', async () => {
  const clock = await start('clock', new Map())
  clock.change('settings', { hour24: false, color: '#abcdef' })
  await new Promise((resolve) => setImmediate(resolve))
  expect(clock.state.settings.value.color).toBe('#abcdef')
  const search = await start('search', new Map([['history', ['本地记录']]]))
  search.change('engines', {
    engines: [{ key: 'bing', title: '必应', href: 'https://www.bing.com/search?q=' }],
    active: 'bing',
    history: true,
  })
  await new Promise((resolve) => setImmediate(resolve))
  expect(search.state.engines.value[0].key).toBe('bing')
  expect(search.state.historyItems.value).toEqual(['本地记录'])
  search.state.removeHistory(0)
  expect(search.historyStore.get('history')).toEqual([])
  expect(search.setItem).not.toHaveBeenCalled()
})
