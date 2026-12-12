import { afterEach, expect, it, vi } from 'vitest'
import path from 'node:path'
import { referencePath, referenceRoot } from '../tools/reference-path.mjs'
import { referencePreview } from '../tools/reference-preview.mjs'

afterEach(() => vi.unstubAllEnvs())

// 外部参考路径不能回落到项目目录，也不能借相对路径逃出归档。
it('归档默认在同级目录且支持显式外部覆盖', () => {
  vi.stubEnv('XTAB_REFERENCE_ROOT', '')
  expect(referenceRoot()).toBe(path.resolve('../xtab-crx-reference'))
  vi.stubEnv('XTAB_REFERENCE_ROOT', path.resolve('../other-reference'))
  expect(referencePath('public/xtab/index.html')).toBe(path.resolve('../other-reference/public/xtab/index.html'))
  expect(referencePath('public/xtab/')).toBe(path.resolve('../other-reference/public/xtab') + path.sep)
})

it('拒绝项目内归档、绝对路径和父目录跳转', () => {
  vi.stubEnv('XTAB_REFERENCE_ROOT', path.resolve('public'))
  expect(() => referenceRoot()).toThrow('项目外')
  vi.stubEnv('XTAB_REFERENCE_ROOT', '')
  for (const value of ['../secret', path.resolve('secret'), '\0']) expect(() => referencePath(value)).toThrow()
})

it('参考预览仅用于开发服务器', () => {
  expect(referencePreview().apply).toBe('serve')
})
