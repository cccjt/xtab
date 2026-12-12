import { referencePath } from './reference-path.mjs'
import fs from 'node:fs/promises'
import path from 'node:path'

// 在共用 Icon 外层隔离异常，覆盖脚本、内置组件、异步组件及文件夹中的条目。
export async function patchWidgetErrors(target = referencePath('public/xtab'), version = 'v1118') {
  const mainFile = path.join(target, 'chunks/main-Cup55hnY.js')
  let main = await fs.readFile(mainFile, 'utf8')
  if (!main.includes('const On=withWidgetBoundary(XtabRawIcon)')) {
    const start = 'Rn=new Map,On={__name:"Icon"'
    const end = '}}};function Cn()'
    if (!main.includes(start) || !main.includes(end)) throw Error('组件错误隔离补丁锚点缺失')
    main =
      `import{withWidgetBoundary}from'./widget-error-boundary.js?v=${version}';\n` +
      main
        .replace(start, 'Rn=new Map,XtabRawIcon={__name:"Icon"')
        .replace(end, '}}};const On=withWidgetBoundary(XtabRawIcon);function Cn()')
    await fs.writeFile(mainFile, main)
  }
  // 时钟和搜索框可能被隐藏或延迟挂载，委托事件避免对空节点绑定监听器。
  const startupFile = path.join(target, 'chunks/index-CvkvpQjR.js')
  let startup = await fs.readFile(startupFile, 'utf8')
  const before =
    'document.querySelector(".xtab-date").addEventListener("click",()=>{p()}),document.querySelector("#app-search-wrap").addEventListener("click",()=>{p()})'
  const after = 'document.addEventListener("click",event=>{if(event.target?.closest?.(".xtab-date, #app-search-wrap"))p()})'
  if (!startup.includes(after)) {
    if (!startup.includes(before)) throw Error('桌面空节点监听补丁锚点缺失')
    startup = startup.replace(before, after)
  }
  startup = startup
    .replace('document.querySelector("#searchInput").focus()', 'document.querySelector("#searchInput")?.focus()')
    .replace('return o.offsetHeight*(e-t)', 'return (o?.offsetHeight||0)*(e-t)')
  await fs.writeFile(startupFile, startup)
}
