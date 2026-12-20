import { beforeEach, expect, it, vi } from 'vitest'
import { buildPluginPackageZip } from '../src/desktop/plugin-package-export'
import { parsePluginPackage } from '../native/plugin-package.js'
import { savePluginPackage, readPluginPackageRecord } from '../native/plugin-package-store.js'
import { createDefaultDeps } from '../src/ai-defaults'
import { handleAiCommand } from '../src/ai-commands'

const store = vi.hoisted(() => new Map<string, any>())
const packages = vi.hoisted(() => new Map<string, any>())
const editorDrafts = vi.hoisted(() => [] as any[])
const editorResources = vi.hoisted(() => new Map<string, Map<string, Uint8Array>>())
vi.mock('../src/script-draft-store', () => ({ listScriptDrafts: async () => structuredClone(editorDrafts) }))
vi.mock('../src/script-resource-store', async (original) => ({
  ...(await original<object>()),
  listScriptResources: async (id: string) => [...(editorResources.get(id)?.keys() || [])].map((path) => ({ path })),
  readScriptResourceFiles: async (id: string) => editorResources.get(id) || new Map(),
}))
// 只隔离 IndexedDB 边界；资源收集、ZIP 生成和重新提交仍执行真实实现。
vi.mock('../native/plugin-package-store.js', async (original) => ({
  ...(await original<object>()),
  readPluginPackageRecord: async (key: string) => packages.get(key) || null,
  savePluginPackage: async (key: string, buffer: ArrayBuffer, meta: any) => {
    packages.set(key, { key, blob: new Blob([buffer]), ...meta })
  },
}))
vi.mock('../src/storage', async (original) => ({
  ...(await original<object>()),
  readStore: async (key: string) => structuredClone(store.get(key)),
  writeStore: async (key: string, value: any) => {
    store.set(key, structuredClone(value))
  },
}))
beforeEach(() => {
  store.clear()
  packages.clear()
  editorDrafts.length = 0
  editorResources.clear()
})

it('AI 读取并继续编辑时采用编辑器最新草稿及新资源，原草稿仍保留', async () => {
  const code = '// ==UserScript==\n// @name 计数器\n// @description 测试\n// ==/UserScript==\nroot.textContent="old";'
  const latest = code + '\n// from editor'
  const deps = createDefaultDeps({ mode: 'extension', browser: {} as any })
  const saved = await deps.plugin.call({ action: 'save', name: '计数器', description: '测试', category: '工具', size: '1x1', source: code })
  store.get('pluginDrafts')[0].updatedAt = '2000-01-01T00:00:00.000Z'
  editorDrafts.push({
    id: 'editor-work',
    pluginId: saved.plugin.id,
    source: latest,
    name: '计数器',
    description: '测试',
    category: '工具',
    size: '1x1',
    version: '1.0.0',
    openSource: true,
    updatedAt: Date.now() - 10,
  })
  editorResources.set('editor-work', new Map([['assets/new.svg', new TextEncoder().encode('<svg>new</svg>')]]))
  const got = await handleAiCommand(deps, 'widget.get', { pluginId: saved.plugin.id })
  expect(got.source).toBe(latest)
  deps.desktop = { load: async () => ({ key: 'guest', version: 1, snapshot: { navConfig: [] } as any }), save: async () => {} }
  const updated = await handleAiCommand(deps, 'widget.update', { pluginId: saved.plugin.id, syncDesktop: false })
  expect(updated.source).toBe(latest)
  const blob = await deps.plugin.submissionPackage!(updated.plugin, latest)
  const files = (await parsePluginPackage(await blob.arrayBuffer())).files
  expect(new TextDecoder().decode(files.get('assets/new.svg'))).toBe('<svg>new</svg>')
  expect(editorDrafts[0].source).toBe(latest)
  const next = latest + '\n// from AI'
  await handleAiCommand(deps, 'widget.update', { pluginId: saved.plugin.id, source: next, syncDesktop: false })
  expect((await handleAiCommand(deps, 'widget.get', { pluginId: saved.plugin.id })).source).toBe(next)
})

it.each([true, false])('真实 AI 送审在加载桌面时发生并发编辑也保留新稿，登录=%s', async (loggedIn) => {
  const code = '// ==UserScript==\n// @name 计数器\n// @description 测试\n// ==/UserScript==\nroot.textContent="old";'
  const newer = code + '\n// concurrent edit'
  const deps = createDefaultDeps({ mode: 'extension', browser: {} as any })
  const fields = { name: '计数器', description: '测试', category: '工具', size: '1x1' }
  const saved = await deps.plugin.call({ action: 'save', ...fields, source: code })
  if (loggedIn) store.set('session', { token: 'test', profile: {} })
  deps.desktop = {
    load: async () => {
      await deps.plugin.call({ action: 'save', ...fields, id: saved.plugin.id, source: newer })
      return { key: 'guest', version: 1, snapshot: { navConfig: [] } as any }
    },
    save: async () => {},
  }
  await expect(handleAiCommand(deps, 'widget.publish', { pluginId: saved.plugin.id, confirm: true })).rejects.toThrow('准备提交期间更新')
  expect(store.get('pluginDrafts')[0].source).toBe(newer)
})

it('AI 独立复制保留完整资源，原包不变，再次送审使用最新源码和副本资源', async () => {
  const originalId = 'resource-original'
  const copy = { id: 'local-resource-copy', source: '// copied code', version: '1.0.0', local: true, hasPackage: false }
  const originalBytes = buildPluginPackageZip([
    { path: 'main.js', content: '// original code' },
    { path: 'assets/nested/logo.svg', content: '<svg></svg>' },
  ])
  await savePluginPackage(originalId, originalBytes, { version: '1.0.0', entry: 'main.js', openSource: true })
  store.set('pluginDrafts', [copy])
  const deps = createDefaultDeps({ mode: 'extension', browser: {} as any })
  await deps.plugin.copyResources!({ id: originalId, version: '1.0.0' }, copy, false)
  const record = await readPluginPackageRecord(copy.id)
  if (!record) throw Error('没有保存副本资源包')
  const copied = await parsePluginPackage(await record.blob.arrayBuffer())
  expect(new TextDecoder().decode(copied.files.get('assets/nested/logo.svg'))).toBe('<svg></svg>')
  expect(new TextDecoder().decode(copied.files.get('main.js'))).toBe('// copied code')
  expect(store.get('pluginDrafts')[0]).toMatchObject({ hasPackage: true, source: '// copied code' })
  expect(store.get('pluginDrafts')[0].pluginId).toBeUndefined()
  const submitted = await deps.plugin.submissionPackage!(copy, '// latest edit')
  const files = (await parsePluginPackage(await submitted.arrayBuffer())).files
  expect(new TextDecoder().decode(files.get('main.js'))).toBe('// latest edit')
  expect(new TextDecoder().decode(files.get('assets/nested/logo.svg'))).toBe('<svg></svg>')
  const original = await readPluginPackageRecord(originalId)
  if (!original) throw Error('原资源包被删除')
  expect(new Uint8Array(await original.blob.arrayBuffer())).toEqual(new Uint8Array(originalBytes))
})
