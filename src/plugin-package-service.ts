import { apiBinary, apiForm } from './auth'
import { readStore } from './storage'
import { decryptPluginPackage, parsePluginPackage, sha256Hex } from '../native/plugin-package.js'
import { readPluginPackageRecord, savePluginPackage } from '../native/plugin-package-store.js'

/** 宿主会话；未登录时返回 null，插件包上传必须登录。 */
async function sessionToken(): Promise<string> {
  const session = await readStore<{ token?: string } | null>('session')
  return typeof session?.token === 'string' ? session.token : ''
}

export interface RuntimePackage {
  id: string
  entry: string
  version: string
  openSource: boolean
  source: string
  size: number
  digest: string
}

/** 读取并解析已缓存的运行包，版本一致时直接复用。 */
async function cached(id: string, version: string): Promise<RuntimePackage | null> {
  const record = await readPluginPackageRecord(id)
  if (!record?.blob || (version && record.version && record.version !== version)) return null
  const parsed = await parsePluginPackage(await record.blob.arrayBuffer()).catch(() => null)
  if (!parsed) return null
  return {
    id,
    entry: parsed.entry,
    version: record.version || version,
    openSource: record.openSource !== false,
    source: parsed.source,
    size: record.size || 0,
    digest: record.digest || '',
  }
}

/** 下载运行包并缓存：开源为原始 zip，闭源为 AES-GCM 加密字节，解密后再落盘。 */
export async function fetchPluginRuntime(id: string, version = '', openSource = true): Promise<RuntimePackage> {
  const known = await cached(id, version)
  if (known) return known
  const { buffer } = await apiBinary('/xtab/plugin/runtime', undefined, { id }, { timeout: 60000 })
  const plain = await decryptPluginPackage(id, buffer)
  const parsed = await parsePluginPackage(plain)
  const digest = await sha256Hex(plain)
  await savePluginPackage(id, plain, {
    version,
    entry: parsed.entry,
    openSource,
    digest,
  })
  return { id, entry: parsed.entry, version, openSource, source: parsed.source, size: plain.byteLength, digest }
}

/** 上传作者插件包；返回后端包元数据。 */
export async function uploadPluginPackage(id: string, file: Blob): Promise<Record<string, unknown>> {
  const token = await sessionToken()
  if (!token) throw Error('请先登录后上传插件包')
  const form = new FormData()
  form.append('id', id)
  form.append('file', file, (file as File).name || 'package.zip')
  return apiForm<Record<string, unknown>>('/xtab/plugin/package', token, form, { timeout: 90000 })
}

/** 开源组件下载 zip：在宿主页面触发浏览器下载，不把二进制传回桌面 iframe。 */
export async function downloadPluginPackage(id: string, name: string): Promise<void> {
  const { buffer } = await apiBinary('/xtab/plugin/package', undefined, { id }, { timeout: 60000 })
  const blob = new Blob([buffer], { type: 'application/zip' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = (name || 'widget').replace(/[\\/:*?"<>|\r\n]/g, '_').slice(0, 60) + '.zip'
  anchor.rel = 'noopener'
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
