import fs from 'node:fs/promises'
import path from 'node:path'
import ts from 'typescript'

/** Windows 索引或杀毒可能短暂占用刚复制的文件，写入失败时重试而不是中断生成。 */
async function writeFile(file, text) {
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      return await fs.writeFile(file, text)
    } catch (error) {
      if (!['UNKNOWN', 'EPERM', 'EBUSY'].includes(error.code) || attempt === 11) throw error
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
  }
}
/** 定位 AST 中明确的原版联网函数，版本变化时失败，避免静默漏删。 */
async function replaceFunction(file, contains, replacement) {
  const text = await fs.readFile(file, 'utf8'),
    root = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  let match
  function visit(node) {
    if (ts.isFunctionLike(node) && node.getText(root).includes(contains)) match = node
    ts.forEachChild(node, visit)
  }
  visit(root)
  if (!match) throw Error('找不到原版联网函数：' + file + ' / ' + contains)
  const output = typeof replacement === 'function' ? replacement(match) : replacement
  await writeFile(file, text.slice(0, match.getStart(root)) + output + text.slice(match.end))
}
/** 移除独立接口实现，保留原组件导出协议；资源 URL 使用本地占位，禁止第三方 CDN 回退。 */
export async function sanitizeNetwork(target) {
  const chunks = path.join(target, 'chunks')
  const offlineAssets = JSON.parse(await fs.readFile('native/offline-assets.json', 'utf8'))
  // 图片随仓库交付；生成脚本不访问 CDN，缺文件必须先修复资源包。
  for (const local of Object.values(offlineAssets)) await fs.access(path.join(target, local.slice('/itab/'.length)))
  const write = (name, text) => writeFile(path.join(chunks, name), text)
  await fs.copyFile('native/network-policy.js', path.join(target, 'network-policy.js'))
  await fs.copyFile('native/disabled-client.js', path.join(chunks, 'vendor-axios-DPPXISNf.js'))
  const disabled = `import{unavailable as unavailable}from'./vendor-axios-DPPXISNf.js';`
  await write(
    'stock-QKq4rpxY.js',
    disabled +
      `export const getStockInfo=unavailable,getStockKLine=unavailable,getStockMinute=unavailable,imageToStocks=unavailable,pushListApi=unavailable,stockSearchApi=unavailable;`,
  )
  await write('ossClient-BfsOBP7i.js', disabled + `export const ossUpload=unavailable;`)
  await write('jsonp-BfmRxsnm.js', disabled + `export const jsonp=unavailable;`)
  await write(
    'subscription-CFvFaxnM.js',
    `import{a as m,unavailable as u}from'./vendor-axios-DPPXISNf.js';export{m};export const a=u,b=u,c=u,d=u,e=u,f=u,g=u,p=u;`,
  )
  await write(
    'getClientId-Dak--7DJ.js',
    `// 移除旧签名、访客追踪与清空便签的旧登出逻辑。\nexport const L=()=>window.__XTAB_OPEN('account'),a=async()=>'',c=()=>false,g=()=> 'local';`,
  )
  await write(
    'Content-BylemkpV.js',
    `import{J as h}from'./vendor-vue-QiEyXJYV.js';export default {render(){return h('div',{class:'p-8'},'测速服务尚未接入云创未来服务端');}};`,
  )
  await write(
    'getMainColor-DpkWDS5O.js',
    `// 壁纸颜色使用本地默认值，不再向对象存储请求取色接口。\nexport default function(){document.body.style.setProperty('--img-bg','34,34,34');document.body.style.setProperty('--img-text','#fff');}`,
  )
  await write('getAudio-RmYdtgjl.js', `// 音频目录仅使用扩展内文件。\nexport const B='/itab/audio/';`)
  await write('ossImg-ClZ9ILTv.js', `// 本地图片无需对象存储缩放接口。\nexport const o=src=>src;`)
  await write(
    'overlay-BdcW4Q1m.js',
    `// 原版网页覆盖搜索依赖全站权限和后台脚本，已移除；快照只经宿主保存。\nconst no=async()=>false;export const checkAuthorized=no,enableOverlay=no,hasAllURLHostPermission=no,hasRequestBaiduHostPermission=no,isOverlayEnabled=()=>false,requestAuthorized=async()=>{throw Error('全站覆盖搜索未启用');},syncDataToChromeStorage=()=>window.dispatchEvent(new Event('xtab-capture'));`,
  )
  // 原包未包含 PDF CMap 和字体数据；明确失败，不用图片冒充二进制资源。
  for (const resource of ['cmaps/', 'standard_fonts/'])
    await replaceFunction(
      path.join(chunks, 'Content-C6DtyRH6.js'),
      'window.fetch(`https://files.itab.link/sdk/pdfjs/' + resource,
      `async fetch(){throw Error('PDF 字体资源尚未本地化，请等待云创未来服务接入');}`,
    )
  await replaceFunction(
    path.join(chunks, 'main-Cup55hnY.js'),
    'baidu_sugrec',
    'async function E(){e.panel.keyList=[];e.panel.showKeyWord=false;}',
  )
  await replaceFunction(
    path.join(chunks, 'globStorageState-Ci2MglOw.js'),
    'fetch("https://base.itab.link/itab/version")',
    't=>{localStorage.removeItem("use-chrome-search");G.value=false;e(false);}',
  )
  await replaceFunction(path.join(chunks, 'globStorageState-Ci2MglOw.js'), '"https://files.itab.link"', 'function Z(e){return e;}')
  // 外部图标探测属于远程接口，目录查找只使用已打包的本地网站图标。
  for (const name of ['CustomAdd-BiWusEPN.js', 'index-CzxY-0d1.js', 'popup-Br5LYaVo.js']) {
    await replaceFunction(
      path.join(chunks, name),
      'map(e=>`https://files.itab.link/${e}`)',
      (node) => `async function ${node.name?.text || ''}(){return [];}`,
    )
  }
  // 删除原版服务常量；未知原版相对路径不能被拼成自有服务的假接口。
  const constants = path.join(chunks, 'd-text-icon-Do2nJjph.js')
  await writeFile(
    constants,
    (await fs.readFile(constants, 'utf8'))
      .replaceAll('https://base.itab.link/', 'xtab-disabled:')
      .replaceAll('https://api.itab.link/', 'xtab-disabled:')
      .replaceAll('https://files.itab.link/', '/itab/'),
  )
  // 原版静态图片精确映射到离线包；未知动态图片使用中性占位，不能回退到远程接口。
  await writeFile(
    path.join(target, 'offline/unavailable.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="#8a94a6"/><path d="M17 45V19h30v26H17Zm3-3h24L34 29l-8 9-4-4-2 8Z" fill="#fff"/></svg>',
  )
  async function localize(dir) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name)
      if (entry.isDirectory()) await localize(file)
      else if (/\.(js|css|html)$/.test(file)) {
        let text = await fs.readFile(file, 'utf8')
        // 搜索图标由 key 动态生成，使用明确的本地映射，保留默认搜索框外观。
        const engines = Object.fromEntries(
          Object.entries(offlineAssets)
            .filter(([url]) => /\/itab\/search\/[^/]+\.svg$/.test(url))
            .map(([url, local]) => [path.basename(url, '.svg'), local]),
        )
        text = text.replace(
          /`https:\/\/files\.itab\.link\/itab\/search\/\$\{([^}]+)\}\.svg`/g,
          (_match, key) => `(${JSON.stringify(engines)}[${key}]||'/itab/offline/unavailable.svg')`,
        )
        text = text.replaceAll('(o=e.data).src.includes("files.itab.link")', '(o=e.data,false)')
        // 未随原包提供的两款在线字体回退到本地字体，不能把图片伪装成字体文件。
        text = text
          .replaceAll('https://files.itab.link/fonts/Bungee_Hairline.ttf', '/itab/webfont/TrainOne-Regular.woff')
          .replaceAll('https://files.itab.link/fonts/SFUI.ttc', '/itab/webfont/HarmonyOS_Sans.woff')
        text = text.replace(
          /https?:\/\/(?:files\.itab\.link|files\.codelife\.cc)\/[^\s"'`<>\\)]*/g,
          (url) => offlineAssets[url.split('?')[0]] || '/itab/offline/unavailable.svg',
        )
        await writeFile(file, text)
      }
    }
  }
  await localize(target)
}
