import { referencePath } from './reference-path.mjs'
import fs from 'node:fs/promises'
import path from 'node:path'

/** 替换按百分比放大的旧文件夹预览，生成时保持同一独立布局实现。 */
export async function patchFolderPreview(target = referencePath('public/xtab')) {
  const file = path.join(target, 'chunks/main-Cup55hnY.js')
  let code = await fs.readFile(file, 'utf8')
  if (!code.includes("import XtabFolderPreview from './folder-preview.js';")) {
    const before = 'M(Pn,{key:0,data:e.data.children||[],size:o.size}'
    if (!code.includes(before)) throw Error('文件夹预览补丁锚点缺失')
    code =
      "import XtabFolderPreview from './folder-preview.js';\n" +
      code.replace(before, 'M(XtabFolderPreview,{key:0,data:e.data.children||[],size:o.size}')
    await fs.writeFile(file, code)
  }
  await fs.copyFile('native/folder-preview.js', path.join(target, 'chunks/folder-preview.js'))
  // 文件夹展开复用桌面组件渲染器，按自身跨度排版并响应容器宽度。
  const dialogFile = path.join(target, 'chunks/IconFolderDialog-rauPB0f1.js')
  let dialog = await fs.readFile(dialogFile, 'utf8')
  if (!dialog.includes('useFolderLayout')) {
    const replacements = [
      ['let J,Z,K,W=0;', 'const xtabFolderLayout=useFolderLayout(Q);let J,Z,K,W=0;'],
      ['gridTemplateRows:`repeat(auto-fill, ${p(T).size}px)`', 'gridAutoRows:`${p(T).size}px`'],
      ['class:"app-item icon-size-1x1 app-item-duration"', 'class:"app-item app-item-duration"'],
      ['style:m({width:`${p(T).size}px`,height:`${p(T).size}px`})', 'style:m(xtabFolderLayout(o.size))'],
      ['class:"app-item-icon",title:o&&o.name', 'class:"app-item-icon w-full h-full",title:o&&o.name'],
      ['v(k,{data:o||{}},null,8,["data"])', 'v(k,{data:o||{},size:o.size},null,8,["data","size"])'],
    ]
    for (const [before, after] of replacements) {
      if (!dialog.includes(before)) throw Error('文件夹组件布局补丁锚点缺失: ' + before)
      dialog = dialog.replace(before, after)
    }
    await fs.writeFile(dialogFile, "import {useFolderLayout} from './folder-dialog-layout.js';\n" + dialog)
  }
  const cssFile = path.join(target, 'assets/IconFolderDialog-DqBJJDkx.css')
  await fs.writeFile(cssFile, (await fs.readFile(cssFile, 'utf8')).replace('grid-area:unset!important', 'grid-area:auto'))
  for (const name of ['folder-dialog-layout.js', 'widget-layer.js']) await fs.copyFile('native/' + name, path.join(target, 'chunks', name))
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve('tools/patch-folder-preview.mjs')) await patchFolderPreview()
