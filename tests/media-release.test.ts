import { expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
// @ts-expect-error 发布工具为独立 Node 模块。
import { prepareMediaRelease } from '../tools/prepare-media-release.mjs'

it('生成精确非执行资源清单，内容地址对应真实摘要，保留基础图标', () => {
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'xtab-media-'))
  try {
    const release = prepareMediaRelease('public', output)
    expect(release.assets).toHaveLength(212)
    const paths = release.assets.map((item: { path: string }) => item.path)
    expect(paths).toContain('/media/offline/42ed4e6abd053fb5.jpg')
    expect(paths).toContain('/media/catalog/002.svg')
    expect(paths).not.toContain('/media/catalog/001.png')
    expect(paths).not.toContain('/media/offline/unavailable.svg')
    expect(paths).not.toContain('/media/assets/pdf.worker-CAsDwngN.js')
    for (const item of release.assets) {
      expect(item.path).not.toMatch(/\.(js|css|html|wasm)$/)
      const data = fs.readFileSync(path.join(output, item.url))
      expect(data.length).toBe(item.size)
      expect(createHash('sha256').update(data).digest('hex')).toBe(item.sha256)
      expect(item.url).toContain(item.sha256)
    }
  } finally {
    fs.rmSync(output, { recursive: true, force: true })
  }
})
