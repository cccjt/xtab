import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('组件条目默认右键菜单顺序为 新页面打开、移动、修改尺寸、删除、属性，分享不再出现在菜单', () => {
  const shell = readFileSync('src/desktop/DesktopShell.vue', 'utf8')
  const start = shell.indexOf("else if (state.entry.type === 'component')")
  const end = shell.indexOf('} else\n      base = [', start)
  expect(start).toBeGreaterThan(-1)
  expect(end).toBeGreaterThan(start)
  const block = shell.slice(start, end)
  const keys = [...block.matchAll(/\{ key: '([a-z-]+)'|^\s*(move|resize),$/gm)].map((match) => match[1] || match[2])
  expect(keys).toEqual(['open', 'move', 'resize', 'remove', 'properties'])
  expect(block).toContain("label: '新页面打开'")
  expect(shell).not.toContain('在新标签页打开')
  expect(shell).not.toContain("key: 'share'")
  // 普通网址图标菜单同样把「新页面打开」排第一。
  expect(shell).toContain("base = [\n        { key: 'open', label: '新页面打开' },\n        move,\n        resize,")
})
