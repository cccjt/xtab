/**
 * 插件包（zip）解析、闭源解密与资源内联。
 *
 * 新式单脚本组件包只含入口脚本与相对路径资源，元信息从脚本头部读取；旧包仍可带 manifest.json。
 * 开发者始终写相对路径；运行时把源码里出现过的资源替换为本机 data 地址，
 * 动态拼出的路径通过沙箱 `GM_readFile` 按需读取，整包缓存在本机 IndexedDB，断网可用。
 */
import { scriptMetadata } from './script-model.js'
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

/** 检查字段范围，损坏输入不得越界读取或引用目录以外的文件数据。 */
function requireRange(start, length, end) {
  if (start < 0 || length < 0 || start + length > end) throw Error('插件包内容不完整')
}

/** 校验扩展字段结构；当前协议不接受 ZIP64，普通时间戳等扩展仍可使用。 */
function checkExtra(view, start, length) {
  const end = start + length
  while (start < end) {
    requireRange(start, 4, end)
    const tag = view.getUint16(start, true)
    const size = view.getUint16(start + 2, true)
    requireRange(start + 4, size, end)
    if (tag === 1) throw Error('暂不支持 zip64 插件包')
    if (tag === 0x7075) throw Error('插件包不支持 Unicode 路径别名')
    start += 4 + size
  }
}

/** 字节数换算成可读 MB，保持既有错误提示中的 5 MB / 20 MB 文案。 */
function sizeMb(bytes) {
  return Math.round((bytes / (1024 * 1024)) * 10) / 10
}

/** 从中央目录与本地头共同读取条目，拒绝多个解析器会产生不同结果的包。 */
function centralDirectory(view, buffer, maxFiles = MAX_FILES) {
  let eocd = -1
  for (let i = buffer.byteLength - 22; i >= Math.max(0, buffer.byteLength - 22 - 65_536); i--) {
    if (view.getUint32(i, true) === 0x06054b50 && i + 22 + view.getUint16(i + 20, true) === buffer.byteLength) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw Error('不是有效的 zip 插件包')
  const count = view.getUint16(eocd + 10, true)
  const offset = view.getUint32(eocd + 16, true)
  const size = view.getUint32(eocd + 12, true)
  if (count === 0xffff || offset === 0xffffffff || size === 0xffffffff) throw Error('暂不支持 zip64 插件包')
  if (view.getUint16(eocd + 4, true) || view.getUint16(eocd + 6, true) || view.getUint16(eocd + 8, true) !== count) throw Error('不支持多磁盘插件包')
  if (offset + size !== eocd) throw Error('插件包目录已损坏')
  if (!count) throw Error('插件包为空')
  if (count > maxFiles) throw Error(`插件包文件数量超过 ${maxFiles} 个`)
  const entries = []
  let pointer = offset
  for (let i = 0; i < count; i++) {
    requireRange(pointer, 46, eocd)
    if (view.getUint32(pointer, true) !== 0x02014b50) throw Error('插件包目录已损坏')
    const flags = view.getUint16(pointer + 8, true)
    const method = view.getUint16(pointer + 10, true)
    const crc = view.getUint32(pointer + 16, true)
    const compressed = view.getUint32(pointer + 20, true)
    const uncompressed = view.getUint32(pointer + 24, true)
    const nameLength = view.getUint16(pointer + 28, true)
    const extraLength = view.getUint16(pointer + 30, true)
    const commentLength = view.getUint16(pointer + 32, true)
    const local = view.getUint32(pointer + 42, true)
    if (flags & ~0x080e) throw Error('插件包使用了加密或不支持的标记')
    if (method !== 0 && method !== 8) throw Error('插件包使用了不支持的压缩方式')
    if (compressed === 0xffffffff || uncompressed === 0xffffffff || local === 0xffffffff) throw Error('暂不支持 zip64 插件包')
    if (view.getUint16(pointer + 34, true)) throw Error('不支持多磁盘插件包')
    const unixType = (view.getUint32(pointer + 38, true) >>> 16) & 0xf000
    if (unixType && unixType !== 0x8000 && unixType !== 0x4000) throw Error('插件包不支持符号链接或特殊文件')
    requireRange(pointer + 46, nameLength + extraLength + commentLength, eocd)
    checkExtra(view, pointer + 46 + nameLength, extraLength)
    const nameBytes = new Uint8Array(buffer, pointer + 46, nameLength)
    const name = new TextDecoder('utf-8', { fatal: true }).decode(nameBytes)
    const directory = name.replace(/\\/g, '/').endsWith('/')
    if (!safePath(name, directory)) throw Error('插件包包含不安全路径：' + name)
    if ((unixType === 0x4000 || (view.getUint32(pointer + 38, true) & 0x10)) && !directory) throw Error('插件包目录标记不一致')
    if (directory && uncompressed) throw Error('插件包目录包含文件内容')
    requireRange(local, 30, offset)
    if (view.getUint32(local, true) !== 0x04034b50) throw Error('插件包文件头已损坏')
    const localNameLength = view.getUint16(local + 26, true)
    const localExtraLength = view.getUint16(local + 28, true)
    requireRange(local + 30, localNameLength + localExtraLength, offset)
    const localName = new Uint8Array(buffer, local + 30, localNameLength)
    if (localNameLength !== nameLength || nameBytes.some((value, index) => value !== localName[index]) ||
        view.getUint16(local + 6, true) !== flags || view.getUint16(local + 8, true) !== method) throw Error('插件包本地文件头与目录不一致')
    checkExtra(view, local + 30 + localNameLength, localExtraLength)
    // 流式 ZIP 的本地大小可为零；非零值必须与中央目录相同。
    for (const [field, expected] of [[14, crc], [18, compressed], [22, uncompressed]]) {
      const actual = view.getUint32(local + field, true)
      if (actual !== expected && (!(flags & 8) || actual !== 0)) throw Error('插件包本地文件头与目录不一致')
    }
    const start = local + 30 + localNameLength + localExtraLength
    requireRange(start, compressed, offset)
    let end = start + compressed
    if (flags & 8) {
      requireRange(end, 12, offset)
      // 数据描述符签名可选；两种形式均须核对 CRC 和大小。
      const signed = view.getUint32(end, true) === 0x08074b50 && end + 16 <= offset &&
        view.getUint32(end + 4, true) === crc && view.getUint32(end + 8, true) === compressed && view.getUint32(end + 12, true) === uncompressed
      if (signed) end += 4
      if (view.getUint32(end, true) !== crc || view.getUint32(end + 4, true) !== compressed || view.getUint32(end + 8, true) !== uncompressed) throw Error('插件包数据描述符不一致')
      end += 12
    }
    entries.push({ name, method, compressed, uncompressed, crc, local, start, end, directory })
    pointer += 46 + nameLength + extraLength + commentLength
  }
  if (pointer !== eocd) throw Error('插件包目录已损坏')
  // 本地文件必须完整覆盖数据区，禁止隐藏文件、重叠引用与附加可执行前缀。
  let localEnd = 0
  for (const entry of [...entries].sort((a, b) => a.local - b.local)) {
    if (entry.local !== localEnd) throw Error('插件包文件数据存在重叠或未声明内容')
    localEnd = entry.end
  }
  if (localEnd !== offset) throw Error('插件包包含未声明内容')
  return entries
}

/** 校验包内路径，禁止绝对路径、盘符与路径穿越；同时统一反斜杠与 ./ 前缀。 */
function safePath(name, directory = false) {
  if (!name || /[:\x00-\x1f\x7f]/.test(name)) return false
  const key = assetKey(name)
  if (key.length > 1024) return false
  const parts = (directory ? key.slice(0, -1) : key).split('/')
  return !parts.some((part) => !part || part === '.' || part === '..')
}

/** 统一资源键：反斜杠转正斜杠，去掉开头的 ./。 */
function assetKey(name) {
  return name.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '')
}

/** 查表计算 CRC32，校验内容确实与 ZIP 元数据匹配。 */
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
  return value >>> 0
})

/** 读取单个条目；每块实际输出先计量再保留，超限立即取消解压。 */
async function readEntry(buffer, entry, total, limits = {}) {
  const maxFile = limits.maxFile ?? MAX_FILE
  const maxTotal = limits.maxTotal ?? MAX_TOTAL
  if (entry.uncompressed > maxFile) throw Error(`插件包单文件超过 ${sizeMb(maxFile)} MB`)
  const data = new Uint8Array(buffer, entry.start, entry.compressed)
  let stream = new Blob([data]).stream()
  if (entry.method === 8) {
    if (typeof DecompressionStream !== 'function') throw Error('当前浏览器不支持解压插件包')
    stream = stream.pipeThrough(new DecompressionStream('deflate-raw'))
  }
  const reader = stream.getReader()
  const chunks = []
  let length = 0
  let crc = 0xffffffff
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > maxFile) throw Error(`插件包单文件超过 ${sizeMb(maxFile)} MB`)
      if (total + length > maxTotal) throw Error(`插件包解压后超过 ${sizeMb(maxTotal)} MB`)
      if (entry.directory && length) throw Error('插件包目录包含文件内容')
      for (const byte of value) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
      chunks.push(value)
    }
  } catch (error) {
    await reader.cancel().catch(() => {})
    throw error
  } finally {
    reader.releaseLock()
  }
  if (length !== entry.uncompressed || ((crc ^ 0xffffffff) >>> 0) !== entry.crc) throw Error('插件包文件大小或 CRC 校验失败')
  const bytes = new Uint8Array(length)
  let position = 0
  for (const chunk of chunks) { bytes.set(chunk, position); position += chunk.length }
  return { bytes, total: total + length }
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

/** 无 manifest 的组件包：名称、描述、版本、分类与推荐尺寸全部来自脚本头部。 */
function inferManifest(source, entry) {
  let meta = {}
  try {
    meta = scriptMetadata(source)
  } catch {
    /* 头部不完整时由 readPluginPackage 用文件名兜底 */
  }
  // 头部 @size 是「行x列」，包元信息沿用旧协议的「宽x高」。
  const size = /^[1-9]\d{0,2}x[1-9]\d{0,2}$/.test(meta.size || '') ? meta.size.split('x').reverse().join('x') : ''
  return {
    name: meta.name || '',
    description: meta.description || '',
    version: meta.version || '1.0.0',
    author: meta.author || '',
    ...(meta.category ? { category: meta.category } : {}),
    ...(size ? { size } : {}),
    entry,
    openSource: true,
    inferred: true,
  }
}

/** 读取任意 zip 的全部文件；默认沿用插件包限制，调用方可按备份场景放宽上限。 */
async function readArchiveFiles(buffer, options = {}) {
  const maxBytes = options.maxBytes ?? MAX_BYTES
  const maxFiles = options.maxFiles ?? MAX_FILES
  const maxFile = options.maxFile ?? MAX_FILE
  const maxTotal = options.maxTotal ?? MAX_TOTAL
  if (!(buffer instanceof ArrayBuffer) || !buffer.byteLength) throw Error('插件包读取失败')
  const bytes = new Uint8Array(buffer)
  if (bytes.byteLength > maxBytes) throw Error(`插件包不能超过 ${sizeMb(maxBytes)} MB`)
  const view = new DataView(buffer)
  const entries = centralDirectory(view, buffer, maxFiles)
  const paths = new Set()
  for (const entry of entries) {
    const key = assetKey(entry.name).replace(/\/$/, '')
    if (paths.has(key)) throw Error('插件包包含重复路径：' + entry.name)
    paths.add(key)
  }
  // 文件不能同时作为其他条目的父目录，避免解包器对资源层级产生不同解释。
  const filePaths = new Set(entries.filter((entry) => !entry.directory).map((entry) => assetKey(entry.name)))
  for (const key of paths) {
    const parts = key.split('/')
    for (let index = 1; index < parts.length; index++) {
      if (filePaths.has(parts.slice(0, index).join('/'))) throw Error('插件包文件与目录路径冲突：' + key)
    }
  }
  let total = 0
  const files = new Map()
  for (const entry of entries) {
    const result = await readEntry(buffer, entry, total, { maxFile, maxTotal })
    total = result.total
    if (!entry.directory) files.set(assetKey(entry.name), result.bytes)
  }
  if (!files.size) throw Error('插件包为空')
  return { files, total, byteLength: bytes.byteLength }
}

/** 读取普通 ZIP 归档内容，供备份包等非插件包结构复用校验逻辑。 */
export async function parseZipArchive(buffer, options = {}) {
  return (await readArchiveFiles(buffer, options)).files
}

/** 解析完整插件包：返回入口源码、全部文件与资源清单。 */
export async function parsePluginPackage(buffer) {
  const { files, total } = await readArchiveFiles(buffer)

  const manifestBytes = files.get('manifest.json')
  let manifest = null
  if (manifestBytes) {
    try {
      manifest = JSON.parse(new TextDecoder('utf-8').decode(manifestBytes).replace(/^\uFEFF/, ''))
    } catch {
      throw Error('manifest.json 不是有效的 JSON')
    }
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw Error('manifest.json 结构无效')
    // 显式声明的入口不可被隐式类型转换或真假值回退改变，和服务端校验保持一致。
    for (const field of ['entry', 'main']) {
      if (Object.hasOwn(manifest, field) && (typeof manifest[field] !== 'string' || !manifest[field].trim())) throw Error('插件入口路径无效')
    }
  }
  // 单脚本多资源包不带 manifest：入口取 main.js 或根目录唯一脚本，元信息从脚本头部推断。
  const rootScripts = [...files.keys()].filter((path) => /^[^/]+\.(?:js|mjs)$/i.test(path))
  const entryPath = manifest
    ? assetKey(manifest.entry ?? manifest.main ?? 'main.js')
    : files.has('main.js')
      ? 'main.js'
      : rootScripts.length === 1
        ? rootScripts[0]
        : 'main.js'
  if (!safePath(entryPath)) throw Error('插件入口路径无效')
  const mainBytes = files.get(entryPath)
  if (!mainBytes) throw Error('插件包缺少入口文件 ' + entryPath)
  if (!manifest) manifest = inferManifest(new TextDecoder('utf-8').decode(mainBytes), entryPath)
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

/** 组件包声明尺寸：源码 @sizes 优先，manifest.sizes 作为兜底，统一转换为「行x列」。 */
function packageSizes(manifest, source) {
  let meta = null
  try {
    meta = scriptMetadata(source)
  } catch {
    /* 旧包可能没有完整头部，回退 manifest */
  }
  if (Array.isArray(meta?.sizes) && meta.sizes.length) return meta.sizes.slice(0, 9)
  const declared = Array.isArray(manifest.sizes) ? manifest.sizes : String(manifest.sizes || '').split(/[\s,]+/)
  const list = []
  for (const value of declared) {
    const text = String(value || '').trim()
    if (!/^[1-9]\s*[x×*]\s*[1-9]$/i.test(text)) continue
    const size = normalizeSize(text)
    if (!/^[1-9]x[1-9]$/.test(size) || list.includes(size)) continue
    if (list.length >= 9) break
    list.push(size)
  }
  return list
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
    sizes: packageSizes(manifest, parsed.source),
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
  // 静态 Web 应用包由独立沙箱加载 index.html；占位 main.js 头部不能因包内文件名被替换。
  try { if (scriptMetadata(source).runtime === 'webapp') return { code: source, inlined: 0, skipped: 0 } } catch {}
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
