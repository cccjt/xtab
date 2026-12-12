import { referencePath } from './reference-path.mjs'
import fs from 'node:fs/promises'
import path from 'node:path'

/** 精简桌面菜单，整行与右侧图标执行同一布局切换动作。 */
export async function patchDesktopMenu(target = referencePath('public/xtab')) {
  // 单图标右键菜单移除全主页编辑入口，保留图标编辑与尺寸调整。
  const mainFile = path.join(target, 'chunks/main-Cup55hnY.js')
  const main = await fs.readFile(mainFile, 'utf8')
  await fs.writeFile(mainFile, main.replace('{name:"编辑主页",key:"batchEdit",icon:"IconSubtitlesEdit"},', ''))
  const file = path.join(target, 'chunks/HomeContextmenu-DaP3BUm0.js')
  let code = await fs.readFile(file, 'utf8')
  // 换壁纸直接打开壁纸库，而不是随机换一张。
  code = code
    .replace(
      'import{setDialogIcon as D,settingHandle as O}from"./global-DJKr6lOz.js";',
      'import{setDialogIcon as D,settingHandle as O,setDialogApp as SD}from"./global-DJKr6lOz.js";',
    )
    .replace('"switchWallpaper"==t)M();', '"switchWallpaper"==t)SD({component:"wallpaper",insetType:"component"});')
  await fs.writeFile(file, code)
  if (code.includes('/* xtab desktop menu */')) return
  const first = '"switchWallpaper"===e.key?',
    last = ':"sortIcons"===e.key?'
  const start = code.indexOf(first),
    end = code.indexOf(last, start)
  if (start < 0 || end < 0) throw Error('桌面壁纸菜单补丁锚点缺失')
  // 壁纸整行保留更换动作，不再展示下载与收藏按钮。
  code = code.slice(0, start) + first + '(t(),o("span",K,[d(u(e.name)+" ",1),v("i",oe,[j(_(XtabPhoto))])]))' + code.slice(end)
  code = code
    .replace('{name:"本地搜索",key:"search",icon:"HomeContextmenuSearch"},', '')
    .replace('{name:"立即备份",key:"backups",icon:"IconCloudUpload"},', '')
  code = code.replace('onClick:t=>ue(e.key,e.name)', 'onClick:t=>ue(e.key==="sortIcons"?"switchSortIcons":e.key,e.name)')
  code = code.replace('Q.value?"自由布局":"自动整理"', 'Q.value?"自由布局":"固定布局"')
  code = code.replace('Q.value?"开启自由布局":"关闭自由布局"', 'Q.value?"切换为自由布局":"切换为固定布局"')
  code = code.replace(
    'H.value.icon.autoSort?"已关闭自由布局":"已开启自由布局"',
    'H.value.icon.autoSort?"已切换为固定布局":"已切换为自由布局"',
  )
  code = '/* xtab desktop menu */\nimport{I as XtabPhoto}from"./IconPhoto-DkKpmMbR.js";\n' + code
  await fs.writeFile(file, code)
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve('tools/patch-desktop-menu.mjs')) await patchDesktopMenu()
