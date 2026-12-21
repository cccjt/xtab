import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createDesktop, validateDesktop, type Desktop, type Json } from '../src/native-model'
import { exportBackupArchive, readBackupArchive, restoreBackupArchive } from '../src/backup-archive'
import { parsePluginPackage, parseZipArchive } from '../native/plugin-package.js'
import { buildPluginPackageZip } from '../src/desktop/plugin-package-export'
import * as packageStore from '../native/plugin-package-store.js'
import * as resourceStore from '../src/script-resource-store'

const draftState = vi.hoisted(() => ({ drafts: new Map<string, any>() }))
const iconState = vi.hoisted(() => ({ icons: [] as any[], saved: [] as any[], removed: [] as string[] }))
vi.mock('../src/icon-service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/icon-service')>()
  return {
    ...actual,
    listLocalIcons: vi.fn(async () => iconState.icons),
    readLocalIcon: vi.fn(async (id: string) => iconState.icons.find((icon) => icon.id === id)),
    saveLocalIconRecord: vi.fn(async (record: any) => {
      iconState.saved.push(record)
    }),
    removeLocalIcon: vi.fn(async (id: string) => {
      iconState.removed.push(id)
    }),
  }
})
vi.mock('../src/script-draft-store', () => ({
  readScriptDraft: vi.fn(async (id: string) => draftState.drafts.get(id) || null),
  saveScriptDraft: vi.fn(async (input: any) => {
    const record = { ...input, createdAt: input.createdAt || 1, updatedAt: input.updatedAt || 1 }
    draftState.drafts.set(input.id, record)
    return record
  }),
  deleteScriptDraft: vi.fn(async (id: string) => {
    draftState.drafts.delete(id)
  }),
}))

const LOCAL_SOURCE = '// ==UserScript==\n// @name 本地组件\n// @version 1.2.3\n// ==/UserScript==\nroot.textContent="local";'
const SHARED_SOURCE = '// ==UserScript==\n// @name 分享组件\n// @version 1.0.0\n// ==/UserScript==\nroot.textContent="shared";'
const CLOUD_SOURCE = '// ==UserScript==\n// @name 云组件\n// @version 2.0.0\n// ==/UserScript==\nroot.textContent="cloud";'

function sampleDesktop(): Desktop {
  const value = createDesktop()
  value.storage = {
    menuActiveId: '1',
    noteSortBy: 'time',
  } as Record<string, Json>
  value.notes = [{ id: 'n1', title: '标题', content: '正文' }]
  value.componentConfig = {
    ...(value.componentConfig || {}),
    instances: { local: { preferences: { color: 'red' } } },
  }
  value.navConfig = [
    {
      id: 'main',
      name: '桌面',
      children: [
        {
          id: 'local-1',
          type: 'component',
          component: 'xtabScript',
          customIcon: true,
          name: '本地组件',
          size: '2x2',
          config: {
            scriptUid: 'local-one',
            localDraft: true,
            scriptEnabled: true,
            pluginOpenSource: true,
          },
        },
        {
          id: 'cloud-1',
          type: 'component',
          component: 'xtabScript',
          customIcon: true,
          name: '云组件',
          size: '2x2',
          config: {
            scriptUid: 'cloud-one',
            pluginId: 'p-cloud-1',
            pluginVersion: '2.0.0',
            scriptEnabled: true,
            pluginOpenSource: true,
            pluginPackage: true,
          },
        },
        {
          id: 'clock-1',
          type: 'component',
          component: 'xtabScript',
          customIcon: true,
          name: '',
          size: '2x5',
          config: {
            scriptUid: 'xtab-open-clock',
            scriptEnabled: true,
            pluginOpenSource: false,
          },
        },
        {
          id: 'folder-1',
          type: 'folder',
          name: '文件夹',
          children: [
            {
              id: 'shared-1',
              type: 'component',
              component: 'xtabScript',
              customIcon: true,
              name: '分享组件',
              size: '1x1',
              config: {
                scriptUid: 'shared-one',
                scriptShared: true,
                scriptEnabled: true,
                pluginOpenSource: true,
              },
            },
          ],
        },
      ],
    },
  ]
  return validateDesktop(value)
}

async function exportPackage(buffer: ArrayBuffer) {
  const files = await parseZipArchive(buffer)
  const manifest = JSON.parse(new TextDecoder().decode(files.get('manifest.json'))) as {
    format: string
    version: number
    config: string
    components: Array<{ key: string; file: string; instances: string[]; version?: string; openSource?: boolean }>
    icons?: string[]
  }
  const config = JSON.parse(new TextDecoder().decode(files.get('config.json'))) as Desktop
  return { files, manifest, config }
}

function configOf(desktop: Desktop, id: string): Record<string, Json> {
  const pending: Json[] = desktop.navConfig.flatMap((group) => (Array.isArray(group.children) ? group.children : []))
  while (pending.length) {
    const value = pending.shift()
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue
    const item = value as Record<string, Json>
    if (Array.isArray(item.children)) pending.push(...item.children)
    if (item.id === id) return item.config as Record<string, Json>
  }
  throw Error('找不到测试组件 ' + id)
}

beforeEach(() => {
  vi.restoreAllMocks()
  draftState.drafts.clear()
  iconState.icons = []
  iconState.saved = []
  iconState.removed = []
  draftState.drafts.set('local-one', {
    id: 'local-one', name: '本地组件', description: '', category: '工具', size: '2x2',
    source: LOCAL_SOURCE, version: '1.2.3', openSource: true, pluginId: '', createdAt: 1, updatedAt: 1,
  })
  draftState.drafts.set('shared-one', {
    id: 'shared-one', name: '分享组件', description: '', category: '工具', size: '1x1',
    source: SHARED_SOURCE, version: '1.0.0', openSource: true, pluginId: '', createdAt: 1, updatedAt: 1,
  })
  vi.spyOn(packageStore, 'readPluginPackageRecord').mockResolvedValue(null)
  vi.spyOn(packageStore, 'parseCachedPluginPackage').mockResolvedValue(null)
  vi.spyOn(packageStore, 'savePluginPackage').mockResolvedValue({})
  vi.spyOn(packageStore, 'deletePluginPackage').mockResolvedValue(true)
  vi.spyOn(resourceStore, 'readScriptResourceFiles').mockResolvedValue(new Map())
})
afterEach(() => vi.restoreAllMocks())

it('导出压缩包只包含配置与本地组件包，云端和官方内置组件不带源码', async () => {
  vi.spyOn(resourceStore, 'readScriptResourceFiles').mockImplementation(async (key) =>
    key === 'local-one' ? new Map([['assets/logo.png', new Uint8Array([1, 2, 3])]]) : new Map(),
  )
  const buffer = await exportBackupArchive(sampleDesktop())
  const { files, manifest, config } = await exportPackage(buffer)
  expect([...files.keys()].sort()).toEqual(['components/local-one.zip', 'components/shared-one.zip', 'config.json', 'manifest.json'])
  expect(manifest.format).toBe('xtab-backup')
  expect(manifest.version).toBe(1)
  expect(manifest.config).toBe('config.json')
  expect(manifest.components.map((item) => item.key).sort()).toEqual(['local-one', 'shared-one'])
  expect(manifest.components.find((item) => item.key === 'local-one')?.instances).toEqual(['local-1'])

  // 配置只保留布局、基础设置、组件配置与导航，不包含用户数据与组件源码。
  expect(config.notes).toEqual([])
  expect(config.storage).toEqual({ menuActiveId: '1', noteSortBy: 'time' })
  expect(config.componentConfig?.instances).toEqual({ local: { preferences: { color: 'red' } } })
  const local = configOf(config, 'local-1')
  expect(local.sourceScript).toBeUndefined()
  expect(local.scriptStorage).toBeUndefined()
  expect(local.scriptData).toBeUndefined()
  expect(local.nativeStorage).toBeUndefined()
  expect(local.scriptUid).toBe('local-one')
  const cloud = configOf(config, 'cloud-1')
  expect(cloud.sourceScript).toBeUndefined()
  expect(cloud.scriptStorage).toBeUndefined()
  expect(cloud.pluginId).toBe('p-cloud-1')
  expect(cloud.pluginVersion).toBe('2.0.0')
  const clock = configOf(config, 'clock-1')
  expect(clock.sourceScript).toBeUndefined()
  expect(clock.scriptData).toBeUndefined()
  expect(clock.scriptUid).toBe('xtab-open-clock')

  // 本地组件包保留最新源码与编辑器资源，且能被标准插件包解析器读取。
  const packedBytes = files.get('components/local-one.zip')!
  const parsed = await parsePluginPackage(packedBytes.slice().buffer)
  expect(parsed.entry).toBe('main.js')
  expect(parsed.source).toBe(LOCAL_SOURCE)
  expect(new TextDecoder().decode(parsed.files.get('assets/logo.png'))).toBe('\u0001\u0002\u0003')
})

it('导出本地组件时合并缓存素材，但入口脚本使用草稿库最新源码', async () => {
  const cachedZip = buildPluginPackageZip([
    { path: 'main.js', content: '// ==UserScript==\n// @name 本地组件\n// ==/UserScript==\nold();' },
    { path: 'assets/cached.txt', content: 'cached' },
  ])
  vi.spyOn(packageStore, 'readPluginPackageRecord').mockImplementation(async (key) =>
    key === 'local-one'
      ? {
          key,
          blob: new Blob([cachedZip], { type: 'application/zip' }),
          size: cachedZip.byteLength,
          digest: '',
          entry: 'main.js',
          version: '1.2.0',
          openSource: true,
          savedAt: 1,
        }
      : null,
  )
  vi.spyOn(packageStore, 'parseCachedPluginPackage').mockImplementation(async (key, record) => {
    if (key !== 'local-one' || !record) return null
    return parsePluginPackage(await record.blob.arrayBuffer())
  })
  const buffer = await exportBackupArchive(sampleDesktop())
  const { files } = await exportPackage(buffer)
  const parsed = await parsePluginPackage(files.get('components/local-one.zip')!.slice().buffer)
  expect(parsed.source).toBe(LOCAL_SOURCE)
  expect(new TextDecoder().decode(parsed.files.get('assets/cached.txt'))).toBe('cached')
})

it('读取备份压缩包恢复本地组件源码，云端组件只保留配置，旧 JSON 被拒绝', async () => {
  const buffer = await exportBackupArchive(sampleDesktop())
  const archive = await readBackupArchive(buffer)
  expect(archive.packages.map((pkg) => pkg.key).sort()).toEqual(['local-one', 'shared-one'])
  expect(archive.packages.find((pkg) => pkg.key === 'local-one')?.source).toBe(LOCAL_SOURCE)
  const local = configOf(archive.snapshot, 'local-1')
  expect('sourceScript' in local).toBe(false)
  expect('sourceScript' in configOf(archive.snapshot, 'shared-1')).toBe(false)
  expect('sourceScript' in configOf(archive.snapshot, 'cloud-1')).toBe(false)
  expect('sourceScript' in configOf(archive.snapshot, 'clock-1')).toBe(false)

  const legacy = new TextEncoder().encode(JSON.stringify(sampleDesktop())).buffer
  await expect(readBackupArchive(legacy)).rejects.toThrow('备份 ZIP')
})

it('恢复备份只替换配置，保留当前正文、待办和内联业务数据，并恢复本地组件包', async () => {
  const buffer = await exportBackupArchive(sampleDesktop())
  const archive = await readBackupArchive(buffer)
  const current = sampleDesktop()
  current.notes = [{ id: 'keep', title: '保留标题', content: '保留正文' }]
  const commit = vi.fn(async (desktop: Desktop) => {
    expect(desktop.notes).toEqual(current.notes)
    for (const id of ['local-1', 'cloud-1', 'clock-1', 'shared-1']) {
      const config = configOf(desktop, id)
      for (const field of ['sourceScript', 'scriptStorage', 'scriptData', 'nativeStorage'])
        expect(field in config).toBe(false)
    }
    return 'ok'
  })
  await expect(restoreBackupArchive(archive, current, commit)).resolves.toBe('ok')
  expect(commit).toHaveBeenCalledOnce()
  expect(draftState.drafts.get('local-one')?.source).toBe(LOCAL_SOURCE)
  expect(draftState.drafts.get('shared-one')?.source).toBe(SHARED_SOURCE)
  expect(packageStore.savePluginPackage).toHaveBeenCalledWith(
    'local-one',
    expect.any(ArrayBuffer),
    expect.objectContaining({ version: '1.2.3', entry: 'main.js', openSource: true }),
    expect.objectContaining({ source: LOCAL_SOURCE }),
  )
  expect(packageStore.savePluginPackage).toHaveBeenCalledWith(
    'shared-one',
    expect.any(ArrayBuffer),
    expect.objectContaining({ version: '1.0.0' }),
    expect.any(Object),
  )
})

it('提交失败时还原已写入的本地组件包并删除新增包', async () => {
  const buffer = await exportBackupArchive(sampleDesktop())
  const archive = await readBackupArchive(buffer)
  const oldZip = buildPluginPackageZip([{ path: 'main.js', content: 'old local package' }])
  const oldRecord = {
    key: 'local-one',
    blob: new Blob([oldZip], { type: 'application/zip' }),
    size: oldZip.byteLength,
    digest: 'old-digest',
    entry: 'main.js',
    version: '0.9.0',
    openSource: false,
    savedAt: 1,
  }
  vi.spyOn(packageStore, 'readPluginPackageRecord').mockImplementation(async (key) => (key === 'local-one' ? oldRecord : null))
  const saved: Array<{ key: string; version?: string; openSource?: boolean }> = []
  vi.spyOn(packageStore, 'savePluginPackage').mockImplementation(async (key, _buffer, meta) => {
    saved.push({ key, version: meta?.version, openSource: meta?.openSource })
    return {}
  })
  await expect(
    restoreBackupArchive(archive, sampleDesktop(), async () => {
      throw Error('桌面提交失败')
    }),
  ).rejects.toThrow('桌面提交失败')
  expect(
    saved
      .slice(0, 2)
      .map((item) => item.key)
      .sort(),
  ).toEqual(['local-one', 'shared-one'])
  expect(packageStore.savePluginPackage).toHaveBeenLastCalledWith(
    'local-one',
    expect.any(ArrayBuffer),
    expect.objectContaining({ version: '0.9.0', openSource: false, digest: 'old-digest' }),
  )
  expect(packageStore.deletePluginPackage).toHaveBeenCalledWith('shared-one')
})

it('恢复时只恢复本机草稿源码，云端组件配置保持精简', async () => {
  const buffer = await exportBackupArchive(sampleDesktop())
  const archive = await readBackupArchive(buffer)
  draftState.drafts.clear()
  const cloudZip = buildPluginPackageZip([{ path: 'main.js', content: CLOUD_SOURCE }])
  vi.spyOn(packageStore, 'readPluginPackageRecord').mockImplementation(async (key) =>
    key === 'p-cloud-1'
      ? {
          key,
          blob: new Blob([cloudZip], { type: 'application/zip' }),
          size: cloudZip.byteLength,
          digest: 'd',
          entry: 'main.js',
          version: '2.0.0',
          openSource: true,
          savedAt: 1,
        }
      : null,
  )
  let restored: Desktop | undefined
  await restoreBackupArchive(archive, sampleDesktop(), async (desktop) => {
    restored = desktop
  })
  expect(draftState.drafts.get('local-one')?.source).toBe(LOCAL_SOURCE)
  expect(draftState.drafts.get('shared-one')?.source).toBe(SHARED_SOURCE)
  expect('sourceScript' in configOf(restored!, 'cloud-1')).toBe(false)
  expect('sourceScript' in configOf(restored!, 'local-1')).toBe(false)
})

it('备份内嵌本机未同步图标，解析与恢复时写回本地图标库', async () => {
  const id = 'a'.repeat(64)
  const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
  iconState.icons = [{ id, blob: new Blob([bytes], { type: 'image/png' }), mime: 'image/png', size: bytes.length, synced: false, createdAt: 1 }]
  const buffer = await exportBackupArchive(sampleDesktop())
  const { files, manifest } = await exportPackage(buffer)
  expect(manifest.icons).toEqual([id])
  expect(files.has('icons/' + id + '.png')).toBe(true)
  const archive = await readBackupArchive(buffer)
  expect(archive.icons).toHaveLength(1)
  expect(archive.icons[0].id).toBe(id)
  expect(new Uint8Array(await archive.icons[0].blob.arrayBuffer())).toEqual(bytes)
  await restoreBackupArchive(archive, sampleDesktop(), async () => undefined)
  expect(iconState.saved.some((icon) => icon.id === id)).toBe(true)
  expect(iconState.removed).toEqual([])
})
