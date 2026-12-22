/**
 * 静态 Web 应用包：用户上传 Vite 等工具编译出的 dist ZIP（根目录 index.html + 资源）。
 * 导入时识别产物，保存/发布时在包内追加仅承载元信息的 main.js 占位文件，
 * 以便沿用现有组件包缓存、发布、安装与离线运行链路；占位正文不会执行。
 */
import { fileMime, parseZipArchive } from '../../native/plugin-package.js'
import { scriptMetadata, SCRIPT_CATEGORIES, webBaseUrl } from '../../native/script-model.js'
import { buildPluginPackageZip, type PluginPackageZipEntry } from './plugin-package-export'

export interface StaticWebAppPackage {
  webApp: true
  name: string
  description: string
  category: string
  size: string
  sizes: string[]
  version: string
  source: string
  files: number
  entry: string
  assets: Array<{ path: string; size: number; type: string }>
  baseUrl: string
}

export interface WebAppStubInput {
  name: string
  description: string
  category?: string
  version?: string
  author?: string
  baseUrl?: string
}

const VERSION = /^\d{1,3}(?:\.\d{1,3}){0,2}$/

function cleanLine(value: unknown, max: number): string {
  return String(value ?? '')
    .replace(/[\r\n\u2028\u2029]+/g, ' ')
    .trim()
    .slice(0, max)
}

function decodeTitle(text: string): string {
  return text
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#(?:39|x27);/gi, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

/** 从构建产物的 index.html 提取标题作为默认名称；不执行任何脚本或加载外部资源。 */
export function extractWebAppTitle(html: string): string {
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(String(html || ''))
  return (match ? decodeTitle(match[1]) : '').slice(0, 60)
}

/** 去掉 macOS 压缩附带的无关文件，并兼容把整个 dist 目录再包一层的 ZIP。 */
function normalizeArchiveFiles(input: Map<string, Uint8Array>): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>()
  for (const [path, bytes] of input) {
    if (path === '.DS_Store' || path.endsWith('/.DS_Store') || path.startsWith('__MACOSX/')) continue
    files.set(path, bytes)
  }
  if (files.has('index.html')) return files
  const nested = [...files.keys()].filter((path) => /^[^/]+\/index\.html$/.test(path))
  if (nested.length !== 1) return files
  const prefix = nested[0].slice(0, -'index.html'.length)
  const stripped = new Map<string, Uint8Array>()
  for (const [path, bytes] of files) {
    if (!path.startsWith(prefix)) return files
    const next = path.slice(prefix.length)
    if (next) stripped.set(next, bytes)
  }
  return stripped.has('index.html') ? stripped : files
}

async function staticArchive(buffer: ArrayBuffer): Promise<Map<string, Uint8Array>> {
  return normalizeArchiveFiles(await parseZipArchive(buffer))
}

/** 解析上传的静态站点 ZIP；失败时给出面向普通用户的明确说明。 */
export async function readStaticWebAppPackage(file: File): Promise<StaticWebAppPackage> {
  if (!file || typeof file.arrayBuffer !== 'function') throw Error('组件包读取失败')
  const files = await staticArchive(await file.arrayBuffer())
  const htmlBytes = files.get('index.html')
  if (!htmlBytes) throw Error('组件包缺少 main.js，且未在根目录找到 index.html；请上传 Vite 构建产物的 dist 压缩包')
  if (files.has('main.js')) throw Error('静态 Web 应用包根目录不能包含 main.js，请仅打包构建产物')
  const html = new TextDecoder('utf-8').decode(htmlBytes)
  if (!html.trim()) throw Error('静态应用入口 index.html 内容为空')
  const title = extractWebAppTitle(html)
  const fallbackName = String(file.name || '')
    .replace(/\.zip$/i, '')
    .trim()
  const assets = [...files.entries()]
    .filter(([path]) => path !== 'index.html' && path !== 'introduction.json')
    .map(([path, bytes]) => ({ path, size: bytes.byteLength, type: fileMime(path) }))
  return {
    webApp: true,
    name: title || fallbackName.slice(0, 60) || 'Web 应用',
    description: '由静态站点构建产物生成的 Web 应用',
    category: '工具',
    size: '1x1',
    sizes: [],
    version: '1.0.0',
    source: '',
    files: files.size,
    entry: 'index.html',
    assets,
    baseUrl: '',
  }
}

/** 生成静态 Web 应用占位 main.js 的 UserScript 元信息头。 */
export function buildWebAppStub(input: WebAppStubInput): string {
  const name = cleanLine(input.name, 60)
  const description = cleanLine(input.description, 500)
  if (!name) throw Error('请填写应用名称')
  if (!description) throw Error('请填写应用简介')
  const category = SCRIPT_CATEGORIES.includes(String(input.category || '')) ? String(input.category) : '工具'
  const rawVersion = String(input.version ?? '').trim()
  const version = VERSION.test(rawVersion) ? rawVersion : '1.0.0'
  const author = cleanLine(input.author, 40)
  let base = ''
  if (input.baseUrl && String(input.baseUrl).trim()) {
    try {
      base = webBaseUrl(input.baseUrl)
    } catch (error) {
      throw Error((error as Error)?.message || '原站点地址无效')
    }
  }
  const lines = [
    '// ==UserScript==',
    '// @name ' + name,
    '// @description ' + description,
    '// @version ' + version,
    '// @category ' + category,
    '// @size 1x1',
    '// @runtime webapp',
  ]
  if (author) lines.push('// @author ' + author)
  if (base) lines.push('// @web-base ' + base)
  lines.push('// ==/UserScript==')
  const source = lines.join('\n')
  scriptMetadata(source)
  return source
}

/** 把“选择目录”得到的文件列表打成 ZIP，复用同一套静态应用识别与重打包链路。 */
export async function buildWebAppZipFromDirectory(input: ArrayLike<File>): Promise<{ buffer: ArrayBuffer; rootName: string }> {
  const entries: PluginPackageZipEntry[] = []
  let total = 0
  let rootName = ''
  for (const file of Array.from(input || [])) {
    if (!file) continue
    const rawPath = String((file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name || '')
      .replace(/\\/g, '/')
      .replace(/^\/+/, '')
    if (!rawPath) continue
    if (rawPath === '.DS_Store' || rawPath.endsWith('/.DS_Store') || rawPath.startsWith('__MACOSX/')) continue
    if (!rootName && rawPath.includes('/')) rootName = rawPath.split('/')[0]
    if (file.size > 5 * 1024 * 1024) throw Error('目录内单个文件不能超过 5 MB：' + rawPath)
    total += file.size
    if (total > 20 * 1024 * 1024) throw Error('目录内容总大小不能超过 20 MB')
    if (entries.length >= 200) throw Error('目录文件数量不能超过 200 个')
    entries.push({ path: rawPath, content: new Uint8Array(await file.arrayBuffer()) })
  }
  if (!entries.length) throw Error('所选目录为空')
  return { buffer: buildPluginPackageZip(entries), rootName: rootName || 'static-app' }
}

/** 按最新表单元信息重打包静态 ZIP：原始产物 + 占位 main.js。 */
export async function buildStaticWebAppPackage(buffer: ArrayBuffer, stubSource: string): Promise<ArrayBuffer> {
  const files = await staticArchive(buffer)
  if (!files.has('index.html')) throw Error('组件包缺少入口文件 index.html')
  if (files.has('main.js')) throw Error('静态 Web 应用包根目录不能包含 main.js，请仅打包构建产物')
  scriptMetadata(stubSource)
  const entries: PluginPackageZipEntry[] = [
    { path: 'main.js', content: stubSource },
    ...[...files.entries()].map(([path, bytes]) => ({ path, content: bytes })),
  ]
  return buildPluginPackageZip(entries)
}
