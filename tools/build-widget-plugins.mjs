import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildZip } from './build-browser-packages.mjs'
import { parsePluginPackage, readPluginPackage } from '../native/plugin-package.js'
import { scriptMetadata } from '../native/script-model.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const WIDGET_PACKAGES = { weather: '天气', calendar: '日历', news: '新闻', notes: '备忘录' }

/** 仅收集插件自身文件，拒绝符号链接，防止把外部归档或其他工程带入包内。 */
function entries(directory, base = directory) {
  return readdirSync(directory, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((item) => {
      const full = path.join(directory, item.name)
      if (item.isSymbolicLink()) throw Error('插件目录不允许符号链接：' + full)
      if (item.isDirectory()) return entries(full, base)
      if (!item.isFile()) throw Error('插件包含非普通文件：' + full)
      return [{ name: path.relative(base, full).split(path.sep).join('/'), data: readFileSync(full) }]
    })
}

/** 每包通过正式 ZIP 解析和元数据校验后，才写到用户指定的项目根目录。 */
export async function buildWidgetPlugins(root = ROOT) {
  const results = []
  for (const [id, name] of Object.entries(WIDGET_PACKAGES)) {
    const buffer = buildZip(entries(path.join(root, 'plugins', id)))
    const bytes = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)
    const parsed = await parsePluginPackage(bytes)
    const metadata = await readPluginPackage({ name: name + '.zip', arrayBuffer: async () => bytes })
    const script = scriptMetadata(metadata.source)
    if (metadata.name !== name || script.name !== name || script.size !== metadata.size) throw Error('插件元数据不一致：' + name)
    // 沙箱通过普通 Function 执行，不允许残留 ESM 或顶层 await。
    new Function(metadata.source)
    const output = path.join(root, name + '.zip')
    writeFileSync(output, buffer)
    results.push({ id, name, output, bytes: buffer.length, files: parsed.files.size })
  }
  return results
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const result of await buildWidgetPlugins()) console.log(`${result.name}.zip：${result.files} 个文件，${result.bytes} 字节`)
}
