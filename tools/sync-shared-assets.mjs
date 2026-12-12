import fs from 'node:fs/promises'
import path from 'node:path'

// 正式构建只同步当前页面与独立插件沙箱需要的资源，不读取项目外参考包。
const copies = [
  ['native/asset-store.js', 'public/shared/asset-store.js'],
  ['native/script-runner.html', 'public/sandbox/widget.html'],
  ['native/script-runner.js', 'public/sandbox/runner.js'],
  ['native/widget-scrollbars.js', 'public/sandbox/scrollbars.js'],
  ['node_modules/vue/dist/vue.global.prod.js', 'public/sandbox/vue.global.prod.js'],
]
for (const [source, target] of copies) {
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.copyFile(source, target)
}
console.log('已同步当前页面共享模块与插件沙箱')
