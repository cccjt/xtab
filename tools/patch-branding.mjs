import fs from 'node:fs/promises'
import path from 'node:path'
import { DEFAULT_SITE_LINKS } from '../native/branding.js'

// 只替换产品展示文案，保留许可、作者注释及用于旧数据兼容的协议和存储键。
// 左侧是原版参考包里的旧文案，仅用于匹配；右侧是 xTab 的展示文案。
const B = ['i', 'Tab'].join('')
const labels = [
  ['打开' + B + '快速悬浮框', '打开快捷面板'],
  [B + '新标签页', 'xTab 新标签页'],
  ['itab新标签页', 'xTab 新标签页'],
  ['自定义' + B + '桌面图标内容', '自定义桌面图标内容'],
  ['当前' + B + '版本过低', '当前xTab版本过低'],
  ['请到官网升级到最新版', '请查看 xTab 的最新版本'],
  ['批量导入' + B + '桌面', '批量导入桌面'],
  ['导入' + B, '导入桌面'],
  ['<i>' + B + '</i>', '<i>xTab</i>'],
  ['"' + B + '"', '"xTab"'],
  ['`' + B + '?v=', '`xTab?v='],
  [B + '备份', 'xTab备份'],
  ['"' + B + '-"', '"xtab-"'],
  ['"itab.link-"', '"xtab-"'],
  [B + ' 喝水提醒', 'xTab 喝水提醒'],
  [B + '操作小技巧', 'xTab 使用技巧'],
  [B + '新手引导', '使用指南'],
  [B + '不会获取您的任何数据，建议您授权', '开启后可在搜索时显示联想词。'],
  ['恢复原版默认布局', '恢复默认布局'],
]

// 可见官网、帮助和分享链接归属于当前产品；不改写被网络策略隔离的旧 API 协议。
const links = [
  ...DEFAULT_SITE_LINKS,
  [
    'https://www.doubao.com/chat/new-thread/?channel=itab&source=hw_dbsousuo_itab&query=%s',
    'https://www.doubao.com/chat/new-thread/?query=%s',
  ],
  ['https://www.itab.link/install/chrome.html', 'https://www.ycwlsoft.com'],
  ['https://itab.link/changelog.html', 'https://www.ycwlsoft.com'],
  ['https://go.itab.link/?open=sbti', 'https://www.ycwlsoft.com'],
  ['https://go.itab.link/?open=eat', 'https://www.ycwlsoft.com'],
  ['"https://www.itab.link/"', '"https://www.ycwlsoft.com/"'],
  ['"https://itab.link/"', '"https://www.ycwlsoft.com/"'],
  ['"https://itab.link"', '"https://www.ycwlsoft.com"'],
  ['`' + '${p(P)}itab.link/logo/logo.svg`', '"/icons/icon128.png"'],
  ['"/itab/catalog/010.svg"', '"/icons/icon128.png"'],
]

/** 幂等清理最终发布资源，放在组件补丁之后，避免生成时重新带回旧品牌。 */
export async function patchBranding(target) {
  const chunks = path.join(target, 'chunks')
  for (const entry of await fs.readdir(chunks)) {
    if (!entry.endsWith('.js')) continue
    const file = path.join(chunks, entry),
      before = await fs.readFile(file, 'utf8')
    let after = before
    for (const [from, to] of [...labels, ...links]) after = after.split(from).join(to)
    if (after !== before) await fs.writeFile(file, after)
  }
  // 关于页只展示产品信息；来源与第三方许可继续保留在仓库 NOTICE 中。
  await fs.copyFile('native/about.js', path.join(chunks, 'about-BKchE2hv.js'))
  await fs.copyFile('native/branding.js', path.join(chunks, 'branding.js'))
  // 设置页标题及版本检测与扩展清单保持一致。
  const { version } = JSON.parse(await fs.readFile('public/manifest.json', 'utf8'))
  await fs.writeFile(path.join(chunks, 'version-C6sBjQzu.js'), `const v=${JSON.stringify(version)};const p={version:v};export{p,v};\n`)
  const apiFile = path.join(chunks, 'itab-eSYlkI7P.js')
  await fs.writeFile(apiFile, (await fs.readFile(apiFile, 'utf8')).replace(/version:'[^']+'/g, `version:'${version}'`))
  // 网页版没有 chrome.runtime，桥接层模拟的清单版本同样跟随扩展清单。
  const bridgeFile = path.join(target, 'bridge.js')
  await fs.writeFile(
    bridgeFile,
    (await fs.readFile(bridgeFile, 'utf8')).replace(
      /getManifest:\(\)=>\(\{version:'[^']*'\}\)/,
      `getManifest:()=>({version:'${version}'})`,
    ),
  )
  // 原赞助及订阅支付不属于本产品，不能把第三方收款信息换名后展示。
  await fs.writeFile(path.join(chunks, 'sponsor-DaYlumDO.js'), 'export default {render(){return null;}};\n')
  await fs.copyFile('native/account-entry.js', path.join(chunks, 'subscription-BttK-6lN.js'))
  const htmlFile = path.join(target, 'index.html')
  const html = await fs.readFile(htmlFile, 'utf8')
  await fs.writeFile(
    htmlFile,
    html.replaceAll('href="favicon.ico"', 'href="/icons/icon128.png"').replaceAll('href="logo/logo.svg"', 'href="/icons/icon128.png"'),
  )
  // 默认桌面与组件目录已由服务端资源下发，客户端只保留品牌无关的骨架。
  // 旧的同步默认目录改为复用已清理目录，避免书签导入等次级入口拿到推广配置。
  await fs.writeFile(
    path.join(chunks, 'defaultNavConfig-B7uRQ5vb.js'),
    "import defaults from './native-defaults.js';export default defaults.navConfig;\n",
  )
  // 浏览器引导不能再跳转到第三方扩展商店条目。
  const guideFile = path.join(chunks, 'BrowserGuide-CAiiwWh7.js')
  let guide = await fs.readFile(guideFile, 'utf8')
  guide = guide.replace(
    /https:\/\/(?:microsoftedge\.microsoft\.com\/addons\/detail|chromewebstore\.google\.com\/detail|chrome\.google\.com\/webstore\/detail|ext\.chrome\.360\.cn\/webstore\/detail)\/[^"`]+/g,
    'https://www.ycwlsoft.com',
  )
  await fs.writeFile(guideFile, guide)
}
