import fs from 'node:fs/promises'
import path from 'node:path'
/** 独立补丁可重复执行，不需重建或覆盖其他已修改组件。 */
export async function patchPicsumGallery(target) {
  const file = path.join(target, 'chunks/index-CnFXHz1c.js')
  let code = await fs.readFile(file, 'utf8')
  if (!code.includes('Picsum:createPicsumGallery')) {
    if (!code.includes('Wallhaven:Vo,')) throw Error('壁纸组件注册位置已变化')
    code =
      'import {createPicsumGallery} from "./picsum-gallery.js";\n' +
      code.replace(
        'Wallhaven:Vo,',
        'Picsum:createPicsumGallery({ref:f,h:x},lo),Commons:createPicsumGallery({ref:f,h:x},lo,{direct:true}),Mixed:createPicsumGallery({ref:f,h:x},lo,{mixed:true}),Wallhaven:Vo,',
      )
    await fs.writeFile(file, code)
  }
  await fs.copyFile('native/picsum-gallery.js', path.join(target, 'chunks/picsum-gallery.js'))
}
