import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const links = readFileSync('src/components/WebLinks.vue', 'utf8')
const host = readFileSync('src/App.vue', 'utf8')

// 网页版右上角固定提供官网、仓库与三个浏览器安装入口。
it('网页版右上角提供官网与各浏览器下载入口', () => {
  const hrefs = [...links.matchAll(/href: '([^']+)'/g)].map((match) => match[1])
  expect(hrefs).toEqual([
    'https://www.ycwlsoft.com/products/xtab',
    'https://github.com/cccjt/xtab',
    'https://github.com/cccjt/xtab/releases/latest',
    'https://github.com/cccjt/xtab/releases/latest',
    'https://github.com/cccjt/xtab/releases/latest',
  ])
  for (const label of ['官网', 'GitHub', 'Chrome', 'Firefox', 'Edge']) expect(links).toContain(`label: '${label}'`)
  expect(links).toContain('target="_blank"')
  expect(links).toContain('rel="noopener noreferrer"')
})

// 扩展内已有自己的入口，这排链接只在网页版 HTML 中渲染。
it('链接图标只在网页版显示，扩展内不渲染', () => {
  expect(host).toContain("import WebLinks from './components/WebLinks.vue'")
  expect(host).toMatch(/<WebLinks\s+v-if="!isExtension"/)
})
