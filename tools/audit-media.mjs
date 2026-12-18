import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

const root = path.resolve(import.meta.dirname, '..')
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')
const slash = (file) => file.replaceAll('\\', '/')
/** 只枚举项目目录，不跟随符号链接或进入依赖缓存。 */
function files(dir) {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(`${dir}/${entry.name}`) : entry.isFile() ? [`${dir}/${entry.name}`] : [],
  )
}
/** 从正式入口追踪本地模块，忽略包依赖及类型声明文件。 */
function runtimeFiles() {
  const found = new Set()
  function visit(file) {
    if (found.has(file) || !fs.existsSync(path.join(root, file))) return
    found.add(file)
    if (!/\.(ts|js|mjs|vue|css|json)$/.test(file)) return
    for (const match of read(file).matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)["']([^"']+)["']/g)) {
      if (!match[1].startsWith('.')) continue
      const target = slash(path.normalize(path.join(path.dirname(file), match[1].split('?')[0])))
      const candidate = [target, ...['.ts', '.js', '.vue', '.json', '.css', '/index.ts'].map((ext) => target + ext)].find(
        (item) => fs.existsSync(path.join(root, item)) && fs.statSync(path.join(root, item)).isFile(),
      )
      if (candidate && !candidate.endsWith('.d.ts')) visit(candidate)
    }
  }
  for (const entry of ['src/main.ts', 'src/popup.ts', 'src/plugin-page.ts', 'src/background.ts', 'src/content/page-ball.ts']) visit(entry)
  return found
}

const retired = JSON.parse(read('src/desktop/retired-media.json'))
const retiredPaths = new Set([...retired.icons, ...retired.images])
const current = files('public/media')
const baselineFile = process.argv[2]
const baseline = baselineFile ? JSON.parse(read(baselineFile)) : []
const inventory = new Map(baseline.map((item) => [item.path, item]))
for (const file of current) inventory.set(file.slice('public/media/'.length), {
  path: file.slice('public/media/'.length), bytes: fs.statSync(path.join(root, file)).size,
  sha256: crypto.createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex'),
})
const reachable = runtimeFiles()
const textFiles = [...files('src'), ...files('native')].filter((file) => /\.(ts|js|vue|css|json)$/.test(file) && !/\.test\./.test(file) && !file.endsWith('retired-media.json'))
const sources = textFiles.map((file) => ({ file, lines: read(file).split(/\r?\n/) }))
const used = new Map()
const historical = new Map()
/** 保留文件及行号，使“已使用”的判断可以回到源码核对。 */
function add(map, resource, evidence) {
  if (!inventory.has(resource)) return
  const list = map.get(resource) || []
  if (!list.includes(evidence)) list.push(evidence)
  map.set(resource, list)
}
for (const resource of inventory.keys()) {
  for (const source of sources) source.lines.forEach((line, index) => {
    if (line.includes(`/media/${resource}`) || line.includes(`/xtab/${resource}`)) {
      add(reachable.has(source.file) ? used : historical, resource, `${source.file}:${index + 1}`)
    }
  })
}
// 由模板动态拼接的有限集合，逐项对应实际设置页和壁纸分类枚举。
const tabs = read('src/desktop/DesktopSettings.vue').match(/const tabs = \[([\s\S]*?)\n\]/)?.[1] || ''
for (const [, id] of tabs.matchAll(/\bid:\s*'([^']+)'/g)) add(used, `setting/icon_${id}.svg`, 'src/desktop/DesktopSettings.vue：tabs 枚举与动态 img 路径')
for (const id of ['color', 'mixed', 'commons', 'picsum', 'bing', 'video', 'wallhaven', 'custom', 'favorite']) add(used, `setting/icon-wallpaper-${id}.svg`, 'src/desktop/wallpaper-picker.ts：wallpaperCategories；DesktopWallpaperPicker.vue 动态 mask')
for (const id of ['baidu', 'bing', '360', 'custom']) add(used, `search/${id}.svg`, 'src/desktop/DesktopLocalSearch.vue / DesktopSearchEngines.vue：搜索引擎枚举')
add(used, 'webfont/index.css', 'src/desktop/DesktopShell.vue：字体样式表加载')
// 跟踪正式 CSS 和字体样式表中的 url，包括相对路径，避免漏掉间接字体依赖。
const cssFiles = [...reachable].filter((file) => file.endsWith('.css'))
cssFiles.push('public/media/webfont/index.css')
for (const file of cssFiles) {
  for (const match of read(file).matchAll(/url\(\s*["']?([^\s"')]+)["']?\s*\)/g)) {
    const url = match[1].split(/[?#]/)[0]
    const resolved = url.startsWith('/') ? 'public' + url : slash(path.normalize(path.join(path.dirname(file), url)))
    if (resolved.startsWith('public/media/')) add(used, resolved.slice('public/media/'.length), `${file}：CSS url(${url})`)
  }
}
const pluginCopies = new Map()
// 云组件源码已迁出仓库；目录不存在时跳过字节比对，避免审计直接失败。
for (const file of (fs.existsSync(path.join(root, 'plugins')) ? files('plugins') : []).filter((file) => file.includes('/assets/'))) {
  const digest = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex')
  for (const item of inventory.values()) if (item.sha256 === digest) add(pluginCopies, item.path, file + '：字节相同的独立插件资源；不读取 public/media')
}
const labels = {
  used: '正式使用', compatibility: '动态配置兼容保留', unused: '当前未使用候选', removed: '品牌已移除',
}
const records = [...inventory.values()].sort((a, b) => a.path.localeCompare(b.path)).map((item) => {
  const exists = fs.existsSync(path.join(root, 'public/media', item.path))
  const status = retiredPaths.has(item.path) ? 'removed' : used.has(item.path) ? 'used' : /^(catalog|offline)\//.test(item.path) ? 'compatibility' : 'unused'
  return { ...item, status, exists, evidence: used.get(item.path) || [], legacyReferences: historical.get(item.path) || [], pluginCopies: pluginCopies.get(item.path) || [] }
})
const summary = Object.fromEntries(Object.keys(labels).map((status) => {
  const group = records.filter((item) => item.status === status)
  return [status, { count: group.length, bytes: group.reduce((sum, item) => sum + item.bytes, 0) }]
}))
// 清理清单与磁盘状态必须一致，防止只登记删除却仍把品牌文件打包发布。
if (records.some((item) => item.status === 'removed' && item.exists)) throw new Error('品牌清理清单中仍有文件存在于 public/media')
const report = { scope: 'public/media；正式入口本地依赖闭包、CSS url、显式动态枚举、native 历史引用、plugins 资源字节比对（目录存在时）', limitations: '静态审计不读取用户快照或线上后端配置；无引用不是任意用户配置下不可达。catalog/offline 未直接引用部分保留兼容；仅删除明确授权品牌资源。', summary, records }
// 审计结果是可重新生成的本地产物，不进入开发文档或发布清单。
const outputDir = path.join(root, 'artifacts/audits')
fs.mkdirSync(outputDir, { recursive: true })
fs.writeFileSync(path.join(outputDir, 'media-usage.json'), JSON.stringify(report, null, 2) + '\n')
const md = ['# 素材使用清单', '', '审计范围：`public/media`。依据正式入口依赖、CSS/字体依赖、动态枚举及历史配置路径。', '', '未读取用户快照或线上后端配置；“当前未使用”表示当前正式代码无引用证据，不表示任意用户配置都不会使用。此次只删除品牌资源，其他候选保留。', '', '复查命令：`node tools/audit-media.mjs`。本轮清理前的完整快照保存在项目外归档及 `artifacts/owned-assets/media-before.json`；带该参数运行可包含已删除条目。', '', '| 分类 | 文件数 | 字节 |', '| --- | ---: | ---: |', ...Object.entries(summary).map(([key, value]) => `| ${labels[key]} | ${value.count} | ${value.bytes} |`)]
for (const status of Object.keys(labels)) {
  md.push('', `## ${labels[status]}`, '')
  if (status === 'compatibility') md.push('这些资源可通过后端默认桌面、云同步快照、图标编辑或历史 `/xtab/` 路径进入 `assetPath`；静态代码没有逐个写死名称，因此保留。', '')
  if (status === 'removed') md.push('旧图标路径回落到自有扩展图标；赞助/公众号/支付图片回落到本地占位。仅覆盖本地路径，不改写外部 URL。', '')
  md.push('| 文件 | 字节 | 依据 / 历史用途 |', '| --- | ---: | --- |')
  for (const item of records.filter((entry) => entry.status === status)) {
    const reason = status === 'removed' ? '原品牌/支付素材；从发布目录移除，原件外部备份' : item.evidence.length ? item.evidence.join('；') : [status === 'compatibility' ? 'src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径' : '正式依赖和动态枚举未命中', ...item.legacyReferences.map((e) => '仅旧适配代码：' + e), ...item.pluginCopies].join('；')
    md.push(`| \`${item.path}\` | ${item.bytes} | ${reason.replaceAll('|', '\\|')} |`)
  }
}
fs.writeFileSync(path.join(outputDir, 'media-usage.md'), md.join('\n') + '\n')
console.log(JSON.stringify(summary))
