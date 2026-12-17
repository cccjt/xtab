import { describe, expect, it } from 'vitest'
import { parsePluginPackage, readPluginPackage } from '../native/plugin-package.js'
import { buildPluginPackageZip } from '../src/desktop/plugin-package-export'
import { OFFICIAL_WIDGETS, officialWidgetById } from '../src/desktop/official-widgets'

describe('插件包导出 zip', () => {
  it('生成的组件包包含 manifest 与源码，可被商城解析', async () => {
    const widget = officialWidgetById('native-clock')!
    const [rows, cols] = widget.size.split('x')
    const buffer = buildPluginPackageZip([
      {
        path: 'manifest.json',
        content: JSON.stringify({
          name: widget.name,
          description: widget.description,
          category: widget.category,
          size: `${cols}x${rows}`,
          version: widget.version,
          author: 'xTab 官方',
          entry: 'main.js',
          openSource: widget.openSource !== false,
        }),
      },
      { path: 'main.js', content: widget.source },
    ])
    const parsed = await parsePluginPackage(buffer)
    expect(parsed.manifest).toMatchObject({ name: '时钟', size: '5x2', version: widget.version, openSource: false })
    expect(parsed.entry).toBe('main.js')
    expect(parsed.source).toBe(widget.source)
    expect(parsed.files.has('main.js')).toBe(true)
    // 导出包的尺寸按「宽x高」写入，重新导入后必须还原为桌面协议「行x列」。
    const imported = await readPluginPackage(new Blob([buffer]))
    expect(imported).toMatchObject({ name: '时钟', size: '2x5', version: widget.version })
    expect(/^\/\/ @name[ \t]*$/m.test(imported.source)).toBe(true)
  })

  it('组件源码打包器仍可重复导出，空文件列表会被拒绝', () => {
    for (const widget of OFFICIAL_WIDGETS) {
      const buffer = buildPluginPackageZip([{ path: 'main.js', content: widget.source }])
      expect(new Uint8Array(buffer).byteLength).toBeGreaterThan(widget.source.length)
    }
    expect(() => buildPluginPackageZip([])).toThrow('至少需要一个文件')
  })
})
