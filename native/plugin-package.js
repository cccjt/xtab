/**
 * 读取插件包（zip）：只解析中央目录，支持 store / deflate，入口固定为 manifest 声明的脚本。
 * 包内资源暂不映射到沙箱，只校验路径安全并统计数量。
 */
const MAX_FILES = 200
const MAX_FILE = 5 * 1024 * 1024
const MAX_TOTAL = 20 * 1024 * 1024
const CATEGORIES = new Set(['效率', '生活', '资讯', '工具', '开发', '娱乐'])
const SIZE = /^[1-9]\d{0,2}x[1-9]\d{0,2}$/

/** 把「2 1」「2×1」这类宽高写法转换成桌面协议的 1x2；缺省为 2 1。 */
function normalizeSize(value) {
  const text = String(value || '').trim().replace(/[×*,\s]+/g, 'x').toLowerCase()
  const match = /^(\d{1,2})x(\d{1,2})$/.exec(text)
  if (!match) return '1x2'
  return `${match[2]}x${match[1]}`
}

/** 从 zip 名称读取中央目录；EOCD 只扫描末尾 64 KB 注释区。 */
function centralDirectory(view, buffer) {
  let eocd = -1
  for (let i = buffer.byteLength - 22; i >= Math.max(0, buffer.byteLength - 22 - 65_536); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw Error('不是有效的 zip 插件包')
  const count = view.getUint16(eocd + 10, true)
  const offset = view.getUint32(eocd + 16, true)
  if (count === 0xffff || offset === 0xffffffff) throw Error('暂不支持 zip64 插件包')
  if (!count) throw Error('插件包为空')
  if (count > MAX_FILES) throw Error('插件包文件数量超过 200 个')
  const entries = []
  let pointer = offset
  for (let i = 0; i < count; i++) {
    if (view.getUint32(pointer, true) !== 0x02014b50) throw Error('插件包目录已损坏')
    const flags = view.getUint16(pointer + 8, true)
    const method = view.getUint16(pointer + 10, true)
    const compressed = view.getUint32(pointer + 20, true)
    const uncompressed = view.getUint32(pointer + 24, true)
    const nameLength = view.getUint16(pointer + 28, true)
    const extraLength = view.getUint16(pointer + 30, true)
    const commentLength = view.getUint16(pointer + 32, true)
    const local = view.getUint32(pointer + 42, true)
    const name = new TextDecoder(flags & 0x800 ? 'utf-8' : 'utf-8').decode(new Uint8Array(buffer, pointer + 46, nameLength))
    entries.push({ name, method, compressed, uncompressed, local, directory: name.endsWith('/') })
    pointer += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

/** 校验包内路径，禁止绝对路径、盘符与路径穿越。 */
function safePath(name) {
  if (!name || name.startsWith('/') || name.startsWith('\\') || /^[A-Za-z]:/.test(name)) return false
  const parts = name.replace(/\\/g, '/').split('/')
  return !parts.some((part) => part === '..')
}

/** 读取单个条目并解压；总解压量在 read 时累计限制。 */
async function readEntry(view, buffer, entry, total) {
  if (entry.directory) return { bytes: new Uint8Array(0), total }
  if (entry.compressed > MAX_FILE * 4 || entry.uncompressed > MAX_FILE) throw Error('插件包单文件超过 5 MB')
  total += entry.uncompressed
  if (total > MAX_TOTAL) throw Error('插件包解压后超过 20 MB')
  if (view.getUint32(entry.local, true) !== 0x04034b50) throw Error('插件包文件头已损坏')
  const nameLength = view.getUint16(entry.local + 26, true)
  const extraLength = view.getUint16(entry.local + 28, true)
  const start = entry.local + 30 + nameLength + extraLength
  if (start + entry.compressed > buffer.byteLength) throw Error('插件包内容不完整')
  const data = new Uint8Array(buffer, start, entry.compressed)
  if (entry.method === 0) return { bytes: data, total }
  if (entry.method !== 8) throw Error('插件包使用了不支持的压缩方式')
  if (typeof DecompressionStream !== 'function') throw Error('当前浏览器不支持解压插件包')
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer())
  return { bytes, total }
}

/** 生成缺失的 UserScript 头部，让单文件脚本可以直接在沙箱运行。 */
function withHeader(source, manifest) {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  if (text.startsWith('// ==UserScript==')) return text
  const version = typeof manifest.version === 'string' && /^\d{1,3}(?:\.\d{1,3}){0,2}$/.test(manifest.version) ? manifest.version : '1.0.0'
  return [
    '// ==UserScript==',
    '// @name ' + String(manifest.name || '未命名插件').slice(0, 60),
    '// @description ' + String(manifest.description || '来自插件包').slice(0, 500),
    '// @version ' + version,
    '// @author ' + String(manifest.author || '插件作者').slice(0, 40),
    '// ==/UserScript==',
    '',
    text,
  ].join('\n')
}

/** 解析插件包并返回可直接保存/发布的字段。 */
export async function readPluginPackage(file) {
  if (!file || typeof file.arrayBuffer !== 'function') throw Error('插件包读取失败')
  const buffer = await file.arrayBuffer()
  const view = new DataView(buffer)
  const entries = centralDirectory(view, buffer)
  for (const entry of entries) if (!safePath(entry.name)) throw Error('插件包包含不安全路径：' + entry.name)

  let total = 0
  const files = new Map()
  for (const entry of entries) {
    if (entry.directory) continue
    const result = await readEntry(view, buffer, entry, total)
    total = result.total
    files.set(entry.name.replace(/\\/g, '/').replace(/^\.\//, ''), result.bytes)
  }
  if (!files.size) throw Error('插件包为空')

  const manifestBytes = files.get('manifest.json')
  if (!manifestBytes) throw Error('插件包缺少 manifest.json')
  let manifest
  try {
    manifest = JSON.parse(new TextDecoder('utf-8').decode(manifestBytes).replace(/^\uFEFF/, ''))
  } catch {
    throw Error('manifest.json 不是有效的 JSON')
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw Error('manifest.json 结构无效')

  const entryName = String(manifest.entry || manifest.main || 'main.js').replace(/\\/g, '/')
  if (!safePath(entryName)) throw Error('插件入口路径无效')
  const mainBytes = files.get(entryName)
  if (!mainBytes) throw Error('插件包缺少入口文件 ' + entryName)

  const name = String(manifest.name || file.name.replace(/\.zip$/i, '')).trim()
  if (!name) throw Error('manifest.json 缺少插件名称')
  const description = String(manifest.description || '').trim() || '通过插件包上传的 xTab 组件'
  const category = CATEGORIES.has(String(manifest.category)) ? String(manifest.category) : '工具'
  const size = normalizeSize(manifest.size || manifest.recommendedSize)
  const version = typeof manifest.version === 'string' ? manifest.version.slice(0, 20) : '1.0.0'
  const source = withHeader(new TextDecoder('utf-8').decode(mainBytes), { ...manifest, name, description, version })
  return {
    name: name.slice(0, 60),
    description: description.slice(0, 500),
    category,
    size,
    version,
    source,
    files: files.size,
    entry: entryName,
  }
}
