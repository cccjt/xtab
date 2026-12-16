import { expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { parsePluginPackage, readPluginPackage, inlinePluginAssets } from '../native/plugin-package.js'
import { scriptMetadata } from '../native/script-model.js'
// @ts-expect-error 打包工具是原生 Node ESM。
import { buildZip, crc32 } from '../tools/build-browser-packages.mjs'
// @ts-expect-error 插件打包清单是原生 Node ESM。
import { WIDGET_PACKAGES } from '../tools/build-widget-plugins.mjs'

/** 从源码目录收集插件文件；ZIP 不再随仓库交付，测试改为在内存中按同一规则打包。 */
function sourceEntries(directory: string, base = directory): { name: string; data: Buffer }[] {
  return fs
    .readdirSync(directory, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((item) => {
      const full = path.join(directory, item.name)
      if (item.isSymbolicLink()) throw Error('插件目录不允许符号链接：' + full)
      if (item.isDirectory()) return sourceEntries(full, base)
      if (!item.isFile()) throw Error('插件包含非普通文件：' + full)
      return [{ name: path.relative(base, full).split(path.sep).join('/'), data: fs.readFileSync(full) }]
    })
}

/** 源码目录打包后直接走实际导入解析器，验证源码、元数据、资源内联及 ZIP 校验值。 */
for (const [id, name] of Object.entries(WIDGET_PACKAGES)) {
  it(`${name} 源码目录打包后能够被正式插件协议导入`, async () => {
    const buffer = buildZip(sourceEntries(path.join('plugins', id)))
    const bytes = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer
    const parsed = await parsePluginPackage(bytes)
    const imported = await readPluginPackage(new File([bytes], `${name}.zip`))
    const metadata = scriptMetadata(imported.source)
    expect(imported.name).toBe(name)
    expect(metadata.name).toBe(name)
    expect(metadata.size).toBe(imported.size)
    expect(metadata.vue).toBe(true)
    expect(parsed.files.size).toBeLessThan(200)
    const entries = [...parsed.files.entries()].map(([file, data]: [string, Uint8Array]) => ({ name: file, data: Buffer.from(data) }))
    expect(buildZip(entries)).toEqual(buffer)
    for (const [file, data] of parsed.files) {
      expect(Buffer.from(data)).toEqual(fs.readFileSync(path.join('plugins', id, file)))
      if (/\.(?:js|css)$/.test(file)) {
        const source = new TextDecoder().decode(data)
        expect(source).not.toMatch(/(?:https?:\/\/127\.0\.0\.1|xtab-crx-reference|["'`]\/xtab\/)/)
      }
    }
    const code = inlinePluginAssets(parsed.files, imported.source).code
    expect(() => new Function(code)).not.toThrow()
    expect(code).not.toMatch(/\bGM_(?:getValue|setValue)\s*\(/)
    // 逐本地文件头解压并核对 CRC，避免仅因正式解析器未校验 CRC 而漏报损坏。
    let offset = 0
    while (buffer.readUInt32LE(offset) === 0x04034b50) {
      const length = buffer.readUInt32LE(offset + 18)
      const start = offset + 30 + buffer.readUInt16LE(offset + 26) + buffer.readUInt16LE(offset + 28)
      const data = inflateRawSync(buffer.subarray(start, start + length))
      expect(data.length).toBe(buffer.readUInt32LE(offset + 22))
      expect(crc32(data)).toBe(buffer.readUInt32LE(offset + 14))
      offset = start + length
    }
  }, 15000)
}
