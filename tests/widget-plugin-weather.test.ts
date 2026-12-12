import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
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
async function harness(options: { inline?: boolean; saved?: unknown; readError?: boolean } = {}) {
  const files = new Map<string, Uint8Array>()
  for (const name of fs.readdirSync(path.join(pluginRoot, 'assets')))
    files.set('assets/' + name, fs.readFileSync(path.join(pluginRoot, 'assets', name)))
  const code = options.inline ? inlinePluginAssets(files, source).code : source
  const calls: string[] = []
  const disposers: Array<() => void> = []
  const tasks: any[] = []
  let fail = false
  let viewChange: (view: string) => void = () => {}
  const vnode = (type: unknown, props: unknown, children: unknown) => ({ __v_isVNode: true, type, props, children })
  const mount = vi.fn()
  const unmount = vi.fn()
  const save = vi.fn().mockResolvedValue(undefined)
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
    GM_info: { view: 'card' },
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
    GM_readFile: vi.fn(async (filename: string, { mode }: { mode: string }) => {
      const bytes = fs.readFileSync(path.join(pluginRoot, filename))
      return mode === 'text' ? bytes.toString('utf8') : 'data:image/svg+xml;base64,' + bytes.toString('base64')
    }),
    GM_storage: {
      getItem: options.readError
        ? vi.fn().mockRejectedValue(Error('模拟读取失败'))
        : vi.fn().mockResolvedValue(options.saved ?? null),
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
    code.replace(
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
    dispose: () => disposers.forEach((dispose) => dispose()),
  }
}

describe('天气 ZIP 插件', () => {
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
    test.scope.GM_storage.getItem.mockResolvedValue({ location, manualLocation: location, recentCities: history })
    await test.api.refreshWeather(test.api.state)
    expect(test.calls).toHaveLength(1)
    expect(test.calls[0]).toContain('longitude=121.47&latitude=31.23')
    expect(test.api.state.value.location.name).toBe('上海')
    expect(test.api.state.value.recentCities[0].location.name).toBe('上海')
    expect(test.save.mock.calls.every(([, value]) => value.location.name === '上海')).toBe(true)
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
      expect(test.scope.GM_addStyle.mock.calls[0][0]).not.toContain('url(assets/')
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
    expect(test.save.mock.calls.some(([, value]) => value.location.name === '上海')).toBe(true)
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

  it('卡片与详情共享状态，详情保留小时/七日面板和同步打开来源链接', async () => {
    const test = await harness()
    test.switchView('detail')
    expect(test.scope.root.dataset.view).toBe('detail')
    const detail = test.api.WeatherDetail.setup()()
    expect(detail.type).toBe('article')
    expect(detail.children.some((node: any) => node?.props?.class === 'wx-hourly wx-panel')).toBe(true)
    expect(detail.children.some((node: any) => node?.props?.class === 'wx-week wx-panel')).toBe(true)
    const footer = detail.children.find((node: any) => node?.type === 'footer')
    expect(() => footer.children[0].props.onClick({ preventDefault() {} })).not.toThrow()
    expect(test.scope.GM_openURL).toHaveBeenCalledWith('https://open-meteo.com/')
    test.dispose()
  })
})
