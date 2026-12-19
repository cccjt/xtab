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
  const openURL = vi.fn()
  const openAggregate = vi.fn()
  const scope = vm.createContext({
    URL,
    URLSearchParams,
    Intl,
    console: { error: empty, warn: empty, log: empty },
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
    GM_openURL: openURL,
    GM_openAggregateSearch: openAggregate,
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
    openURL,
    openAggregate,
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
  // 旧配置没有 selected 时回落到当前引擎，不改变已有单选行为。
  expect(search.state.selected.value).toEqual(['custom'])
  expect(search.state.appearance.value.height).toBe(52)
  expect(search.state.historyItems.value).toEqual(['本地记录'])
  expect(search.setItem).not.toHaveBeenCalled()
  search.state.toggleHistory()
  expect(saved.get('engines')).toMatchObject({
    active: 'custom',
    selected: ['custom'],
    history: false,
    openInNewTab: false,
  })
  const reopened = await start('search', saved)
  expect(reopened.state.historyEnabled.value).toBe(false)
  expect(search.network).not.toHaveBeenCalled()
})
it('搜索多选最多 4 个且至少保留 1 个，多选提交调用聚合搜索，单选仍走原引擎', async () => {
  const saved = new Map<string, unknown>([
    [
      'engines',
      {
        engines: [
          { key: 'baidu', title: '百度', href: 'https://www.baidu.com/s?wd=' },
          { key: 'bing', title: '必应', href: 'https://www.bing.com/search?q=' },
          { key: 'google', title: '谷歌', href: 'https://www.google.com/search?q=' },
          { key: 'sogou', title: '搜狗', href: 'https://www.sogou.com/web?query=' },
          { key: 'so', title: '360', href: 'https://www.so.com/s?q=' },
          { key: 'custom', title: '自定义', href: 'https://example.com/?q=' },
        ],
        active: 'baidu',
        openInNewTab: true,
      },
    ],
    ['history', []],
  ])
  const search = await start('search', saved)
  expect(search.state.selected.value).toEqual(['baidu'])
  expect(search.state.isEngineCheckDisabled(search.state.engines.value[0])).toBe(true)
  expect(search.state.isEngineCheckDisabled(search.state.engines.value[1])).toBe(false)
  for (const key of ['bing', 'google', 'sogou']) search.state.toggleEngineCheck(key)
  expect(search.state.selected.value).toEqual(['baidu', 'bing', 'google', 'sogou'])
  expect(search.state.selectedEngines.value.map((item: any) => item.key)).toEqual(['baidu', 'bing', 'google', 'sogou'])
  expect((saved.get('engines') as { selected: string[] }).selected).toEqual(['baidu', 'bing', 'google', 'sogou'])
  // 第 5 个不可勾选，点击无效果。
  expect(search.state.isEngineCheckDisabled(search.state.engines.value[4])).toBe(true)
  const writes = search.setItem.mock.calls.length
  search.state.toggleEngineCheck('so')
  expect(search.state.selected.value).toHaveLength(4)
  expect(search.setItem.mock.calls.length).toBe(writes)
  // 取消当前引擎时，当前引擎切换到剩余已选第一项。
  search.state.toggleEngineCheck('baidu')
  expect(search.state.selected.value).toEqual(['bing', 'google', 'sogou'])
  expect(search.state.active.value).toBe('bing')
  // 多选提交只调用聚合搜索，不逐个打开单引擎结果页。
  search.state.query.value = '多引擎'
  search.state.submit()
  expect(search.openAggregate).toHaveBeenCalledWith({
    query: '多引擎',
    engines: [
      { key: 'bing', title: '必应', url: 'https://www.bing.com/search?q=%E5%A4%9A%E5%BC%95%E6%93%8E' },
      { key: 'google', title: '谷歌', url: 'https://www.google.com/search?q=%E5%A4%9A%E5%BC%95%E6%93%8E' },
      { key: 'sogou', title: '搜狗', url: 'https://www.sogou.com/web?query=%E5%A4%9A%E5%BC%95%E6%93%8E' },
    ],
    newTab: true,
  })
  expect(search.openURL).not.toHaveBeenCalled()
  // 关闭新标签页开关后，多选同样携带 newTab:false。
  search.state.toggleOpenInNewTab()
  search.state.query.value = '原窗口'
  search.state.submit()
  expect(search.openAggregate).toHaveBeenLastCalledWith(expect.objectContaining({ query: '原窗口', newTab: false }))
  // 点击引擎图标本体回到单选并关闭菜单，提交时继续打开该引擎结果页。
  search.state.openEngineMenu()
  search.state.selectEngine('google')
  expect(search.state.selected.value).toEqual(['google'])
  expect(search.state.engineOpen.value).toBe(false)
  search.state.query.value = '单引擎'
  search.state.submit()
  expect(search.openURL).toHaveBeenCalledWith('https://www.google.com/search?q=%E5%8D%95%E5%BC%95%E6%93%8E', { newTab: false })
  // 删除已选引擎后同步收敛多选集合。
  search.state.toggleEngineCheck('bing')
  search.state.removeEngine({ key: 'google' })
  expect(search.state.selected.value).toEqual(['bing'])
  expect(search.state.active.value).toBe('bing')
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
    columns: 1,
    blockRules: ['a.com', 'B.com', '# 说明'],
    customCss: '#content_left{color:red}',
  })
  search.state.setEnhanceColumns({ target: { value: '3' } })
  expect((saved.get('engines') as { enhance: Record<string, any> }).enhance.columns).toBe(3)
  search.state.setEnhanceColumns({ target: { value: '9' } })
  expect(search.state.enhance.value.columns).toBe(3)
  // 旧版 twoColumn 开关恢复后映射为双列。
  const legacy = await start('search', new Map([['engines', { enhance: { twoColumn: true, updatedAt: 5 } }]]))
  expect(legacy.state.enhance.value.columns).toBe(2)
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
