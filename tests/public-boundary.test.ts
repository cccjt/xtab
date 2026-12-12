import { expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

// 生产目录不能再夹带参考构建；归档缺失也不影响正式构建的输入。
it('正式资源与构建不依赖旧参考包', () => {
  for (const name of ['xtab', 'builtin', 'media/js']) expect(fs.existsSync(path.join('public', name)), name).toBe(false)
  const sync = fs.readFileSync('tools/sync-shared-assets.mjs', 'utf8')
  expect(sync).not.toMatch(/public\/(?:xtab|builtin)|referencePath|patchAddMenu/)
  expect(fs.readFileSync('public/media/webfont/index.css', 'utf8')).not.toContain('/xtab/')
})

// 检查所有字体 URL，避免只修了旧目录却遗留实际缺字形的文件。
it('正式字体表的每个本地资源都存在', () => {
  const css = fs.readFileSync('public/media/webfont/index.css', 'utf8')
  for (const [, url] of css.matchAll(/url\("([^"]+)"\)/g)) {
    const file = url.startsWith('/') ? path.join('public', url) : path.join('public/media/webfont', url)
    expect(fs.existsSync(file), file).toBe(true)
  }
})
