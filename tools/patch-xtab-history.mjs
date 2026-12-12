import { referencePath } from './reference-path.mjs'
import fs from 'node:fs/promises'
import path from 'node:path'

/**
 * 桌面里的内置页面图标（chrome://history 等）在网页版无法打开，
 * 扩展中 chrome.tabs.create 也会被浏览器拒绝；统一改为由宿主打开内置历史记录弹窗。
 */
export async function patchXtabHistory(target = referencePath('public/xtab')) {
  const file = path.join(target, 'chunks/urlTo-B-ZNaSf5.js')
  let code = await fs.readFile(file, 'utf8')
  if (code.includes('__XTAB_OPEN("history")')) return
  const anchor = 'const d=t();function m(t,m,c){'
  if (!code.includes(anchor)) throw Error('内置历史记录补丁锚点缺失')
  // 保留原有文件夹、组件与 xtab:// 分支，只在最前面拦截浏览器内置页面地址。
  code = code.replace(
    anchor,
    `const d=t();function m(t,m,c){/* 内置历史记录由宿主面板展示 */if(m&&typeof m.url==="string"&&/^chrome:\\/\\/history(?:[/?#]|$)/.test(m.url))return void window.__XTAB_OPEN("history");`,
  )
  await fs.writeFile(file, code)
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve('tools/patch-xtab-history.mjs')) await patchXtabHistory()
