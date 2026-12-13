import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'

const root = path.resolve(import.meta.dirname, '..')
const types = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
}

/** 只发布经审计的非执行资源，以内容摘要为文件名；源文件继续供网页构建使用。 */
export function prepareMediaRelease(publicDir, outputDir) {
  const report = JSON.parse(fs.readFileSync(path.join(root, 'docs/extension-size-audit.json'), 'utf8'))
  const candidates = ['large_images', 'catalog_icons', 'unused_data'].flatMap((group) => report.groups[group])
  const assets = candidates
    .map(({ path: source }) => {
      const extension = path.extname(source).toLowerCase()
      if (!types[extension] || !source.startsWith('media/') || source.includes('..')) throw new Error('不允许外置资源：' + source)
      const data = fs.readFileSync(path.join(publicDir, source))
      const sha256 = createHash('sha256').update(data).digest('hex')
      const folder = path.posix.dirname(source.slice('media/'.length))
      const url = (folder === '.' ? 'misc' : folder) + '/' + sha256 + extension
      fs.mkdirSync(path.dirname(path.join(outputDir, url)), { recursive: true })
      fs.writeFileSync(path.join(outputDir, url), data)
      return { path: '/' + source, url, size: data.length, sha256, type: types[extension] }
    })
    .sort((a, b) => a.path.localeCompare(b.path))
  const version = createHash('sha256').update(JSON.stringify(assets)).digest('hex')
  const release = { schema: 1, version, base: 'https://xtab.ycwlsoft.com/.well-known/xtab-media/v2/', assets }
  fs.writeFileSync(path.join(outputDir, 'manifest.json'), JSON.stringify(release, null, 2) + '\n')
  // 后端 init 仅读此小文件；发布时最后原子切换标记，确保索引与素材已经就绪。
  fs.writeFileSync(path.join(outputDir, 'version.json'), JSON.stringify({ version }) + '\n')
  return release
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const release = prepareMediaRelease(path.join(root, 'public'), path.join(root, 'artifacts/media-release'))
  fs.writeFileSync(path.join(root, 'src/media-assets.json'), JSON.stringify(release, null, 2) + '\n')
  console.log(JSON.stringify({ files: release.assets.length, bytes: release.assets.reduce((sum, asset) => sum + asset.size, 0) }))
}
