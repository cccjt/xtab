import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { createDesktop } from '../src/native-model'
import { migrateOfficialCloudPlugins } from '../src/desktop/official-cloud-plugins'
import { refreshCloudPlugins } from '../src/cloud-plugin-updates'
import { OFFICIAL_CALENDAR_SOURCE } from '../src/desktop/official-widgets'
import { OFFICIAL_CLOUD_PLUGIN_IDS } from '../src/desktop/official-cloud-plugin-ids'

const app = readFileSync('src/App.vue', 'utf8')
const code = ts.transpileModule(app.slice(app.indexOf('let cloudPluginTask:'), app.indexOf('/** 本地快照挂载后')), {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText

// 使用真实 Vue ref 的深层代理，覆盖宿主启动时读取快照、异步下载到保存的完整边界。
it.each(['migration', 'update'])('响应式桌面快照可完成云端 %s 并保存，原实例数据保持独立', async (mode) => {
  const desktop = createDesktop()
  desktop.navConfig[0].children = [
    {
      id: 'calendar',
      type: 'component',
      component: 'xtabScript',
      config: {
        pluginId: mode === 'migration' ? 'p-16dac78d7d6c4a9ea58ec6cb' : OFFICIAL_CLOUD_PLUGIN_IDS.calendar,
        pluginVersion: '1.0.2',
        sourceScript: OFFICIAL_CALENDAR_SOURCE,
        scriptStorage: { keep: true },
      },
    },
  ]
  const state = ref({ key: 'guest', document: { snapshot: desktop } })
  const commitDesktop = vi.fn()
  const source = OFFICIAL_CALENDAR_SOURCE.replace('@version 1.0.2', '@version 1.0.3')
  const context = vm.createContext({
    state,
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
    commitDesktop,
    fetchPluginRuntime: vi.fn(async () => ({ source, version: '1.0.3' })),
    requestWidget: vi.fn(async () => ({ plugin: { id: OFFICIAL_CLOUD_PLUGIN_IDS.calendar, version: '1.0.3', source, hasPackage: true } })),
    seedScriptCloudStorage: vi.fn(),
  })
  vm.runInContext(code, context)
  await vm.runInContext(mode === 'migration' ? 'migrateOfficialCloudPluginsOnce(true)' : 'refreshCloudPluginsOnce(true)', context)
  expect(commitDesktop).toHaveBeenCalledOnce()
  expect(commitDesktop.mock.calls[0][0].navConfig[0].children[0]).toMatchObject({
    config: { pluginId: OFFICIAL_CLOUD_PLUGIN_IDS.calendar, pluginVersion: '1.0.3', scriptStorage: { keep: true } },
  })
  expect(state.value.document.snapshot).toMatchObject({ navConfig: [{ children: [{ config: { pluginVersion: '1.0.2' } }] }] })
})
