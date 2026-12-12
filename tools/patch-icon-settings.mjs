import { referencePath } from './reference-path.mjs'
import fs from 'node:fs/promises'
import path from 'node:path'

/** 最大宽度设置整体前置，保留数据绑定；重置统一使用账号页已有入口。 */
export async function patchIconSettings(target = referencePath('public/xtab')) {
  const file = path.join(target, 'chunks/icon-D1J0ceWc.js')
  let code = await fs.readFile(file, 'utf8')
  // 为第二块图标样式面板添加独立间距标记，避免与最大宽度面板贴合。
  code = code.replace('const h={class:"setting-panel"}', 'const h={class:"setting-panel xtab-icon-style-panel"}')
  const start = code.indexOf('s[19]||(s[19]=p("h2"'),
    end = code.indexOf(',p("div",{onClick:z', start)
  const first = 'd("span",null,['
  if (!code.includes(first + 's[19]')) {
    if (start < 0 || end < 0 || !code.includes(first)) throw Error('图标最大宽度设置补丁锚点缺失')
    const section = code.slice(start, end).replace('class:"mt20 setting-li-sub"', 'class:"setting-li-sub"')
    code = code.slice(0, start - 1) + code.slice(end)
    code = code.replace(first, first + section + ',')
  }
  // 编译模板的优化 children 必须是 VNode，裸 null 会令图标页及后续分类切换崩溃。
  const reset = 'p("div",{onClick:z,class:"setting-panel ac mt10",style:{padding:"0px 16px",color:"#ff5a5d"}},"重置图标布局")'
  code = code.replace(reset, 'g("",!0)').replace(',null]))}});export{k as default};', ',g("",!0)]))}});export{k as default};')
  await fs.writeFile(file, code)
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve('tools/patch-icon-settings.mjs')) await patchIconSettings()
