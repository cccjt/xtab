import { referencePath } from './reference-path.mjs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { BUILTINS } from '../native/builtin-scripts.js'
import { patchBuiltinWidgets } from './patch-asset-externalization.mjs'

// 原生组件资源只从本地经过适配的固定版本生成，构建不联网取代码。
const target = referencePath('public/builtin')
await fs.mkdir(target, { recursive: true })
await fs.cp(referencePath('native/panda-vendor'), target, { recursive: true })
// 大图外置后，月相与恐龙贴图在运行时从本机资源库解析。
await patchBuiltinWidgets(path.join(target, 'assets/widgets-board-DoOa9tEK.js'))
for (const [source, name] of [
  ['builtin-runtime.js', 'runtime.js'],
  ['builtin-runtime.css', 'runtime.css'],
  ['widget-scrollbars.js', 'scrollbars.js'],
])
  await fs.copyFile('native/' + source, target + '/' + name)
const styles = (await fs.readdir(target + '/assets')).filter(
  (name) => name.endsWith('.css') && !['main-DrTXpBoU.css', 'fonts-DJG1WxSq.css'].includes(name),
)
await fs.writeFile(
  target + '/index.html',
  `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' https://api.ycwlsoft.com https://xtab.ycwlsoft.com blob: data:; img-src 'self' https://api.ycwlsoft.com https://xtab.ycwlsoft.com data: blob:; media-src 'self' blob: data:; font-src 'self' data:; worker-src 'self' blob:; frame-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'"><link rel="stylesheet" href="./assets/fonts-DJG1WxSq.css"><link rel="stylesheet" href="./assets/main-DrTXpBoU.css">${styles.map((name) => `<link rel="stylesheet" href="./assets/${name}">`).join('')}<link rel="stylesheet" href="./runtime.css"><title>内置组件</title></head><body><div id="root"></div><script type="module" src="./runtime.js"></script><script type="module" src="./scrollbars.js"></script></body></html>`,
)
// 原有独有组件也编译为固定函数；不再保存或执行可编辑源码。
const legacy = BUILTINS.filter((item) => ['calculator', 'countdown', 'timestamp', 'eat', '2048', 'dino', 'movieCalendar'].includes(item.id))
const functions = legacy.map((item) => {
  let source = item.source
    .replace(/^\/\/.*\n/gm, '')
    .replaceAll('GM_info', 'context.info')
    .replaceAll('GM_setValue', 'context.set')
    .replaceAll('GM_getValue', 'context.get')
    .replaceAll('GM_addStyle', 'context.style')
  source = source.replace("Function('\"use strict\";return ('+expression+')')()", 'calculate(expression)')
  return JSON.stringify(item.id) + ':function(context){' + source + '}'
})
const calculator = await fs.readFile('native/native-calculator.js', 'utf8')
await fs.writeFile(
  target + '/legacy-builtins.js',
  calculator +
    '\nconst builtins={' +
    functions.join(',') +
    '};\n' +
    `/** 旧独有组件的固定函数入口，状态仍纳入原生组件快照。 */
export function mountLegacyBuiltin(id,root,legacy,storage){const key='newtab:legacy:'+id;let state;try{state=JSON.parse(storage.getItem(key)||'null')||legacy.storage||{};}catch{state={};}builtins[id]?.({info:{data:legacy.data||{}},get:(key,fallback)=>state[key]??fallback,set:(field,value)=>{state[field]=value;storage.setItem(key,JSON.stringify(state));},style:css=>{const style=document.createElement('style');style.textContent=css;document.head.append(style);}});}
`,
)
console.log('Prepared fixed native widgets:', 26 + legacy.length)
