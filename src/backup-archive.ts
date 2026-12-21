/**
 * 备份压缩包：config.json 只保存桌面配置，manifest.json 记录本地组件映射，
 * components/*.zip 仅包含用户自建/草稿组件；云端与官方内置组件不打包源码。
 */
import { migrateOfficialWidgets } from './desktop/official-widgets'
import { OFFICIAL_WIDGET_UIDS } from './desktop/official-widget-limits'
import { buildPluginPackageZip, type PluginPackageZipEntry } from './desktop/plugin-package-export'
import { parsePluginPackage, parseZipArchive, sha256Hex, type ParsedPluginPackage } from '../native/plugin-package.js'
import {
  deletePluginPackage,
  packageKeyOf,
  parseCachedPluginPackage,
  readPluginPackageRecord,
  savePluginPackage,
} from '../native/plugin-package-store.js'
import { readScriptResourceFiles } from './script-resource-store'
import { readScriptDraft, saveScriptDraft, deleteScriptDraft, type ScriptDraft } from './script-draft-store'
import { listLocalIcons, readLocalIcon, removeLocalIcon, saveLocalIconRecord, type LocalIconRecord } from './icon-service'
import { portableDesktop, validateDesktop, type Desktop, type Json } from './native-model'
import { sourceScriptVersion } from './cloud-plugin-updates'
import { scriptHeaderFields, scriptSizes } from '../native/script-model.js'

type Entry = Record<string, Json>

export interface BackupManifestEntry {
  key: string
  file: string
  instances: string[]
  name?: string
  version?: string
  openSource?: boolean
}

export interface BackupManifest {
  format: 'xtab-backup'
  version: 1
  config: 'config.json'
  components: BackupManifestEntry[]
  /** 本机未同步图标的内容摘要；旧备份可缺省。 */
  icons?: string[]
}

export interface BackupPackage extends BackupManifestEntry {
  buffer: ArrayBuffer
  entry: string
  source: string
  manifest: Record<string, unknown>
  parsed: ParsedPluginPackage
}

export interface BackupArchive {
  snapshot: Desktop
  packages: BackupPackage[]
  /** 备份内嵌的本机图标，恢复时写回本地图标库。 */
  icons: LocalIconRecord[]
}

const BACKUP_FORMAT = 'xtab-backup'
const BACKUP_VERSION = 1
const BACKUP_CONFIG = 'config.json'
const BACKUP_MAX_BYTES = 128 * 1024 * 1024
const BACKUP_MAX_FILES = 512
const BACKUP_MAX_FILE = 32 * 1024 * 1024
const BACKUP_MAX_TOTAL = 128 * 1024 * 1024
const BUSINESS_CONFIG_FIELDS = ['scriptStorage', 'scriptData', 'nativeStorage'] as const
/** 仅属于用户业务数据或界面临时状态的顶层存储键，备份与恢复均不搬运。 */
const DATA_STORAGE_KEYS = [
  'todo',
  'todoFolder',
  'db:todo',
  'db:todoFolder',
  'db:notes',
  'weather',
  'weather-list',
  'weather-default-city',
  'xtab-city',
  'searchHistory',
  'app-countdown-dayoff',
  'daysmatter-festival',
  'eatMenus',
] as const

interface ScriptEntry {
  item: Entry
  config: Entry
}

/** 按桌面分组与文件夹顺序遍历真实组件条目，不把业务数据里的伪对象当成组件。 */
function componentEntries(snapshot: Desktop): ScriptEntry[] {
  const output: ScriptEntry[] = []
  const visit = (children: Json | undefined): void => {
    if (!Array.isArray(children)) return
    for (const raw of children) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
      const item = raw as Entry
      if (item.type === 'folder') {
        visit(item.children)
        continue
      }
      if (item.type !== 'component') continue
      const config = item.config && typeof item.config === 'object' && !Array.isArray(item.config) ? (item.config as Entry) : null
      if (config) output.push({ item, config })
    }
  }
  for (const group of snapshot.navConfig) visit(group.children)
  return output
}

/** 仅脚本组件参与备份源码与本地包映射。 */
function scriptEntries(snapshot: Desktop): ScriptEntry[] {
  return componentEntries(snapshot).filter(({ item }) => item.component === 'xtabScript')
}

/** 官方内置时钟/搜索随宿主交付，只保留配置，源码由宿主默认数据恢复。 */
function isOfficialBuiltin(config: Entry): boolean {
  const uid = typeof config.scriptUid === 'string' ? config.scriptUid : ''
  return uid === OFFICIAL_WIDGET_UIDS.clock || uid === OFFICIAL_WIDGET_UIDS.search
}

/** 与现有本机项判定保持一致：本机草稿、分享脚本、无云端 ID 或 local-* 都属于本地组件。 */
function isLocalComponent(config: Entry): boolean {
  const pluginId = typeof config.pluginId === 'string' ? config.pluginId.trim() : ''
  return config.localDraft === true || config.scriptShared === true || !pluginId || pluginId.startsWith('local-')
}

function isBackupLocal(config: Entry): boolean {
  return isLocalComponent(config) && !isOfficialBuiltin(config)
}

function packageKey(config: Entry): string {
  return packageKeyOf(config)
}

function manifestKey(item: Entry, config: Entry): string {
  return packageKey(config) || 'item:' + String(item.id || '')
}

/** 读取本地组件缓存包；格式损坏时抛出错误，不能静默导出缺少素材的组件。 */
async function readCachedPackage(
  key: string,
): Promise<{ record: Awaited<ReturnType<typeof readPluginPackageRecord>>; parsed: ParsedPluginPackage } | null> {
  if (!key || key.startsWith('item:')) return null
  const record = await readPluginPackageRecord(key)
  if (!record) return null
  const parsed =
    (await parseCachedPluginPackage(key, record).catch(() => null)) || (await parsePluginPackage(await record.blob.arrayBuffer()))
  return parsed ? { record, parsed } : null
}

/** 合并本地缓存包素材与编辑器资源，入口脚本始终使用桌面配置中的最新源码。 */
function localPackageFiles(
  key: string,
  source: string,
  cached: { parsed: ParsedPluginPackage } | null,
  resources: Map<string, Uint8Array>,
): { entry: string; files: PluginPackageZipEntry[] } {
  const parsed = cached?.parsed || null
  const entry = parsed?.entry && parsed.entry !== 'manifest.json' ? parsed.entry : 'main.js'
  const files = new Map<string, Uint8Array>()
  if (parsed) {
    for (const [path, bytes] of parsed.files) {
      if (path === parsed.entry || path === 'manifest.json') continue
      files.set(path, bytes)
    }
    const manifest = parsed.files.get('manifest.json')
    if (manifest) files.set('manifest.json', manifest)
  }
  for (const [path, bytes] of resources) {
    if (path !== 'manifest.json' && path !== entry) files.set(path, bytes)
  }
  files.set(entry, new TextEncoder().encode(source))
  return {
    entry,
    files: [...files].sort(([left], [right]) => left.localeCompare(right)).map(([path, content]) => ({ path, content })),
  }
}

/** 仅保留配置：清除备注正文、待办与组件业务存储，并移除全部组件源码。 */
function configOnlyDesktop(snapshot: Desktop): Desktop {
  const value = structuredClone(snapshot)
  value.notes = []
  const storage = value.storage as Record<string, Json>
  for (const key of DATA_STORAGE_KEYS) delete storage[key]
  for (const { config } of componentEntries(value)) {
    delete config.sourceScript
    for (const field of BUSINESS_CONFIG_FIELDS) delete config[field]
  }
  return validateDesktop(value)
}

/** 统计会进入备份的本机组件数量，与导出清单口径一致，供备份列表展示。 */
export function backupComponentCount(snapshot: Desktop): number {
  const copy = portableDesktop(snapshot)
  return scriptEntries(copy).filter(({ config }) => isBackupLocal(config)).length
}

/** 生成安全的组件包文件名，避免路径字符或大小写冲突。 */
function safeComponentName(key: string): string {
  const cleaned = key
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
  return cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned : 'component'
}

function exactBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? (bytes.buffer as ArrayBuffer) : bytes.slice().buffer
}

function parseJsonBytes(bytes: Uint8Array, label: string): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, ''))
  } catch {
    throw Error(label + ' 不是有效的 JSON')
  }
}

/** 导出配置与本地组件压缩包；云端组件只保留配置元数据，不包含源码。 */
export async function exportBackupArchive(snapshot: Desktop): Promise<ArrayBuffer> {
  const copy = portableDesktop(snapshot)
  const groups: Array<{
    key: string
    source: string
    files: PluginPackageZipEntry[]
    instances: string[]
    name: string
    version: string
    openSource: boolean
  }> = []
  const cachedPackages = new Map<string, Awaited<ReturnType<typeof readCachedPackage>>>()
  const resources = new Map<string, Map<string, Uint8Array>>()
  for (const { item, config } of scriptEntries(copy)) {
    if (!isBackupLocal(config)) continue
    const key = packageKey(config)
    const groupKey = manifestKey(item, config)
    let cached = key ? cachedPackages.get(key) || null : null
    if (key && !cachedPackages.has(key)) {
      cached = await readCachedPackage(key)
      cachedPackages.set(key, cached)
    }
    const configSource = ''
    const draftId = String(config.scriptUid || key || '')
    const draft =
      (draftId ? await readScriptDraft(draftId).catch(() => null) : null) ||
      (key && key !== draftId ? await readScriptDraft(key).catch(() => null) : null)
    const source = draft?.source || cached?.parsed.source || configSource
    if (!source) throw Error('本地组件「' + String(item.name || groupKey) + '」缺少源码，无法导出备份')
    const existing = groups.find((group) => group.key === groupKey && group.source === source)
    if (existing) {
      existing.instances.push(String(item.id || ''))
      continue
    }
    if (key && !resources.has(key)) resources.set(key, await readScriptResourceFiles(key))
    const packed = localPackageFiles(key, source, cached, resources.get(key) || new Map())
    groups.push({
      key: groupKey,
      source,
      files: packed.files,
      instances: [String(item.id || '')],
      name: String(item.name || ''),
      version: String(config.pluginVersion || draft?.version || sourceScriptVersion(source) || ''),
      openSource: config.pluginOpenSource !== false,
    })
  }
  const files: PluginPackageZipEntry[] = []
  const manifestComponents: BackupManifestEntry[] = []
  const usedNames = new Set<string>()
  for (const group of groups) {
    const base = safeComponentName(group.key)
    let name = base
    for (let index = 2; usedNames.has(name.toLowerCase()); index++) name = base + '-' + index
    usedNames.add(name.toLowerCase())
    const file = 'components/' + name + '.zip'
    files.push({ path: file, content: new Uint8Array(buildPluginPackageZip(group.files)) })
    manifestComponents.push({
      key: group.key,
      file,
      instances: group.instances,
      name: group.name,
      version: group.version,
      openSource: group.openSource,
    })
  }
  // 本机图标以内容摘要命名一并打包，保证未登录备份在换机或离线恢复后仍能显示。
  const localIcons = await listLocalIcons().catch(() => [])
  const iconFiles: PluginPackageZipEntry[] = []
  for (const icon of localIcons) {
    if (!/^[0-9a-f]{64}$/.test(icon.id) || icon.size > 256 * 1024) continue
    iconFiles.push({ path: 'icons/' + icon.id + '.png', content: new Uint8Array(await icon.blob.arrayBuffer()) })
  }
  const manifest: BackupManifest = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    config: BACKUP_CONFIG,
    components: manifestComponents,
    ...(iconFiles.length ? { icons: iconFiles.map((file) => file.path.slice('icons/'.length, -'.png'.length)) } : {}),
  }
  return buildPluginPackageZip([
    { path: 'manifest.json', content: JSON.stringify(manifest, null, 2) },
    { path: BACKUP_CONFIG, content: JSON.stringify(configOnlyDesktop(copy), null, 2) },
    ...files,
    ...iconFiles,
  ])
}

/** 解析备份压缩包，恢复本地组件源码，并返回待落盘的组件包。 */
export async function readBackupArchive(buffer: ArrayBuffer): Promise<BackupArchive> {
  const bytes = buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : new Uint8Array(0)
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04)
    throw Error('请选择 xTab 备份 ZIP 文件')
  let files: Map<string, Uint8Array>
  try {
    files = await parseZipArchive(buffer, {
      maxBytes: BACKUP_MAX_BYTES,
      maxFiles: BACKUP_MAX_FILES,
      maxFile: BACKUP_MAX_FILE,
      maxTotal: BACKUP_MAX_TOTAL,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : '读取备份压缩包失败'
    throw Error(message.replaceAll('插件包', '备份文件'))
  }
  const manifestBytes = files.get('manifest.json')
  if (!manifestBytes) throw Error('备份缺少 manifest.json')
  const manifest = parseJsonBytes(manifestBytes, 'manifest.json') as Partial<BackupManifest> | null
  if (
    !manifest ||
    typeof manifest !== 'object' ||
    Array.isArray(manifest) ||
    manifest.format !== BACKUP_FORMAT ||
    manifest.version !== BACKUP_VERSION
  )
    throw Error('备份文件格式或版本无效')
  if (manifest.config !== BACKUP_CONFIG) throw Error('备份配置路径无效')
  const configBytes = files.get(BACKUP_CONFIG)
  if (!configBytes) throw Error('备份缺少 config.json')
  if (!Array.isArray(manifest.components) || manifest.components.length > 300) throw Error('备份组件清单无效')

  const declared = new Set(['manifest.json', BACKUP_CONFIG])
  const entries: BackupManifestEntry[] = []
  for (const raw of manifest.components) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('备份组件清单无效')
    const entry = raw as unknown as Record<string, unknown>
    const key = entry.key
    const file = entry.file
    const instances = entry.instances
    if (typeof key !== 'string' || !key || key.length > 200) throw Error('备份组件标识无效')
    if (typeof file !== 'string' || !/^components\/[A-Za-z0-9._-]+\.zip$/.test(file)) throw Error('备份组件包路径无效')
    if (declared.has(file)) throw Error('备份组件包重复：' + file)
    if (!files.has(file)) throw Error('备份缺少组件包：' + file)
    if (!Array.isArray(instances) || !instances.length || instances.some((id) => typeof id !== 'string' || !id || id.length > 100))
      throw Error('备份组件实例列表无效')
    if (entry.name !== undefined && (typeof entry.name !== 'string' || entry.name.length > 200)) throw Error('备份组件名称无效')
    if (entry.version !== undefined && (typeof entry.version !== 'string' || entry.version.length > 50)) throw Error('备份组件版本无效')
    if (entry.openSource !== undefined && typeof entry.openSource !== 'boolean') throw Error('备份组件开源标记无效')
    declared.add(file)
    entries.push({
      key,
      file,
      instances: [...instances] as string[],
      ...(typeof entry.name === 'string' ? { name: entry.name } : {}),
      ...(typeof entry.version === 'string' ? { version: entry.version } : {}),
      ...(typeof entry.openSource === 'boolean' ? { openSource: entry.openSource } : {}),
    })
  }
  const icons: LocalIconRecord[] = []
  if (manifest.icons !== undefined) {
    if (!Array.isArray(manifest.icons) || manifest.icons.length > 300) throw Error('备份图标清单无效')
    for (const id of manifest.icons) {
      if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id)) throw Error('备份图标标识无效')
      const file = 'icons/' + id + '.png'
      if (declared.has(file) || !files.has(file)) throw Error('备份缺少图标文件：' + file)
      const bytes = files.get(file)!
      if (!bytes.byteLength || bytes.byteLength > 256 * 1024) throw Error('备份图标文件无效：' + file)
      declared.add(file)
      icons.push({
        id,
        blob: new Blob([exactBuffer(bytes)], { type: 'image/png' }),
        mime: 'image/png',
        size: bytes.byteLength,
        synced: false,
        createdAt: Date.now(),
      })
    }
  }
  for (const path of files.keys()) if (!declared.has(path)) throw Error('备份文件包含未声明的条目：' + path)

  let snapshot: Desktop
  try {
    snapshot = validateDesktop(parseJsonBytes(configBytes, BACKUP_CONFIG))
  } catch (error) {
    throw Error('备份配置无效：' + (error instanceof Error ? error.message : '格式错误'))
  }
  const packages: BackupPackage[] = []
  for (const entry of entries) {
    const componentBuffer = exactBuffer(files.get(entry.file)!)
    let parsed: ParsedPluginPackage
    try {
      parsed = await parsePluginPackage(componentBuffer)
    } catch (error) {
      throw Error('本地组件包损坏：' + (error instanceof Error ? error.message : '格式错误'))
    }
    if (!parsed.source) throw Error('本地组件包缺少入口源码')
    packages.push({ ...entry, buffer: componentBuffer, entry: parsed.entry, source: parsed.source, manifest: parsed.manifest, parsed })
  }
  const instancePackages = new Map<string, BackupPackage>()
  const keyPackages = new Map<string, BackupPackage>()
  for (const pkg of packages) {
    for (const id of pkg.instances) {
      if (instancePackages.has(id) && instancePackages.get(id) !== pkg) throw Error('备份组件实例重复：' + id)
      instancePackages.set(id, pkg)
    }
    if (!pkg.key.startsWith('item:')) keyPackages.set(pkg.key, pkg)
  }
  const usedPackages = new Set<BackupPackage>()
  for (const { item, config } of scriptEntries(snapshot)) {
    if (!isBackupLocal(config)) continue
    const id = String(item.id || '')
    const key = manifestKey(item, config)
    const pkg = instancePackages.get(id) || keyPackages.get(key)
    if (!pkg) throw Error('备份缺少本地组件包：' + String(item.name || key))
    // 源码存于本地草稿库，不写回桌面配置；此处仅确认每个本机实例都有对应组件包。
    usedPackages.add(pkg)
  }
  for (const pkg of packages) if (!usedPackages.has(pkg)) throw Error('备份包含未使用的组件包：' + pkg.file)
  return { snapshot, packages, icons }
}

/** 仅配置导入不能删除当前设备已有的正文、待办和内联业务数据。 */
function preserveCurrentData(imported: Desktop, current: Desktop): Desktop {
  const next = structuredClone(imported)
  next.notes = structuredClone(current.notes)
  const storage = next.storage as Record<string, Json>
  const currentStorage = current.storage as Record<string, Json>
  for (const key of DATA_STORAGE_KEYS) {
    delete storage[key]
    if (Object.prototype.hasOwnProperty.call(currentStorage, key)) storage[key] = structuredClone(currentStorage[key])
  }
  const previous = new Map<string, Entry>()
  for (const { item, config } of componentEntries(current)) previous.set(String(item.id), config)
  for (const { item, config } of componentEntries(next)) {
    const before = previous.get(String(item.id))
    for (const field of BUSINESS_CONFIG_FIELDS) {
      delete config[field]
      if (before && before[field] !== undefined) config[field] = structuredClone(before[field])
    }
  }
  return validateDesktop(next)
}

/** 恢复本地组件包并提交配置；提交或写入失败时还原已有组件包，避免破坏当前环境。 */
export async function restoreBackupArchive<T>(
  archive: BackupArchive,
  current: Desktop,
  commit: (desktop: Desktop, backup?: Desktop) => Promise<T>,
): Promise<T> {
  const snapshot = structuredClone(archive.snapshot)
  const prepared = preserveCurrentData(snapshot, current)
  migrateOfficialWidgets(prepared)
  // 本机组件源码恢复到本地草稿库，桌面配置只保留 scriptUid 引用与元数据。
  const restoredDrafts = new Map<string, ScriptDraft>()
  for (const { item, config } of scriptEntries(prepared)) {
    if (!isBackupLocal(config)) continue
    const id = String(item.id || '')
    const key = manifestKey(item, config)
    const pkg =
      archive.packages.find((entry) => entry.instances.includes(id)) ||
      archive.packages.find((entry) => entry.key === key && !entry.key.startsWith('item:'))
    if (!pkg) throw Error('备份缺少本地组件包：' + String(item.name || key))
    const draftId = String(config.scriptUid || (pkg.key.startsWith('item:') ? 'local-' + id : pkg.key))
    config.scriptUid = draftId
    const fields = (() => {
      try {
        return scriptHeaderFields(pkg.source) || {}
      } catch {
        return {}
      }
    })() as Record<string, string>
    restoredDrafts.set(draftId, {
      id: draftId,
      name: String(item.name || fields.name || '未命名组件'),
      description: String(item.description || fields.description || ''),
      category: fields.category || '工具',
      size: String(item.size || fields.size || '1x2'),
      sizes: scriptSizes(typeof (fields as any).sizes === 'string' ? (fields as any).sizes : ''),
      source: pkg.source,
      version: pkg.version || sourceScriptVersion(pkg.source) || '1.0.0',
      openSource: pkg.openSource !== false,
      pluginId: typeof config.pluginId === 'string' ? config.pluginId : '',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })
  }
  const finalSnapshot = validateDesktop(prepared)
  const previousDrafts = new Map<string, ScriptDraft | null>()
  for (const id of restoredDrafts.keys()) previousDrafts.set(id, await readScriptDraft(id).catch(() => null))

  const records = new Map<string, BackupPackage>()
  for (const pkg of archive.packages) {
    if (!pkg.key || pkg.key.startsWith('item:')) continue
    records.set(pkg.key, pkg)
  }
  const previous = new Map<
    string,
    { buffer: ArrayBuffer; meta: { version: string; entry: string; openSource: boolean; digest: string; publishedVersion?: string } } | null
  >()
  for (const key of records.keys()) {
    const record = await readPluginPackageRecord(key)
    previous.set(
      key,
      record
        ? {
            buffer: await record.blob.arrayBuffer(),
            meta: {
              version: record.version,
              entry: record.entry,
              openSource: record.openSource,
              digest: record.digest,
              ...(record.publishedVersion ? { publishedVersion: record.publishedVersion } : {}),
            },
          }
        : null,
    )
  }
  const written: string[] = []
  const writtenDrafts: string[] = []
  const writtenIcons: string[] = []
  const previousIcons = new Map<string, LocalIconRecord | undefined>()
  for (const icon of archive.icons || []) previousIcons.set(icon.id, await readLocalIcon(icon.id))
  try {
    for (const icon of archive.icons || []) {
      await saveLocalIconRecord(icon)
      writtenIcons.push(icon.id)
    }
    for (const [id, draft] of restoredDrafts) {
      await saveScriptDraft(draft)
      writtenDrafts.push(id)
    }
    for (const [key, pkg] of records) {
      await savePluginPackage(
        key,
        pkg.buffer,
        {
          version: pkg.version || sourceScriptVersion(pkg.source) || '',
          entry: pkg.entry,
          openSource: pkg.openSource !== false,
          digest: await sha256Hex(pkg.buffer),
        },
        pkg.parsed,
      )
      written.push(key)
    }
    return await commit(finalSnapshot, current)
  } catch (error) {
    const errors: unknown[] = []
    for (const key of written) {
      const previousRecord = previous.get(key)
      try {
        if (previousRecord) await savePluginPackage(key, previousRecord.buffer, previousRecord.meta)
        else await deletePluginPackage(key)
      } catch (reason) {
        errors.push(reason)
      }
    }
    for (const id of writtenDrafts) {
      const before = previousDrafts.get(id) || null
      try {
        if (before) await saveScriptDraft(before)
        else await deleteScriptDraft(id)
      } catch (reason) {
        errors.push(reason)
      }
    }
    for (const id of writtenIcons) {
      try {
        const before = previousIcons.get(id)
        if (before) await saveLocalIconRecord(before)
        else await removeLocalIcon(id)
      } catch (reason) {
        errors.push(reason)
      }
    }
    if (errors.length) throw Error('导入失败，原本地组件或图标未能完整恢复；请保留备份并检查浏览器存储空间或权限。')
    throw error
  }
}
