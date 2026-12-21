/**
 * 本机组件自动备份：只备份我创建的组件（本机草稿、自建桌面脚本、独立本机网页组件）与资源，
 * 写入用户授权过的本地文件夹；不含桌面布局、账号或业务数据。
 *
 * 备份文件固定为 `xtab-local-components.zip`，每次覆盖；恢复只补缺失组件，
 * 不覆盖本机已有草稿，避免用旧备份回退较新的修改。
 */
import { listScriptDrafts, readScriptDraft, saveScriptDraft } from './script-draft-store'
import { readScriptResourceFiles, saveScriptResource } from './script-resource-store'
import { buildPluginPackageZip } from './desktop/plugin-package-export'
import { parseZipArchive } from '../native/plugin-package.js'
import { scriptHeaderFields } from '../native/script-model.js'
import { readStore, writeStore } from './storage'
import type { Desktop } from './native-model'

const BACKUP_FILE = 'xtab-local-components.zip'
const FORMAT = 'xtab-local-components'
const VERSION = 1
const DB_NAME = 'xtab-local-backup-v1'
const HANDLE_STORE = 'handles'
const HANDLE_KEY = 'directory'
const META_KEY = 'localComponentBackup'

type PermissionStateValue = 'granted' | 'prompt' | 'denied' | 'unsupported'

interface DirectoryHandleLike extends FileSystemDirectoryHandle {
  queryPermission?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionStateValue>
  requestPermission?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionStateValue>
}
interface DirectoryPickerWindow extends Window {
  showDirectoryPicker?: (options?: { id?: string; mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>
}

interface LocalComponent {
  key: string
  kind: 'draft' | 'page'
  name: string
  description: string
  category: string
  size: string
  version: string
  openSource: boolean
  pluginId: string
  source: string
  assets: Map<string, Uint8Array>
}

export interface LocalBackupMeta {
  at: number
  count: number
  name: string
}

export interface LocalBackupDirectoryStatus {
  supported: boolean
  configured: boolean
  name: string
  permission: PermissionStateValue
}

export interface LocalBackupRestoreResult {
  restored: number
  skipped: number
  failed: number
}

interface BackupManifestEntry {
  key: string
  kind: 'draft' | 'page'
  name: string
  description: string
  category: string
  size: string
  version: string
  openSource: boolean
  pluginId: string
  source: string
  assets: string[]
}

interface BackupManifest {
  format: string
  version: number
  createdAt: string
  components: BackupManifestEntry[]
}

let database: Promise<IDBDatabase | null> | null = null

/** 非浏览器环境直接返回空，避免影响测试与服务端构建。 */
function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  if (!database)
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1)
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(HANDLE_STORE)) request.result.createObjectStore(HANDLE_STORE)
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error || Error('打开备份目录记录失败'))
    }).catch(() => null)
  return database
}

async function readHandle(): Promise<FileSystemDirectoryHandle | null> {
  const db = await openDatabase()
  if (!db) return null
  return new Promise((resolve, reject) => {
    const request = db.transaction(HANDLE_STORE, 'readonly').objectStore(HANDLE_STORE).get(HANDLE_KEY)
    request.onsuccess = () => resolve((request.result as FileSystemDirectoryHandle) || null)
    request.onerror = () => reject(request.error || Error('读取备份目录失败'))
  })
}

async function writeHandle(handle: FileSystemDirectoryHandle): Promise<void> {
  const db = await openDatabase()
  if (!db) return
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(HANDLE_STORE, 'readwrite')
    transaction.objectStore(HANDLE_STORE).put(handle, HANDLE_KEY)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error || Error('保存备份目录失败'))
  })
}

function pickerWindow(): DirectoryPickerWindow | undefined {
  return typeof window === 'undefined' ? undefined : (window as DirectoryPickerWindow)
}

/** 当前浏览器是否支持选择并写入本地文件夹。 */
export function localBackupSupported(): boolean {
  return typeof pickerWindow()?.showDirectoryPicker === 'function'
}

async function permissionOf(handle: FileSystemDirectoryHandle, request = false): Promise<PermissionStateValue> {
  const target = handle as DirectoryHandleLike
  try {
    if (request && typeof target.requestPermission === 'function')
      return await target.requestPermission({ mode: 'readwrite' })
    if (typeof target.queryPermission === 'function') return await target.queryPermission({ mode: 'readwrite' })
    return 'granted'
  } catch {
    return 'denied'
  }
}

/** 读取当前备份目录状态；失效权限只报告，不在无用户手势时主动弹窗。 */
export async function localBackupDirectoryStatus(): Promise<LocalBackupDirectoryStatus> {
  const supported = localBackupSupported()
  const handle = await readHandle()
  if (!handle) return { supported, configured: false, name: '', permission: supported ? 'prompt' : 'unsupported' }
  return { supported, configured: true, name: handle.name, permission: await permissionOf(handle) }
}

/** 选择或更换备份文件夹；必须由点击等用户手势触发。 */
export async function chooseLocalBackupDirectory(): Promise<FileSystemDirectoryHandle> {
  const picker = pickerWindow()?.showDirectoryPicker
  if (typeof picker !== 'function') throw Error('当前浏览器不支持自动写入本地文件夹')
  const handle = await picker({ id: 'xtab-local-component-backup', mode: 'readwrite' })
  const permission = await permissionOf(handle, true)
  if (permission !== 'granted') throw Error('未获得备份文件夹写入权限')
  await writeHandle(handle)
  return handle
}

/** 已保存的备份目录在浏览器重启后可能需要重新授权；必须由用户点击触发。 */
export async function requestLocalBackupPermission(): Promise<PermissionStateValue> {
  const handle = await readHandle()
  if (!handle) throw Error('尚未选择本机组件备份文件夹')
  return permissionOf(handle, true)
}

export async function readLocalBackupMeta(): Promise<LocalBackupMeta | undefined> {
  return readStore<LocalBackupMeta>(META_KEY)
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function versionOf(source: string, fallback = '1.0.0'): string {
  const matched = /@version\s+([0-9][0-9.]*)/.exec(source)
  return matched?.[1] || fallback
}

function scriptName(item: Record<string, any>, fields: { name?: string } | null): string {
  return text(item.name) || fields?.name || '未命名组件'
}

function isLocalScript(config: Record<string, any> | undefined): boolean {
  if (!config) return false
  if (config.localDraft === true || config.scriptShared === true) return true
  return !config.pluginId || String(config.pluginId).startsWith('local-')
}

/** 沿桌面分组与文件夹收集本机脚本实例，同一 scriptUid 只保留一份。 */
function desktopLocalScripts(snapshot: Desktop): Array<{ key: string; item: Record<string, any> }> {
  const result: Array<{ key: string; item: Record<string, any> }> = []
  const seen = new Set<string>()
  const visit = (items: unknown) => {
    if (!Array.isArray(items)) return
    for (const value of items) {
      if (!value || typeof value !== 'object') continue
      const item = value as Record<string, any>
      if (item.type === 'folder') {
        visit(item.children)
        continue
      }
      if (item.component !== 'xtabScript' || !isLocalScript(item.config)) continue
      const config = item.config as Record<string, any>
      const key = text(config.scriptUid) || text(item.id)
      if (!key || seen.has(key)) continue
      seen.add(key)
      result.push({ key, item })
    }
  }
  for (const group of (snapshot as any).navConfig || []) visit(group.children)
  return result
}

/** 桌面已有脚本的全部身份（含市场组件），用于避免把它们的网页运行记录重复备份。 */
function desktopScriptIdentities(snapshot: Desktop): Set<string> {
  const keys = new Set<string>()
  const visit = (items: unknown) => {
    if (!Array.isArray(items)) return
    for (const value of items) {
      if (!value || typeof value !== 'object') continue
      const item = value as Record<string, any>
      if (item.type === 'folder') {
        visit(item.children)
        continue
      }
      if (item.component !== 'xtabScript') continue
      const config = (item.config || {}) as Record<string, any>
      if (config.scriptUid) keys.add(text(config.scriptUid))
      if (config.pluginId) keys.add(text(config.pluginId))
    }
  }
  for (const group of (snapshot as any).navConfig || []) visit(group.children)
  return keys
}

async function readPagePluginRecords(): Promise<Array<{ id: string; name: string; version: string; source: string }>> {
  const raw = await readStore<unknown>('pagePlugins')
  if (!Array.isArray(raw)) return []
  return raw
    .filter((row): row is Record<string, any> => !!row && typeof row === 'object')
    .filter((row) => row.desktopActive !== false && row.removed !== true)
    .map((row) => ({
      id: text(row.id),
      name: text(row.name) || '未命名组件',
      version: text(row.version) || '1.0.0',
      source: text(row.source),
    }))
    .filter((row) => row.id && row.source)
}

async function resourceFiles(key: string, pluginId = ''): Promise<Map<string, Uint8Array>> {
  const files = await readScriptResourceFiles(key)
  if (!pluginId || pluginId === key) return files
  const linked = await readScriptResourceFiles(pluginId)
  for (const [path, bytes] of linked) if (!files.has(path)) files.set(path, bytes)
  return files
}

/** 汇总需要备份的本机组件；草稿优先，桌面自建脚本只补缺失键。 */
async function collectLocalComponents(snapshot: Desktop): Promise<LocalComponent[]> {
  const result: LocalComponent[] = []
  const seen = new Set<string>()
  const drafts = await listScriptDrafts()
  const desktopScripts = desktopLocalScripts(snapshot)

  for (const draft of drafts) {
    if (!draft.id || seen.has(draft.id) || !draft.source) continue
    seen.add(draft.id)
    result.push({
      key: draft.id,
      kind: 'draft',
      name: draft.name || '未命名组件',
      description: draft.description || '',
      category: draft.category || '工具',
      size: draft.size || '1x2',
      version: draft.version || versionOf(draft.source),
      openSource: draft.openSource !== false,
      pluginId: draft.pluginId || '',
      source: draft.source,
      assets: await resourceFiles(draft.id, draft.pluginId || ''),
    })
  }

  for (const { key, item } of desktopScripts) {
    if (seen.has(key)) continue
    const config = (item.config || {}) as Record<string, any>
    // 本机脚本源码保存在草稿库中，配置只记录 scriptUid 与元数据。
    const source = key ? (await readScriptDraft(key).catch(() => null))?.source || '' : ''
    if (!source) continue
    seen.add(key)
    const fields = scriptHeaderFields(source)
    result.push({
      key,
      kind: 'draft',
      name: scriptName(item, fields),
      description: text(item.description) || fields?.description || '',
      category: fields?.category || '工具',
      size: text(item.size) || fields?.size || '1x2',
      version: versionOf(source, text(config.pluginVersion, '1.0.0')),
      openSource: config.pluginOpenSource !== false,
      pluginId: text(config.pluginId),
      source,
      assets: await resourceFiles(key, text(config.pluginId)),
    })
  }

  // 独立网页组件没有桌面实例与草稿；已有归属的页面记录会在桌面准备时自动重建，不重复备份。
  const represented = new Set<string>()
  for (const draft of drafts) {
    if (draft.id) represented.add(draft.id)
    if (draft.pluginId) represented.add(draft.pluginId)
  }
  for (const { key, item } of desktopScripts) {
    represented.add(key)
    const pluginId = text(item.config?.pluginId)
    if (pluginId) represented.add(pluginId)
  }
  for (const key of desktopScriptIdentities(snapshot)) represented.add(key)
  for (const page of await readPagePluginRecords()) {
    if (represented.has(page.id) || seen.has(page.id)) continue
    seen.add(page.id)
    const fields = scriptHeaderFields(page.source)
    result.push({
      key: page.id,
      kind: 'page',
      name: page.name,
      description: fields?.description || '本机网页组件',
      category: fields?.category || '工具',
      size: '1x2',
      version: page.version || versionOf(page.source),
      openSource: true,
      pluginId: '',
      source: page.source,
      assets: new Map(),
    })
  }
  return result
}

/** 生成只包含本机组件的 ZIP；源码与资源按组件分目录，manifest.json 记录元信息。 */
export async function buildLocalComponentArchive(snapshot: Desktop): Promise<{ buffer: ArrayBuffer; count: number }> {
  const components = await collectLocalComponents(snapshot)
  const entries: Array<{ path: string; content: string | Uint8Array }> = []
  const manifest: BackupManifest = {
    format: FORMAT,
    version: VERSION,
    createdAt: new Date().toISOString(),
    components: [],
  }
  for (const [index, component] of components.entries()) {
    const folder = 'components/' + index
    const sourcePath = folder + '/main.js'
    const assets: string[] = []
    entries.push({ path: sourcePath, content: component.source })
    for (const [path, bytes] of component.assets) {
      const safe = String(path || '')
        .replace(/\\/g, '/')
        .replace(/^\/+/, '')
      if (!safe || safe.includes('..')) continue
      const target = folder + '/' + safe
      entries.push({ path: target, content: bytes })
      assets.push(target)
    }
    manifest.components.push({
      key: component.key,
      kind: component.kind,
      name: component.name,
      description: component.description,
      category: component.category,
      size: component.size,
      version: component.version,
      openSource: component.openSource,
      pluginId: component.pluginId,
      source: sourcePath,
      assets,
    })
  }
  entries.unshift({ path: 'manifest.json', content: JSON.stringify(manifest, null, 2) })
  return { buffer: buildPluginPackageZip(entries), count: components.length }
}

async function writeFile(handle: FileSystemDirectoryHandle, name: string, bytes: ArrayBuffer | Uint8Array): Promise<void> {
  const file = await handle.getFileHandle(name, { create: true })
  const writable = await file.createWritable()
  await writable.write(bytes as unknown as BufferSource)
  await writable.close()
}

/** 立即写入一次备份；权限失效时抛错，由调用方提示用户重新授权。 */
export async function writeLocalComponentBackup(snapshot: Desktop): Promise<LocalBackupMeta> {
  const handle = await readHandle()
  if (!handle) throw Error('尚未选择本机组件备份文件夹')
  if ((await permissionOf(handle)) !== 'granted') throw Error('备份文件夹权限已失效，请在「备份与恢复」中重新授权')
  const archive = await buildLocalComponentArchive(snapshot)
  await writeFile(handle, BACKUP_FILE, archive.buffer)
  const meta: LocalBackupMeta = { at: Date.now(), count: archive.count, name: handle.name }
  await writeStore(META_KEY, meta)
  return meta
}

async function installPagePlugin(entry: BackupManifestEntry, source: string): Promise<void> {
  if (!globalThis.chrome?.runtime?.sendMessage) throw Error('仅扩展内支持恢复本机网页组件')
  const result = await chrome.runtime.sendMessage({
    type: 'pagePlugin',
    action: 'install',
    id: entry.key,
    name: entry.name,
    version: entry.version || '1.0.0',
    source,
  })
  if (!result?.ok) throw Error(result?.error || '恢复本机网页组件失败')
}

/** 从备份恢复缺失组件；本机已有草稿一律跳过，不用旧备份覆盖新修改。 */
export async function restoreLocalComponentBackup(): Promise<LocalBackupRestoreResult> {
  const handle = await readHandle()
  if (!handle) throw Error('尚未选择本机组件备份文件夹')
  if ((await permissionOf(handle)) !== 'granted') throw Error('备份文件夹权限已失效，请在「备份与恢复」中重新授权')
  let buffer: ArrayBuffer
  try {
    buffer = await (await (await handle.getFileHandle(BACKUP_FILE)).getFile()).arrayBuffer()
  } catch {
    throw Error('备份文件夹里没有找到 ' + BACKUP_FILE)
  }
  const files = await parseZipArchive(buffer)
  const manifestBytes = files.get('manifest.json')
  if (!manifestBytes) throw Error('备份缺少 manifest.json')
  let manifest: BackupManifest
  try {
    manifest = JSON.parse(new TextDecoder().decode(manifestBytes))
  } catch {
    throw Error('备份 manifest.json 不是有效 JSON')
  }
  if (manifest.format !== FORMAT || !Array.isArray(manifest.components)) throw Error('不是 xTab 本机组件备份')
  const decoder = new TextDecoder()
  const pagePlugins = new Set((await readPagePluginRecords()).map((row) => row.id))
  const result: LocalBackupRestoreResult = { restored: 0, skipped: 0, failed: 0 }
  for (const entry of manifest.components) {
    if (!entry?.key || !entry.source) {
      result.failed += 1
      continue
    }
    try {
      const sourceBytes = files.get(entry.source)
      if (!sourceBytes) throw Error('缺少组件源码')
      const source = decoder.decode(sourceBytes)
      if (entry.kind === 'page') {
        if (pagePlugins.has(entry.key)) {
          result.skipped += 1
          continue
        }
        await installPagePlugin(entry, source)
        pagePlugins.add(entry.key)
        result.restored += 1
        continue
      }
      if (await readScriptDraft(entry.key)) {
        result.skipped += 1
        continue
      }
      await saveScriptDraft({
        id: entry.key,
        name: entry.name || '已恢复组件',
        description: entry.description || '',
        category: entry.category || '工具',
        size: entry.size || '1x2',
        source,
        version: entry.version || versionOf(source),
        openSource: entry.openSource !== false,
        pluginId: entry.pluginId || '',
        hasPackage: false,
        packageSha256: '',
      })
      const folder = entry.source.slice(0, entry.source.lastIndexOf('/'))
      for (const assetPath of entry.assets || []) {
        if (!assetPath.startsWith(folder + '/')) continue
        const bytes = files.get(assetPath)
        if (!bytes) continue
        const name = assetPath.slice(folder.length + 1).split('/').pop() || 'asset'
        const copy = new Uint8Array(bytes)
        await saveScriptResource(entry.key, new File([copy.buffer as ArrayBuffer], name))
      }
      result.restored += 1
    } catch {
      result.failed += 1
    }
  }
  return result
}
