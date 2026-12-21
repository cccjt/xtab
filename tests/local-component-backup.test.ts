import { beforeEach, expect, it, vi } from 'vitest'

const drafts: any[] = []
const resources = new Map<string, Map<string, Uint8Array>>()
const pagePlugins: any[] = []

vi.mock('../src/script-draft-store', () => ({
  listScriptDrafts: async () => drafts,
  readScriptDraft: async (id: string) => drafts.find((draft) => draft.id === id) || null,
  saveScriptDraft: vi.fn(async (input: any) => ({ ...input, createdAt: 1, updatedAt: 1 })),
}))
vi.mock('../src/script-resource-store', () => ({
  readScriptResourceFiles: async (key: string) => resources.get(key) || new Map(),
  saveScriptResource: vi.fn(),
}))
vi.mock('../src/storage', () => ({
  readStore: async (key: string) => (key === 'pagePlugins' ? pagePlugins : undefined),
  writeStore: vi.fn(),
}))

const { buildLocalComponentArchive } = await import('../src/local-component-backup')
const { parseZipArchive } = await import('../native/plugin-package.js')

const source = (name: string, version = '1.0.0') =>
  [
    '// ==UserScript==',
    '// @name ' + name,
    '// @description ' + name + ' 的说明',
    '// @version ' + version,
    '// @category 工具',
    '// @size 1x2',
    '// ==/UserScript==',
    'root.textContent = "' + name + '"',
  ].join('\n')

beforeEach(() => {
  drafts.length = 0
  resources.clear()
  pagePlugins.length = 0
})

it('本机组件备份只收集草稿、本机桌面脚本与独立网页组件', async () => {
  drafts.push(
    { id: 'draft-1', name: '草稿一', description: '说明一', category: '工具', size: '1x2', source: source('草稿一'), version: '1.0.0', openSource: true, pluginId: '' },
    { id: 'draft-empty', name: '空草稿', description: '', category: '工具', size: '1x2', source: '', version: '1.0.0', openSource: true, pluginId: '' },
    { id: 'local-uid', name: '桌面自建', description: '桌面自建 的说明', category: '工具', size: '1x2', source: source('桌面自建'), version: '1.0.0', openSource: true, pluginId: '' },
  )
  resources.set('draft-1', new Map([['assets/logo.png', new Uint8Array([1, 2, 3])]]))
  pagePlugins.push(
    { id: 'page-only', name: '画中画', version: '1.0.41', source: source('画中画', '1.0.41') },
    { id: 'p-market', name: '市场组件', version: '1.0.0', source: source('市场组件') },
  )
  const snapshot = {
    navConfig: [
      {
        children: [
          {
            type: 'component',
            component: 'xtabScript',
            id: 'local-instance',
            name: '桌面自建',
            size: '1x2',
            config: { scriptUid: 'local-uid', localDraft: true },
          },
          {
            type: 'component',
            component: 'xtabScript',
            id: 'market-instance',
            name: '市场组件',
            size: '1x2',
            config: { pluginId: 'p-market' },
          },
        ],
      },
    ],
  }
  const archive = await buildLocalComponentArchive(snapshot as any)
  expect(archive.count).toBe(3)
  const files = await parseZipArchive(archive.buffer)
  const manifest = JSON.parse(new TextDecoder().decode(files.get('manifest.json')))
  expect(manifest.format).toBe('xtab-local-components')
  expect(manifest.components.map((item: any) => item.key)).toEqual(['draft-1', 'local-uid', 'page-only'])
  expect(files.has(manifest.components[0].source)).toBe(true)
  expect(files.get(manifest.components[0].assets[0])).toEqual(new Uint8Array([1, 2, 3]))
  expect(manifest.components[2]).toMatchObject({ kind: 'page', version: '1.0.41' })
})
