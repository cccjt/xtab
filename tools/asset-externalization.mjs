import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'

// 可外置资源只包含非执行数据：图片与词库。JS、Worker、CSS、字体仍随扩展交付。
export const ASSET_CDN_ROOT = 'https://xtab.ycwlsoft.com'
export const ASSET_MANIFEST_FILE = 'asset-manifest.json'
// 低于该阈值的离线图片是图标、占位与预览兜底，继续内置以保证断网时界面不破图。
export const OFFLINE_IMAGE_MIN_BYTES = 50 * 1024

/** 按固定规则判断资源是否从扩展包移出，返回分组名；空字符串表示继续内置。 */
export function assetGroup(file, size) {
  const name = String(file).split(path.sep).join('/')
  if (name.startsWith('builtin/calendar/')) return 'builtin-calendar'
  if (name.startsWith('builtin/english-words/')) return 'builtin-english-words'
  if (name.startsWith('builtin/assets/dino-card-')) return 'builtin-image'
  if (name.startsWith('xtab/offline/') && /\.(?:jpe?g|png)$/i.test(name) && size >= OFFLINE_IMAGE_MIN_BYTES) return 'xtab-offline'
  return ''
}

/** 判断指定文件是否应外置。 */
export function isExternalAsset(file, size) {
  return Boolean(assetGroup(file, size))
}

/** 计算文件摘要，资源库与清单共用同一口径。 */
export function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex')
}

/** 仅排除已上传清单的原样文件；本地素材变动必须先重新上传，防止发包丢失资源。 */
export function publishedMediaFiles(distDir) {
  const catalog = JSON.parse(readFileSync(new URL('../src/media-assets.json', import.meta.url), 'utf8'))
  const files = []
  for (const asset of catalog.assets) {
    const file = asset.path.slice(1)
    if (!/^media\/[\w/.-]+\.(?:jpg|jpeg|png|svg|webp|ico|mp3)$/.test(file) || file.includes('..')) throw Error('外置清单路径无效')
    const full = path.join(distDir, file)
    if (!existsSync(full)) continue
    const bytes = readFileSync(full)
    if (bytes.length !== asset.size || sha256Hex(bytes) !== asset.sha256) throw Error(`素材已修改，请先上传并更新发布清单：${file}`)
    files.push(file)
  }
  return files
}

/** 按稳定顺序收集 dist 下的文件，路径统一为 ZIP 使用的正斜杠。 */
export function listDistFiles(dir, base = dir) {
  const result = []
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) result.push(...listDistFiles(full, base))
    else result.push(path.relative(base, full).split(path.sep).join('/'))
  }
  return result
}

/** 生成资源清单并写入 dist，供扩展首次安装时下载校验；网页版继续直接读取同源文件。 */
export function buildAssetManifest(distDir) {
  const assets = []
  for (const file of listDistFiles(distDir)) {
    const full = path.join(distDir, file)
    const size = statSync(full).size
    const group = assetGroup(file, size)
    if (!group) continue
    assets.push({ path: '/' + file, size, sha256: sha256Hex(readFileSync(full)), group })
  }
  const manifest = { schema: 1, base: ASSET_CDN_ROOT, assets }
  writeFileSync(path.join(distDir, ASSET_MANIFEST_FILE), JSON.stringify(manifest, null, 2) + '\n')
  return manifest
}
