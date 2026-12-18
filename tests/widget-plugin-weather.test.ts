import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
// @ts-expect-error 原生调度模块为 JS，测试直接执行真实宿主缓存。
import { createScriptScheduler } from '../native/script-scheduler.js'
import { describe, expect, it, vi } from 'vitest'
import { inlinePluginAssets } from '../native/plugin-package.js'

const pluginRoot = path.resolve('plugins/weather')
const source = fs.readFileSync(path.join(pluginRoot, 'main.js'), 'utf8')
const sample = {
  timezone: 'Asia/Shanghai',
  updatedAt: '2026-12-13T01:00:00Z',
  current: { temperature: 0, weatherCode: 0, isDay: true, humidity: 0 },
  forecast: [{ date: '2026-12-13', low: 0, high: 10, weatherCode: 3 }],
  hourly: [{ time: '2026-12-13T01:00:00Z', temperature: 0, weatherCode: 61, precipitationProbability: 0 }],
}

// 执行交付入口的真实代码，只暴露内部状态供断言；网络与宿主 SDK 使用可控替身。
async function harness(
  options: {
    inline?: boolean
    saved?: unknown
    readError?: boolean
    cache?: Map<string, unknown>
    realWeather?: boolean
    detailData?: unknown
    location?: unknown
  } = {},
) {
  const files = new Map<string, Uint8Array>()
  for (const name of fs.readdirSync(path.join(pluginRoot, 'assets')))
    files.set('assets/' + name, fs.readFileSync(path.join(pluginRoot, 'assets', name)))
  const code = options.inline ? inlinePluginAssets(files, source).code : source
  const calls: string[] = []
  const disposers: Array<() => void> = []
  const tasks: any[] = []
  let changed = (_event: { key: string }) => {}
  let fail = false
  let viewChange: (view: string) => void = () => {}
  let layoutChange: (layout: { size: string; theme: string }) => void = () => {}
  const vnode = (type: unknown, props: unknown, children: unknown) => ({ __v_isVNode: true, type, props, children })
  const mount = vi.fn()
  const unmount = vi.fn()
  const cache = options.cache || new Map<string, unknown>()
  const defaultPreferences = { location: { name: '成都', coords: '104.06667,30.66667' }, autoLocate: false, autoLocateChosen: true }
  const save = vi.fn(async (key: string, value: any) => {
    cache.set(key, structuredClone(value))
  })
  const scheduler = createScriptScheduler({
    read: async (key: string) => cache.get(key),
    write: async (key: string, value: unknown) => {
      cache.set(key, structuredClone(value))
    },
    setTimer: () => 1,
    clearTimer: () => {},
    onError: () => {},
  })
  const scope: any = {
    URLSearchParams,
    Intl,
    Map,
    setTimeout,
    clearTimeout,
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
    document: { addEventListener() {}, removeEventListener() {} },
    root: { dataset: {} },
    Vue: {
      ref: (value: unknown) => ({ value }),
      createVNode: vnode,
      h: vnode,
      onMounted() {},
      onUnmounted() {},
      watch() {},
      createApp: (component: any) => ({ mount: () => mount(component.setup()()), unmount }),
    },
    GM_info: { view: options.detailData ? 'detail' : 'card', detailData: options.detailData, size: '2x4', theme: 'light' },
    GM_onLayoutChange: (callback: typeof layoutChange) => {
      layoutChange = callback
      return () => {}
    },
    GM_setDetailFullscreen: vi.fn().mockResolvedValue(undefined),
    GM_onDispose: (callback: () => void) => disposers.push(callback),
    GM_onViewChange: (callback: (view: string) => void) => {
      viewChange = callback
      return () => {}
    },
    GM_openDetail: vi.fn().mockResolvedValue(undefined),
    GM_closeDetail: vi.fn().mockResolvedValue(undefined),
    // 真实 GM_openURL 同步返回 void，不能按 Promise 调用 catch。
    GM_openURL: vi.fn(),
    GM_addStyle: vi.fn(),
    GM_getLocation: vi.fn(
      async () => options.location ?? { status: 'ok', source: 'ip', city: { name: '北京', longitude: 116.4, latitude: 39.9 } },
    ),
    GM_readFile: vi.fn(async (filename: string, { mode }: { mode: string }) => {
      const bytes = fs.readFileSync(path.join(pluginRoot, filename))
      return mode === 'text' ? bytes.toString('utf8') : 'data:image/svg+xml;base64,' + bytes.toString('base64')
    }),
    GM_cloudStorage: {
      onChange: vi.fn((callback: typeof changed) => {
        changed = callback
        return () => {}
      }),
      getItem: options.readError
        ? vi.fn().mockRejectedValue(Error('模拟读取失败'))
        : vi.fn(async (key: string) => cache.get(key) ?? (key === 'preferences' ? (options.saved ?? defaultPreferences) : null)),
      setItem: save,
    },
    GM_fetch: vi.fn(async (url: string) => {
      calls.push(url)
      if (fail) throw Error('模拟断网')
      const data = url.includes('/cities?')
        ? { cities: [{ name: '上海', id: 1, longitude: 121.47, latitude: 31.23 }] }
        : url.endsWith('/location')
          ? { city: { name: '北京', longitude: 116.4, latitude: 39.9 } }
          : sample
      return { ok: true, json: async () => ({ code: 200, data }) }
    }),
    GM_poll: (settings: any) => {
      if (settings.key === 'weather:location:v1') return scheduler.register(settings.key, settings)
      if (options.realWeather) {
        const handle = scheduler.register(settings.key, settings)
        tasks.push({ settings, ...handle })
        return handle
      }
      let pending: Promise<void> | null = null
      let cache: unknown
      const task = {
        settings,
        stopped: false,
        stop() {
          this.stopped = true
        },
        async refresh({ force = false } = {}) {
          if (this.stopped) return
          if (cache && !force) return settings.onData(cache, { updatedAt: Date.now(), fromCache: true })
          if (!pending)
            pending = settings
              .load({})
              .then((data: unknown) => {
                cache = data
                if (!this.stopped) settings.onData(data, { updatedAt: Date.now() })
              })
              .catch((error: Error) => {
                settings.onError(error)
                throw error
              })
              .finally(() => (pending = null))
          return pending
        },
      }
      tasks.push(task)
      return task
    },
  }
  vm.createContext(scope)
  await vm.runInContext(
    code
      .replace('const view=ref(', 'globalThis.testAPI.WeatherCard=WeatherCard;globalThis.testAPI.Chart=Chart;\nconst view=ref(')
      .replace(
        'const assetNames=',
        'globalThis.testAPI={state,weatherShape,weatherCoordinates,cityShape,refreshWeather,getCityLookup,WeatherDetail};\nconst assetNames=',
      ),
    scope,
  )
  // 初始化故意使用非阻塞请求，等待宿主替身的微任务提交数据。
  await new Promise((resolve) => setTimeout(resolve, 0))
  return {
    api: scope.testAPI,
    scope,
    calls,
    tasks,
    save,
    mount,
    unmount,
    offline: () => (fail = true),
    switchView: (view: string) => viewChange(view),
    resize: (size: string) => layoutChange({ size, theme: 'light' }),
    dispose: () => disposers.forEach((dispose) => dispose()),
    change: (value: unknown) => {
      cache.set('preferences', structuredClone(value))
      changed({ key: 'preferences' })
    },
  }
}

describe('天气 ZIP 插件', () => {
  it('选城浮层在窄视口及可视区域偏移后仍保留边距和内部滚动高度', async () => {
    const test = await harness()
    const render = test.api.WeatherDetail.setup()
    const flatten = (node: any): any[] =>
      !node || typeof node !== 'object'
        ? []
        : [node, ...(Array.isArray(node.children) ? node.children.flatMap(flatten) : flatten(node.children))]
    const anchor = flatten(render()).find((node) => node.props?.class === 'wx-city-anchor')
    anchor.props.ref.value = { getBoundingClientRect: () => ({ right: 680, bottom: 480 }) }
    test.scope.window = { innerWidth: 320, innerHeight: 240 }
    const toggle = () =>
      flatten(render())
        .find((node) => node.props?.['aria-controls'] === 'wx-city-popover')
        .props.onClick()
    toggle()
    expect(flatten(render()).find((node) => node.props?.id === 'wx-city-popover').props.style).toEqual({
      left: '12px',
      top: '80px',
      maxWidth: '304px',
      maxHeight: '152px',
    })
    toggle()
    test.scope.window.visualViewport = { width: 180, height: 160, offsetLeft: 20, offsetTop: 30 }
    toggle()
    expect(flatten(render()).find((node) => node.props?.id === 'wx-city-popover').props.style).toEqual({
      left: '28px',
      top: '38px',
      maxWidth: '164px',
      maxHeight: '144px',
    })
    test.dispose()
  })
  it('详情缓存快照不能恢复旧城市配置或用户已删除的最近城市', async () => {
    const location = { name: '上海', coords: '121.47,31.23' }
    const old = { name: '成都', coords: '104.06667,30.66667' }
    const test = await harness({
      saved: { location, manualLocation: location, autoLocate: false, autoLocateChosen: true, recentCities: [] },
      detailData: {
        location: old,
        manualLocation: old,
        autoLocate: false,
        autoLocateChosen: true,
        now: { tmp: 99 },
        recentCities: [{ location: old }],
      },
    })
    expect(test.api.state.value.location.name).toBe('上海')
    expect(test.api.state.value.recentCities).toEqual([])
    expect(test.calls.every((url) => !url.includes('longitude=104.06667'))).toBe(true)
    test.dispose()
  })
  it('配置通知切换城市并保留最近城市列表，缺少天气摘要仍能打开选城', async () => {
    const test = await harness()
    const shanghai = test.api.cityShape({ name: '上海', longitude: 121.47, latitude: 31.23 })
    const beijing = test.api.cityShape({ name: '北京', longitude: 116.4, latitude: 39.9 })
    test.change({
      location: shanghai,
      manualLocation: shanghai,
      autoLocate: false,
      autoLocateChosen: true,
      recentCities: [{ location: beijing }, { location: shanghai }],
    })
    await new Promise((resolve) => setImmediate(resolve))
    expect(test.api.state.value.location.name).toBe('上海')
    expect(test.api.state.value.now.tmp).toBe(0)
    const render = test.api.WeatherDetail.setup()
    const flatten = (node: any): any[] =>
      !node || typeof node !== 'object'
        ? []
        : [node, ...(Array.isArray(node.children) ? node.children.flatMap(flatten) : flatten(node.children))]
    flatten(render())
      .find((node) => node.props?.['aria-label'] === '切换城市')
      .props.onClick()
    expect(() => render()).not.toThrow()
    expect(JSON.stringify(render())).toContain('北京')
    test.dispose()
  })
  it('保存城市配置剥离实况与预报，当前缓存天气仍可展示', async () => {
    const test = await harness()
    const city = (await test.api.getCityLookup({ location: '上海' })).data[0]
    city.now = { tmp: 99 }
    await test.api.refreshWeather(test.api.state, { manual: city })
    await new Promise((resolve) => setImmediate(resolve))
    const saved = test.save.mock.calls.at(-1)?.[1]
    expect(saved.location.coords).toBe('121.47,31.23')
    expect(saved.location).not.toHaveProperty('now')
    expect(saved).not.toHaveProperty('now')
    expect(saved).not.toHaveProperty('daily_forecast')
    expect(saved.recentCities.length).toBeGreaterThan(0)
    expect(saved.recentCities.every((row: any) => Object.keys(row).join(',') === 'location')).toBe(true)
    expect(test.api.state.value.now.tmp).toBe(0)
    expect(test.api.state.value.recentCities[0].now.tmp).toBe(0)
    expect(test.api.WeatherDetail.setup()()).toBeDefined()
    test.dispose()
  })

  it('同一缓存的卡片与详情实况温度保持相同精度，零度和缺测不被误改', async () => {
    const test = await harness()
    const nodes = (node: any): any[] =>
      !node || typeof node !== 'object'
        ? []
        : [node, ...(Array.isArray(node.children) ? node.children.flatMap(nodes) : nodes(node.children))]
    for (const temperature of [-0.6, 0, 12.3, null, '—']) {
      test.api.state.value = {
        ...test.api.state.value,
        now: { ...test.api.state.value.now, tmp: temperature },
        daily_forecast: [{ date: '2026-12-16', tmp_min: -0.8, tmp_max: 0.9 }],
      }
      const detail = nodes(test.api.WeatherDetail.setup()())
      const expected = temperature == null || temperature === '—' ? '—' : `${temperature}°`
      expect(detail.find((node) => node.props?.class === 'wx-hero-temp').children).toBe(expected)
      expect(JSON.stringify(detail.find((node) => node.props?.class === 'wx-hero-stats'))).toContain('-0.8°~0.9°')
      for (const size of ['1x1', '1x2', '2x1', '2x2', '2x4']) {
        test.resize(size)
        const card = nodes(test.api.WeatherCard.setup()())
        expect(card.find((node) => node.props?.class === 'wx-card-temp').children).toBe(expected)
      }
    }
    test.dispose()
  })
  it('根据实际网格尺寸实时切换五种卡片布局，点击打开原尺寸详情', async () => {
    const test = await harness()
    const render = test.api.WeatherCard.setup()
    for (const [size, template] of [
      ['1x1', '1x1'],
      ['1x2', '1x2'],
      ['2x1', '2x1'],
      ['2x2', '2x2'],
      ['2x4', '2x4'],
      ['3x3', '2x2'],
    ]) {
      test.resize(size)
      const card = render().children[0]
      expect(card.props.class).toContain('icon-' + template)
      if (size === '1x1') expect(JSON.stringify(card.children)).not.toContain('wx-card-condition')
      if (size === '2x2') expect(JSON.stringify(card.children)).toContain('AQI')
      if (size === '2x4') expect(JSON.stringify(card.children)).toContain('最低')
    }
    render().children[0].props.onClick()
    expect(test.scope.GM_openDetail).toHaveBeenCalledWith(
      expect.objectContaining({ width: 920, header: false, radius: 22 }),
      expect.any(Object),
    )
    test.dispose()
  })

  it('折线图保留零上界、负温和缺测，逐时点使用深色描边', async () => {
    const test = await harness()
    const chart = test.api.Chart.setup({
      option: {
        grid: { top: 0, bottom: 0 },
        xAxis: { data: ['a', 'b', 'c'] },
        yAxis: { min: -10, max: 0 },
        series: [{ data: [-10, null, 0], connectNulls: false, itemStyle: { color: '#fff', borderColor: '#123', borderWidth: 1 } }],
      },
    })()
    const svg = chart.children[0]
    const circles = svg.children.filter((node: any) => node.type === 'circle')
    expect(circles).toHaveLength(2)
    expect(circles[0].props.cy).toBe(150)
    expect(circles[1].props.cy).toBe(0)
    expect(circles[0].props.stroke).toBe('#123')
    expect(svg.children.filter((node: any) => node.type === 'polyline')).toHaveLength(2)
    test.dispose()
  })

  it('详情标题栏的全屏按钮可切换和退出，关闭按钮返回卡片', async () => {
    const test = await harness()
    const render = test.api.WeatherDetail.setup()
    const buttons = (node: any): any[] =>
      !node || typeof node !== 'object'
        ? []
        : [node, ...(Array.isArray(node.children) ? node.children.flatMap(buttons) : buttons(node.children))]
    let all = buttons(render())
    const actionLabels = all
      .filter((node) => ['切换城市', '刷新天气', '全屏', '关闭天气'].includes(node.props?.['aria-label']))
      .map((node) => node.props['aria-label'])
    expect(actionLabels).toEqual(['切换城市', '刷新天气', '全屏', '关闭天气'])
    await all.find((node) => node.props?.['aria-label'] === '全屏').props.onClick()
    expect(test.scope.GM_setDetailFullscreen).toHaveBeenLastCalledWith(true)
    all = buttons(render())
    await all.find((node) => node.props?.['aria-label'] === '退出全屏').props.onClick()
    expect(test.scope.GM_setDetailFullscreen).toHaveBeenLastCalledWith(false)
    await all.find((node) => node.props?.['aria-label'] === '关闭天气').props.onClick()
    expect(test.scope.GM_closeDetail).toHaveBeenCalledOnce()
    test.dispose()
  })
  it('初次偏好读取失败不取数或写入默认城市，重试成功后恢复已有城市和历史', async () => {
    const test = await harness({ readError: true })
    expect(test.api.state.value.locationError).toContain('读取天气偏好失败')
    expect(test.save).not.toHaveBeenCalled()
    expect(test.calls).toHaveLength(0)
    expect(test.tasks).toHaveLength(0)
    await expect(test.api.refreshWeather(test.api.state)).rejects.toThrow('模拟读取失败')
    expect(test.save).not.toHaveBeenCalled()
    const location = test.api.cityShape({ name: '上海', longitude: 121.47, latitude: 31.23 })
    const history = [{ location, now: { tmp: 18, cond_txt: '晴' }, daily_forecast: [] }]
    test.scope.GM_cloudStorage.getItem.mockResolvedValue({
      location,
      manualLocation: location,
      autoLocate: false,
      autoLocateChosen: true,
      recentCities: history,
    })
    await test.api.refreshWeather(test.api.state)
    expect(test.calls).toHaveLength(1)
    expect(test.calls[0]).toContain('longitude=121.47&latitude=31.23')
    expect(test.api.state.value.location.name).toBe('上海')
    expect(test.api.state.value.recentCities[0].location.name).toBe('上海')
    expect(test.save.mock.calls.every(([, value]) => value.location?.name === '上海')).toBe(true)
    test.dispose()
  })

  it('正常导入和资源内联后均可启动，真实包内资源读取路径不被改成 data URL', async () => {
    for (const inline of [false, true]) {
      const test = await harness({ inline })
      expect(test.mount).toHaveBeenCalledTimes(1)
      expect(test.scope.root.textContent).toBeUndefined()
      expect(test.calls).toHaveLength(1)
      expect(test.calls[0]).toContain('/weather?longitude=104.06667&latitude=30.66667')
      expect(test.scope.GM_readFile.mock.calls.every(([filename]: [string]) => filename.startsWith('assets/'))).toBe(true)
      const addedStyle = test.scope.GM_addStyle.mock.calls[0][0]
      expect(addedStyle).not.toContain('url(assets/')
      expect(addedStyle).toContain('#root{overflow:hidden;color:#fff}')
      expect(addedStyle).toContain('wx-hero-temp{font-size:60px}')
      expect(addedStyle).not.toContain('.wx-source')
      expect(source).toContain('@version 1.3.11')
      expect(source).toContain('height:600')
      expect(source).toContain("class:'wx-fullscreen'")
      expect(source).toContain("height:'64px'")
      expect(source).toContain("height:'96px'")
      expect(source).not.toContain('wx-source')
      test.dispose()
      expect(test.tasks.every((task) => task.stopped)).toBe(true)
      expect(test.unmount).toHaveBeenCalledTimes(1)
    }
  })

  it('天气模型保留 0 值、真实缺失和北京时间，不将无效数据变成晴天', async () => {
    const test = await harness()
    expect(test.api.state.value.now).toMatchObject({ tmp: 0, hum: 0, pres: '—', cond_txt: '晴' })
    expect(test.api.state.value.hourly[0]).toMatchObject({ fxTime: '09:00', temp: 0, pop: 0 })
    for (const value of ['180,91', '1815286', 'https://example.com', ',']) expect(test.api.weatherCoordinates(value)).toBeNull()
    expect(() => test.api.weatherShape({ current: { temperature: null } })).toThrow('天气暂不可用')
    test.dispose()
  })

  it('按真实 data.cities 查询、切换并持久化城市，旧城市响应不能覆盖新城市', async () => {
    const test = await harness()
    const city = (await test.api.getCityLookup({ location: '上海' })).data[0]
    await test.api.refreshWeather(test.api.state, { manual: city })
    expect(test.api.state.value.location).toMatchObject({ name: '上海', coords: '121.47,31.23' })
    expect(test.save.mock.calls.some(([, value]) => value.location?.name === '上海')).toBe(true)
    expect(test.tasks[0].stopped).toBe(true)
    test.tasks[0].settings.onData(test.api.weatherShape(sample), { updatedAt: Date.now() })
    expect(test.api.state.value.location.name).toBe('上海')
    const count = test.calls.length
    await test.api.refreshWeather(test.api.state)
    expect(test.calls).toHaveLength(count)
    test.dispose()
  })

  it('自动定位采用服务端坐标，更新失败保留上次实况且呈现错误', async () => {
    const test = await harness()
    await test.api.refreshWeather(test.api.state, { automatic: true })
    expect(test.api.state.value.location.name).toBe('北京')
    expect(test.api.state.value.autoLocate).toBe(true)
    // 自动定位关闭后强刷同一城市，检查天气轮询的错误回调。
    await test.api.refreshWeather(test.api.state, { manual: test.api.state.value.location })
    test.offline()
    await expect(test.api.refreshWeather(test.api.state, { force: true })).rejects.toThrow('模拟断网')
    expect(test.api.state.value.location.name).toBe('北京')
    expect(test.api.state.value.now.tmp).toBe(0)
    expect(test.api.state.value.locationError).toBe('模拟断网')
    test.dispose()
  })

  it('卡片与详情共享状态，详情保留小时/七日面板且不显示底部来源栏', async () => {
    const test = await harness()
    test.switchView('detail')
    expect(test.scope.root.dataset.view).toBe('detail')
    const detail = test.api.WeatherDetail.setup()()
    expect(detail.type).toBe('article')
    expect(detail.children.some((node: any) => node?.props?.class === 'wx-hourly wx-panel')).toBe(true)
    expect(detail.children.some((node: any) => node?.props?.class === 'wx-week wx-panel')).toBe(true)
    expect(detail.children.some((node: any) => node?.type === 'footer')).toBe(false)
    expect(JSON.stringify(detail.children)).not.toContain('Open-Meteo')
    expect(test.scope.GM_openURL).not.toHaveBeenCalled()
    test.dispose()
  })
})

// 定位缓存独立于用户偏好；只有过期才重新获取 IP 城市。
it('自动定位只读取宿主统一配置，不请求定位接口或维护第二份缓存', async () => {
  const saved = { location: { name: '北京', coords: '116.4,39.9' }, autoLocate: true, autoLocateChosen: true }
  const cache = new Map<string, unknown>()
  const first = await harness({ saved, cache })
  expect(first.calls.filter((url) => url.endsWith('/location'))).toHaveLength(0)
  expect(first.tasks[0].settings.interval).toBe(7200000)
  first.dispose()
  const second = await harness({ saved, cache })
  expect(second.calls.filter((url) => url.endsWith('/location'))).toHaveLength(0)
  second.dispose()
  cache.set('weather:location:v1', {
    data: { city: { name: '北京', longitude: 116.4, latitude: 39.9 } },
    updatedAt: Date.now() - 7200001,
    nextRunAt: Date.now() - 1,
    interval: 7200000,
    retryInterval: 600000,
  })
  const expired = await harness({ saved, cache })
  expect(expired.calls.filter((url) => url.endsWith('/location'))).toHaveLength(0)
  expired.dispose()
})

it('自动 IP 城市不写 GM_cloudStorage，宿主不可定位时不伪造城市', async () => {
  const saved = {
    location: { name: '成都', coords: '104.06,30.67' },
    manualLocation: { name: '成都', coords: '104.06,30.67' },
    autoLocate: true,
    autoLocateChosen: true,
    recentCities: [],
  }
  const test = await harness({ saved })
  expect(test.api.state.value.location.name).toBe('北京')
  expect(test.save.mock.calls.every(([, value]) => !JSON.stringify(value).includes('北京'))).toBe(true)
  expect(test.calls.some((url) => url.endsWith('/location'))).toBe(false)
  test.dispose()
  const unavailable = await harness({ saved, location: { status: 'unavailable', city: null } })
  expect(unavailable.api.state.value.locationError).toContain('自动定位暂不可用')
  expect(unavailable.save).not.toHaveBeenCalled()
  unavailable.dispose()
})

it('切回缓存城市仍保存选择，后续后台刷新不覆盖其他实例的新城市和期限', async () => {
  const cache = new Map<string, unknown>()
  const test = await harness({ cache, realWeather: true })
  const first = test.api.state.value.location
  const shanghai = test.api.cityShape({ name: '上海', longitude: 121.47, latitude: 31.23 })
  await test.api.refreshWeather(test.api.state, { manual: shanghai })
  await new Promise((resolve) => setImmediate(resolve))
  const requests = test.calls.length
  // 另一个实例单独更改缓存期限，选城不得覆盖该设置。
  cache.set('preferences', { ...(cache.get('preferences') as object), cacheTtlMs: 14400000 })
  await test.api.refreshWeather(test.api.state, { manual: first })
  await new Promise((resolve) => setImmediate(resolve))
  expect(test.calls).toHaveLength(requests)
  expect(cache.get('preferences')).toMatchObject({ location: { coords: first.coords }, cacheTtlMs: 14400000 })
  cache.set('preferences', { ...(cache.get('preferences') as object), location: shanghai, manualLocation: shanghai })
  await test.tasks.at(-1).refresh({ force: true })
  await new Promise((resolve) => setImmediate(resolve))
  expect(cache.get('preferences')).toMatchObject({ location: { name: '上海' }, cacheTtlMs: 14400000 })
  test.dispose()
})
