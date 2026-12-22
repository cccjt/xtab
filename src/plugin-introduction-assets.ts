import { bytesToDataUrl, parsePluginPackage, parseZipArchive, sha256Hex } from '../native/plugin-package.js'
import { readPluginFile, readPluginPackageRecord } from '../native/plugin-package-store.js'
import { listScriptResources, readScriptResourceFiles, saveScriptResource } from './script-resource-store'
import { introductionAssetPath, parseIntroduction, serializeIntroduction } from './plugin-introduction'
import { introductionHtml } from './desktop/introduction-rich-text'
import type { PluginPackageZipEntry } from './desktop/plugin-package-export'
import { apiBinary } from './auth'
import { readStore } from './storage'

/** 作者跨设备编辑时读取本人当前包，包含尚未发布的资源；不覆盖公开运行包缓存。 */
export async function fetchAuthorIntroductionPackage(id: string): Promise<ArrayBuffer> {
  const session = await readStore<{ token?: string } | null>('session')
  if (!session?.token) throw Error('请先登录以读取原组件资源包')
  const result = await apiBinary('/xtab/plugin/package/own', session.token, { id }, { timeout: 60000 })
  return result.buffer
}

/** 保存说明时把新截图（含旧内嵌图片）写入组件 assets；相同图片复用已有资源。 */
export async function persistIntroductionAssets(owner: string, value: string): Promise<string> {
  const blocks = parseIntroduction(value)
  const resources = await listScriptResources(owner)
  for (const block of blocks) {
    if (block.type !== 'image' || introductionAssetPath(block.src)) continue
    let resource = resources.find((item) => item.url === block.src)
    if (!resource) {
      const [header, data] = block.src.split(',')
      const type = header!.slice(5, header!.indexOf(';'))
      const bytes = Uint8Array.from(atob(data!), (char) => char.charCodeAt(0))
      const digest = await sha256Hex(bytes.buffer)
      const file = new File([bytes], `introduction-${digest.slice(0, 24)}.${type.split('/')[1]}`, { type })
      resource = await saveScriptResource(owner, file)
      resources.push(resource)
    }
    block.src = resource.path
  }
  return serializeIntroduction(blocks)
}

/** 图片在本机资源或已缓存组件包读取，缺包时由宿主按原有流程下载公开运行包。 */
export async function loadIntroductionImage(
  owner: string,
  path: string,
  download?: () => Promise<unknown>,
  expected?: { sha256?: string; version?: string },
): Promise<string> {
  if (!introductionAssetPath(path)) throw Error('说明图片路径无效')
  const local = (await listScriptResources(owner)).find((item) => item.path === path)
  let url = local?.url
  if (!url) {
    try {
      // 同名截图也可能被新版替换，不能只依据文件存在就沿用旧包。
      if (expected) {
        const record = await readPluginPackageRecord(owner)
        if (!record || (expected.sha256 ? record.digest !== expected.sha256 : expected.version && record.version !== expected.version))
          throw Error('说明图片缓存版本已过期')
      }
      url = await readPluginFile(owner, path)
    } catch {
      if (!download) throw Error('说明图片尚未下载')
      const downloaded = await download()
      if (downloaded instanceof ArrayBuffer) {
        const bytes = (await parsePluginPackage(downloaded)).files.get(path)
        if (!bytes) throw Error('组件包缺少说明图片')
        url = bytesToDataUrl(path, bytes)
      } else url = await readPluginFile(owner, path)
    }
  }
  // 包内图片同样按静态类型和编码大小检查，不让不可信资源进入详情 DOM。
  serializeIntroduction([{ type: 'image', src: url, caption: '' }])
  return url
}

/** 合并包内既有 assets 与本机资源，提交前确认说明引用完整，防止缺图仍报送审成功。 */
export async function collectIntroductionFiles(
  owner: string,
  introduction?: string,
  original?: { sha256?: string; download: () => Promise<ArrayBuffer> },
): Promise<Map<string, Uint8Array>> {
  const record = await readPluginPackageRecord(owner).catch(() => null)
  const files = new Map<string, Uint8Array>()
  const needsOriginal = original && (!record?.blob || (original.sha256 && record.digest !== original.sha256))
  const buffer = needsOriginal ? await original.download() : record?.blob ? await record.blob.arrayBuffer() : null
  if (buffer) {
    const parsed = await parsePluginPackage(buffer)
    for (const [path, bytes] of parsed.files) if (path.startsWith('assets/')) files.set(path, bytes)
  }
  for (const [path, bytes] of await readScriptResourceFiles(owner)) files.set(path, bytes)
  for (const block of parseIntroduction(introduction)) {
    if (block.type !== 'image' || !introductionAssetPath(block.src)) continue
    const bytes = files.get(block.src)
    if (!bytes) throw Error('说明图片缺失：' + block.src + '，请重新插入图片后提交')
    serializeIntroduction([{ ...block, src: bytesToDataUrl(block.src, bytes) }])
  }
  return files
}

/** 同一份说明生成可独立查看的 readme.html 与可无损重新编辑的结构数据。 */
export function introductionPackageEntries(value?: string): PluginPackageZipEntry[] {
  if (value === undefined) return []
  const blocks = parseIntroduction(value)
  return [
    { path: 'introduction.json', content: serializeIntroduction(blocks) },
    {
      path: 'readme.html',
      content:
        '<!doctype html><meta charset="utf-8"><style>body{font:14px/1.8 sans-serif;max-width:880px;margin:24px auto;padding:0 16px}img{max-width:100%}p,li,h3,figcaption{white-space:pre-wrap}figure{margin:16px 0}</style>' +
        introductionHtml(blocks),
    },
  ]
}

/** 导入本应用导出的组件包时恢复说明，外部 HTML 不作为可信编辑内容执行。 */
export async function readPackageIntroduction(file: File): Promise<string | undefined> {
  // 只读取 introduction.json 及图片存在性；静态 Web 应用包没有 main.js，不能要求组件入口解析成功。
  const files = await parseZipArchive(await file.arrayBuffer())
  const bytes = files.get('introduction.json')
  if (!bytes) return undefined
  const value = serializeIntroduction(parseIntroduction(new TextDecoder().decode(bytes)))
  for (const block of parseIntroduction(value))
    if (block.type === 'image' && introductionAssetPath(block.src) && !files.has(block.src))
      throw Error('组件包缺少说明图片：' + block.src)
  return value
}
