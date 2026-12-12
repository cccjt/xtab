/**
 * 插件包（zip）解析、闭源解密与资源内联。
 *
 * 包结构固定为 `manifest.json` + `entry` 声明的入口脚本 + 任意相对路径资源。
 * 开发者始终写相对路径；运行时把源码里出现过的资源替换为本机 data 地址，
 * 动态拼出的路径通过沙箱 `GM_readFile` 按需读取，整包缓存在本机 IndexedDB，断网可用。
 */
const MAX_FILES = 200
const MAX_FILE = 5 * 1024 * 1024
const MAX_TOTAL = 20 * 1024 * 1024
const MAX_BYTES = 20 * 1024 * 1024
const MAX_INLINE = 16 * 1024 * 1024
const CATEGORIES = new Set(['效率', '生活', '资讯', '工具', '开发', '娱乐'])
const SIZE = /^[1-9]\d{0,2}x[1-9]\d{0,2}$/
const PACKAGE_SEED = 'xtab-plugin-package-v1:'
const PACKAGE_MAGIC = [0x58, 0x54, 0x50, 0x31]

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

/** 校验包内路径，禁止绝对路径、盘符与路径穿越；同时统一反斜杠与 ./ 前缀。 */
function safePath(name) {
  if (!name || name.startsWith('/') || name.startsWith('\\') || /^[A-Za-z]:/.test(name)) return false
  const parts = name.replace(/\\/g, '/').split('/')
  return !parts.some((part) => part === '..')
}

/** 统一资源键：反斜杠转正斜杠，去掉开头的 ./。 */
function assetKey(name) {
  return name.replace(/\\/g, '/').replace(/^\.\//, '')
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

/** 按扩展名推断 MIME；未知类型保留二进制，避免图片被当成纯文本。 */
export function fileMime(name) {
  const ext = /\.([A-Za-z0-9]+)$/.exec(String(name || ''))?.[1].toLowerCase() || ''
  const table = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
    avif: 'image/avif', svg: 'image/svg+xml', ico: 'image/x-icon', bmp: 'image/bmp',
    woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', eot: 'application/vnd.ms-fontobject',
    css: 'text/css', json: 'application/json', txt: 'text/plain', md: 'text/markdown',
    csv: 'text/csv', xml: 'application/xml', html: 'text/html', htm: 'text/html',
    mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4',
    mp4: 'video/mp4', webm: 'video/webm', pdf: 'application/pdf',
    js: 'text/javascript', mjs: 'text/javascript', wasm: 'application/wasm',
  }
  return table[ext] || 'application/octet-stream'
}

/** 字节转 base64，分块避免大文件触发参数过多。 */
export function bytesToBase64(bytes) {
  let text = ''
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(text)
}

/** 资源转 data 地址；用于运行前内联，不写入源码文件本身。 */
export function bytesToDataUrl(name, bytes) {
  return 'data:' + fileMime(name) + ';base64,' + bytesToBase64(bytes)
}

/** 解析完整插件包：返回入口源码、全部文件与资源清单。 */
export async function parsePluginPackage(buffer) {
  if (!(buffer instanceof ArrayBuffer) || !buffer.byteLength) throw Error('插件包读取失败')
  const bytes = new Uint8Array(buffer)
  if (bytes.byteLength > MAX_BYTES) throw Error('插件包不能超过 20 MB')
  const view = new DataView(buffer)
  const entries = centralDirectory(view, buffer)
  for (const entry of entries) if (!safePath(entry.name)) throw Error('插件包包含不安全路径：' + entry.name)

  let total = 0
  const files = new Map()
  for (const entry of entries) {
    if (entry.directory) continue
    const result = await readEntry(view, buffer, entry, total)
    total = result.total
    files.set(assetKey(entry.name), result.bytes)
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

  const entryPath = assetKey(String(manifest.entry || manifest.main || 'main.js'))
  if (!safePath(entryPath)) throw Error('插件入口路径无效')
  const mainBytes = files.get(entryPath)
  if (!mainBytes) throw Error('插件包缺少入口文件 ' + entryPath)
  const assets = [...files.entries()]
    .filter(([path]) => path !== 'manifest.json' && path !== entryPath)
    .map(([path, content]) => ({ path, size: content.length, type: fileMime(path) }))
  return {
    manifest,
    entry: entryPath,
    source: new TextDecoder('utf-8').decode(mainBytes),
    files,
    assets,
    total,
  }
}

/** 解析插件包并返回可直接保存/发布的字段；保留原有 files 数字以兼容旧调用。 */
export async function readPluginPackage(file) {
  if (!file || typeof file.arrayBuffer !== 'function') throw Error('插件包读取失败')
  const parsed = await parsePluginPackage(await file.arrayBuffer())
  const manifest = parsed.manifest
  const name = String(manifest.name || file.name.replace(/\.zip$/i, '')).trim()
  if (!name) throw Error('manifest.json 缺少插件名称')
  const description = String(manifest.description || '').trim() || '通过插件包上传的 xTab 组件'
  const category = CATEGORIES.has(String(manifest.category)) ? String(manifest.category) : '工具'
  const size = normalizeSize(manifest.size || manifest.recommendedSize)
  const version = typeof manifest.version === 'string' ? manifest.version.slice(0, 20) : '1.0.0'
  return {
    name: name.slice(0, 60),
    description: description.slice(0, 500),
    category,
    size,
    version,
    source: withHeader(parsed.source, { ...manifest, name, description, version }),
    files: parsed.files.size,
    entry: parsed.entry,
    assets: parsed.assets,
  }
}

/** 把源码中静态写死的资源路径替换成本机 data 地址；动态路径继续走 GM_readFile。 */
export function inlinePluginAssets(files, source) {
  if (!files || typeof source !== 'string') return { code: source, inlined: 0, skipped: 0 }
  const paths = [...files.keys()]
    .filter((path) => path !== 'manifest.json' && !/\.(?:js|mjs)$/i.test(path))
    .sort((a, b) => b.length - a.length)
  let code = source
  let inlined = 0
  let skipped = 0
  let budget = MAX_INLINE
  for (const path of paths) {
    if (!code.includes(path)) continue
    const bytes = files.get(path)
    if (!bytes) continue
    // 大资源只允许按需读取，避免把整个 zip 塞进一次 postMessage。
    if (bytes.length * 1.37 > budget) {
      skipped++
      continue
    }
    const url = bytesToDataUrl(path, bytes)
    // 先替换带 ./ 的完整写法，避免只换掉后半段后留下错误的 ./data: 前缀。
    let changed = false
    for (const variant of ['./' + path, path]) {
      const parts = code.split(variant)
      if (parts.length < 2) continue
      code = parts.join(url)
      changed = true
    }
    if (!changed) continue
    budget -= url.length
    inlined++
  }
  return { code, inlined, skipped }
}

/** 判断运行时包是否为闭源加密格式。 */
export function isEncryptedPackage(buffer) {
  const bytes = new Uint8Array(buffer)
  return bytes.byteLength > 16 && PACKAGE_MAGIC.every((value, index) => bytes[index] === value)
}

/** 解密闭源插件包；密钥由固定种子与插件标识派生，和后台保持一致。 */
export async function decryptPluginPackage(pluginKey, buffer) {
  if (!isEncryptedPackage(buffer)) return buffer
  if (!globalThis.crypto?.subtle) throw Error('当前环境不支持解密插件包')
  const bytes = new Uint8Array(buffer)
  const seed = new TextEncoder().encode(PACKAGE_SEED + pluginKey)
  const digest = await crypto.subtle.digest('SHA-256', seed)
  const key = await crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['decrypt'])
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(4, 16), tagLength: 128 }, key, bytes.subarray(16))
    return plain
  } catch {
    throw Error('插件包解密失败')
  }
}

/** 计算 SHA-256，缓存校验与后端摘要使用同一口径。 */
export async function sha256Hex(buffer) {
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}
