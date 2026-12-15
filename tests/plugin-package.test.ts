import { expect, it } from 'vitest'
// @ts-expect-error 打包工具是原生 Node ESM，复用它产生独立的标准 CRC 夹具。
import { crc32 } from '../tools/build-browser-packages.mjs'
import {
  decryptPluginPackage,
  inlinePluginAssets,
  isEncryptedPackage,
  parsePluginPackage,
  readPluginPackage,
} from '../native/plugin-package.js'

/** 构造标准 zip，包含真实 CRC，供损坏字段和解压限制用例使用。 */
async function buildZip(
  files: [string, string][],
  method: 0 | 8 = 0,
  descriptor: false | 'signed' | 'unsigned' = false,
): Promise<Uint8Array> {
  const encoder = new TextEncoder()
  const locals: Uint8Array[] = []
  const centrals: Uint8Array[] = []
  let offset = 0
  for (const [name, text] of files) {
    const raw = encoder.encode(text)
    const data =
      method === 8
        ? new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer())
        : raw
    const fileName = encoder.encode(name)
    const local = new Uint8Array(30 + fileName.length + data.length + (descriptor ? (descriptor === 'signed' ? 16 : 12) : 0))
    const localView = new DataView(local.buffer)
    localView.setUint32(0, 0x04034b50, true)
    localView.setUint16(4, 20, true)
    localView.setUint16(6, descriptor ? 0x0808 : 0x0800, true)
    localView.setUint16(8, method, true)
    localView.setUint32(14, crc32(raw), true)
    localView.setUint32(18, data.length, true)
    localView.setUint32(22, raw.length, true)
    localView.setUint16(26, fileName.length, true)
    local.set(fileName, 30)
    local.set(data, 30 + fileName.length)
    if (descriptor) {
      localView.setUint32(14, 0, true)
      localView.setUint32(18, 0, true)
      localView.setUint32(22, 0, true)
      let start = 30 + fileName.length + data.length
      if (descriptor === 'signed') {
        localView.setUint32(start, 0x08074b50, true)
        start += 4
      }
      localView.setUint32(start, crc32(raw), true)
      localView.setUint32(start + 4, data.length, true)
      localView.setUint32(start + 8, raw.length, true)
    }
    locals.push(local)

    const central = new Uint8Array(46 + fileName.length)
    const centralView = new DataView(central.buffer)
    centralView.setUint32(0, 0x02014b50, true)
    centralView.setUint16(4, 20, true)
    centralView.setUint16(6, 20, true)
    centralView.setUint16(8, descriptor ? 0x0808 : 0x0800, true)
    centralView.setUint16(10, method, true)
    centralView.setUint32(16, crc32(raw), true)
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

const manifest = JSON.stringify({
  name: '测试插件',
  version: '1.2.3',
  description: '校验插件包',
  size: '1x2',
  category: '工具',
  entry: 'main.js',
})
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

it('无 manifest 的组件包从脚本头部推断元信息，并继续拒绝路径穿越', async () => {
  const bare = await buildZip([
    [
      'main.js',
      [
        '// ==UserScript==',
        '// @name 纯脚本组件',
        '// @description 只有脚本和资源',
        '// @version 2.1.0',
        '// @category 工具',
        '// @size 2x3',
        '// @author 我',
        '// ==/UserScript==',
        'root.textContent="ok";',
      ].join('\n'),
    ],
    ['assets/a.txt', 'A'],
  ])
  const plugin = await readPluginPackage(new File([bare as unknown as BlobPart], 'bare.zip'))
  expect(plugin).toMatchObject({ name: '纯脚本组件', version: '2.1.0', category: '工具', size: '2x3', entry: 'main.js', files: 2 })
  // 根目录只有一个脚本时也能作为入口。
  const single = await buildZip([['widget.mjs', '// ==UserScript==\n// @name 单文件\n// @description 推断\n// ==/UserScript==\n']])
  expect((await readPluginPackage(new File([single as unknown as BlobPart], 'single.zip'))).name).toBe('单文件')
  const unsafe = await buildZip([
    ['manifest.json', manifest],
    ['../main.js', main],
  ])
  await expect(readPluginPackage(new File([unsafe as unknown as BlobPart], 'bad.zip'))).rejects.toThrow('不安全路径')
})

const withAsset = '// ==UserScript==\n// @name 资源组件\n// ==/UserScript==\nroot.innerHTML=`<img src="./assets/logo.txt">`;'
it('解析包内资源并在运行时替换为本地 data 地址', async () => {
  const zip = await buildZip([
    ['manifest.json', manifest],
    ['main.js', withAsset],
    ['assets/logo.txt', 'LOCAL-ASSET'],
    ['assets/nested/data.json', '{"ok":true}'],
  ])
  const parsed = await parsePluginPackage(zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer)
  expect(parsed.entry).toBe('main.js')
  expect(parsed.assets.map((asset) => asset.path)).toEqual(['assets/logo.txt', 'assets/nested/data.json'])
  const inlined = inlinePluginAssets(parsed.files, parsed.source)
  expect(inlined.inlined).toBe(1)
  expect(inlined.code).toContain('data:text/plain;base64,' + btoa('LOCAL-ASSET'))
  expect(inlined.code).not.toContain('./assets/logo.txt')
  const plugin = await readPluginPackage(new File([zip as unknown as BlobPart], 'plugin.zip'))
  expect(plugin.assets).toHaveLength(2)
})

it('闭源包按插件标识派生密钥解密，非加密包原样返回', async () => {
  const plain = new TextEncoder().encode('zip-bytes')
  const encrypted = await encrypt('p1', plain)
  expect(isEncryptedPackage(bufferOf(encrypted))).toBe(true)
  expect(new Uint8Array(await decryptPluginPackage('p1', bufferOf(encrypted)))).toEqual(plain)
  expect(isEncryptedPackage(bufferOf(plain))).toBe(false)
  expect(new Uint8Array(await decryptPluginPackage('p1', bufferOf(plain)))).toEqual(plain)
  await expect(decryptPluginPackage('p2', bufferOf(encrypted))).rejects.toThrow('解密失败')
})

/** 测试用加密：与后台保持同一魔数、IV 长度与密钥派生。 */
async function encrypt(pluginKey: string, plain: Uint8Array): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('xtab-plugin-package-v1:' + pluginKey))
  const key = await crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt'])
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, tagLength: 128 }, key, bufferOf(plain)))
  const out = new Uint8Array(4 + iv.length + cipher.length)
  out.set([0x58, 0x54, 0x50, 0x31])
  out.set(iv, 4)
  out.set(cipher, 16)
  return out
}

/** 复制为独立 ArrayBuffer，避开 Node 与 DOM 的 ArrayBufferLike 类型收窄。 */
function bufferOf(bytes: Uint8Array): ArrayBuffer {
  return bytes.slice().buffer as ArrayBuffer
}

/** 定位真实目录项，测试只修改要攻击的 ZIP 字段。 */
function zipHeaders(zip: Uint8Array) {
  const view = new DataView(zip.buffer)
  const end = zip.length - 22
  const central = view.getUint32(end + 16, true)
  return { view, end, central }
}

it('拒绝伪造小体积的 deflate 解压炸弹', async () => {
  const zip = await buildZip(
    [
      ['manifest.json', manifest],
      ['main.js', 'a'.repeat(5 * 1024 * 1024 + 1)],
    ],
    8,
  )
  const { view, central } = zipHeaders(zip)
  const second = central + 46 + 'manifest.json'.length
  const local = view.getUint32(second + 42, true)
  view.setUint32(second + 24, 1, true)
  view.setUint32(local + 22, 1, true)
  await expect(parsePluginPackage(bufferOf(zip)).then(() => 'accepted')).rejects.toThrow('5 MB')
})

it.each(['main.js', './main.js', '.\\main.js'])('拒绝规范化后重复的路径 %s', async (name) => {
  const zip = await buildZip([
    ['manifest.json', manifest],
    ['main.js', main],
    [name, 'overwritten'],
  ])
  await expect(parsePluginPackage(bufferOf(zip))).rejects.toThrow('重复')
})

it.each(['assets/a\u0000.txt', 'assets/x:y.txt', 'assets//x.txt', 'assets/./x.txt'])('拒绝存在歧义的路径 %s', async (name) => {
  const zip = await buildZip([
    ['manifest.json', manifest],
    ['main.js', main],
    [name, 'asset'],
  ])
  await expect(parsePluginPackage(bufferOf(zip))).rejects.toThrow('不安全路径')
})

it.each([
  ['本地名称', (view: DataView, central: number) => view.setUint8(view.getUint32(central + 42, true) + 30, 120)],
  ['本地压缩方式', (view: DataView) => view.setUint16(8, 8, true)],
  ['本地大小', (view: DataView) => view.setUint32(22, 1, true)],
  [
    '加密标记',
    (view: DataView, central: number) => {
      view.setUint16(6, 0x801, true)
      view.setUint16(central + 8, 0x801, true)
    },
  ],
  [
    '符号链接',
    (view: DataView, central: number) => {
      view.setUint16(central + 4, 0x314, true)
      view.setUint32(central + 38, 0xa1ff0000, true)
    },
  ],
  ['多磁盘', (view: DataView, _central: number, end: number) => view.setUint16(end + 4, 1, true)],
  ['目录长度', (view: DataView, _central: number, end: number) => view.setUint32(end + 12, 1, true)],
  ['文件数据 CRC', (view: DataView) => view.setUint8(30 + 'manifest.json'.length + 10, 88)],
] as const)('拒绝损坏或不一致的 ZIP：%s', async (_name, mutate) => {
  const zip = await buildZip([
    ['manifest.json', manifest],
    ['main.js', main],
  ])
  const { view, central, end } = zipHeaders(zip)
  mutate(view, central, end)
  await expect(parsePluginPackage(bufferOf(zip))).rejects.toThrow()
})

it('目录也计入 200 个条目限制', async () => {
  const files: [string, string][] = [
    ['manifest.json', manifest],
    ['main.js', main],
  ]
  for (let index = 0; index < 199; index++) files.push([`dir${index}/`, ''])
  await expect(parsePluginPackage(bufferOf(await buildZip(files)))).rejects.toThrow('200')
})

it('拒绝总解压体积超过 20 MB 的压缩包', async () => {
  const files: [string, string][] = [
    ['manifest.json', manifest],
    ['main.js', main],
  ]
  for (let index = 0; index < 4; index++) files.push([`asset${index}.txt`, 'a'.repeat(5 * 1024 * 1024)])
  await expect(parsePluginPackage(bufferOf(await buildZip(files, 8)))).rejects.toThrow('20 MB')
})

it.each(['signed', 'unsigned'] as const)('接受使用 %s 数据描述符的流式 ZIP 和空目录', async (descriptor) => {
  const zip = await buildZip(
    [
      ['manifest.json', manifest],
      ['main.js', main],
      ['assets/', ''],
    ],
    8,
    descriptor,
  )
  const parsed = await parsePluginPackage(bufferOf(zip))
  expect(parsed.source).toBe(main)
  expect(parsed.files.size).toBe(2)
  expect(parsed.total).toBe(new TextEncoder().encode(manifest + main).length)
})

it('拒绝目录伪装的解压载荷', async () => {
  const zip = await buildZip([
    ['manifest.json', manifest],
    ['main.js', main],
    ['assets/', 'hidden'],
  ])
  await expect(parsePluginPackage(bufferOf(zip))).rejects.toThrow('目录包含文件内容')
})

it('拒绝声明长度一致但实际输出不一致的 deflate 文件', async () => {
  const zip = await buildZip(
    [
      ['manifest.json', manifest],
      ['main.js', main],
    ],
    8,
  )
  const { view, central } = zipHeaders(zip)
  const second = central + 46 + 'manifest.json'.length
  const local = view.getUint32(second + 42, true)
  view.setUint32(second + 24, 1, true)
  view.setUint32(local + 22, 1, true)
  await expect(parsePluginPackage(bufferOf(zip))).rejects.toThrow('大小或 CRC')
})

it.each([{ entry: null }, { entry: '' }, { entry: 0 }, { entry: ['main.js'] }])('拒绝无效 manifest 入口类型 $entry', async ({ entry }) => {
  const zip = await buildZip([
    ['manifest.json', JSON.stringify({ name: 'test', entry })],
    ['main.js', main],
  ])
  await expect(parsePluginPackage(bufferOf(zip)).then(() => 'accepted')).rejects.toThrow('入口路径')
})

it('拒绝 ZIP 尾部垃圾、截断以及文件目录碰撞', async () => {
  const zip = await buildZip([
    ['manifest.json', manifest],
    ['main.js', main],
  ])
  const garbage = new Uint8Array(zip.length + 1)
  garbage.set(zip)
  await expect(parsePluginPackage(bufferOf(garbage))).rejects.toThrow()
  await expect(parsePluginPackage(bufferOf(zip.slice(0, -5)))).rejects.toThrow()
  const collision = await buildZip([
    ['manifest.json', manifest],
    ['main.js', main],
    ['main.js/', ''],
  ])
  await expect(parsePluginPackage(bufferOf(collision))).rejects.toThrow('重复')
})

it('拒绝 Unicode 路径别名扩展造成跨解析器路径歧义', async () => {
  const original = await buildZip([
    ['manifest.json', manifest],
    ['main.js', main],
  ])
  const { central } = zipHeaders(original)
  const insertion = central + 46 + 'manifest.json'.length
  const extra = new Uint8Array(13)
  const extraView = new DataView(extra.buffer)
  extraView.setUint16(0, 0x7075, true)
  extraView.setUint16(2, 9, true)
  extra[4] = 1
  extraView.setUint32(5, crc32(new TextEncoder().encode('manifest.json')), true)
  extra.set(new TextEncoder().encode('evil'), 9)
  const zip = new Uint8Array(original.length + extra.length)
  zip.set(original.subarray(0, insertion))
  zip.set(extra, insertion)
  zip.set(original.subarray(insertion), insertion + extra.length)
  const { view, end } = zipHeaders(zip)
  view.setUint16(central + 30, extra.length, true)
  view.setUint32(end + 12, view.getUint32(end + 12, true) + extra.length, true)
  await expect(parsePluginPackage(bufferOf(zip)).then(() => 'accepted')).rejects.toThrow('路径别名')
})

it.each([
  ['assets', 'assets/a.txt'],
  ['assets/a.txt', 'assets'],
])('拒绝文件祖先与子路径冲突 %j', async (first, second) => {
  const zip = await buildZip([
    ['manifest.json', manifest],
    ['main.js', main],
    [first, 'x'],
    [second, 'y'],
  ])
  await expect(parsePluginPackage(bufferOf(zip)).then(() => 'accepted')).rejects.toThrow('冲突')
})

it('拒绝长度超过服务端协议的资源路径', async () => {
  const zip = await buildZip([
    ['manifest.json', manifest],
    ['main.js', main],
    ['a'.repeat(1025), 'x'],
  ])
  await expect(parsePluginPackage(bufferOf(zip)).then(() => 'accepted')).rejects.toThrow('不安全路径')
})
