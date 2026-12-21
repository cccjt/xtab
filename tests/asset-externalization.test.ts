import { referencePath } from '../tools/reference-path.mjs'
import { expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
// @ts-expect-error 资源外置工具使用 JavaScript，未提供类型声明。
import { assetGroup, buildAssetManifest, publishedMediaFiles, sha256Hex as nodeSha256 } from '../tools/asset-externalization.mjs'
// @ts-expect-error 扩展打包工具使用 JavaScript，未提供类型声明。
import { createBrowserPackages } from '../tools/build-browser-packages.mjs'
import { normalizeAssetPath, resolveAssetUrlSync, sha256Hex } from '../native/asset-store.js'

/** 从标准 ZIP 中央目录读取文件名，避免依赖额外解压库。 */
function zipNames(buffer: Buffer) {
  const eocd = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  expect(eocd).toBeGreaterThanOrEqual(0)
  const count = buffer.readUInt16LE(eocd + 10)
  let offset = buffer.readUInt32LE(eocd + 16)
  const names: string[] = []
  for (let index = 0; index < count; index++) {
    expect(buffer.readUInt32LE(offset)).toBe(0x02014b50)
    const nameLength = buffer.readUInt16LE(offset + 28)
    const extraLength = buffer.readUInt16LE(offset + 30)
    const commentLength = buffer.readUInt16LE(offset + 32)
    names.push(buffer.subarray(offset + 46, offset + 46 + nameLength).toString('utf8'))
    offset += 46 + nameLength + extraLength + commentLength
  }
  return names
}

it('只外置四组非执行资源，小图标与脚本继续内置', () => {
  expect(assetGroup('builtin/calendar/moon-color-4k.jpg', 2_950_789)).toBe('builtin-calendar')
  expect(assetGroup('builtin/english-words/cet4.json', 640_898)).toBe('builtin-english-words')
  expect(assetGroup('builtin/assets/dino-card-Bpz1Pt1b.png', 1_193_563)).toBe('builtin-image')
  expect(assetGroup('xtab/offline/42ed4e6abd053fb5.jpg', 1_588_751)).toBe('xtab-offline')
  expect(assetGroup('xtab/offline/unavailable.svg', 200)).toBe('')
  expect(assetGroup('xtab/offline/small.png', 4 * 1024)).toBe('')
  expect(assetGroup('builtin/assets/widgets-board-DoOa9tEK.js', 1_044_834)).toBe('')
})

it('资源清单记录路径、大小与 SHA256，并写入 dist', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xtab-assets-'))
  const files = {
    'manifest.json': '{"version":"1.0.0"}',
    'builtin/calendar/moon.jpg': 'moon',
    'builtin/english-words/cet4.json': '{"word":"test"}',
    'builtin/assets/dino-card-test.png': 'dino',
    'builtin/assets/app.js': 'console.log(1)',
    'xtab/offline/big.jpg': Buffer.alloc(60 * 1024, 1),
    'xtab/offline/small.png': Buffer.alloc(1024, 2),
  }
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
    fs.writeFileSync(path.join(root, name), content)
  }
  const manifest = buildAssetManifest(root)
  expect(manifest.base).toBe('https://xtab.ycwlsoft.com')
  expect(manifest.assets.map((asset: { path: string }) => asset.path)).toEqual([
    '/builtin/assets/dino-card-test.png',
    '/builtin/calendar/moon.jpg',
    '/builtin/english-words/cet4.json',
    '/xtab/offline/big.jpg',
  ])
  const moon = manifest.assets.find((asset: { path: string }) => asset.path === '/builtin/calendar/moon.jpg')
  expect(moon.size).toBe(4)
  expect(moon.sha256).toBe(nodeSha256(Buffer.from('moon')))
  expect(moon.group).toBe('builtin-calendar')
  expect(JSON.parse(fs.readFileSync(path.join(root, 'asset-manifest.json'), 'utf8'))).toEqual(manifest)
  fs.rmSync(root, { recursive: true, force: true })
})

it('扩展包排除外置资源，网页 dist 与清单继续保留', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xtab-package-'))
  const dist = path.join(root, 'dist')
  const out = path.join(root, 'out')
  fs.mkdirSync(path.join(dist, 'builtin/calendar'), { recursive: true })
  fs.mkdirSync(path.join(dist, 'builtin/assets'), { recursive: true })
  fs.writeFileSync(path.join(dist, 'manifest.json'), JSON.stringify({ version: '9.9.9', background: { service_worker: 'background.js' } }))
  fs.writeFileSync(path.join(dist, 'background.js'), '// background')
  fs.writeFileSync(path.join(dist, 'builtin/calendar/moon.jpg'), 'moon')
  fs.writeFileSync(path.join(dist, 'builtin/assets/app.js'), '// app')
  createBrowserPackages(dist, out)
  const names = zipNames(fs.readFileSync(path.join(out, 'xtab-9.9.9-chromium-mv3.zip')))
  expect(names).toContain('manifest.json')
  expect(names).toContain('background.js')
  expect(names).toContain('builtin/assets/app.js')
  expect(names).toContain('asset-manifest.json')
  expect(names).not.toContain('builtin/calendar/moon.jpg')
  expect(fs.existsSync(path.join(dist, 'builtin/calendar/moon.jpg'))).toBe(true)
  expect(fs.existsSync(path.join(dist, 'asset-manifest.json'))).toBe(true)
  fs.rmSync(root, { recursive: true, force: true })
})

it('已发布素材从两种包移出，原文件留给网页，变动内容阻止发包', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xtab-published-'))
  try {
    const dist = path.join(root, 'dist')
    fs.mkdirSync(path.join(dist, 'media/catalog'), { recursive: true })
    fs.mkdirSync(path.join(dist, 'media/assets'), { recursive: true })
    fs.writeFileSync(path.join(dist, 'manifest.json'), JSON.stringify({ version: '9.9.9' }))
    fs.copyFileSync('public/media/catalog/002.svg', path.join(dist, 'media/catalog/002.svg'))
    fs.writeFileSync(path.join(dist, 'media/catalog/001.png'), 'default')
    fs.writeFileSync(path.join(dist, 'media/assets/pdf.worker-CAsDwngN.js'), 'unused')
    fs.writeFileSync(path.join(dist, 'background.js'), 'retained')
    for (const zip of createBrowserPackages(dist, path.join(root, 'out'))) {
      const names = zipNames(fs.readFileSync(zip))
      expect(names).not.toContain('media/catalog/002.svg')
      expect(names).not.toContain('media/assets/pdf.worker-CAsDwngN.js')
      expect(names).toContain('media/catalog/001.png')
      expect(names).toContain('background.js')
    }
    expect(fs.existsSync(path.join(dist, 'media/catalog/002.svg'))).toBe(true)
    fs.writeFileSync(path.join(dist, 'media/catalog/002.svg'), 'changed')
    expect(() => publishedMediaFiles(dist)).toThrow('请先上传')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

it('交付分块已改用资源库解析，共享模块与源文件一致', () => {
  const widgets = fs
    .readdirSync(referencePath('public/builtin/assets'))
    .find((name) => name.startsWith('widgets-board-') && name.endsWith('.js'))
  expect(widgets).toBeTruthy()
  const widgetsText = fs.readFileSync(path.join(referencePath('public/builtin/assets'), widgets as string), 'utf8')
  expect(widgetsText).toContain('__XTAB_ASSET_URL__')
  expect(widgetsText).toContain('__XTAB_ASSET_URL_ASYNC__')
  const store = fs.readFileSync(referencePath('public/xtab/chunks/store-CPSW4QZi.js'), 'utf8')
  expect(store).toContain('__xtabAsset("/xtab/offline/42ed4e6abd053fb5.jpg")')
  expect(store).toContain('__xtabAsset("/xtab/offline/5802b83a592ba8c1.jpg")')
  const icon = fs.readFileSync(referencePath('public/xtab/chunks/icon-CRPMJXl6.js'), 'utf8')
  expect(icon).toContain('"url("+__xtabAsset("/xtab/offline/ddd37fee3d378bd8.png")+")"')
  expect(fs.readFileSync('public/shared/asset-store.js', 'utf8')).toBe(fs.readFileSync('native/asset-store.js', 'utf8'))
  expect(fs.readFileSync(referencePath('public/builtin/runtime.js'), 'utf8')).toBe(fs.readFileSync('native/builtin-runtime.js', 'utf8'))
  // 参考归档的发布版本固定；当前版本的生成契约由 branding.test 验证。
  const stripVersion = (text: string) => text.replace(/\?v=[\w-]+/g, '').replace(/getManifest:\(\)=>\(\{version:'[^']*'\}\)/g, 'getManifest:VERSION')
  expect(stripVersion(fs.readFileSync(referencePath('public/xtab/bridge.js'), 'utf8'))).toBe(
    stripVersion(fs.readFileSync('native/bridge.js', 'utf8')),
  )
})

it('扩展清单与两个页面 CSP 放行固定资源域名', () => {
  const manifest = JSON.parse(fs.readFileSync('public/manifest.json', 'utf8'))
  expect(manifest.host_permissions.some((pattern: string) => pattern === '<all_urls>' || pattern === 'https://*/*')).toBe(true)
  expect(manifest.content_security_policy.extension_pages).toContain('https://xtab.ycwlsoft.com')
  const xtab = fs.readFileSync(referencePath('public/xtab/index.html'), 'utf8')
  const connect = /connect-src ([^;]+)/.exec(xtab)![1].split(' ')
  expect(connect).toEqual(
    expect.arrayContaining(["'self'", 'blob:', 'data:', 'https://xtab.ycwlsoft.com', 'http://127.0.0.1:*', 'ws://127.0.0.1:*']),
  )
  expect(xtab).toContain("img-src 'self' data: blob: https://api.ycwlsoft.com https://xtab.ycwlsoft.com")
})

it('资源路径归一化只接受自有域名，摘要与浏览器实现一致', async () => {
  expect(normalizeAssetPath('https://xtab.ycwlsoft.com/builtin/calendar/moon.jpg')).toBe('/builtin/calendar/moon.jpg')
  expect(normalizeAssetPath('/builtin/english-words/cet4.json')).toBe('/builtin/english-words/cet4.json')
  expect(normalizeAssetPath('blob:https://xtab.ycwlsoft.com/abc')).toBe('blob:https://xtab.ycwlsoft.com/abc')
  expect(normalizeAssetPath('https://example.com/a.png')).toBe('https://example.com/a.png')
  // 网页版保持原路径；扩展环境才回退固定 CDN。
  expect(resolveAssetUrlSync('/builtin/calendar/moon.jpg')).toBe('/builtin/calendar/moon.jpg')
  expect(await sha256Hex(new TextEncoder().encode('abc').buffer as ArrayBuffer)).toBe(
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  )
})
