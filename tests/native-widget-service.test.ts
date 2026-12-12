import { referencePath } from '../tools/reference-path.mjs'
import { afterEach, expect, it, vi } from 'vitest'
import { nativeWidgetRoute, nativeWidgetService, normalizeNativeResponse } from '../src/native-widget-service'
import { api } from '../src/auth'
import fs from 'node:fs'
import vm from 'node:vm'
vi.mock('../src/auth', () => ({ api: vi.fn() }))
afterEach(() => vi.resetAllMocks())

/** 多组件同时读取相同公开数据时只发一次请求，完成后的刷新仍读取新数据。 */
it('十个相同在途组件请求合并，完成后立即释放且不同参数独立', async () => {
  let resolve!: (value: unknown) => void
  vi.mocked(api).mockReturnValue(
    new Promise((done) => {
      resolve = done
    }),
  )
  const tasks = Array.from({ length: 10 }, () => nativeWidgetService('/api/weather?latitude=30&longitude=104'))
  expect(api).toHaveBeenCalledTimes(1)
  resolve({ status: 'ok', now: { temperature: 20 } })
  expect(await Promise.all(tasks)).toHaveLength(10)
  vi.mocked(api).mockResolvedValue({ status: 'ok' })
  await nativeWidgetService('/api/weather?latitude=30&longitude=104')
  expect(api).toHaveBeenCalledTimes(2)
  await Promise.all([
    nativeWidgetService('/api/weather?latitude=31&longitude=104'),
    nativeWidgetService('/api/weather?latitude=32&longitude=104'),
  ])
  expect(api).toHaveBeenCalledTimes(4)
})

it('共享请求失败后可重试，响应仍按每个调用方的周期分别转换', async () => {
  vi.mocked(api).mockRejectedValueOnce(Error('离线'))
  const failures = await Promise.allSettled([
    nativeWidgetService('/api/dictionary?word=hello'),
    nativeWidgetService('/api/dictionary?word=hello'),
  ])
  expect(failures.every((item) => item.status === 'rejected')).toBe(true)
  expect(api).toHaveBeenCalledTimes(1)
  vi.mocked(api).mockResolvedValue({ status: 'ok' })
  await expect(nativeWidgetService('/api/dictionary?word=hello')).resolves.toEqual({ status: 'ok' })
  expect(api).toHaveBeenCalledTimes(2)
  vi.mocked(api).mockClear().mockResolvedValue({ base: 'CNY', currency: 'USD', points: [] })
  const values: any[] = await Promise.all([
    nativeWidgetService('/api/exchange/history?period=month'),
    nativeWidgetService('/api/exchange/history?period=1m'),
  ])
  expect(api).toHaveBeenCalledTimes(1)
  expect(values.map((value) => value.period)).toEqual(['month', '1m'])
})
it('原生接口严格限定路径并重建查询参数', () => {
  for (const path of [
    'https://evil.example/api/weather',
    '//evil.example/api/weather',
    '/api/../account',
    '/api/weather\\x',
    '/api/private',
    '/api/weather\n',
  ])
    expect(() => nativeWidgetRoute(path)).toThrow()
  expect(nativeWidgetRoute('/api/weather?latitude=30&longitude=104&url=https://evil.example')).toEqual({
    path: '/xtab/widgets/weather',
    query: { latitude: '30', longitude: '104' },
  })
  expect(nativeWidgetRoute('/api/exchange/history?base=USD&currency=CNY&period=year')).toEqual({
    path: '/xtab/widgets/exchange/history',
    query: { base: 'USD', currency: 'CNY', days: '365' },
  })
})
it('艺术图片经自有服务转接且保留未知尺寸', async () => {
  vi.mocked(api).mockResolvedValue({
    items: [{ id: 435882, title: '作品', artist: '作者', image: '/xtab/widgets/artworks/435882/image', license: 'CC0' }],
  })
  const result: any = await nativeWidgetService('/api/muse/artworks/recommendations')
  expect(api).toHaveBeenCalledWith('/xtab/widgets/artworks', undefined, undefined, {})
  expect(result.artworks[0]).toMatchObject({
    id: '435882',
    imageWidth: null,
    imageHeight: null,
    imageUrl: 'https://api.ycwlsoft.com/xtab/widgets/artworks/435882/image',
  })
})
it('官方参考汇率转为每一外币兑基准货币，历史时间转为毫秒', () => {
  const latest: any = normalizeNativeResponse('/api/exchange/rates', {
    base: 'CNY',
    status: 'ok',
    updatedAt: '2026-12-04T12:00:00Z',
    rates: { CNY: 1, USD: 0.14 },
  })
  expect(latest).toMatchObject({ kind: 'reference', complete: true, rates: [{ currency: 'USD', changePercent: null }] })
  expect(latest.rates[0].rate).toBeCloseTo(1 / 0.14)
  const history: any = normalizeNativeResponse('/api/exchange/history?period=6m', {
    base: 'CNY',
    currency: 'USD',
    points: [{ timestamp: '2026-12-04T00:00:00Z', rate: 0.14 }],
  })
  expect(history).toMatchObject({ period: '6m', points: [{ timestamp: Date.parse('2026-12-04T00:00:00Z') }] })
  expect(history.points[0].rate).toBeCloseTo(1 / 0.14)
  expect(nativeWidgetRoute('/api/exchange/history?period=6m').query.days).toBe('180')
  expect(normalizeNativeResponse('/api/exchange/history?period=48h', {})).toMatchObject({ status: 'unavailable', points: [] })
})
it('适配后的真实接口形状通过原生组件自身校验器', () => {
  // 使用已固定版本的真实消费方校验器，避免测试只镜像适配器实现。
  const source = fs
    .readFileSync(referencePath('native/panda-vendor/assets/world-clock-model-DpWKJaIC.js'), 'utf8')
    .replace(/import[^;]+;/g, '')
    .replace(/export\{[^}]+\};?\s*$/, '')
  const scope = vm.createContext({ e: () => false, t: (value: unknown) => value })
  vm.runInContext(source, scope)
  const updatedAt = '2026-12-04T18:50:59.787225100Z',
    now = Date.parse('2026-12-05T00:00:00Z')
  const rates = normalizeNativeResponse('/api/exchange/rates', {
    source: 'frankfurter',
    status: 'ok',
    base: 'CNY',
    updatedAt,
    rates: { USD: 0.14991, EUR: 0.13879 },
  })
  expect(scope.it(rates, now, 'CNY')).not.toBeNull()
  const history = normalizeNativeResponse('/api/exchange/history?period=1m', {
    source: 'frankfurter',
    status: 'ok',
    base: 'CNY',
    currency: 'USD',
    updatedAt,
    points: [
      { timestamp: '2026-12-03T00:00:00Z', rate: 0.15 },
      { timestamp: '2026-12-04T00:00:00Z', rate: 0.14991 },
    ],
  })
  expect(scope.ot(history, 'USD', '1m', now, 'CNY')).not.toBeNull()
})

it('IP 定位仅映射固定接口，不转发用户提供的 IP 或 URL', () => {
  expect(nativeWidgetRoute('/api/weather/location?ip=1.2.3.4&url=https://evil.example')).toEqual({
    path: '/xtab/widgets/weather/location',
    query: {},
  })
})
