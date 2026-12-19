// 将 Vite 构建产物打包成 Chromium 系与 Firefox 的 Manifest V3 扩展。
// 只用 Node 内置模块，避免本地 Windows 与 Linux CI 依赖不同的压缩工具。
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { deflateRawSync } from 'node:zlib'
import { buildAssetManifest, publishedMediaFiles } from './asset-externalization.mjs'
import { assertOfflinePackage } from './offline-package-guard.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_DIST = path.join(ROOT, 'dist')
const DEFAULT_OUT = path.join(ROOT, 'artifacts', 'browser')
const FIREFOX_ID = 'xtab@ycwlsoft.com'
// Firefox 的 background.scripts 到较新版本才支持 ES 模块，改用后台页面加载模块脚本。
const FIREFOX_BACKGROUND_PAGE =
  '<!doctype html><html><head><meta charset="utf-8"></head><body><script type="module" src="./background.js"></script></body></html>\n'

// ZIP 使用固定时间戳，相同源码重复打包时产物字节一致。
const ZIP_TIME = 0
const ZIP_DATE = 0x21

/** CRC32 查表：ZIP 本地文件头与中央目录都要写入校验值。 */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let value = i
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    table[i] = value >>> 0
  }
  return table
})()

/** 计算单个文件的 CRC32。 */
export function crc32(data) {
  let value = 0xffffffff
  for (const byte of data) value = CRC_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8)
  return (value ^ 0xffffffff) >>> 0
}

/** 按稳定顺序收集 dist 下的文件，路径统一用 ZIP 要求的正斜杠。 */
function listFiles(dir, base = dir) {
  const result = []
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) result.push(...listFiles(full, base))
    else result.push(path.relative(base, full).split(path.sep).join('/'))
  }
  return result
}

/** 把 [{name,data}] 写成标准 deflate ZIP；文件数和数据量都远小于 ZIP64 门限。 */
export function buildZip(entries) {
  const localParts = []
  const centralParts = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8')
    const data = typeof entry.data === 'string' ? Buffer.from(entry.data, 'utf8') : entry.data
    const compressed = deflateRawSync(data, { level: 6 })
    const checksum = crc32(data)

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(8, 8)
    local.writeUInt16LE(ZIP_TIME, 10)
    local.writeUInt16LE(ZIP_DATE, 12)
    local.writeUInt32LE(checksum, 14)
    local.writeUInt32LE(compressed.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)
    localParts.push(local, name, compressed)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(8, 10)
    central.writeUInt16LE(ZIP_TIME, 12)
    central.writeUInt16LE(ZIP_DATE, 14)
    central.writeUInt32LE(checksum, 16)
    central.writeUInt32LE(compressed.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    centralParts.push(central, name)
    offset += local.length + name.length + compressed.length
  }
  const centralSize = centralParts.reduce((total, part) => total + part.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(centralSize, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(0, 20)
  return Buffer.concat([...localParts, ...centralParts, end])
}

/** Chromium 系（Chrome/Edge/Opera/Brave/Vivaldi/Yandex/360/QQ/搜狗）共用原 manifest。 */
export function chromiumManifest(manifest) {
  return manifest
}

/** Firefox 用后台页面加载 ES 模块脚本，并补上 MV3 必需的扩展 ID。 */
export function firefoxManifest(manifest) {
  const next = structuredClone(manifest)
  delete next.minimum_chrome_version
  // Firefox 不提供 chrome.debugger 与 chrome.offscreen；AI 通道仍可调用其实际提供的扩展 API。
  next.permissions = (next.permissions || []).filter(
    (permission) => permission !== 'debugger' && permission !== 'offscreen',
  )
  // Firefox 不支持 service_worker；后台页面从 Firefox 109 起可用，比 scripts + type=module 覆盖更广。
  next.background = { page: 'background.html' }
  next.browser_specific_settings = { gecko: { id: FIREFOX_ID, strict_min_version: '115.0' } }
  return next
}

/** 基于 dist 生成两份扩展包，返回产物绝对路径。 */
export function createBrowserPackages(distDir = DEFAULT_DIST, outDir = DEFAULT_OUT) {
  const manifestPath = path.join(distDir, 'manifest.json')
  if (!existsSync(manifestPath)) throw new Error(`找不到扩展 manifest：${manifestPath}，请先执行 pnpm build`)
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  // 先生成资源清单：扩展包只排除清单内的非执行资源，网页 dist 仍保留原文件。
  const assetManifest = buildAssetManifest(distDir)
  const externalized = new Set([...assetManifest.assets.map((asset) => asset.path.slice(1)), ...publishedMediaFiles(distDir)])
  // 无引用的旧 PDF Worker 不再交付；当前功能代码和默认离线素材仍留在插件里。
  const unused = new Set(['media/assets/pdf.worker-CAsDwngN.js'])
  const files = listFiles(distDir)
    .filter((file) => !externalized.has(file) && !unused.has(file))
    .sort((a, b) => (a === 'manifest.json' ? -1 : b === 'manifest.json' ? 1 : a.localeCompare(b)))
  assertOfflinePackage(distDir, files, manifest, externalized)
  mkdirSync(outDir, { recursive: true })
  const targets = [
    { label: 'chromium', name: `xtab-${manifest.version}-chromium-mv3.zip`, patch: chromiumManifest, extra: [] },
    {
      label: 'firefox',
      name: `xtab-${manifest.version}-firefox-mv3.zip`,
      patch: firefoxManifest,
      extra: [{ name: 'background.html', data: FIREFOX_BACKGROUND_PAGE }],
    },
  ]
  return targets.map(({ label, name, patch, extra }) => {
    const entries = [
      ...files.map((file) => ({
        name: file,
        data: file === 'manifest.json' ? JSON.stringify(patch(manifest), null, 2) + '\n' : readFileSync(path.join(distDir, file)),
      })),
      ...extra,
    ]
    const output = path.join(outDir, name)
    writeFileSync(output, buildZip(entries))
    console.log(`已生成 ${label} 扩展包：${path.relative(ROOT, output)}（${entries.length} 个文件，外置 ${externalized.size} 个资源）`)
    return output
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) createBrowserPackages()
