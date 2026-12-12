import { expect, it } from 'vitest'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import DesktopIcon from '../src/desktop/DesktopIcon.vue'
import { readEntry } from '../src/desktop/layout'

/** 从真实文件夹预览样式计算可见容量，防止配置正确但组件仍使用全尺寸单元。 */
async function preview(size: string, cell = 60) {
  const entry = readEntry({
    id: 'folder',
    name: '文件夹',
    type: 'folder',
    size,
    children: ['a', 'b', 'c'].map((id) => ({ id, name: id, type: 'icon', size: '1x1', src: `/media/${id}.png` })),
  })!
  const html = await renderToString(createSSRApp(DesktopIcon, { entry, cell }))
  const value = (name: string) => Number(html.match(new RegExp(`--xtab-folder-${name}:([\\d.]+)px`))?.[1])
  return { html, cell: value('cell'), gap: value('gap'), padding: value('padding') }
}

it.each([
  ['1x2', 150, 60, 3, 1],
  ['2x1', 60, 150, 1, 3],
] as const)('%s 预览完整容纳三个普通缩略图', async (size, width, height, columns, rows) => {
  const metrics = await preview(size)
  const availableWidth = width - metrics.padding * 2
  const availableHeight = height - metrics.padding * 2
  expect(Math.floor((availableWidth + metrics.gap) / (metrics.cell + metrics.gap))).toBe(columns)
  expect(Math.floor((availableHeight + metrics.gap) / (metrics.cell + metrics.gap))).toBe(rows)
  expect(metrics.cell).toBe(36)
  expect(metrics.html.match(/grid-column:span 1;grid-row:span 1/g)).toHaveLength(3)
})

it('55px 桌面图标内的多格预览缩为33px，三个子图标不再裁切', async () => {
  const metrics = await preview('1x2', 55)
  expect(metrics.cell).toBe(33)
  expect(metrics.cell * 3 + metrics.gap * 2 + metrics.padding * 2).toBeCloseTo(116.6)
  expect(metrics.cell * 3 + metrics.gap * 2 + metrics.padding * 2).toBeLessThanOrEqual(137.5)
})

it.each(['1x1', 'mini', ''])('%s 单格文件夹保留原缩略比例', async (size) => {
  const metrics = await preview(size)
  expect(metrics).toMatchObject({ cell: 19.2, gap: 3.5999999999999996, padding: 6 })
  expect(metrics.html).toContain('is-compact')
})
