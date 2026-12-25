import { expect, it } from 'vitest'
import {
  COMPONENT_PACKAGE_MAX_BYTES,
  assertComponentPackageSize,
  packageTotalBytes,
  utf8ByteLength,
} from '../src/component-package-limit'
import { buildPluginPackageZip } from '../src/desktop/plugin-package-export'

it('组件包大小按 UTF-8 字节计算源码与资源合计，而不是按字符数', () => {
  expect(utf8ByteLength('abc')).toBe(3)
  expect(utf8ByteLength('中文')).toBe(6)
  expect(packageTotalBytes('中文', 94)).toBe(100)
  expect(() => assertComponentPackageSize('中文', COMPONENT_PACKAGE_MAX_BYTES - 6)).not.toThrow()
  expect(() => assertComponentPackageSize('中文', COMPONENT_PACKAGE_MAX_BYTES - 5)).toThrow('组件包总大小不能超过 20 MB')
})

it('打包组件 zip 时校验入口源码与资源文件合计不超过 20 MB', () => {
  const bigResource = new Uint8Array(COMPONENT_PACKAGE_MAX_BYTES - 8)
  const buffer = buildPluginPackageZip([
    { path: 'main.js', content: '//123456' },
    { path: 'assets/data.bin', content: bigResource },
  ])
  expect(buffer.byteLength).toBeGreaterThan(COMPONENT_PACKAGE_MAX_BYTES)
  expect(() =>
    buildPluginPackageZip([
      { path: 'main.js', content: '//1234567' },
      { path: 'assets/data.bin', content: bigResource },
    ]),
  ).toThrow('组件包总大小不能超过 20 MB')
})
