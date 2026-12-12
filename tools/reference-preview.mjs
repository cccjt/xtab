import fs from 'node:fs'
import path from 'node:path'
import { referencePath } from './reference-path.mjs'

const mime = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.wasm': 'application/wasm',
}

/** 仅显式 reference 开发模式挂载旧资源，普通开发、预览与构建均不访问归档。 */
export function referencePreview() {
  return {
    name: 'external-reference-preview',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url || '').split('?')[0]
        if (!/^\/(xtab|builtin)\//.test(pathname)) return next()
        try {
          const decoded = decodeURIComponent(pathname)
          if (decoded.includes('..') || decoded.includes('\\') || decoded.includes('\0')) throw new Error('路径无效')
          const file = referencePath('public' + decoded)
          const root = fs.realpathSync(referencePath('public/' + decoded.split('/')[1]))
          const resolved = fs.realpathSync(file)
          if (!resolved.startsWith(root + path.sep) || !fs.statSync(resolved).isFile()) throw new Error('资源不存在')
          res.setHeader('Content-Type', mime[path.extname(resolved)] || 'application/octet-stream')
          res.setHeader('Cache-Control', 'no-store')
          const stream = fs.createReadStream(resolved)
          stream.on('error', () => res.destroy())
          stream.pipe(res)
        } catch {
          res.statusCode = 404
          res.end('Reference asset unavailable; check XTAB_REFERENCE_ROOT')
        }
      })
    },
  }
}
