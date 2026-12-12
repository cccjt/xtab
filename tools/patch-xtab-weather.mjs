import { referencePath } from './reference-path.mjs'
import fs from 'node:fs/promises'
import crypto from 'node:crypto'
import path from 'node:path'

/** 样式带内容哈希，避免 /xtab 静态资源 12 小时强缓存导致改版不生效。 */
export async function weatherCssVersion() {
  const css = await fs.readFile('native/xtab-weather.css')
  return crypto.createHash('sha1').update(css).digest('hex').slice(0, 8)
}
/** 同步天气卡片、详情及自有接口适配，生成步骤可重复执行。 */
export async function patchXtabWeather(target = referencePath('public/xtab')) {
  for (const name of [
    'xtab-weather.js',
    'xtab-weather-model.js',
    'xtab-weather-condition.js',
    'weather-ui-icons.js',
    'weather-controller.js',
  ])
    await fs.copyFile('native/' + name, path.join(target, 'chunks', name))
  await fs.copyFile('native/xtab-weather-api.js', path.join(target, 'chunks/weatherApi-Cad9TOol.js'))
  await fs.copyFile('native/weather-detail.js', path.join(target, 'chunks/Content-CntAXenj.js'))
  await fs.copyFile('native/xtab-weather.css', path.join(target, 'assets/xtab-weather.css'))
  const version = await weatherCssVersion()
  // 运行时注入同样带哈希；index.html 已预置带 data-weather-detail 的链接时不会再注入。
  for (const name of ['xtab-weather.js', 'Content-CntAXenj.js'])
    await fs.writeFile(
      path.join(target, 'chunks', name),
      (await fs.readFile(path.join(target, 'chunks', name), 'utf8')).replaceAll(
        "'/xtab/assets/xtab-weather.css'",
        `'/xtab/assets/xtab-weather.css?v=${version}'`,
      ),
    )
  // 入口已预置该链接时同步更新哈希，避免样式改动后仍指向旧地址。
  const index = path.join(target, 'index.html')
  try {
    await fs.writeFile(
      index,
      (await fs.readFile(index, 'utf8')).replace(/xtab-weather\.css\?v=[a-f0-9]{8}/g, `xtab-weather.css?v=${version}`),
    )
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  const patch = async (name, transform) => {
    const file = path.join(target, 'chunks', name)
    await fs.writeFile(file, transform(await fs.readFile(file, 'utf8')))
  }
  await patch('preview-tKMRTAj7.js', (source) =>
    source
      .replace(
        'now:{tmp:"—",cond_txt:"天气服务未接入"},daily_forecast:[{}],air_now_city:{}',
        'now:{tmp:"—",cond_txt:"天气暂不可用",iconSrc:"/builtin/weather-icons/not-available.svg",hum:"—",pres:"—",pcpn:"—",wind_dir:"—",wind_sc:"—"},daily_forecast:[],air_now_city:{qlty:"暂无",aqi:"—"}',
      )
      .replace('sun:{},rain:{}', 'sun:{rise:"—",set:"—"},rain:null'),
  )
  // 卡片缓存刷新会重新规范化天气对象，保留详情保存的最近城市列表。
  await patch('preview-tKMRTAj7.js', (source) =>
    source.replace(
      'air_now_city:n.air_now_city||{}}}',
      'air_now_city:n.air_now_city||{},recentCities:n.recentCities||t.get("weather")?.recentCities||[]}}',
    ),
  )
  await patch('preview-tKMRTAj7.js', (source) =>
    source.replace(
      'recentCities:n.recentCities||t.get("weather")?.recentCities||[]}}',
      'recentCities:n.recentCities||t.get("weather")?.recentCities||[],autoLocate:n.autoLocate??t.get("weather")?.autoLocate??false,manualLocation:n.manualLocation||t.get("weather")?.manualLocation||n.location}}',
    ),
  )
  await patch('icon-1sUqpUZr.js', (source) =>
    source
      .replace('props:{size:String}', 'props:{size:String,preview:Boolean}')
      .replace('const Q=g();w(', 'const Q=g();!h.preview&&w(')
      .replace('||{}}),W=', '||{tmp_min:"—",tmp_max:"—"}}),W='),
  )
  await patch('icon-1sUqpUZr.js', (source) => {
    // 由统一控制器刷新天气，避免旧 IndexedDB 缓存覆盖手动城市和定位偏好。
    source = source.replace(/!h\.preview&&w\(\(\)=>\{e\(\(\)=>import\("\.\/store-DwZQnSG0.js"\).*?e\.useWeatherStore\(\)\)\}\);/, '')
    if (!source.includes('compactTemperature as compactTemp'))
      source = 'import {compactTemperature as compactTemp} from "./xtab-weather-model.js";\n' + source
    return source.replace('c(e.tmp_min)+"~"+c(e.tmp_max)', 'c(compactTemp(e.tmp_min))+"° / "+c(compactTemp(e.tmp_max))+"°"')
  })
  await patch('index-5DP5mM4w.js', (source) =>
    source.replace('"default-width":502', 'width:1080,height:"720px",glass:!1,fullscreenBtn:!1').replace('title:"i天气"', 'title:"天气"'),
  )
  // 原版卡片样式里还留着未加作用域的天气背景声明，会按加载顺序盖掉详情背景，统一清掉；带 [data-v-…] 的卡片规则保留。
  for (const name of await fs.readdir(path.join(target, 'assets'))) {
    if (!/^Content-.*\.css$/.test(name)) continue
    const file = path.join(target, 'assets', name),
      css = await fs.readFile(file, 'utf8'),
      cleaned = css.replace(/\.weather-[a-z_-]+(?::before)?\{[^}]*\}/g, '')
    if (cleaned !== css) await fs.writeFile(file, cleaned)
  }
}
