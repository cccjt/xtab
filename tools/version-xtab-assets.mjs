import { referencePath } from './reference-path.mjs'
import fs from 'node:fs/promises'
import path from 'node:path'

/**
 * 给扩展内的本地 JS/CSS 与入口统一追加版本查询，避免固定文件名被浏览器长期缓存。
 * 参考包分块文件名带的是旧内容哈希，补丁改写后文件名不变，必须靠查询参数强制刷新。
 */
export async function versionXtabAssets(target = referencePath('public/xtab'), version = Date.now().toString(36)) {
  const root = path.resolve(target),
    files = []
  /** 只更新版本参数，保留其他查询参数与片段；重复执行不会追加第二个 v。 */
  function versioned(url) {
    const hashIndex = url.indexOf('#'),
      hash = hashIndex < 0 ? '' : url.slice(hashIndex),
      base = hashIndex < 0 ? url : url.slice(0, hashIndex)
    const queryIndex = base.indexOf('?'),
      pathname = queryIndex < 0 ? base : base.slice(0, queryIndex)
    const params = new URLSearchParams(queryIndex < 0 ? '' : base.slice(queryIndex + 1))
    params.set('v', version)
    return pathname + '?' + params.toString() + hash
  }
  /** 遍历交付脚本，使静态引用、动态引用和预加载统一使用同一版本。 */
  async function walk(dir) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name)
      if (entry.isDirectory()) await walk(file)
      else if (/\.js$/.test(entry.name)) files.push(file)
    }
  }
  await walk(root)
  for (const file of files) {
    let code = await fs.readFile(file, 'utf8')
    // 预加载器必须按路径后缀识别 CSS，查询参数和片段不能使样式退化为模块预加载。
    if (path.basename(file).startsWith('preload-helper')) code = code.replace('t.endsWith(".css")', 't.split(/[?#]/,1)[0].endsWith(".css")')
    const replace = (_match, before, url, after) => before + versioned(url) + after
    code = code
      .replace(/((?:from|import)\s*["'])(\.{1,2}\/[^"'?#]+?\.(?:js|css)(?:\?[^"'#]*)?(?:#[^"']*)?)(["'])/g, replace)
      .replace(/(import\s*\(\s*["'])(\.{1,2}\/[^"'?#]+?\.(?:js|css)(?:\?[^"'#]*)?(?:#[^"']*)?)(["']\s*\))/g, replace)
      .replace(
        /(["'])((?:chunks|assets|webfont|weather|app|audio|js|logo|icon|setting|img|login|sponsor)\/[^"'?#]+?\.(?:js|css)(?:\?[^"'#]*)?(?:#[^"']*)?)(["'])/g,
        replace,
      )
      .replace(/(["'])(\/xtab\/[^"'?#]+?\.(?:js|css)(?:\?[^"'#]*)?(?:#[^"']*)?)(["'])/g, replace)
    await fs.writeFile(file, code)
  }
  const index = path.join(root, 'index.html')
  let html = await fs.readFile(index, 'utf8')
  html = html.replace(
    /(src|href)="((?:\/xtab\/|\.{1,2}\/)[^"?#]+?\.(?:js|css)(?:\?[^"#]*)?(?:#[^"]*)?)"/g,
    (_match, attr, url) => `${attr}="${versioned(url)}"`,
  )
  await fs.writeFile(index, html)
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve('tools/version-xtab-assets.mjs')) await versionXtabAssets()
