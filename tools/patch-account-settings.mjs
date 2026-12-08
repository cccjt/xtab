import fs from 'node:fs/promises'
import path from 'node:path'

/** 归并设置分类并同步生成资源，重复运行不会重复插入样式或菜单。 */
export async function patchAccountSettings(target) {
  // 自有账号无需旧版 GitHub 迁移检查；同时兼容浏览器缓存的旧入口，避免误弹绑定提示。
  const mainFile = path.join(target, 'chunks/main-Cup55hnY.js')
  const main = await fs.readFile(mainFile, 'utf8')
  await fs.writeFile(
    mainFile,
    main
      .replace(/,i\(\(\)=>import\("\.\/githubChecker-QsuFCS1Z\.js"\),__vite__mapDeps\(\[[\d,]+\]\)\)\.then\(e=>e\.checkGithub\(\)\)/g, '')
      .replace(/\r\n/g, '\n'),
  )
  await fs.writeFile(
    path.join(target, 'chunks/githubChecker-QsuFCS1Z.js'),
    '// 自有账号不使用 GitHub 登录或旧账号迁移绑定流程。\nexport async function checkGithub() {}\n',
  )
  const file = path.join(target, 'chunks/index-Bx-SdUO7.js')
  let code = await fs.readFile(file, 'utf8')
  for (const item of [
    '{name:"备份与恢复",p:"数据保存至云端，享受多设备同步",id:"backup"},',
    '{name:"重置设置",p:"恢复成默认设置",id:"reset"},',
  ])
    code = code.replace(item, '')
  code = code
    .replaceAll('p:"云创未来账号与桌面同步"', 'p:"账号登录、云同步、备份恢复与重置"')
    .replaceAll('{name:"个人信息",id:"account"}', '{name:"账号与同步",p:"账号登录、云同步、备份恢复与重置",id:"account"}')
  // 登录入口重复打开时仍切回账号分类，避免停留在上次选择的外观设置。
  code = code.replace('1==t&&(a.activeComp=', '(1==t||3==t)&&(a.activeComp=')
  // 去掉重复的顶部账号按钮和分隔线，统一使用账号分类并保持选中状态。
  code = code.replace(
    '{name:"账号与同步",p:"账号登录、云同步、备份恢复与重置",id:"subscription"}',
    '{name:"账号与同步",p:"账号登录、云同步、备份恢复与重置",id:"account"}',
  )
  const userStart = code.indexOf('h("p",{class:C(["setting-user"')
  if (userStart >= 0) {
    const tabsStart = code.indexOf('x(f,{modelValue:t.activeComp.id', userStart)
    if (tabsStart < 0) throw Error('设置账号按钮补丁缺少导航锚点')
    code = code.slice(0, userStart) + code.slice(tabsStart)
  }
  await fs.writeFile(file, code)
  // 合并后的账号分类使用独立标识，补齐对应本地图标，避免导航出现破图。
  await fs.copyFile(path.join(target, 'setting/icon_backup.svg'), path.join(target, 'setting/icon_account.svg'))
  // 分类和个人资料入口复用同一页面，保留原有登录与备份消息协议。
  await fs.copyFile('native/account-settings.js', path.join(target, 'chunks/account-settings.js'))
  for (const name of ['account-D3PT2p50.js', 'subscription-DdN_kwq3.js'])
    await fs.writeFile(path.join(target, 'chunks', name), "export {default} from './account-settings.js';\n")
  await fs.copyFile('native/account-settings.css', path.join(target, 'account-settings.css'))
  const entry = path.join(target, 'index.html')
  let html = await fs.readFile(entry, 'utf8')
  if (!html.includes('/itab/account-settings.css'))
    html = html.replace('</head>', '<link rel="stylesheet" href="/itab/account-settings.css">\n  </head>')
  await fs.writeFile(entry, html)
}
