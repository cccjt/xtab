import { expect, it, vi } from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'

// 与现有交付模块测试保持一致：执行真实 JS，注入宿主通道而不访问网络。
const scope = vm.createContext({ URLSearchParams, Intl })
for (const name of ['xtab-weather-condition', 'xtab-weather-model', 'xtab-weather-api'])
  vm.runInContext(
    fs
      .readFileSync('native/' + name + '.js', 'utf8')
      .replace(/^import .*;\r?\n/gm, '')
      .replaceAll('export ', ''),
    scope,
  )
const {
  cityShape,
  weatherShape,
  weatherCoordinates,
  getWeatherApi,
  getWeather24HApi,
  getCityLookup,
  compactTemperature,
  temperatureRange,
  recentWeatherCities,
} = scope

it('原生天气从统一定位服务取城市，不请求天气定位接口', async () => {
  const service = vi.fn(async () => ({ status: 'ok', source: 'ip', city: { name: '深圳', latitude: 22.5, longitude: 114 } }))
  scope.window = { __XTAB_SERVICE: service }
  expect(await scope.getIpCity()).toMatchObject({ name: '深圳', coords: '114,22.5' })
  expect(service).toHaveBeenCalledWith('location')
})

it('城市保留经纬度且拒绝无效坐标，不把城市编号当经纬度', () => {
  const city = cityShape({ id: 1, name: '成都', admin1: '四川', latitude: 30.67, longitude: 104.07 })
  expect(city).toMatchObject({ id: '1', name: '成都', adm1: '四川', coords: '104.07,30.67' })
  expect(weatherCoordinates(city.coords)).toEqual({ latitude: 30.67, longitude: 104.07 })
  for (const value of ['1815286', '180,91', 'NaN,0', ',', 'https://example.com']) expect(weatherCoordinates(value)).toBeNull()
})
it('自有天气数据适配原版卡片、七日及逐小时详情，保留零值和缺失状态', () => {
  const result = weatherShape({
    timezone: 'Asia/Shanghai',
    updatedAt: '2026-12-05T00:00:00Z',
    current: { temperature: 0, weatherCode: 0, isDay: true, humidity: 0 },
    forecast: [{ date: '2026-12-05', weatherCode: 3, low: 0, high: 10, sunrise: '2026-12-05T00:00:00Z' }],
    hourly: [{ time: '2026-12-05T01:00:00Z', temperature: 0, weatherCode: 61, precipitationProbability: 0 }],
  })
  expect(result.now).toMatchObject({ tmp: 0, hum: 0, cond_txt: '晴' })
  expect(result.daily_forecast[0]).toMatchObject({ tmp_min: 0, tmp_max: 10 })
  expect(result.hourly[0]).toMatchObject({ fxTime: '09:00', temp: 0, pop: 0, text: '小雨' })
  expect(result.air_now_city).toEqual({ qlty: '暂无', aqi: '—' })
  expect(result.sun.rise).toBe('08:00')
  expect(result.now.pres).toBe('—')
})
it('空响应不能转换为晴天、零温度或伪造预报', () => {
  expect(() => weatherShape({})).toThrow()
  expect(() => weatherShape({ current: { temperature: null, weatherCode: 0 } })).toThrow()
})
it('后端 31 天逐日预报只保留当地今天起的七天，日出日落也取当天', () => {
  const forecast = Array.from({ length: 31 }, (_, i) => {
    const date = new Date(Date.UTC(2026, 11, 11 + i))
    const day = date.toISOString().slice(0, 10)
    return {
      date: day,
      weatherCode: 3,
      low: 0,
      high: 10,
      sunrise: `${day}T00:00:00Z`,
      sunset: `${day}T10:00:00Z`,
    }
  })
  const result = weatherShape({
    timezone: 'Asia/Shanghai',
    updatedAt: '2026-12-26T04:00:00Z',
    current: { time: '2026-12-26T04:00:00Z', temperature: 5, weatherCode: 3, isDay: true },
    forecast,
  })
  expect(result.daily_forecast).toHaveLength(7)
  expect(result.daily_forecast.map((day: any) => day.date)).toEqual([
    '2026-12-26',
    '2026-12-27',
    '2026-12-28',
    '2026-12-29',
    '2026-12-30',
    '2026-12-31',
    '2027-01-01',
  ])
  expect(result.sun).toEqual({ rise: '08:00', set: '18:00' })
})
it('窄卡片取整且多日温度条共用刻度，缺失温度不冒充零', () => {
  expect(compactTemperature(10.2)).toBe(10)
  expect(compactTemperature(-2.7)).toBe(-3)
  expect(compactTemperature(null)).toBe('—')
  expect(compactTemperature('—')).toBe('—')
  const days = [
    { tmp_min: 0, tmp_max: 10 },
    { tmp_min: 5, tmp_max: 20 },
  ]
  expect(temperatureRange(days[0], days)).toEqual({ left: 0, width: 50 })
  expect(temperatureRange(days[1], days)).toEqual({ left: 25, width: 75 })
  expect(temperatureRange({ tmp_min: null, tmp_max: 10 }, days)).toBeNull()
})
it('详情保留体感和实际风速，不把风级作为 km/h 或伪造能见度', () => {
  const result = weatherShape({
    current: { temperature: 20, feelsLike: 18.4, windSpeed: 12.3 },
    hourly: [{ windSpeed: 0, temperature: null }],
  })
  expect(result.now).toMatchObject({ feelsLike: 18.4, windSpeed: 12.3, visibility: '—' })
  expect(result.hourly[0]).toMatchObject({ windSpeed: 0, temp: null })
})
it('卡片及逐小时预报复用自有请求，拒绝无坐标的旧城市编号', async () => {
  const service = vi.fn().mockResolvedValue({ current: { temperature: 15, weatherCode: 0 }, hourly: [] })
  scope.window = { __XTAB_SERVICE: service }
  expect((await getWeatherApi({ location: '1815286' })).data).toBeNull()
  expect(service).not.toHaveBeenCalled()
  const results = await Promise.all([getWeatherApi({ coords: '104.1,30.6' }), getWeather24HApi({ coords: '104.1,30.6' })])
  expect(service).toHaveBeenCalledTimes(1)
  expect(service).toHaveBeenCalledWith('native', { path: '/api/weather?longitude=104.1&latitude=30.6' })
  expect(results[0].data.now.tmp).toBe(15)
})
it('城市搜索通过自有通道且接口失败返回可渲染的空状态', async () => {
  const service = vi.fn().mockRejectedValue(Error('服务暂不可用'))
  scope.window = { __XTAB_SERVICE: service }
  expect(await getCityLookup({ location: '成都' })).toEqual({ data: [] })
  expect(service).toHaveBeenCalledWith('native', { path: '/api/weather/cities?q=%E6%88%90%E9%83%BD' })
  expect(await getWeatherApi({ coords: '0,0' })).toEqual({ data: null, fetchedAt: null })
  expect(await getWeather24HApi({ coords: '0,0' })).toEqual({ data: { hourly: [] } })
})

it('手动刷新绕过天气缓存，正常卡片与详情请求仍共享缓存', async () => {
  const service = vi.fn().mockResolvedValue({ current: { temperature: 15 } })
  scope.window = { __XTAB_SERVICE: service }
  await getWeatherApi({ coords: '102,31' })
  await getWeatherApi({ coords: '102,31' })
  expect(service).toHaveBeenCalledTimes(1)
  await getWeatherApi({ coords: '102,31', force: true })
  expect(service).toHaveBeenCalledTimes(2)
})

it('详情首次渲染及空数据可渲染，单个图标和温度条必须作为真实子节点', () => {
  const data: any = {
    location: { name: '成都', coords: '104,30' },
    now: { tmp: 0, cond_txt: '晴', cond_code: 95 },
    moment: 'n',
    daily_forecast: [{ date: '2026-12-05', tmp_min: 0, tmp_max: 10 }],
    hourly: [],
  }
  const vnode = (type: any, props: any, children: any) => {
    if (props !== null && props !== undefined && (typeof props !== 'object' || Array.isArray(props))) throw Error('非法 VNode props')
    if (children?.__v_isVNode) throw Error('单个 VNode 未包装为子节点数组')
    return { __v_isVNode: true, type, props, children }
  }
  const shared = { value: data },
    write = vi.fn()
  let fresh = true
  const refreshWeather = vi.fn().mockResolvedValue(undefined)
  const sandbox = vm.createContext({
    vnode,
    ref: (value: any) => ({ value }),
    mounted: () => {},
    unmounted: () => {},
    register: () => {},
    Line: 'Line',
    Grid: 'Grid',
    Canvas: 'Canvas',
    Chart: 'Chart',
    useWeather: () => shared,
    storage: { set: write },
    setTimeout,
    clearTimeout,
    document: { querySelector: () => true },
    compactTemperature,
    temp: compactTemperature,
    temperatureRange,
    recentWeatherCities,
    refreshWeather,
    weatherIsFresh: () => fresh,
    weatherBackground: (code: any, moment: any) => (code ? 'weather-rain_' + (moment || 'd') : ''),
  })
  for (const name of [
    'MapPin',
    'Refresh',
    'Search',
    'Close',
    'Calendar',
    'Clock',
    'Left',
    'Right',
    'Droplet',
    'Eye',
    'Thermometer',
    'Gauge',
    'Wind',
    'Sunrise',
    'Sunset',
    'Drops',
    'Cloud',
  ])
    sandbox[name] = name
  vm.runInContext(
    fs
      .readFileSync('native/weather-detail.js', 'utf8')
      .replace(/^import .*;\r?\n/gm, '')
      .replace('export default', 'globalThis.Detail='),
    sandbox,
  )
  const render = sandbox.Detail.setup(),
    result = render()
  expect(result.props.class).toBe('wx-detail weather-rain_n')
  expect(JSON.stringify(result)).toContain('wx-week')
  expect(JSON.stringify(result)).toContain('7日天气预报')
  // 逐小时为单块折线：图标指标切换、数值标在点上、点与列中心对齐。
  data.hourly = [
    { fxTime: '21时', temp: 18, pop: 20, windSpeed: 12, iconSrc: '', text: '晴' },
    { fxTime: '22时', temp: 17, pop: 30, windSpeed: 9, iconSrc: '', text: '晴' },
  ]
  const hourly = JSON.stringify(render())
  expect(hourly).toContain('wx-metric-tabs')
  expect(hourly).toContain('前几小时')
  expect(hourly).toContain('后几小时')
  expect(hourly).toContain('前几小时')
  expect(hourly).toContain('后几小时')
  expect(hourly).toContain('"boundaryGap":true')
  expect(hourly).toContain('"label":{"show":true')
  expect(hourly).toContain('"left":0,"right":0')
  expect(JSON.stringify(result)).toContain('暂无逐小时预报')
  expect(JSON.stringify(result)).not.toContain('wx-location-icon')
  data.autoLocate = true
  data.location.isAuto = true
  expect(JSON.stringify(render())).toContain('wx-location-icon')
  // 点击历史删除只写历史，不触发切换城市；浏览器原生历史提示关闭。
  const nodes = (node: any): any[] =>
    node && typeof node === 'object' ? [node, ...(Array.isArray(node.children) ? node.children.flatMap(nodes) : [])] : []
  // 实况摘要首项显示当天日期与星期。
  const statsItems = nodes(result).find((node) => node.props?.class === 'wx-hero-stats').children
  expect(statsItems[0].children[0].children).toBe('日期')
  expect(statsItems[0].children[1].children).toBe('12/05 周六')
  nodes(render())
    .find((node) => node.props?.['aria-label'] === '切换城市')
    .props.onClick()
  const opened = nodes(render())
  expect(opened.find((node) => node.type === 'input').props.autocomplete).toBe('off')
  opened.find((node) => node.props?.['aria-label'] === '删除成都的历史记录').props.onClick()
  expect(shared.value.recentCities).toEqual([])
  expect(shared.value.location.name).toBe('成都')
  expect(write).toHaveBeenCalled()
  // 两小时内点刷新只提示，不发请求；过期后才真正重新拉取。
  nodes(render())
    .find((node) => node.props?.['aria-label'] === '刷新天气')
    .props.onClick()
  expect(JSON.stringify(render())).toContain('数据已是最新')
  expect(refreshWeather).not.toHaveBeenCalled()
  fresh = false
  nodes(render())
    .find((node) => node.props?.['aria-label'] === '刷新天气')
    .props.onClick()
  expect(refreshWeather).toHaveBeenCalledTimes(1)
})

it('详情渲染跳过旧缓存中的历史日期，只显示今天起七天', () => {
  const today = new Date(),
    key = (date: Date) =>
      `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  const data: any = {
    location: { name: '成都', coords: '104,30' },
    now: { tmp: 0, cond_txt: '晴' },
    daily_forecast: Array.from({ length: 31 }, (_, i) => {
      const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 15 + i)
      return { date: key(date), tmp_min: 0, tmp_max: 10, cond_txt_d: '晴', iconSrc: '', wind_sc: 2 }
    }),
    hourly: [],
  }
  const vnode = (type: any, props: any, children: any) => ({ __v_isVNode: true, type, props, children })
  const sandbox = vm.createContext({
    vnode,
    ref: (value: any) => ({ value }),
    mounted: () => {},
    unmounted: () => {},
    register: () => {},
    Line: 'Line',
    Grid: 'Grid',
    Canvas: 'Canvas',
    Chart: 'Chart',
    useWeather: () => ({ value: data }),
    storage: { set: () => {} },
    setTimeout,
    clearTimeout,
    document: { querySelector: () => true },
    compactTemperature,
    temp: compactTemperature,
    temperatureRange,
    recentWeatherCities,
    refreshWeather: async () => {},
    weatherIsFresh: () => true,
    weatherBackground: () => '',
  })
  for (const name of [
    'MapPin', 'Refresh', 'Search', 'Close', 'Calendar', 'Clock', 'Left', 'Right',
    'Droplet', 'Eye', 'Thermometer', 'Gauge', 'Wind', 'Sunrise', 'Sunset', 'Drops', 'Cloud',
  ])
    sandbox[name] = name
  vm.runInContext(
    fs
      .readFileSync('native/weather-detail.js', 'utf8')
      .replace(/^import .*;\r?\n/gm, '')
      .replace('export default', 'globalThis.Detail='),
    sandbox,
  )
  const result = sandbox.Detail.setup()()
  const nodes = (node: any): any[] =>
    node && typeof node === 'object' ? [node, ...(Array.isArray(node.children) ? node.children.flatMap(nodes) : [])] : []
  const dates = nodes(result)
    .filter((node) => node.props?.class === 'wx-week-date')
    .map((node) => node.children)
  expect(dates).toHaveLength(7)
  expect(dates[0]).toBe(key(today).slice(5).replace('-', '/'))
  const next = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 6)
  expect(dates[6]).toBe(key(next).slice(5).replace('-', '/'))
  const statsItems = nodes(result).find((node) => node.props?.class === 'wx-hero-stats').children
  expect(statsItems[0].children[0].children).toBe('日期')
  expect(statsItems[0].children[1].children).toContain(key(today).slice(5).replace('-', '/'))
})

it('最近城市按坐标去重并保留六条摘要，不保存整段逐小时天气', () => {
  const city = (i: number) => ({
    location: { name: '城市' + i, coords: `${i},30` },
    now: { tmp: i },
    daily_forecast: [{ tmp_min: 0, tmp_max: 10 }],
    hourly: [{ temp: 30 }],
  })
  const rows = recentWeatherCities(
    Array.from({ length: 8 }, (_, i) => city(i)),
    city(3),
  )
  expect(rows).toHaveLength(6)
  expect(rows[0].location.name).toBe('城市3')
  expect(rows.filter((row: any) => row.location.coords === '3,30')).toHaveLength(1)
  expect(rows[0].hourly).toBeUndefined()
  expect(rows[0].daily_forecast[0].tmp_min).toBe(0)
  expect(recentWeatherCities([], {})).toEqual([])
})

// 控制器测试模拟定位与天气通道，覆盖自动/手动切换和迟到响应。
function controllerHarness(initial: any, locate = vi.fn().mockResolvedValue({ name: '武汉', coords: '114,30' })) {
  const shared = { value: initial },
    writes: any[] = []
  const getWeather = vi.fn().mockResolvedValue({
    data: { now: { tmp: 22 }, hourly: [], daily_forecast: [] },
    fetchedAt: Date.now(),
  })
  const sandbox = vm.createContext({
    getIpCity: locate,
    getWeatherApi: getWeather,
    recentWeatherCities,
    storage: { set: (_: string, value: any) => writes.push(value) },
  })
  vm.runInContext(
    fs
      .readFileSync('native/weather-controller.js', 'utf8')
      .replace(/^import .*;\r?\n/gm, '')
      .replaceAll('export ', ''),
    sandbox,
  )
  return {
    shared,
    locate,
    getWeather,
    isFresh: (value: any) => sandbox.weatherIsFresh(value),
    delay: (value: any) => sandbox.weatherRefreshDelay(value),
    refresh: (options = {}) => sandbox.refreshWeather(shared, options),
    writes,
  }
}
it('自动定位与手动城市分别保存，关闭后恢复手动城市；手选城市自动退出定位', async () => {
  const city = { name: '深圳', coords: '114,22' },
    state = controllerHarness({ location: city })
  await state.refresh({ automatic: true })
  expect(state.shared.value).toMatchObject({ autoLocate: true, manualLocation: city, location: { name: '武汉' } })
  await state.refresh({ automatic: false })
  expect(state.shared.value.location).toMatchObject(city)
  expect(state.locate).toHaveBeenCalledTimes(1)
  await state.refresh({ manual: { name: '成都', coords: '104,30' } })
  expect(state.shared.value).toMatchObject({ autoLocate: false, manualLocation: { name: '成都' } })
})
it('定位失败保留手动城市并报告真实错误，迟到的定位不覆盖新选择', async () => {
  const city = { name: '深圳', coords: '114,22' },
    failed = controllerHarness({ location: city }, vi.fn().mockResolvedValue(null))
  await expect(failed.refresh({ automatic: true })).rejects.toThrow('自动定位暂不可用')
  expect(failed.shared.value.manualLocation).toEqual(city)
  let finish: any
  const state = controllerHarness(
    { location: city },
    vi.fn(() => new Promise((resolve) => (finish = resolve))),
  )
  const pending = state.refresh({ automatic: true })
  await state.refresh({ manual: city })
  finish({ name: '武汉', coords: '114,30' })
  await pending
  expect(state.shared.value).toMatchObject({ autoLocate: false, location: city })
})
it('删除当前城市的历史后刷新或重新打开不会再插入，显式选择才加入', async () => {
  const city = { name: '深圳', coords: '114,22' },
    state = controllerHarness({ location: city, recentCities: [] })
  await state.refresh()
  expect(state.shared.value.recentCities).toEqual([])
  await state.refresh({ manual: city })
  expect(state.shared.value.recentCities).toHaveLength(1)
})
it('本地两小时内复用已保存天气，过期或换城才重新请求，缓存命中不顺延有效期', async () => {
  const city = { name: '深圳', coords: '114,22' }
  const fresh = controllerHarness({ location: city, manualLocation: city, fetchedAt: Date.now() - 1000 })
  expect(fresh.isFresh(fresh.shared.value)).toBe(true)
  await fresh.refresh()
  expect(fresh.getWeather).not.toHaveBeenCalled()
  const stale = controllerHarness({ location: city, manualLocation: city, fetchedAt: Date.now() - 7200001 })
  expect(stale.isFresh(stale.shared.value)).toBe(false)
  await stale.refresh()
  expect(stale.getWeather).toHaveBeenCalledTimes(1)
  await stale.refresh({ manual: { name: '成都', coords: '104,30' } })
  expect(stale.getWeather).toHaveBeenCalledTimes(2)
  const fetchedAt = stale.shared.value.fetchedAt
  await stale.refresh({ manual: { name: '成都', coords: '104,30' } })
  expect(stale.getWeather).toHaveBeenCalledTimes(3)
  expect(stale.shared.value.fetchedAt).toBe(fetchedAt)
})
it('自动刷新间隔按本地成功时间计算并限制在两小时内', () => {
  const state = controllerHarness({})
  expect(state.delay({})).toBe(0)
  expect(state.delay({ fetchedAt: Date.now() - 60000 })).toBeGreaterThan(7000000)
  expect(state.delay({ fetchedAt: Date.now() - 7200000 })).toBe(0)
  expect(state.delay({ fetchedAt: Date.now() + 86400000 })).toBe(7200000)
})
