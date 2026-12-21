import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { transformWithEsbuild } from 'vite'

// 正式构建只同步当前页面与独立插件沙箱需要的资源，不读取项目外参考包。
// 沙箱 HTML 由下方按脚本内容哈希生成，这里只同步其脚本与依赖。
const copies = [
  ['native/asset-store.js', 'public/shared/asset-store.js'],
  ['native/script-runner.js', 'public/sandbox/runner.js'],
  ['native/widget-scrollbars.js', 'public/sandbox/scrollbars.js'],
  ['node_modules/vue/dist/vue.global.prod.js', 'public/sandbox/vue.global.prod.js'],
]
for (const [source, target] of copies) {
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.copyFile(source, target)
}
// 同一 ESM 源码供宿主导入，沙箱使用本地 IIFE；无需 Vue 或远程依赖。
const ui = await transformWithEsbuild(await fs.readFile('native/widget-ui.js', 'utf8'), 'widget-ui.js', {
  format: 'iife', globalName: 'XtabWidgetUI', target: 'es2022', minify: true,
})
await fs.writeFile('public/sandbox/ui.js', ui.code)
const tasks = await transformWithEsbuild(await fs.readFile('native/script-tasks.js', 'utf8'), 'script-tasks.js', {
  format: 'iife', globalName: 'XtabTasks', target: 'es2022', minify: true,
})
await fs.writeFile('public/sandbox/tasks.js', tasks.code)
const player = await transformWithEsbuild(await fs.readFile('native/widget-player.js', 'utf8'), 'widget-player.js', {
  format: 'iife', globalName: 'XtabPlayer', target: 'es2022', minify: true,
})
await fs.writeFile('public/sandbox/player.js', player.code)

// 沙箱脚本使用固定文件名且站点对 JS 设置 12 小时缓存；在 HTML 中附加内容哈希，部署后自动命中新脚本。
async function contentVersion(file) {
  return createHash('sha256').update(await fs.readFile(file)).digest('hex').slice(0, 12)
}
const runnerVersion = await contentVersion('native/script-runner.js')
const scrollbarsVersion = await contentVersion('native/widget-scrollbars.js')
const uiVersion = await contentVersion('public/sandbox/ui.js')
const tasksVersion = await contentVersion('public/sandbox/tasks.js')
const playerVersion = await contentVersion('public/sandbox/player.js')
// 统一使用 LF 输出，避免 Windows 检出时的 CRLF 被带入生成文件。
const sandboxHtml = (await fs.readFile('native/script-runner.html', 'utf8'))
  .replace(/\r\n/g, '\n')
  .replace('./runner.js', `./runner.js?v=${runnerVersion}`)
  .replace('./scrollbars.js', `./scrollbars.js?v=${scrollbarsVersion}`)
  .replace('./ui.js', `./ui.js?v=${uiVersion}`)
  .replace('./tasks.js', `./tasks.js?v=${tasksVersion}`)
  .replace('./player.js', `./player.js?v=${playerVersion}`)
await fs.writeFile('public/sandbox/widget.html', sandboxHtml)
console.log('已同步当前页面共享模块与插件沙箱')
