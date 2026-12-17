import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { ref, watch, nextTick } from 'vue'
import { expect, it, vi } from 'vitest'
// 单元夹具使用固定骨架，避免完整默认分组干扰组件场景。
import { createBootstrapDesktop as createDesktop } from '../src/native-model'
import { migrateOfficialCloudPlugins } from '../src/desktop/official-cloud-plugins'
import { refreshCloudPlugins } from '../src/cloud-plugin-updates'
import { syncComponentsFromInit } from '../src/plugin-init-sync'
import { OFFICIAL_CALENDAR_SOURCE, OFFICIAL_NOTES_SOURCE } from '../src/desktop/official-widgets'
import { OFFICIAL_CLOUD_PLUGIN_IDS } from '../src/desktop/official-cloud-plugin-ids'

const app = readFileSync('src/App.vue', 'utf8')
const code = ts.transpileModule(app.slice(app.indexOf('let componentSyncTask:'), app.indexOf('/** 本地快照挂载后')), {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText

/** 固定下载与已安装版本，避免内置源码升级改变测试场景。 */
function withVersion(source: string, version: string): string {
  return source.replace(/(@version\s+)[^\r\n]+/, '$1' + version)
}

it('版本请求慢于配置切换时，旧任务结束后补查最新桌面', async () => {
  let release!: (value: unknown[]) => void
  const state = ref({ key: 'guest', document: { snapshot: createDesktop() } })
  const commitDesktop = vi.fn()
  const readInitComponents = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve
        }),
    )
    .mockResolvedValue([])
  const sync = vi.fn(async (desktop) => ({ desktop, updated: ['changed'] }))
  const context = vm.createContext({
    state,
    ref,
    watch: vi.fn(),
    ready: ref(true),
    busy: ref(false),
    blocked: false,
    saving: false,
    pending: undefined,
    editing: false,
    panel: ref(''),
    accountTarget: ref(null),
    revision: 0,
    structuredClone,
    readInitComponents,
    migrateOfficialCloudPlugins: async () => false,
    syncComponentsFromInit: sync,
    readCachedPluginRuntime: vi.fn(),
    fetchPluginRuntimeDirect: vi.fn(),
    commitDesktop,
  })
  vm.runInContext(code, context)
  const first = vm.runInContext('syncComponentsOnOpen()', context)
  context.revision = 1
  state.value.document.snapshot.navConfig[0].name = '配置已返回'
  vm.runInContext('syncComponentsOnOpen()', context)
  release([])
  await first
  await vi.waitFor(() => expect(commitDesktop).toHaveBeenCalledOnce())
  expect(readInitComponents).toHaveBeenCalledTimes(2)
  expect(commitDesktop.mock.calls[0][0].navConfig[0].name).toBe('配置已返回')
})

// 使用真实 Vue ref 的深层代理，覆盖宿主启动时读取快照、按 init 清单更新并保存的完整边界。
it.each(['migration', 'update', 'deletion'])('响应式桌面快照可完成云端 %s 并保存，原实例数据保持独立', async (mode) => {
  const desktop = createDesktop()
  desktop.navConfig[0].children = [
    {
      id: 'calendar',
      type: 'component',
      component: 'xtabScript',
      config: {
        pluginId: mode === 'migration' ? 'p-16dac78d7d6c4a9ea58ec6cb' : OFFICIAL_CLOUD_PLUGIN_IDS.calendar,
        pluginVersion: '1.0.2',
        sourceScript: withVersion(OFFICIAL_CALENDAR_SOURCE, '1.0.2'),
        scriptStorage: { keep: true },
      },
    },
  ]
  const state = ref({ key: 'guest', document: { snapshot: desktop } })
  const commitDesktop = vi.fn()
  const source = withVersion(OFFICIAL_CALENDAR_SOURCE, '1.0.3')
  const entry = {
    id: OFFICIAL_CLOUD_PLUGIN_IDS.calendar,
    version: '1.0.3',
    sha256: 'a'.repeat(64),
    hasPackage: true,
    openSource: true,
  }
  const download = vi.fn(async () => ({ source, version: '1.0.3', digest: 'a'.repeat(64) }))
  const context = vm.createContext({
    state,
    ref,
    watch: vi.fn(),
    ready: ref(true),
    busy: ref(false),
    blocked: false,
    saving: false,
    pending: undefined,
    editing: false,
    panel: ref(''),
    accountTarget: ref(null),
    revision: 0,
    structuredClone,
    migrateOfficialCloudPlugins,
    syncComponentsFromInit,
    readInitComponents: vi.fn(async () => (mode === 'deletion' ? [] : [entry])),
    isCloudPluginDeleted: vi.fn(async () => true),
    readCachedPluginRuntime: vi.fn(async () =>
      mode === 'update' ? { source: withVersion(OFFICIAL_CALENDAR_SOURCE, '1.0.2'), version: '1.0.2', digest: 'b'.repeat(64) } : null,
    ),
    fetchPluginRuntimeDirect: download,
    fetchPluginRuntime: vi.fn(async () => ({ source, version: '1.0.3' })),
    seedScriptCloudStorage: vi.fn(),
    commitDesktop,
  })
  vm.runInContext(code, context)
  await vm.runInContext('syncComponentsOnOpen()', context)
  expect(commitDesktop).toHaveBeenCalledOnce()
  if (mode === 'deletion') {
    expect(commitDesktop.mock.calls[0][0].navConfig[0].children).toEqual([])
    expect(download).not.toHaveBeenCalled()
    expect(context.isCloudPluginDeleted).toHaveBeenCalledOnce()
  } else {
    expect(commitDesktop.mock.calls[0][0].navConfig[0].children[0]).toMatchObject({
      config: { pluginId: OFFICIAL_CLOUD_PLUGIN_IDS.calendar, pluginVersion: '1.0.3', scriptStorage: { keep: true } },
    })
    expect(context.isCloudPluginDeleted).not.toHaveBeenCalled()
  }
  expect(state.value.document.snapshot).toMatchObject({ navConfig: [{ children: [{ config: { pluginVersion: '1.0.2' } }] }] })
})

it('版本列表不可用时保留本地组件，不逐个查询详情', async () => {
  const desktop = createDesktop()
  const oldSource = withVersion(OFFICIAL_NOTES_SOURCE, '1.2.1')
  desktop.navConfig[0].children = [
    {
      id: 'notes',
      type: 'component',
      component: 'xtabScript',
      config: {
        pluginId: OFFICIAL_CLOUD_PLUGIN_IDS.notes,
        pluginVersion: '1.2.1',
        sourceScript: oldSource,
        scriptStorage: { keep: true },
      },
    },
  ]
  const state = ref({ key: 'guest', document: { snapshot: desktop } })
  const commitDesktop = vi.fn()
  const plugin = {
    id: OFFICIAL_CLOUD_PLUGIN_IDS.notes,
    version: '1.2.3',
    liveVersion: '1.2.3',
    source: OFFICIAL_NOTES_SOURCE,
    hasPackage: true,
    openSource: true,
  }
  const lookup = vi.fn(async () => ({ plugin }))
  const runtime = vi.fn(async () => ({ source: OFFICIAL_NOTES_SOURCE, version: '1.2.3' }))
  const context = vm.createContext({
    state,
    ref,
    watch: vi.fn(),
    ready: ref(true),
    busy: ref(false),
    blocked: false,
    saving: false,
    pending: undefined,
    editing: false,
    panel: ref(''),
    accountTarget: ref(null),
    revision: 0,
    structuredClone,
    migrateOfficialCloudPlugins,
    refreshCloudPlugins,
    syncComponentsFromInit,
    readInitComponents: vi.fn(async () => undefined),
    readCachedPluginRuntime: vi.fn(async () => null),
    fetchPluginRuntimeDirect: vi.fn(async () => ({ source: OFFICIAL_NOTES_SOURCE, version: '1.2.3' })),
    fetchPluginRuntime: runtime,
    requestWidget: vi.fn(async () => lookup()),
    seedScriptCloudStorage: vi.fn(),
    commitDesktop,
  })
  vm.runInContext(code, context)
  await vm.runInContext('syncComponentsOnOpen()', context)
  expect(lookup).not.toHaveBeenCalled()
  expect(runtime).not.toHaveBeenCalled()
  expect(commitDesktop).not.toHaveBeenCalled()
})

it('config 到达时正在编辑面板，关闭面板后应用缓存清单且不另发版本请求', async () => {
  const panel = ref('editor'),
    commitDesktop = vi.fn(),
    readInitComponents = vi.fn(async () => [])
  const stops: (() => void)[] = []
  const context = vm.createContext({
    ref,
    watch: (...args: Parameters<typeof watch>) => {
      const stop = watch(...args)
      stops.push(stop)
      return stop
    },
    state: ref({ key: 'guest', document: { snapshot: createDesktop() } }),
    ready: ref(true),
    busy: ref(false),
    blocked: false,
    saving: false,
    pending: undefined,
    editing: false,
    panel,
    accountTarget: ref(null),
    revision: 0,
    document: { hidden: false },
    structuredClone,
    readInitComponents,
    migrateOfficialCloudPlugins: async () => false,
    syncComponentsFromInit: async (desktop: unknown) => ({ desktop, updated: ['updated'] }),
    readCachedPluginRuntime: vi.fn(),
    fetchPluginRuntimeDirect: vi.fn(),
    commitDesktop,
  })
  vm.runInContext(code, context)
  await vm.runInContext('syncComponentsOnOpen()', context)
  expect(readInitComponents).not.toHaveBeenCalled()
  expect(commitDesktop).not.toHaveBeenCalled()
  panel.value = ''
  await nextTick()
  await vi.waitFor(() => expect(commitDesktop).toHaveBeenCalledOnce())
  expect(readInitComponents).toHaveBeenCalledOnce()
  stops.forEach((stop) => stop())
})
