import { beforeEach, expect, it, vi } from 'vitest'
import { buildPluginPackageZip } from '../src/desktop/plugin-package-export'
import { parsePluginPackage } from '../native/plugin-package.js'
import {
  collectIntroductionFiles,
  introductionPackageEntries,
  loadIntroductionImage,
  persistIntroductionAssets,
  readPackageIntroduction,
} from '../src/plugin-introduction-assets'
import { serializeIntroduction } from '../src/plugin-introduction'

const state = vi.hoisted(() => ({ resources: [] as any[], cached: null as any, downloaded: false }))
vi.mock('../src/script-resource-store', () => ({
  listScriptResources: async (owner: string) => state.resources.filter((item) => item.owner === owner),
  saveScriptResource: async (owner: string, file: File) => {
    const bytes = new Uint8Array(await file.arrayBuffer())
    const row = { owner, path: 'assets/' + file.name, url: `data:${file.type};base64,${Buffer.from(bytes).toString('base64')}`, bytes }
    state.resources.push(row)
    return row
  },
  readScriptResourceFiles: async (owner: string) =>
    new Map(state.resources.filter((item) => item.owner === owner).map((item) => [item.path, item.bytes])),
}))
vi.mock('../native/plugin-package-store.js', () => ({
  readPluginPackageRecord: async () => state.cached,
  readPluginFile: async () => {
    if (!state.downloaded) throw Error('缺包')
    return 'data:image/png;base64,aGVsbG8='
  },
}))
beforeEach(() => {
  state.resources = []
  state.cached = null
  state.downloaded = false
})
const image = 'data:image/png;base64,aGVsbG8='

it('说明截图写入组件 assets，重复图片复用资源，说明只保存相对路径', async () => {
  const value = await persistIntroductionAssets(
    'mine',
    serializeIntroduction([
      { type: 'image', src: image, caption: '示例' },
      { type: 'image', src: image, caption: '再次说明' },
    ]),
  )
  const blocks = JSON.parse(value)
  expect(blocks[0].src).toMatch(/^assets\/introduction-[a-f0-9]+\.png$/)
  expect(blocks[1].src).toBe(blocks[0].src)
  expect(value).not.toContain('base64')
  expect(state.resources).toHaveLength(1)
  expect(await loadIntroductionImage('mine', blocks[0].src)).toBe(image)
  expect(await persistIntroductionAssets('mine', value)).toBe(value)
})

it('图文、readme 和资源一起打包，并能从包中恢复说明', async () => {
  const value = await persistIntroductionAssets(
    'mine',
    serializeIntroduction([
      { type: 'text', text: '截图', format: 'heading' },
      { type: 'image', src: image, caption: '图注' },
    ]),
  )
  const files = await collectIntroductionFiles('mine', value)
  const buffer = buildPluginPackageZip([
    { path: 'main.js', content: '// @name 示例\nGM_setHtml("ok")' },
    ...introductionPackageEntries(value),
    ...[...files].map(([path, content]) => ({ path, content })),
  ])
  const parsed = await parsePluginPackage(buffer)
  expect(parsed.files.has(JSON.parse(value)[1].src)).toBe(true)
  const readme = new TextDecoder().decode(parsed.files.get('readme.html'))
  expect(readme).toContain('<h3>截图</h3>')
  expect(readme).toContain('src="assets/introduction-')
  expect(readme).not.toContain('base64')
  expect(await readPackageIntroduction(new File([buffer], 'example.zip'))).toBe(value)
  state.cached = { blob: new Blob([buffer]) }
  state.resources = []
  expect((await collectIntroductionFiles('mine', value)).size).toBe(1)
})

it('拒绝越界图片路径，缺图阻止打包，云端图片缺包时按需下载', async () => {
  for (const src of ['assets/../secret.png', 'assets//a.png', 'assets/%2e%2e/a.png', '/assets/a.png', 'assets/a.svg'])
    expect(() => serializeIntroduction([{ type: 'image', src, caption: '' }])).toThrow()
  const value = serializeIntroduction([{ type: 'image', src: 'assets/a.png', caption: '' }])
  await expect(collectIntroductionFiles('mine', value)).rejects.toThrow('说明图片缺失')
  const download = vi.fn(async () => {
    state.downloaded = true
  })
  expect(await loadIntroductionImage('cloud', 'assets/a.png', download)).toBe(image)
  expect(download).toHaveBeenCalledOnce()
})

it('新设备重打包必须取回作者原包，失败时不把新截图当作完整资源', async () => {
  const value = await persistIntroductionAssets('mine', serializeIntroduction([{ type: 'image', src: image, caption: '' }]))
  const original = buildPluginPackageZip([
    { path: 'main.js', content: 'GM_setHtml("ok")' },
    { path: 'assets/logo.txt', content: 'original' },
  ])
  const download = vi.fn(async () => original)
  const files = await collectIntroductionFiles('mine', value, { sha256: 'expected', download })
  expect(download).toHaveBeenCalledOnce()
  expect(new TextDecoder().decode(files.get('assets/logo.txt'))).toBe('original')
  expect(files.size).toBe(2)
  await expect(
    collectIntroductionFiles('mine', value, {
      download: async () => {
        throw Error('网络断开')
      },
    }),
  ).rejects.toThrow('网络断开')
})

it('同名图片的包摘要变更时取回当前包，下载失败不展示旧图', async () => {
  state.cached = { digest: 'old', version: '1.0.0' }
  state.downloaded = true
  const buffer = buildPluginPackageZip([
    { path: 'main.js', content: 'GM_setHtml("ok")' },
    { path: 'assets/a.png', content: 'new-image' },
  ])
  const download = vi.fn(async () => buffer)
  expect(await loadIntroductionImage('cloud', 'assets/a.png', download, { sha256: 'new' })).toBe('data:image/png;base64,bmV3LWltYWdl')
  expect(download).toHaveBeenCalledOnce()
  await expect(
    loadIntroductionImage(
      'cloud',
      'assets/a.png',
      async () => {
        throw Error('网络断开')
      },
      { sha256: 'new' },
    ),
  ).rejects.toThrow('网络断开')
  const current = vi.fn()
  expect(await loadIntroductionImage('cloud', 'assets/a.png', current, { sha256: 'old' })).toBe(image)
  expect(current).not.toHaveBeenCalled()
})
