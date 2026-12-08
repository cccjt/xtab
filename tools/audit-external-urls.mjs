import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// 仅扫描固定源码目录，不联网、不读取账号存储、环境配置、构建缓存或依赖目录。
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const roots = ['src', 'native', 'public', '../ycwlsoft-java/xtab/src/main/java', '../ycwlsoft-java/xtab/src/main/resources/xtab']
const extensions = new Set(['.ts', '.tsx', '.js', '.mjs', '.vue', '.json', '.html', '.css', '.svg', '.txt', '.java'])
const found = new Map()
let scannedFiles = 0

/** 在写入盘点前遮蔽可能的认证查询值；模板及空值保持可读。 */
function redact(value) {
  return value.replace(
    /([?&](?:access_token|refresh_token|token|api_key|apikey|secret|signature|sig|key|auth|password)=)([^&#]*)/gi,
    '$1{REDACTED}',
  )
}

/** 字面量只是定位线索；保留重复来源及列号，便于核对压缩资源中的具体调用。 */
async function scan(directory) {
  for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    const file = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      await scan(file)
      continue
    }
    if (!extensions.has(path.extname(file))) continue
    scannedFiles++
    const source = await readFile(file, 'utf8'),
      relative = path.relative(root, file).replaceAll('\\', '/')
    const matcher = /https?:\/\/[^\s"'`<>\\]+/g
    let line = 1,
      lineStart = 0,
      previous = 0
    for (const match of source.matchAll(matcher)) {
      for (let i = previous; i < match.index; i++)
        if (source[i] === '\n') {
          line++
          lineStart = i + 1
        }
      previous = match.index
      const literal = redact(match[0])
      let host
      try {
        host = new URL(literal).hostname
      } catch {
        host = null
      }
      const row = found.get(literal) || { literal, host, occurrences: [] }
      row.occurrences.push({ file: relative, line, column: match.index - lineStart + 1 })
      found.set(literal, row)
    }
  }
}

// 输出是全量字面片段目录，不能当成实际发出的网络请求清单；语义分类见配套 Markdown。
for (const directory of roots) await scan(path.resolve(root, directory))
const entries = [...found.values()].sort((a, b) => a.literal.localeCompare(b.literal, 'en'))
const output = {
  schemaVersion: 1,
  scope: roots,
  notice:
    '离线字面 URL 盘点，不代表运行时请求。包含注释、许可、命名空间、导航、禁用代码、拼接前缀及 CSP 通配符；模板字符串在首个反引号结束，动态表达式可能不是有效 URL。认证查询值已遮蔽。未扫描配置秘密、账号、dist、node_modules、测试。实际入口及完整参数以 external-requests.md 为准。',
  scannedFiles,
  uniqueLiterals: entries.length,
  uniqueHosts: new Set(entries.map((row) => row.host).filter(Boolean)).size,
  entries,
}
const target = path.join(root, 'docs/external-url-inventory.json')
await mkdir(path.dirname(target), { recursive: true })
await writeFile(target, JSON.stringify(output, null, 2) + '\n', 'utf8')
console.log(
  JSON.stringify({
    scannedFiles,
    uniqueLiterals: output.uniqueLiterals,
    uniqueHosts: output.uniqueHosts,
    output: path.relative(root, target),
  }),
)
