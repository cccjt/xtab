import { expect, it } from 'vitest'
import { matchPatternRegex, readPageRules, rulesApply, urlMatches, validMatchPattern, validatePageRules } from '../src/page-plugins/match'

const source = (body: string) => `// ==UserScript==\n// @name 页面脚本\n// @description 演示\n${body}// ==/UserScript==\n`

it('匹配规则只放行 http、https 与通配 scheme，非法写法直接拒绝', () => {
  for (const value of ['*://*/*', 'https://example.com/*', 'http://example.com/api/*', 'https://*.example.com/*', '<all_urls>'])
    expect(validMatchPattern(value)).toBe(true)
  for (const value of [
    '',
    'file:///*',
    'https://example.com',
    'https://exa mple.com/*',
    'ftp://example.com/*',
    'https://',
    '//example.com/*',
    'https:///path',
  ])
    expect(validMatchPattern(value)).toBe(false)
})

it('通配主机同时匹配裸域和子域，路径按路径与查询串匹配', () => {
  expect(urlMatches('*://*.example.com/*', 'https://www.example.com/a?b=1')).toBe(true)
  expect(urlMatches('*://*.example.com/*', 'https://example.com/')).toBe(true)
  expect(urlMatches('https://example.com/api/*', 'https://example.com/api/v1?x=1')).toBe(true)
  expect(urlMatches('https://example.com/api/*', 'https://example.com/other')).toBe(false)
  expect(urlMatches('https://example.com/*', 'http://example.com/')).toBe(false)
  expect(urlMatches('*://*/*', 'https://any.test/path#hash')).toBe(true)
  expect(urlMatches('*://*/*', 'file:///c:/a.html')).toBe(false)
  expect(matchPatternRegex('bad pattern')).toBeNull()
})

it('头部匹配规则可多行声明，宽松读取跳过非法项', () => {
  const rules = readPageRules(
    source(
      '// @match https://a.test/*\n// @match https://a.test/*\n// @match 不是规则\n// @exclude https://a.test/private/*\n// @run-at document-start\n',
    ),
  )
  expect(rules.matches).toEqual(['https://a.test/*'])
  expect(rules.excludes).toEqual(['https://a.test/private/*'])
  expect(rules.runAt).toBe('document_start')
  expect(rules.extensionOnly).toBe(true)
  expect(readPageRules('root.textContent=1')).toEqual({ matches: [], excludes: [], runAt: 'document_idle', extensionOnly: false })
})

it('保存时严格校验匹配规则，非法模式与执行时机都不能进入草稿', () => {
  expect(validatePageRules(source('// @match https://a.test/*\n'))).toMatchObject({ matches: ['https://a.test/*'], extensionOnly: true })
  expect(() => validatePageRules(source('// @match 不是规则\n'))).toThrow('@match 格式无效')
  expect(() => validatePageRules(source('// @exclude file:///*\n'))).toThrow('@exclude 格式无效')
  expect(() => validatePageRules(source('// @run-at document-idle\n'))).not.toThrow()
  expect(() => validatePageRules(source('// @run-at document-load\n'))).toThrow('@run-at')
  expect(() =>
    validatePageRules(source(Array.from({ length: 33 }, (_, index) => `// @match https://a${index}.test/*\n`).join(''))),
  ).toThrow('最多填写 32 条')
})

it('生效判定要求命中 match 且不命中 exclude', () => {
  const rules = readPageRules(source('// @match https://a.test/*\n// @exclude https://a.test/private/*\n'))
  expect(rulesApply(rules, 'https://a.test/home')).toBe(true)
  expect(rulesApply(rules, 'https://a.test/private/x')).toBe(false)
  expect(rulesApply({ matches: [], excludes: [] }, 'https://a.test/')).toBe(false)
})
