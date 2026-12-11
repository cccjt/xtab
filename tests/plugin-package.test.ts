import { expect, it } from 'vitest'
import { readPluginPackage } from '../native/plugin-package.js'

/** 构造最小 zip：解析器只读取中央目录，CRC 可以留空。 */
async function buildZip(files: [string, string][], method: 0 | 8 = 0): Promise<Uint8Array> {
  const encoder = new TextEncoder()
  const locals: Uint8Array[] = []
  const centrals: Uint8Array[] = []
  let offset = 0
  for (const [name, text] of files) {
    const raw = encoder.encode(text)
    const data = method === 8 ? new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()) : raw
    const fileName = encoder.encode(name)
    const local = new Uint8Array(30 + fileName.length + data.length)
    const localView = new DataView(local.buffer)
    localView.setUint32(0, 0x04034b50, true)
    localView.setUint16(4, 20, true)
    localView.setUint16(6, 0x0800, true)
    localView.setUint16(8, method, true)
    localView.setUint32(18, data.length, true)
    localView.setUint32(22, raw.length, true)
    localView.setUint16(26, fileName.length, true)
    local.set(fileName, 30)
    local.set(data, 30 + fileName.length)
    locals.push(local)

    const central = new Uint8Array(46 + fileName.length)
    const centralView = new DataView(central.buffer)
    centralView.setUint32(0, 0x02014b50, true)
    centralView.setUint16(4, 20, true)
    centralView.setUint16(6, 20, true)
    centralView.setUint16(8, 0x0800, true)
    centralView.setUint16(10, method, true)
    centralView.setUint32(20, data.length, true)
    centralView.setUint32(24, raw.length, true)
    centralView.setUint16(28, fileName.length, true)
    centralView.setUint32(42, offset, true)
    central.set(fileName, 46)
    centrals.push(central)
    offset += local.length
  }
  const centralSize = centrals.reduce((total, item) => total + item.length, 0)
  const eocd = new Uint8Array(22)
  const eocdView = new DataView(eocd.buffer)
  eocdView.setUint32(0, 0x06054b50, true)
  eocdView.setUint16(8, files.length, true)
  eocdView.setUint16(10, files.length, true)
  eocdView.setUint32(12, centralSize, true)
  eocdView.setUint32(16, offset, true)
  const zip = new Uint8Array(offset + centralSize + eocd.length)
  let position = 0
  for (const item of [...locals, ...centrals, eocd]) {
    zip.set(item, position)
    position += item.length
  }
  return zip
}

const manifest = JSON.stringify({ name: '测试插件', version: '1.2.3', description: '校验插件包', size: '1x2', category: '工具', entry: 'main.js' })
const main = '// ==UserScript==\n// @name 测试插件\n// @description 校验插件包\n// ==/UserScript==\nroot.textContent="ok";'

it('解析插件包的 manifest 与入口脚本', async () => {
  const zip = await buildZip([
    ['manifest.json', manifest],
    ['main.js', main],
  ])
  const plugin = await readPluginPackage(new File([zip as unknown as BlobPart], 'plugin.zip'))
  expect(plugin).toMatchObject({
    name: '测试插件',
    version: '1.2.3',
    category: '工具',
    size: '2x1',
    entry: 'main.js',
    files: 2,
  })
  expect(plugin.source).toContain('@name 测试插件')
})

it('支持 deflate 压缩的插件包', async () => {
  const zip = await buildZip(
    [
      ['manifest.json', manifest],
      ['main.js', main],
    ],
    8,
  )
  const plugin = await readPluginPackage(new File([zip as unknown as BlobPart], 'plugin.zip'))
  expect(plugin.name).toBe('测试插件')
  expect(plugin.source).toContain('root.textContent')
})

it('拒绝缺少 manifest 或包含路径穿越的插件包', async () => {
  const noManifest = await buildZip([['main.js', main]])
  await expect(readPluginPackage(new File([noManifest as unknown as BlobPart], 'bad.zip'))).rejects.toThrow('manifest.json')
  const unsafe = await buildZip([
    ['manifest.json', manifest],
    ['../main.js', main],
  ])
  await expect(readPluginPackage(new File([unsafe as unknown as BlobPart], 'bad.zip'))).rejects.toThrow('不安全路径')
})
