import { readFileSync } from 'node:fs'
import path from 'node:path'

/** 所有正式新标签包必须能在无网络、无缓存时渲染骨架及完整布局。 */
const REQUIRED = [
  'newtab.html',
  'popup.html',
  'plugin.html',
  'app.html',
  'aggregate.html',
  'background.js',
  'icons/icon48.png',
  'icons/icon128.png',
  'media/catalog/001.png',
  'media/assets/startup-wallpaper.svg',
  'media/offline/unavailable.svg',
  'sandbox/widget.html',
  'sandbox/webapp.html',
  'media/webfont/index.css',
  'media/search/custom.svg',
  'media/search/baidu.svg',
  'media/search/bing.svg',
  'media/search/360.svg',
  'media/offline/cd26d57de65ec6a7.svg',
  'media/offline/71aec2c8a89d44f0.svg',
  'media/offline/84f188bef706a074.svg',
]

/** 在写入ZIP之前检查最终文件集合；仅非执行素材允许被外置，页面依赖不能悄悄缺失。 */
export function assertOfflinePackage(distDir, files, manifest, externalized = new Set()) {
  const present = new Set(files)
  const requireFile = (file, owner) => {
    if (!present.has(file)) throw Error(`离线必备资源缺失：${file}（引用：${owner}）`)
  }
  const reference = (owner, value) => {
    if (!value || /^(?:[a-z]+:|\/\/|#)/i.test(value)) return
    const clean = value.split(/[?#]/)[0]
    const file = path.posix.normalize(clean.startsWith('/') ? clean.slice(1) : path.posix.join(path.posix.dirname(owner), clean))
    if (file.startsWith('../')) throw Error('包内资源路径越界：' + value)
    requireFile(file, owner)
  }
  for (const file of Object.values(manifest.icons || {})) requireFile(file, 'manifest.icons')
  for (const file of Object.values(manifest.chrome_url_overrides || {})) requireFile(file, 'manifest.chrome_url_overrides')
  if (manifest.action?.default_popup) requireFile(manifest.action.default_popup, 'manifest.action')
  if (manifest.background?.service_worker) requireFile(manifest.background.service_worker, 'manifest.background')
  if (manifest.background?.page) requireFile(manifest.background.page, 'manifest.background')
  for (const file of manifest.sandbox?.pages || []) requireFile(file, 'manifest.sandbox')
  for (const script of manifest.content_scripts || [])
    for (const file of [...(script.js || []), ...(script.css || [])]) requireFile(file, 'manifest.content_scripts')
  if (manifest.chrome_url_overrides?.newtab) for (const file of REQUIRED) requireFile(file, 'xTab首屏')
  for (const file of externalized) {
    if (/\.(?:[cm]?js|wasm|html?|css|woff2?|ttf|otf)$/i.test(file) || REQUIRED.includes(file))
      throw Error('禁止外置首屏或执行资源：' + file)
  }
  for (const file of files) {
    if (!/\.(?:html|css|m?js)$/.test(file)) continue
    const source = readFileSync(path.join(distDir, file), 'utf8')
    if (file.endsWith('.html')) {
      for (const match of source.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)=["']([^"']+)["']/gi)) reference(file, match[1])
    } else if (file.endsWith('.css')) {
      for (const match of source.matchAll(/url\(\s*["']?([^\s"')]+)["']?\s*\)/g)) reference(file, match[1])
    } else {
      for (const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["'](\.{1,2}\/[^"']+)["']/g)) reference(file, match[1])
    }
  }
}
