import { referencePath } from './reference-path.mjs'
import fs from 'node:fs/promises'
import path from 'node:path'
import ts from 'typescript'

/** 旧参考包与已接入的交付组件统一替换为维护源，重复执行保持幂等。 */
export async function patchOfficialWallpaper(target = referencePath('public/xtab')) {
  const file = path.join(target, 'chunks/index-CnFXHz1c.js')
  let code = await fs.readFile(file, 'utf8')
  if (!code.includes('createOfficialWallpaper({')) {
    const root = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
    const matches = []
    /** 只定位 video 组件的包装调用，不依赖压缩后的变量名或函数长度。 */
    function visit(node) {
      if (ts.isCallExpression(node) && node.expression.getText(root) === 'Q') {
        const component = node.arguments[0]
        if (
          component &&
          ts.isObjectLiteralExpression(component) &&
          component.properties.some(
            (prop) =>
              ts.isPropertyAssignment(prop) &&
              prop.name.getText(root) === '__name' &&
              ts.isStringLiteral(prop.initializer) &&
              prop.initializer.text === 'video',
          )
        )
          matches.push(node)
      }
      ts.forEachChild(node, visit)
    }
    visit(root)
    if (matches.length !== 1) throw Error('官方壁纸组件结构已变化：应有且仅有一个 video 组件')
    const node = matches[0]
    code = code.slice(0, node.getStart(root)) + 'createOfficialWallpaper({Q,f,Ie,ne,ie,h,y,w,D,L,x,ke,C,lo,$})' + code.slice(node.end)
    code = 'import {createOfficialWallpaper} from "./official-wallpaper.js";\n' + code
    await fs.writeFile(file, code)
  }
  await fs.copyFile('native/official-wallpaper.js', path.join(target, 'chunks/official-wallpaper.js'))
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve('tools/patch-official-wallpaper.mjs')) await patchOfficialWallpaper()
