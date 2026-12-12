import { referencePath } from './reference-path.mjs'
import fs from 'node:fs/promises'
import path from 'node:path'

/**
 * 图标「自动换行」开关：关闭后当前分组所有条目排成一行，按可用宽度等比缩小，低于 24px 时横向滚动。
 * 仅调整桌面 IconGrid 的本地网格指标，文件夹弹窗继续使用原版全局列数与尺寸。
 */
export async function patchIconAutoWrap(target = referencePath('public/xtab')) {
  // 网格指标额外暴露自动换行开关，开关变化时触发原有深度监听重新计算。
  const storageFile = path.join(target, 'chunks/globStorageState-Ci2MglOw.js')
  let storage = await fs.readFile(storageFile, 'utf8')
  const metrics = 'oe.value={column:d,radius:n,size:s,x:r,y:o,width:'
  if (storage.includes(metrics))
    storage = storage.replace(metrics, 'oe.value={column:d,radius:n,size:s,x:r,y:o,autoWrap:t.autoWrap!==false,width:')
  else if (!storage.includes('autoWrap:t.autoWrap!==false')) throw Error('自动换行指标补丁锚点缺失')
  await fs.writeFile(storageFile, storage)

  const file = path.join(target, 'chunks/main-Cup55hnY.js')
  let code = await fs.readFile(file, 'utf8')
  if (code.includes('xtabSingleRowMetrics')) return

  const imp = /import\{contentSize as xtabContentSize\}from'\.\/icon-size\.js[^']*'/
  if (!imp.test(code)) throw Error('自动换行图标尺寸导入锚点缺失')
  code = code.replace(imp, (match) =>
    match.replace('contentSize as xtabContentSize}', 'contentSize as xtabContentSize,singleRowMetrics as xtabSingleRowMetrics}'),
  )

  // 只在 IconGrid 组件内换成本地单行指标，避免影响文件夹弹窗的独立排版。
  const start = code.indexOf('__name:"IconGrid"')
  const end = code.indexOf('__name:"', start + 30)
  if (start < 0 || end < 0) throw Error('自动换行 IconGrid 片段定位失败')
  let grid = code.slice(start, end)
  const anchor = 'C=S(()=>V.value&&String(d.value)===String(o.id)?o.data.map((e,n)=>({app:e,index:n})).filter(({app:e})=>W(e)):[]);'
  if (!grid.includes(anchor)) throw Error('自动换行计算属性锚点缺失')
  grid = grid.replaceAll('E.value', 'XE.value').replaceAll('K(E)', 'K(XE)')
  // 重排监听改为本地指标，尺寸或开关变化时按新的单行列数重新落位。
  if (!grid.includes('j(E,()=>{XE.value.column')) throw Error('自动换行重排监听锚点缺失')
  grid = grid.replace('j(E,()=>{XE.value.column', 'j(XE,()=>{XE.value.column')
  const metricsComputed =
    'const XE=S(()=>{const m=E.value;if(!m||m.autoWrap!==false)return m;let cols=0;for(const item of o.data||[])cols+=y(item.size).w;const row=xtabSingleRowMetrics({columns:cols,width:parseFloat(m.width)||0,size:m.size,gapX:m.x,gapY:m.y,radius:m.radius});return row?Object.assign(row,{autoWrap:false}):m;});'
  grid = grid.replace(anchor, anchor + metricsComputed)

  const styleOld =
    'style:q({"--app-grid-width":K(XE).width,"--app-grid-template-columns":K(XE).gridTemplateColumns,"--app-grid-auto-rows":K(XE).gridAutoRows})'
  if (!grid.includes(styleOld)) throw Error('自动换行网格样式锚点缺失')
  grid = grid.replace(
    styleOld,
    'style:q(Object.assign({"--app-grid-width":K(XE).width,"--app-grid-template-columns":K(XE).gridTemplateColumns,"--app-grid-auto-rows":K(XE).gridAutoRows},K(XE).autoWrap===false?{"--icon-size":K(XE).size+"px","--icon-radius":K(XE).radius+"px","--icon-gap-x":K(XE).y+"px","--icon-gap-y":K(XE).x+"px"}:{}))',
  )

  const classOld = 'class:"w-full h-full d-scrollbar-hide overflow-hidden overflow-y-auto icon-grid-scroll"'
  if (!grid.includes(classOld)) throw Error('自动换行滚动容器锚点缺失')
  grid = grid.replace(
    classOld,
    'class:J(["w-full h-full d-scrollbar-hide overflow-hidden overflow-y-auto icon-grid-scroll",{"xtab-no-wrap":K(XE).autoWrap===false}])',
  )

  await fs.writeFile(file, code.slice(0, start) + grid + code.slice(end))
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve('tools/patch-icon-autowrap.mjs')) await patchIconAutoWrap()
