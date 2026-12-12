import { referencePath } from './reference-path.mjs'
import fs from 'node:fs/promises'
import path from 'node:path'

/** 只同步“时间与搜索框”骨架；完整配置由服务端下发，构建产物不再内置默认桌面。 */
export async function syncDefaults(target = referencePath('public/xtab')) {
  const defaults = JSON.parse(await fs.readFile('src/bootstrap-defaults.json', 'utf8'))
  // 原版重置入口优先使用宿主传入的服务端默认配置，没有配置时才退回骨架。
  await fs.writeFile(
    path.join(target, 'chunks/native-defaults.js'),
    `const fallback=${JSON.stringify(defaults)};\nexport default globalThis.__XTAB_DEFAULTS||fallback;\n`,
  )
  // 旧构建可能留下完整默认文件，生成时清理，避免被误当成运行时数据。
  await fs.rm(path.join(target, 'defaults.json'), { force: true })
  const file = path.join(target, 'chunks/globStorageState-Ci2MglOw.js'),
    source = await fs.readFile(file, 'utf8')
  const start = source.indexOf('},h=') + 4,
    end = source.indexOf(',d=Object.freeze')
  if (start < 4 || end < start) throw Error('默认设置模块结构已变化，请核对重置入口')
  await fs.writeFile(file, source.slice(0, start) + JSON.stringify(defaults.baseConfig) + source.slice(end))
}
