import { referencePath } from './reference-path.mjs'
import fs from 'node:fs/promises'
import path from 'node:path'

/**
 * 接入官网更新检查并修正侧栏 New 徽标。
 *
 * 原版侧栏把 getVersion 返回的对象直接与版本字符串比较，结果恒为真，徽标一直显示；
 * 这里改为读取 updateAvailable，并把徽标链接从首页改到 xTab 产品页。
 * 版本接口统一由 native/extension-update.js 请求官网，关于页复用同一结果。
 */
export async function patchExtensionUpdate(target = referencePath('public/xtab')) {
  const chunks = path.join(target, 'chunks')

  // 版本接口：非 update 调用保持原返回结构，update 调用交给官网检查模块。
  const apiFile = path.join(chunks, 'xtab-eSYlkI7P.js')
  let api = await fs.readFile(apiFile, 'utf8')
  if (!api.includes('checkExtensionUpdate')) {
    const matched = /getVersion=async\(\)=>\(\{data:\{version:'([^']+)'\}\}\)/.exec(api)
    if (!matched) throw Error('版本接口模板未找到：xtab-eSYlkI7P.js')
    const version = matched[1]
    api = api.replace(
      matched[0],
      `getVersion=async e=>e?.type==='update'?{data:await checkExtensionUpdate()}:{data:{version:'${version}'}}`,
    )
    api = `import {checkExtensionUpdate} from '../extension-update.js';\n${api}`
    await fs.writeFile(apiFile, api)
  }

  // 侧栏徽标：找到包含旧比较逻辑的 index-*.js，替换判断与跳转地址。
  let sidebarName = ''
  let sidebar = ''
  for (const name of await fs.readdir(chunks)) {
    if (!/^index-.*\.js$/.test(name)) continue
    const text = await fs.readFile(path.join(chunks, name), 'utf8')
    if (text.includes('isNewVersion=t.data&&t.data>') || text.includes('isNewVersion=!!(t.data&&t.data.updateAvailable)')) {
      sidebarName = name
      sidebar = text
      break
    }
  }
  if (!sidebarName) throw Error('侧栏更新判断未找到：index-*.js')

  const before = 'n({type:"update"}).then(t=>{let e=c.split(".").join("");a.isNewVersion=t.data&&t.data>e})'
  const after = 'n({type:"update"}).then(t=>{a.isNewVersion=!!(t.data&&t.data.updateAvailable)})'
  const applied = 'a.isNewVersion=!!(t.data&&t.data.updateAvailable)'
  if (sidebar.includes(applied)) {
    // 已接入过，重复执行保持幂等，便于发版时再跑一次版本同步。
  } else if (sidebar.includes(before)) {
    sidebar = sidebar.replace(before, after)
  } else if (sidebar.includes('a.isNewVersion=t.data&&t.data>e')) {
    // 压缩变量名变化时保留最小替换，避免整段匹配失败。
    sidebar = sidebar.replace('a.isNewVersion=t.data&&t.data>e', applied)
  } else {
    throw Error('侧栏更新判断片段不匹配：' + sidebarName)
  }

  const badge = 'href:"https://www.ycwlsoft.com/"'
  const product = 'href:"https://www.ycwlsoft.com/products/xtab"'
  if (sidebar.includes(badge)) sidebar = sidebar.replace(badge, product)
  else if (!sidebar.includes(product)) throw Error('侧栏 New 徽标链接未找到：' + sidebarName)

  await fs.writeFile(path.join(chunks, sidebarName), sidebar)
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve('tools/patch-extension-update.mjs')) {
  await patchExtensionUpdate()
}
