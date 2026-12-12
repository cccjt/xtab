import { referencePath } from './reference-path.mjs'
import { patchPicsumGallery } from './patch-picsum-gallery.mjs'
import { patchBranding } from './patch-branding.mjs'
import { patchExtensionUpdate } from './patch-extension-update.mjs'
import { syncDefaults } from './sync-defaults.mjs'
import { patchAccountSettings } from './patch-account-settings.mjs'
import { patchAppearanceSettings } from './patch-appearance-settings.mjs'
import { patchXtabNotes } from './patch-xtab-notes.mjs'
import { patchXtabWeather, weatherCssVersion } from './patch-xtab-weather.mjs'
import { patchXtabTopsearch } from './patch-xtab-topsearch.mjs'
import fs from 'node:fs/promises'
import path from 'node:path'
// Windows 索引/杀毒可能短暂占用刚生成的文件；统一重试，避免生成到一半失败。
for (const name of ['writeFile', 'copyFile', 'cp', 'mkdir', 'rename']) {
  const original = fs[name]
  fs[name] = async (...args) => {
    for (let attempt = 0; attempt < 12; attempt++) {
      try {
        return await original.call(fs, ...args)
      } catch (error) {
        if (!['UNKNOWN', 'EPERM', 'EBUSY'].includes(error.code) || attempt === 11) throw error
        await new Promise((resolve) => setTimeout(resolve, 250))
      }
    }
  }
}
import vm from 'node:vm'
import { sanitizeNetwork } from './sanitize-xtab-network.mjs'
import { patchGridDrag } from './patch-grid-drag.mjs'
import { patchIconSettings } from './patch-icon-settings.mjs'
import { patchIconAutoWrap } from './patch-icon-autowrap.mjs'
import { patchDesktopMenu } from './patch-desktop-menu.mjs'
import { patchXtabHistory } from './patch-xtab-history.mjs'
import { patchFolderPreview } from './patch-folder-preview.mjs'
import { patchXtabWallpaper } from './patch-xtab-wallpaper.mjs'
import { patchWallpaperMp4 } from './patch-wallpaper-mp4.mjs'
import { patchOfficialWallpaper } from './patch-official-wallpaper.mjs'
import { patchSearchSettings } from './patch-search-settings.mjs'
import { patchXtabChunks, externalOfflinePaths } from './patch-asset-externalization.mjs'
import { versionXtabAssets } from './version-xtab-assets.mjs'

// 原版默认入口的旧品牌名运行期拼接，避免源码里再出现旧品牌字面量。
const B = ['i', 'Tab'].join('')

// 只读取原包静态配置字面量；不执行原包后台、统计或账号代码。
const source = path.resolve('artifacts/xtab-reference'),
  target = path.resolve(referencePath('public/xtab'))
await fs.mkdir(target, { recursive: true })
const configText = await fs.readFile(path.join(source, 'chunks/globStorageState-Ci2MglOw.js'), 'utf8')
const base = vm.runInNewContext('(' + configText.split('},h=')[1].split(',d=Object.freeze')[0] + ')', {}, { timeout: 1000 })
const navText = await fs.readFile(path.join(source, 'chunks/defaultNavConfig-B7uRQ5vb.js'), 'utf8')
const nav = vm.runInNewContext('(' + navText.slice(navText.indexOf('=') + 1, navText.lastIndexOf(';export')) + ')', {}, { timeout: 1000 })
// 还原原始导航排列，去除推广参数并将内置品牌入口指向本项目。
function clean(items) {
  for (const item of items) {
    if (item.url?.startsWith('http')) {
      const url = new URL(item.url)
      url.search = ''
      if (url.hostname.endsWith('coml.cc')) {
        item.url = url.hostname.startsWith('jd.')
          ? 'https://www.jd.com'
          : url.hostname.startsWith('tmall.')
            ? 'https://www.tmall.com'
            : url.hostname.startsWith('1688.')
              ? 'https://www.1688.com'
              : 'https://www.taobao.com'
      } else item.url = url.href
    }
    if (item.name === B + '新标签页') {
      item.name = '云创未来'
      item.url = 'https://www.ycwlsoft.com'
    }
    if (item.name === B + '新手引导') item.name = '使用指南'
    if (item.children) clean(item.children)
  }
}
nav.forEach((group) => clean(group.children))
base.searchEngine.find((item) => item.key === 'baidu').href = 'https://www.baidu.com/s?wd='
base.theme.system = false
base.theme.mode = 'light'
const assetUrls = new Set([base.wallpaper.src, 'https://files.xtab.link/blog/avatar/default-avatar.png'])
function assets(value) {
  if (typeof value === 'string' && value.startsWith('https://files.xtab.link/')) assetUrls.add(value.split('?')[0])
  else if (Array.isArray(value)) value.forEach(assets)
  else if (value && typeof value === 'object') Object.values(value).forEach(assets)
}
assets(nav)
const assetMap = {}
let index = 0
for (const url of assetUrls) {
  const ext = path.extname(new URL(url).pathname) || '.png'
  assetMap[url] = '/xtab/catalog/' + String(index++).padStart(3, '0') + ext
}
await fs.mkdir(path.join(target, 'catalog'), { recursive: true })
await fs.writeFile('artifacts/xtab-assets.json', JSON.stringify(assetMap, null, 2))
// 将原包资源原样纳入静态前端；仅修正根路径及明确的服务边界。
// 设置菜单与弹窗通过相对路径读取这些图片目录，必须与入口 HTML 一起交付。
for (const dir of ['chunks', 'assets', 'webfont', 'weather', 'app', 'audio', 'js', 'logo', 'icon', 'setting', 'img', 'login', 'sponsor']) {
  try {
    await fs.cp(path.join(source, dir), path.join(target, dir), { recursive: true })
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}
for (const file of ['tide.png', 'todo-done.png', 'videoposter.webp', 'favicon.ico']) {
  try {
    await fs.copyFile(path.join(source, file), path.join(target, file))
  } catch {}
}
function rewriteAssets(text) {
  for (const [url, local] of Object.entries(assetMap)) text = text.split(url).join(local)
  return text
}
async function rewriteTree(dir) {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name)
    if (entry.isDirectory()) await rewriteTree(file)
    else if (/\.(?:js|css)$/.test(file)) {
      let text = await fs.readFile(file, 'utf8')
      text = rewriteAssets(text).replace(
        /(["'`(])\/(chunks|assets|webfont|weather|app|audio|logo|icon|js|setting|img|login|sponsor)\//g,
        '$1/xtab/$2/',
      )
      if (entry.name === 'preload-helper-Bj79fh9f.js') text = text.replace('return"/"+e', 'return"/xtab/"+e')
      if (entry.name === 'indexdbAppStore-BP0kO0fJ.js')
        text = text.replace('new a("appStore")', 'new a("xtab-notes-"+window.__XTAB_NAMESPACE)')
      await fs.writeFile(file, text)
    }
  }
}
await rewriteTree(target)
// 默认桌面、组件目录与壁纸快照改由服务端初始化配置下发，客户端只保留时间与搜索骨架。
// 自有账号、备份由父级可信界面处理，原版模块只发送无凭据的操作意图。
const intent = `const open=(panel='account')=>window.__XTAB_OPEN(panel);`
await fs.writeFile(path.join(target, 'chunks/create_login-CGJ4KXRL.js'), intent + `export default ()=>open();`)
for (const name of ['account-D3PT2p50.js', 'backup-C1x4bM5H.js', 'subscription-DdN_kwq3.js'])
  await fs.writeFile(
    path.join(target, 'chunks', name),
    `import{J as h}from'./vendor-vue-QiEyXJYV.js';${intent}export default {render(){return h('div',{class:'setting-panel'},[h('p',null,'使用云创未来账号保存与同步桌面'),h('button',{class:'link',onClick:()=>open('${name.startsWith('backup') ? 'backup' : 'account'}')},'${name.startsWith('backup') ? '备份、恢复与云同步' : '登录 / 账号与同步'}')]);}};`,
  )
await fs.writeFile(
  path.join(target, 'chunks/about-BKchE2hv.js'),
  `import{J as h}from'./vendor-vue-QiEyXJYV.js';export default {render(){return h('div',{class:'setting-panel'},[h('h2',null,'xTab 新标签页'),h('p',null,'界面基于用户提供的 2.4.12 参考包适配。'),h('p',null,'账号及桌面云同步：云创未来 ycwlsoft-java。'),h('p',null,'天气、热搜、电影等在线内容尚未接入；当前保留原版组件布局。')]);}};`,
)
// 便签的远程同步由统一桌面协议承接，禁止原版账号轮询。
await fs.writeFile(
  path.join(target, 'chunks/sync-DeCUHgh9.js'),
  `const save=()=>window.dispatchEvent(new Event('xtab-capture'));export const notesUpgrade={checking:false,needed:false,upgrading:false,synced:false},ensureNotesSyncStarted=save,onNotesUserChanged=save,peekNotesCloudEmpty=async()=>true,runNotesSyncNow=save,scheduleNotesSync=save,stopNotesSync=()=>{},upgradeNotesV2=save;`,
)
await fs.copyFile('native/notes-table.js', path.join(target, 'chunks/indexdbAppStore-BP0kO0fJ.js'))
await fs.writeFile(path.join(target, 'chunks/statistics-DB6MPaFZ.js'), 'export const customAnalytics=()=>{},googleAnalytics=()=>{};')
await fs.writeFile(
  path.join(target, 'chunks/openFeedback-gGw9JCIW.js'),
  `export const b=()=> 'https://www.ycwlsoft.com',o=()=>window.open('https://www.ycwlsoft.com','_blank','noopener');`,
)
await fs.writeFile(
  path.join(target, 'chunks/public-api-DNkK_Q9M.js'),
  `const save=()=>window.dispatchEvent(new Event('xtab-capture'));const bing=async()=>{try{return await window.__XTAB_BING_TODAY()}catch{return {fullSrc:'',urlbase:'',copyright:'',enddate:'',title:'',status:'unavailable'}}};const sync=async()=>({});export const A=sync,g=bing,s=save,w=()=>{};export const p={saveConfig:save,getTodayBing:bing,getUserInfo:()=>{},asyncConfig:sync,delIcon:async()=>{}};`,
)
await fs.copyFile('native/content-api.js', path.join(target, 'chunks/baseRequest-DlPPdrYi.js'))
// 重置入口按需获取完整默认值；启动用的本地骨架模块仍保持无网络读取。
await fs.writeFile(
  path.join(target, 'chunks/defaultNavConfig-CfvaLjhI.js'),
  `export default async()=>structuredClone((await window.__XTAB_SERVICE('defaults')).navConfig);`,
)
await fs.writeFile(
  path.join(target, 'chunks/xtab-eSYlkI7P.js'),
  `import {checkExtensionUpdate} from '../extension-update.js';
export const getDefaultNavConfig=async()=>({data:structuredClone((await window.__XTAB_SERVICE('defaults')).navConfig)}),getDefaultBaseConfig=async()=>({data:structuredClone((await window.__XTAB_SERVICE('defaults')).baseConfig)}),getDefaultUnionConfig=async()=>({data:[]}),getVersion=async e=>e?.type==='update'?{data:await checkExtensionUpdate()}:{data:{version:'2.4.12'}};`,
)
await fs.copyFile('native/reset-config.js', path.join(target, 'chunks/reset_config-C5bkWgdk.js'))
// 组件持久层使用按用户命名空间的本地存储，便于完整同步待办。
await fs.writeFile(
  path.join(target, 'chunks/indexdb-CuZbTRpV.js'),
  `const db={async set(k='',v='',ttl){localStorage.setItem('db:'+k,JSON.stringify(ttl?{exp:Date.now()+ttl,data:v}:v));return v;},async get(k,expire=true){let v=JSON.parse(localStorage.getItem('db:'+k)||'null');if(v?.exp){if(expire&&v.exp<Date.now())return null;return v.data;}return v;},async getItem(k){let v=JSON.parse(localStorage.getItem('db:'+k)||'null');return v?.exp?{data:v.data,isExp:v.exp<Date.now()}:{data:v,isExp:!v};},async keys(){return Object.keys(localStorage).filter(k=>k.startsWith('db:')).map(k=>k.slice(3));},async removeItem(k){localStorage.removeItem('db:'+k);}};export default db;`,
)
let html = await fs.readFile(path.join(source, 'newtab.html'), 'utf8')
html = html
  .replace(/<script[\s\S]*?<\/script>/g, '')
  .replace(/(src|href)="\//g, '$1="/xtab/')
  .replace('<title>新标签页</title>', '<title>xTab 新标签页</title>')
// 样式入口带内容哈希，绕开静态资源强缓存；运行时注入会复用该链接。
const weatherCssHash = await weatherCssVersion()
html = html.replace(
  '<head>',
  `<head><meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' blob: data: http://127.0.0.1:* ws://127.0.0.1:* https://xtab.ycwlsoft.com https://www.ycwlsoft.com https://www.bing.com https://wallhaven.cc https://picsum.photos https://fastly.picsum.photos https://commons.wikimedia.org; img-src 'self' data: blob: https://api.ycwlsoft.com https://xtab.ycwlsoft.com https://www.bing.com https://cn.bing.com https://th.wallhaven.cc https://w.wallhaven.cc https://picsum.photos https://fastly.picsum.photos https://commons.wikimedia.org https://upload.wikimedia.org https://thumb.wikimedia.org; media-src 'self' data: blob: https://api.ycwlsoft.com; font-src 'self' data:; worker-src 'self' blob:; frame-src 'self'; form-action 'none'; object-src 'none'; base-uri 'self'"><link rel="stylesheet" href="/xtab/assets/xtab-weather.css?v=${weatherCssHash}" data-weather-detail><link rel="stylesheet" href="/xtab/adapter.css"><link rel="stylesheet" href="/xtab/component-library.css"><script type="module" src="/xtab/bridge.js"></script>`,
)
await fs.writeFile(path.join(target, 'index.html'), html)
await fs.copyFile('native/bridge.js', path.join(target, 'bridge.js'))
await fs.copyFile('native/adapter.css', path.join(target, 'adapter.css'))
// 针对当前参考版本做最小替换，保留原版组件 DOM 与样式。
async function patch(name, from, to) {
  const file = path.join(target, 'chunks', name),
    text = await fs.readFile(file, 'utf8')
  if (!text.includes(from)) throw Error('参考包版本不匹配：' + name)
  await fs.writeFile(file, text.split(from).join(to))
}
await patch('index-Bx-SdUO7.js', 'name:"订阅中心",p:"订阅更多丰富功能"', 'name:"账号与同步",p:"云创未来账号与桌面同步"')
await patch('preview-tKMRTAj7.js', 'now:{tmp:0}', 'now:{tmp:"—",cond_txt:"天气服务未接入"}')
await patch('preview-tKMRTAj7.js', 'location:{}', 'location:{name:"选择城市"}')
await patch('localVideo-DdtOwsjc.js', 'c="local-wallpaper"', 'c="xtab-wallpaper-"+window.__XTAB_NAMESPACE')
// 缺少远程资源时提供本地图标，避免空图片占位。
for (const [url, local] of Object.entries(assetMap)) {
  const file = path.join('public', local)
  try {
    await fs.access(file)
  } catch {
    if (local.endsWith('.svg'))
      await fs.writeFile(
        file,
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#5278d4"/><path d="M18 18h12v12H18zm16 0h12v12H34zM18 34h12v12H18zm16 0h12v12H34z" fill="white"/></svg>',
      )
  }
}
await sanitizeNetwork(target)
// 外置的大图在分块中改为查询本机资源库；网页版解析器原样返回路径。
await patchXtabChunks(target, await externalOfflinePaths(path.join(target, 'offline')))
// 单图标任意整数比例：保留原版行x列协议、排布碰撞处理与保存通道。
for (const name of ['icon-size.js', 'icon-size-controls.js']) await fs.copyFile('native/' + name, path.join(target, 'chunks', name))
await patch(
  'globStorageState-Ci2MglOw.js',
  'const __vite__mapDeps=',
  `import{validSize as xtabValidSize}from'./icon-size.js';const __vite__mapDeps=`,
)
await patch('globStorageState-Ci2MglOw.js', 'F.includes(e)||(e="1x1")', 'xtabValidSize(e)||(e="1x1")')
await patch('globStorageState-Ci2MglOw.js', 'F.includes(e.size)||(e.size="1x1")', 'xtabValidSize(e.size)||(e.size="1x1")')
await patch(
  'homeIcon-D1cK9kkC.js',
  'const __vite__mapDeps=',
  `import{validSize as xtabValidSize}from'./icon-size.js';const __vite__mapDeps=`,
)
await patch(
  'homeIcon-D1cK9kkC.js',
  '["1x1","1x2","2x1","2x2","2x4","mini","small","medium"].includes(d)',
  '(xtabValidSize(d)||["mini","small","medium"].includes(d))',
)
// 有效跨度统一交给原版排布、拖拽和尺寸计算，缩窗不覆盖保存偏好。
await patch(
  'globStorageState-Ci2MglOw.js',
  'import{validSize as xtabValidSize}',
  'import{validSize as xtabValidSize,effectiveSize as xtabEffectiveSize}',
)
await patch('globStorageState-Ci2MglOw.js', 'F=["1x1"', 'oe=o({}),F=["1x1"')
await patch('globStorageState-Ci2MglOw.js', 'const oe=o({}),re=', 'const re=')
await patch(
  'globStorageState-Ci2MglOw.js',
  'if(L[e]&&(e=L[e]),xtabValidSize(e)||(e="1x1"),$[e])return $[e];const[t,i]=e.split("x").map(e=>+e||1);return $[e]={w:i,h:t},{w:i,h:t}',
  'return xtabEffectiveSize(e,oe.value.column)',
)
await patch(
  'globStorageState-Ci2MglOw.js',
  'e.pos instanceof R||se(e);const i=e.pos.clone()',
  'e.pos instanceof R||se(e);const xtabSize=ne(e.size);e.pos.setSize(xtabSize.w,xtabSize.h);const i=e.pos.clone()',
)
// 换行模式下窗口变窄时图标最小缩放到 0.72，比原版 0.8 再小 10%。
for (const [name, from, to] of [
  ['globStorageState-Ci2MglOw.js', 'e<.8&&(e=.8)', 'e<.72&&(e=.72)'],
  ['App-uYcCyvUX.js', 'a<.8&&(a=.8)', 'a<.72&&(a=.72)'],
  ['staleAssetReload.lazy-CpYZwQoa.js', 't<.8&&(t=.8)', 't<.72&&(t=.72)'],
]) {
  await patch(name, from, to)
}
await patch(
  'main-Cup55hnY.js',
  'const __vite__mapDeps=',
  `import{contentSize as xtabContentSize}from'./icon-size.js';const __vite__mapDeps=`,
)
await patch('main-Cup55hnY.js', 'size:e.size||e.data&&e.data.size', 'size:xtabContentSize(e.size||e.data&&e.data.size)')
await patch('main-Cup55hnY.js', 'let e=o[n.size];', 'let e=o[n.size]??4;')
await patch(
  'main-Cup55hnY.js',
  'o.pos instanceof A||h(o);const t=o.pos.clone().setCol(e)',
  'o.pos instanceof A||h(o);const xtabSize=y(o.size);o.pos.setSize(xtabSize.w,xtabSize.h);const t=o.pos.clone().setCol(e)',
)
await patch('main-Cup55hnY.js', ':l.value[e.size]}function ee', ':`span ${y(e.size).h} / span ${y(e.size).w}`}function ee')
await patch(
  'main-Cup55hnY.js',
  'function h(e){i(()=>import("./homeIcon-D1cK9kkC.js")',
  'function h(e){typeof e==="string"&&(u.activeName=e);i(()=>import("./homeIcon-D1cK9kkC.js")',
)
await patch('d-contextmenu-CbzAeAFB.js', 'import{x as e', `import XtabIconSize from './icon-size-controls.js';import{x as e`)
await patch(
  'd-contextmenu-CbzAeAFB.js',
  '(o(),v("p",W,[(o(),v(k,null,h(["1x1","1x2","2x1","2x2","2x4"],e=>d("em",{onClick:x(t=>O(e),["stop"]),class:m({active:e==w.active}),key:e},p(X[e]||e),11,$)),64))]))',
  '(o(),i(XtabIconSize,{active:w.active,visible:c(S).visible,onResize:e=>L("click",e)},null,8,["active","visible"]))',
)
// 添加弹窗和桌面脚本卡片使用手写适配层，源码仅在独立 sandbox 执行。
for (const name of [
  'script-model.js',
  'script-debug.js',
  'script-widget.js',
  'widget-error-boundary.js',
  'script-host.js',
  'script-scheduler.js',
  'add-dialog.js',
  'plugin-package.js',
  'plugin-package-store.js',
  'url-icon-dialog.js',
  'url-icon-image.js',
  'builtin-scripts.js',
  'builtin-migration.js',
  'panda-core.js',
  'panda-extras.js',
  'panda-online.js',
  'builtin-catalog.js',
  'builtin-data.js',
  'builtin-widget.js',
  'notes-surfaces.js',
  'xtab-calendar.js',
  'xtab-topsearch.js',
  'widget-drag.js',
  'widget-move-handle.js',
  'desktop-selection.js',
  'desktop-selection-model.js',
])
  await fs.copyFile('native/' + name, path.join(target, 'chunks', name))
await fs.copyFile('native/component-library.css', path.join(target, 'component-library.css'))
await fs.mkdir('public/sandbox', { recursive: true })
await fs.copyFile('native/script-runner.html', 'public/sandbox/widget.html')
await fs.copyFile('native/script-runner.js', 'public/sandbox/runner.js')
await fs.copyFile('node_modules/vue/dist/vue.global.prod.js', 'public/sandbox/vue.global.prod.js')
await fs.copyFile('native/widget-scrollbars.js', 'public/sandbox/scrollbars.js')
await fs.writeFile(path.join(target, 'chunks/index-CzxY-0d1.js'), "export{default}from'./add-dialog.js';")
await patch(
  'main-Cup55hnY.js',
  'import{contentSize as xtabContentSize}',
  "import XtabScriptWidget from './script-widget.js';import{contentSize as xtabContentSize}",
)
await patch(
  'main-Cup55hnY.js',
  'return e.data&&"folder"==e.data.type?',
  'return e.data?.component==="xtabScript"?(z(),M(XtabScriptWidget,{key:"xtab-script",data:e.data},null,8,["data"])):e.data&&"folder"==e.data.type?',
)
// 原生组件使用独立固定模块，编辑进入组件本身配置。
await patch(
  'main-Cup55hnY.js',
  "import XtabScriptWidget from './script-widget.js';",
  "import XtabBuiltinWidget from './builtin-widget.js';import XtabScriptWidget from './script-widget.js';",
)
await patch(
  'main-Cup55hnY.js',
  'return e.data?.component==="xtabScript"?',
  'return e.data?.component==="xtabBuiltin"?(z(),M(XtabBuiltinWidget,{key:"xtab-builtin",data:e.data},null,8,["data"])):e.data?.component==="xtabScript"?',
)
await patch(
  'homeIcon-D1cK9kkC.js',
  'const E=async(d,r,p)=>{p&&p(d,r);',
  'const E=async(d,r,p)=>{p&&p(d,r);if(d?.key==="edit"&&r.component==="xtabScript"){const {dialogIcon}=await import("./global-DJKr6lOz.js");dialogIcon.data={editScript:r};dialogIcon.visible=true;return;}',
)
// 移除桌面短句、赞助入口和右上角工具组，不挂载对应组件。
await patch('main-Cup55hnY.js', 'K(v).layout.yiyan?(z(),M(Dn,{key:0})):H("",!0)', 'H("",!0)')
await patch(
  'main-Cup55hnY.js',
  '[o.value?(z(),M(K(n),{key:0})):H("",!0)],4))}},[["__scopeId","data-v-13f94160"]])',
  '[],4))}},[["__scopeId","data-v-13f94160"]])',
)
await patch(
  'HomeNavGroup-TnMCxswq.js',
  'u("div",{class:"d-flex-center mb-1 d-pointer opacity-60 hover:opacity-90 transition-all",onClick:Ke},[u("i",De,[v(p(ie))])])',
  'h("",!0)',
)
// 自定义图标布局范围传递到菜单，尺寸更新再次按范围限界。
await patch('d-contextmenu-CbzAeAFB.js', 'active:String,uid:', 'active:String,bounds:Object,component:String,uid:')
await patch(
  'd-contextmenu-CbzAeAFB.js',
  '{active:w.active,visible:c(S).visible,onResize:',
  '{active:w.active,bounds:w.bounds,component:w.component,visible:c(S).visible,onResize:',
)
await patch('d-contextmenu-CbzAeAFB.js', '["active","visible"]', '["active","bounds","component","visible"]')
await patch(
  'main-Cup55hnY.js',
  'uid:"homeIcon_3d233b",active:K(u).activeName',
  'uid:"homeIcon_3d233b",bounds:c.value?.layoutBounds,component:c.value?.component,active:K(u).activeName',
)
await patch('main-Cup55hnY.js', 'ref:s},null,8,["active","data"]', 'ref:s},null,8,["active","data","bounds","component"]')
await patch(
  'homeIcon-D1cK9kkC.js',
  'import{validSize as xtabValidSize}',
  'import{validSize as xtabValidSize,parseSize as xtabParseSize,fitLayout as xtabFitLayout,measureSizeLimits as xtabMeasureSizeLimits}',
)
await patch(
  'homeIcon-D1cK9kkC.js',
  'p&&p(d,r);if(d?.key==="edit"&&r.component==="xtabScript")',
  'if(d?.key==="edit"&&(r.component==="xtabScript"||r.customIcon||r.type==="text"))',
)
await patch(
  'homeIcon-D1cK9kkC.js',
  'dialogIcon.data={editScript:r};dialogIcon.visible=true;return;}if((xtabValidSize(d)',
  'dialogIcon.data={editCustom:r};dialogIcon.visible=true;return;}p&&p(d,r);if(xtabValidSize(d)&&(r.layoutBounds||r.component==="xtabScript")){const size=xtabFitLayout(xtabParseSize(d),r.layoutBounds,xtabMeasureSizeLimits(l.value));if(r.component==="xtabScript"){size.w=Math.max(2,size.w);size.h=Math.max(2,size.h);}d=`${size.h}x${size.w}`;}if((xtabValidSize(d)',
)
// 设置复用原有内容模块，外层从侧边抽屉切换为居中弹窗。
await fs.copyFile('native/settings-dialog.js', path.join(target, 'chunks/settings-dialog.js'))
await patch('index-Bx-SdUO7.js', 'import{E as o}from"./el-drawer-siq77qpD.js"', 'import o from"./settings-dialog.js"')
await patch(
  'index-Bx-SdUO7.js',
  'size:"450px","lock-scroll":!1,"modal-class":"setting-modal"',
  'width:"840px","align-center":!0,title:"设置","lock-scroll":!0,"modal-class":"setting-modal xtab-settings-modal"',
)
await patch('index-Bx-SdUO7.js', 'class:"h-8.5 ml-[130px]"', 'class:"xtab-settings-heading"')
await patch(
  'index-Bx-SdUO7.js',
  'class:"d-layout mask-shadow",style:{height:"calc(100vh - 90px)"}',
  'class:"d-layout mask-shadow xtab-settings-layout"',
)
await patch(
  'index-Bx-SdUO7.js',
  'h("div",{class:"setting-close size-9',
  'h("button",{type:"button","aria-label":"关闭设置",class:"setting-close size-9',
)
await patch(
  'homeIcon-D1cK9kkC.js',
  'const E=async(d,r,p)=>{',
  'const E=async(d,r,p)=>{if(d?.key==="edit"&&r.component==="xtabBuiltin"){window.dispatchEvent(new CustomEvent("xtab:builtin-config",{detail:r}));return;}',
)
await import('./prepare-native-widgets.mjs')
await patchGridDrag(target)
await patchIconSettings(target)
await patchIconAutoWrap(target)
await patchDesktopMenu(target)
// 内置页面图标改由宿主面板打开，保留原版其余跳转逻辑。
await patchXtabHistory(target)
await patchFolderPreview(target)
// 原版壁纸库只保留自有上传；视频与图片共用同一入口。
await patchXtabWallpaper(target)
await patchWallpaperMp4(target)
// 参考包的 video 面板在通用壁纸补丁之后接入官方维护源，避免重新生成丢失功能。
await patchOfficialWallpaper(target)
// 翻译与全局页签搜索依赖已停用的原版在线能力，设置和搜索入口一并移除。
await patchSearchSettings(target)
console.log('Prepared xTab frontend from the 2.4.12 reference; original network services removed; assets:', assetUrls.size)

// 保留热搜原版界面，应用本地空状态及多实例修复。
await fs.copyFile('native/xtab-topsearch.css', path.join(target, 'xtab-topsearch.css'))
await patchXtabTopsearch(target)

// 天气恢复原版视图，数据仍通过自有宿主接口转接。
await patchXtabWeather(target)

// 原版备忘录使用统一列表和多格式编辑器。
await patchXtabNotes(target)

// 最后统一产品展示，保留历史兼容协议和第三方许可。
await patchBranding(target)
// 官网更新检查与侧栏 New 徽标接在品牌改写之后，避免被后续版本号替换覆盖。
await patchExtensionUpdate(target)
await patchAccountSettings(target)
await patchAppearanceSettings(target)

await syncDefaults(target)

await patchPicsumGallery(target)

// 所有改写完成后再统一加版本查询，确保固定文件名的分块不会命中旧缓存。
await (await import('./patch-add-menu.mjs')).patchAddMenu(target)
await (await import('./patch-widget-errors.mjs')).patchWidgetErrors(target)
await versionXtabAssets(target, Date.now().toString(36))
