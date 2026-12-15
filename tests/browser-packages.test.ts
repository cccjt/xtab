import { expect, it } from 'vitest'
import { inflateRawSync } from 'node:zlib'
// @ts-expect-error 扩展打包工具使用 JavaScript，未提供类型声明。
import { buildZip, chromiumManifest, firefoxManifest, crc32 } from '../tools/build-browser-packages.mjs'

const manifest = {
  manifest_version: 3,
  name: 'xTab 新标签页',
  version: '1.1.2',
  minimum_chrome_version: '120',
  background: { service_worker: 'background.js', type: 'module' },
  permissions: ['storage', 'debugger', 'tabs'],
}

it('Chromium 包保持原 manifest，Firefox 包改用后台页面并声明扩展 ID', () => {
  expect(chromiumManifest(manifest)).toEqual(manifest)
  const firefox = firefoxManifest(manifest)
  expect(firefox.background).toEqual({ page: 'background.html' })
  expect(firefox.browser_specific_settings).toEqual({ gecko: { id: 'xtab@ycwlsoft.com', strict_min_version: '115.0' } })
  expect(firefox.minimum_chrome_version).toBeUndefined()
  expect(firefox.permissions).toEqual(['storage', 'tabs'])
  // 不能改动入参，否则网页版 dist 的 manifest 会被 Firefox 配置污染。
  expect(manifest.background).toEqual({ service_worker: 'background.js', type: 'module' })
})

it('ZIP 条目可由标准 deflate 流程还原，CRC 与内容一致', () => {
  const data = Buffer.from('{"ok":true}', 'utf8')
  const zip = buildZip([{ name: 'manifest.json', data }])
  expect(zip.readUInt32LE(0)).toBe(0x04034b50)
  expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926)
  const nameLength = zip.readUInt16LE(26)
  const extraLength = zip.readUInt16LE(28)
  const compressedSize = zip.readUInt32LE(18)
  const start = 30 + nameLength + extraLength
  expect(zip.subarray(30, start).toString()).toBe('manifest.json')
  expect(inflateRawSync(zip.subarray(start, start + compressedSize))).toEqual(data)
  expect(zip.readUInt32LE(zip.length - 22)).toBe(0x06054b50)
})
