import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, expect, it } from 'vitest'
// @ts-expect-error 构建脚本直接使用 JavaScript。
import { assertOfflinePackage } from '../tools/offline-package-guard.mjs'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
/** 用实际输出文件校验依赖闭包，保证减包不会删掉字体或延迟加载代码。 */
function fixture(entries: Record<string, string>) {
  const root = mkdtempSync(path.join(tmpdir(), 'xtab-offline-'))
  roots.push(root)
  for (const [file, body] of Object.entries(entries)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), body)
  }
  return (files = Object.keys(entries), manifest = {}, externalized = new Set<string>()) =>
    assertOfflinePackage(root, files, manifest, externalized)
}

it('CSS字体和动态脚本必须实际存在于最终ZIP集合', () => {
  const check = fixture({
    'index.html': '<link href="assets/main.css"><script src="assets/main.js"></script>',
    'assets/main.css': '@font-face{src:url(./font.woff2)}',
    'assets/main.js': 'import("./chunk.js")',
    'assets/font.woff2': '',
    'assets/chunk.js': '',
  })
  expect(() => check()).not.toThrow()
  expect(() => check(['index.html', 'assets/main.css', 'assets/main.js', 'assets/chunk.js'])).toThrow('font.woff2')
  expect(() => check(['index.html', 'assets/main.css', 'assets/main.js', 'assets/font.woff2'])).toThrow('chunk.js')
})

it('禁止外置执行代码或首屏兜底图，manifest引用不可缺失', () => {
  const check = fixture({ 'background.js': '' })
  expect(() => check(undefined, {}, new Set(['assets/app.js']))).toThrow('禁止外置')
  expect(() => check(undefined, {}, new Set(['media/assets/startup-wallpaper.svg']))).toThrow('禁止外置')
  expect(() => check(undefined, { icons: { 128: 'icons/icon128.png' } })).toThrow('icon128.png')
  expect(() => check(undefined, { background: { page: 'background.html' } })).toThrow('background.html')
})

it('运行时拼接的字体与搜索入口也必须随新标签包交付', () => {
  const required = [
    'newtab.html',
    'popup.html',
    'plugin.html',
    'app.html',
    'aggregate.html',
    'background.js',
    'icons/icon48.png',
    'icons/icon128.png',
    'media/catalog/001.png',
    'media/assets/startup-wallpaper.svg',
    'media/offline/unavailable.svg',
    'sandbox/widget.html',
    'sandbox/webapp.html',
    'media/webfont/index.css',
    'media/search/custom.svg',
    'media/search/baidu.svg',
    'media/search/bing.svg',
    'media/search/360.svg',
    'media/offline/cd26d57de65ec6a7.svg',
    'media/offline/71aec2c8a89d44f0.svg',
    'media/offline/84f188bef706a074.svg',
  ]
  const check = fixture(Object.fromEntries(required.map((name) => [name, ''])))
  const manifest = { chrome_url_overrides: { newtab: 'newtab.html' } }
  expect(() => check(undefined, manifest)).not.toThrow()
  for (const removed of ['media/webfont/index.css', 'media/search/custom.svg', 'media/offline/71aec2c8a89d44f0.svg']) {
    expect(() =>
      check(
        required.filter((name) => name !== removed),
        manifest,
      ),
    ).toThrow(removed)
  }
})
