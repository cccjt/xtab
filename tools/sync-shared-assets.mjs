import fs from 'node:fs/promises'
import path from 'node:path'

// 页面共享模块与入口只在 native 维护一份，构建前同步到 public，避免两处实现漂移。
const copies = [
  ['native/asset-store.js', 'public/shared/asset-store.js'],
  ['native/builtin-runtime.js', 'public/builtin/runtime.js'],
]

await fs.mkdir('public/shared', { recursive: true })
for (const [source, target] of copies) {
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.copyFile(source, target)
}

/** 只给相对 JS/CSS 引用追加统一版本，保留已有查询与片段。 */
function versionImports(text, version) {
  const versioned = (url) => {
    const hashIndex = url.indexOf('#')
    const hash = hashIndex < 0 ? '' : url.slice(hashIndex)
    const base = hashIndex < 0 ? url : url.slice(0, hashIndex)
    const queryIndex = base.indexOf('?')
    const pathname = queryIndex < 0 ? base : base.slice(0, queryIndex)
    const params = new URLSearchParams(queryIndex < 0 ? '' : base.slice(queryIndex + 1))
    params.set('v', version)
    return pathname + '?' + params.toString() + hash
  }
  return text
    .replace(
      /((?:from|import)\s*["'])(\.{1,2}\/[^"'?#]+?\.(?:js|css)(?:\?[^"'#]*)?(?:#[^"']*)?)(["'])/g,
      (_match, before, url, after) => before + versioned(url) + after,
    )
    .replace(
      /(import\s*\(\s*["'])(\.{1,2}\/[^"'?#]+?\.(?:js|css)(?:\?[^"'#]*)?(?:#[^"']*)?)(["']\s*\))/g,
      (_match, before, url, after) => before + versioned(url) + after,
    )
}

// bridge 的动态 import 必须与其余分块共用同一个版本参数，否则浏览器会执行两份模块，
// 触发 customElements 重复注册。版本号沿用现有分块，避免整目录缓存键同时变化。
const main = await fs.readFile('public/itab/chunks/main-Cup55hnY.js', 'utf8')
const version = /\.js\?v=([\w-]+)/.exec(main)?.[1] || 'mxd517yx'
const bridge = await fs.readFile('native/bridge.js', 'utf8')
await fs.writeFile('public/itab/bridge.js', versionImports(bridge, version))
console.log(`已同步 ${copies.length + 1} 个共享模块（桌面版本 ${version}）`)
