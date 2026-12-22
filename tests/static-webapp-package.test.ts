import { expect, it } from 'vitest'
import { buildPluginPackageZip } from '../src/desktop/plugin-package-export'
import {
  buildStaticWebAppPackage,
  buildWebAppStub,
  buildWebAppZipFromDirectory,
  extractWebAppTitle,
  readStaticWebAppPackage,
} from '../src/desktop/static-webapp-package'
import { inlinePluginAssets, parsePluginPackage } from '../native/plugin-package.js'
import { scriptMetadata } from '../native/script-model.js'

function webAppZip(entries: Array<{ path: string; content: string }>) {
  const buffer = buildPluginPackageZip(entries)
  return new File([buffer], 'vite-dist.zip', { type: 'application/zip' })
}

const html =
  '<!doctype html><html><head><title>静态测试 &amp; Demo</title><script type="module" src="/assets/index-a.js"></script></head><body><div id="app"></div></body></html>'

it('识别 Vite 构建产物 ZIP 的 index.html 入口与元信息', async () => {
  const file = webAppZip([
    { path: 'index.html', content: html },
    { path: 'assets/index-a.js', content: 'console.log("app")' },
    { path: 'assets/index-a.css', content: 'body{color:red}' },
    { path: 'assets/logo-x.svg', content: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' },
  ])
  const result = await readStaticWebAppPackage(file)
  expect(result).toMatchObject({
    webApp: true,
    name: '静态测试 & Demo',
    category: '工具',
    size: '1x1',
    entry: 'index.html',
    files: 4,
  })
  expect(result.assets.map((item) => item.path)).toEqual(['assets/index-a.js', 'assets/index-a.css', 'assets/logo-x.svg'])
  expect(extractWebAppTitle('<title>  A &amp; B  </title>')).toBe('A & B')
})

it('兼容外包一层 dist/ 目录并忽略 macOS 附带文件', async () => {
  const file = webAppZip([
    { path: 'dist/index.html', content: html },
    { path: 'dist/assets/index-a.js', content: 'console.log("app")' },
    { path: '__MACOSX/dist/._index.html', content: 'junk' },
  ])
  const result = await readStaticWebAppPackage(file)
  expect(result.name).toBe('静态测试 & Demo')
  expect(result.files).toBe(2)
  expect(result.assets.map((item) => item.path)).toEqual(['assets/index-a.js'])
})

it('缺少 index.html 或根目录已有 main.js 时拒绝按静态应用导入', async () => {
  await expect(readStaticWebAppPackage(webAppZip([{ path: 'assets/a.js', content: 'x' }]))).rejects.toThrow('index.html')
  await expect(
    readStaticWebAppPackage(
      webAppZip([
        { path: 'index.html', content: html },
        { path: 'main.js', content: 'console.log(1)' },
      ]),
    ),
  ).rejects.toThrow('main.js')
})

it('选择解压后的目录时在本地打成 ZIP，并复用静态应用识别与重打包', async () => {
  const directoryFile = (path: string, content: string) => {
    const file = new File([content], path.split('/').pop() || 'file')
    Object.defineProperty(file, 'webkitRelativePath', { value: path })
    return file
  }
  const selected = [
    directoryFile('dist/index.html', html),
    directoryFile('dist/assets/index-a.js', 'console.log("dir")'),
    directoryFile('dist/.DS_Store', 'junk'),
  ]
  const { buffer, rootName } = await buildWebAppZipFromDirectory(selected)
  expect(rootName).toBe('dist')
  const zipped = new File([buffer], `${rootName}.zip`, { type: 'application/zip' })
  const result = await readStaticWebAppPackage(zipped)
  expect(result).toMatchObject({ webApp: true, name: '静态测试 & Demo', entry: 'index.html', files: 2 })
  expect(result.assets.map((item) => item.path)).toEqual(['assets/index-a.js'])
  const repacked = await buildStaticWebAppPackage(buffer, buildWebAppStub({ name: '目录应用', description: '目录导入' }))
  const parsed = await parsePluginPackage(repacked)
  expect(parsed.files.has('index.html')).toBe(true)
  expect(parsed.files.has('assets/index-a.js')).toBe(true)
  await expect(buildWebAppZipFromDirectory([])).rejects.toThrow('目录为空')
})

it('生成占位 main.js 元信息头并校验 @runtime / @web-base', () => {
  const source = buildWebAppStub({
    name: '我的应用',
    description: '描述 index.html 的静态应用',
    category: '效率',
    version: '1.2.3',
    baseUrl: 'https://example.com/app',
  })
  const meta = scriptMetadata(source)
  expect(meta).toMatchObject({
    name: '我的应用',
    description: '描述 index.html 的静态应用',
    version: '1.2.3',
    category: '效率',
    size: '1x1',
    runtime: 'webapp',
    webBase: 'https://example.com/app/',
    extensionOnly: false,
  })
  expect(() => buildWebAppStub({ name: '', description: 'x' })).toThrow('应用名称')
  expect(() => buildWebAppStub({ name: '应用', description: '' })).toThrow('应用简介')
  expect(() => buildWebAppStub({ name: '应用', description: '简介', baseUrl: 'ftp://example.com' })).toThrow('@web-base')
  expect(() => scriptMetadata('// ==UserScript==\n// @name A\n// @description B\n// @runtime other\n// ==/UserScript==')).toThrow(
    '@runtime 仅支持 webapp',
  )
  expect(() =>
    scriptMetadata('// ==UserScript==\n// @name A\n// @description B\n// @web-base https://example.com\n// ==/UserScript=='),
  ).toThrow('@runtime webapp')
})

it('重打包后可被现有组件包解析器接受，且内联资源不改写占位头部', async () => {
  const source = buildWebAppStub({ name: '静态应用', description: '展示 index.html 的静态应用' })
  const buffer = await buildStaticWebAppPackage(
    buildPluginPackageZip([
      { path: 'index.html', content: html },
      { path: 'assets/index-a.js', content: 'console.log("app")' },
    ]),
    source,
  )
  const parsed = await parsePluginPackage(buffer)
  expect(parsed.entry).toBe('main.js')
  expect(parsed.source).toBe(source)
  expect(parsed.manifest).toMatchObject({ name: '静态应用', version: '1.0.0', category: '工具', size: '1x1' })
  expect([...parsed.files.keys()].sort()).toEqual(['assets/index-a.js', 'index.html', 'main.js'])
  expect(inlinePluginAssets(parsed.files, parsed.source)).toEqual({ code: source, inlined: 0, skipped: 0 })
})
