import fs from 'node:fs/promises'
import path from 'node:path'

/** 拆分桌面添加入口，并将普通图片/文字图标编辑统一交给网址弹窗；可重复执行。 */
export async function patchAddMenu(target) {
  for (const [file, edits] of [
    [
      'HomeContextmenu-DaP3BUm0.js',
      [
        [
          '{name:"添加图标",key:"add",icon:"IconPlus"}',
          '{name:"添加图标",key:"add",icon:"IconPlus"},{name:"添加组件",key:"addComponent",icon:"IconGridDots"}',
        ],
        ['"add"==t)D();else if(', '"add"==t)D({mode:"icon"});else if("addComponent"==t)D();else if('],
      ],
    ],
    [
      'homeIcon-D1cK9kkC.js',
      [
        [
          'r.component==="xtabScript"||r.customIcon||r.type==="text"',
          'r.component==="xtabScript"||r.customIcon||r.type==="text"||r.type==="icon"',
        ],
      ],
    ],
  ]) {
    const filename = path.join(target, 'chunks', file)
    let source = await fs.readFile(filename, 'utf8')
    for (const [before, after] of edits) {
      if (source.includes(after)) continue
      if (!source.includes(before)) throw Error('添加入口接线未找到：' + file)
      source = source.replace(before, after)
    }
    await fs.writeFile(filename, source)
  }
}
