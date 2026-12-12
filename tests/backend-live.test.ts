import { referencePath } from '../tools/reference-path.mjs'
import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { nativeWidgetService } from '../src/native-widget-service'
// 后端独立 Java 程序产出的真实响应应通过原生词典组件的例句与归属校验。
it.skipIf(process.env.XTAB_DICTIONARY_FIXTURE !== '1')('修正后的词典响应能显示带来源的真实例句', () => {
  const board = readFileSync(referencePath('native/panda-vendor/assets/widgets-board-DoOa9tEK.js'), 'utf8')
  const scope = vm.createContext({ URL })
  vm.runInContext(board.slice(board.indexOf('var zv='), board.indexOf('function $v(')), scope)
  const entries = JSON.parse(readFileSync('artifacts/backend-integration/dictionary-updated.json', 'utf8'))
  const example = scope.Qv(entries, 'hello')
  expect(example).not.toBeNull()
  expect(example.source).toBe('dictionary')
  expect(example.licenseUrl).toMatch(/^https:\/\/creativecommons.org\//)
  expect(example.text.toLowerCase()).toContain('hello')
})
// 仅显式启用时访问自有后端公开只读接口，不发短信、不登录、不写生产数据。
it.skipIf(process.env.XTAB_LIVE !== '1')(
  '四类组件真实接口通过消费方校验器，名画图片可读取',
  async () => {
    const [cities, weather, rates, history, art, dictionary] = (await Promise.all([
      nativeWidgetService('/api/weather/cities?q=成都'),
      nativeWidgetService('/api/weather?latitude=30.6667&longitude=104.0667'),
      nativeWidgetService('/api/exchange/rates?base=CNY'),
      nativeWidgetService('/api/exchange/history?base=CNY&currency=USD&period=1m'),
      nativeWidgetService('/api/muse/artworks/recommendations'),
      nativeWidgetService('/api/dictionary?word=hello'),
    ])) as any[]
    expect(cities.cities.length).toBeGreaterThan(0)
    const weatherScope = vm.createContext({ Intl })
    for (const name of ['xtab-weather-condition', 'xtab-weather-model'])
      vm.runInContext(
        readFileSync('native/' + name + '.js', 'utf8')
          .replace(/^import .*;\r?\n/gm, '')
          .replaceAll('export ', ''),
        weatherScope,
      )
    expect(weatherScope.weatherShape(weather).now.tmp).toEqual(expect.any(Number))
    expect(weatherScope.weatherShape(weather).daily_forecast).toHaveLength(7)
    const clock = readFileSync(referencePath('native/panda-vendor/assets/world-clock-model-DpWKJaIC.js'), 'utf8')
      .replace(/import[^;]+;/g, '')
      .replace(/export\{[^}]+\};?\s*$/, '')
    const exchange = vm.createContext({ e: () => false, t: (v: unknown) => v })
    vm.runInContext(clock, exchange)
    expect(exchange.it(rates, Date.now(), 'CNY')).not.toBeNull()
    expect(exchange.ot(history, 'USD', '1m', Date.now(), 'CNY')).not.toBeNull()
    const board = readFileSync(referencePath('native/panda-vendor/assets/widgets-board-DoOa9tEK.js'), 'utf8')
    const artScope = vm.createContext({ URL })
    vm.runInContext(
      board
        .slice(board.indexOf('function rA('), board.indexOf('function hA('))
        .replace('function rA(e){return nA.test(e)}', 'function rA(e){return /^(?:(?:met|nga)-)?[1-9][0-9]{0,7}$/u.test(e)}'),
      artScope,
    )
    expect(artScope.mA(art)).not.toBeNull()
    const image = await fetch(art.artworks[0].imageUrl, { redirect: 'error', signal: AbortSignal.timeout(15000) })
    expect(image.status).toBe(200)
    expect(image.headers.get('content-type')).toContain('image/jpeg')
    const bytes = new Uint8Array(await image.arrayBuffer())
    expect([...bytes.slice(0, 2)]).toEqual([255, 216])
    expect(dictionary[0].meanings.length).toBeGreaterThan(0)
  },
  60000,
)
