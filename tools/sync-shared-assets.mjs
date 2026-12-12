import fs from 'node:fs/promises'
import path from 'node:path'
import { patchAddMenu } from './patch-add-menu.mjs'
import { patchWallpaperMedia } from './patch-wallpaper-media.mjs'
import { patchWidgetErrors } from './patch-widget-errors.mjs'

// 页面共享模块与入口只在 native 维护一份，构建前同步到 public，避免两处实现漂移。
const copies = [
  ['native/asset-store.js', 'public/shared/asset-store.js'],
  ['native/builtin-runtime.js', 'public/builtin/runtime.js'],
  ['native/network-policy.js', 'public/xtab/network-policy.js'],
  // 官网更新检查模块由版本接口动态导入，构建前同步到 xtab 运行目录。
  ['native/extension-update.js', 'public/xtab/extension-update.js'],
]

await fs.mkdir('public/shared', { recursive: true })
for (const [source, target] of copies) {
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.copyFile(source, target)
}

/** 只给相对 JS/CSS 引用追加统一版本，保留已有查询与片段。 */
function versionImports(text, version) {
  const versioned = (url) => {
    const hashIndex = url.indexOf('#')
    const hash = hashIndex < 0 ? '' : url.slice(hashIndex)
    const base = hashIndex < 0 ? url : url.slice(0, hashIndex)
    const queryIndex = base.indexOf('?')
    const pathname = queryIndex < 0 ? base : base.slice(0, queryIndex)
    const params = new URLSearchParams(queryIndex < 0 ? '' : base.slice(queryIndex + 1))
    params.set('v', version)
    return pathname + '?' + params.toString() + hash
  }
  return text
    .replace(
      /((?:from|import)\s*["'])(\.{1,2}\/[^"'?#]+?\.(?:js|css)(?:\?[^"'#]*)?(?:#[^"']*)?)(["'])/g,
      (_match, before, url, after) => before + versioned(url) + after,
    )
    .replace(
      /(import\s*\(\s*["'])(\.{1,2}\/[^"'?#]+?\.(?:js|css)(?:\?[^"'#]*)?(?:#[^"']*)?)(["']\s*\))/g,
      (_match, before, url, after) => before + versioned(url) + after,
    )
}

// bridge 的动态 import 必须与其余分块共用同一个版本参数，否则浏览器会执行两份模块，
// 触发 customElements 重复注册。版本号沿用现有分块，避免整目录缓存键同时变化。
const main = await fs.readFile('public/xtab/chunks/main-Cup55hnY.js', 'utf8')
const version = /\.js\?v=([\w-]+)/.exec(main)?.[1] || 'mxd517yx'
const bridge = await fs.readFile('native/bridge.js', 'utf8')
await fs.writeFile('public/xtab/bridge.js', versionImports(bridge, version))
// 脚本宿主及沙箱一起交付；完整 Vue 构建只在脚本声明需要时加载。
for (const name of [
  'script-model.js',
  'script-share.js',
  'script-debug.js',
  'script-desktop-debug.js',
  'script-host.js',
  'script-scheduler.js',
  'script-widget.js',
  'widget-error-boundary.js',
  'add-dialog.js',
  'plugin-package.js',
  'plugin-package-store.js',
  'code-scrollbars.js',
  'script-highlight.js',
  'url-icon-dialog.js',
  'url-icon-image.js',
  'settings-dialog.js',
  'icon-size-controls.js',
  'wallpaper-media.js',
  'builtin-migration.js',
]) {
  const source = await fs.readFile('native/' + name, 'utf8')
  await fs.writeFile('public/xtab/chunks/' + name, versionImports(source, version))
}
for (const [source, target] of [
  ['native/component-library.css', 'public/xtab/component-library.css'],
  ['native/script-runner.html', 'public/sandbox/widget.html'],
  ['native/script-runner.js', 'public/sandbox/runner.js'],
  ['node_modules/vue/dist/vue.global.prod.js', 'public/sandbox/vue.global.prod.js'],
])
  await fs.copyFile(source, target)
// 将新增的组件类型传到已有桌面尺寸菜单；只替换精确接线片段，可重复执行。
for (const [file, edits] of [
  [
    'd-contextmenu-CbzAeAFB.js',
    [
      ['active:String,bounds:Object,uid:', 'active:String,bounds:Object,component:String,uid:'],
      ['{active:w.active,bounds:w.bounds,visible:', '{active:w.active,bounds:w.bounds,component:w.component,visible:'],
      ['["active","bounds","visible"]', '["active","bounds","component","visible"]'],
    ],
  ],
  [
    'main-Cup55hnY.js',
    [
      // 隐藏编辑器时保留调试接收者，结束会话后恢复原有卸载行为。
      ['K(Ie).visible?(z(),M(K(u),{key:4}))', '(K(Ie).visible||K(Ie).keepAlive)?(z(),M(K(u),{key:4}))'],
      ['bounds:c.value?.layoutBounds,active:', 'bounds:c.value?.layoutBounds,component:c.value?.component,active:'],
      ['["active","data","bounds"]', '["active","data","bounds","component"]'],
    ],
  ],
  [
    'homeIcon-D1cK9kkC.js',
    [
      ['if(xtabValidSize(d)&&r.layoutBounds)', 'if(xtabValidSize(d)&&(r.layoutBounds||r.component==="xtabScript"))'],
      [
        'd=`${size.h}x${size.w}`;',
        'if(r.component==="xtabScript"){size.w=Math.max(2,size.w);size.h=Math.max(2,size.h);}d=`${size.h}x${size.w}`;',
      ],
    ],
  ],
]) {
  const filePath = 'public/xtab/chunks/' + file
  let source = await fs.readFile(filePath, 'utf8')
  for (const [before, after] of edits) {
    if (source.includes(after)) continue
    if (!source.includes(before)) throw Error('桌面尺寸接线未找到：' + file)
    source = source.replace(before, after)
  }
  await fs.writeFile(filePath, source)
}
await patchAddMenu('public/xtab')
await patchWallpaperMedia('public/xtab', version)
await patchWidgetErrors('public/xtab', version)
console.log(`已同步共享模块与脚本运行时（桌面版本 ${version}）`)
