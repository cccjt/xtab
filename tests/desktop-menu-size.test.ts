import { expect, it } from 'vitest'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import DesktopMenu from '../src/desktop/DesktopMenu.vue'

/** 渲染真实菜单，核对范围、输出和进度使用同一归一化值。 */
it('尺寸滑块按组件下限计算进度并显示有效尺寸', async () => {
  const html = await renderToString(
    createSSRApp(DesktopMenu, {
      x: 0,
      y: 0,
      items: [{ key: 'layout', label: '尺寸' }],
      size: { cols: 3, rows: 1, minCols: 2, minRows: 2, maxCols: 4, maxRows: 2 },
    }),
  )
  expect(html).toContain('min="2" max="4" step="1" value="3"')
  expect(html).toContain('--xtab-progress:50%')
  expect(html).toContain('min="2" max="2" step="1" value="2"')
  expect(html).toContain('--xtab-progress:0%')
  expect(html).toContain('<output>2</output>')
  expect(html).toContain('aria-valuetext="2 格，范围 2–2 格"')
})

it('未传最小尺寸时兼容普通图标的一格下限', async () => {
  const html = await renderToString(
    createSSRApp(DesktopMenu, {
      x: 0,
      y: 0,
      items: [{ key: 'layout', label: '尺寸' }],
      size: { cols: 2, rows: 1, maxCols: 3, maxRows: 4 },
    }),
  )
  expect(html).toContain('min="1" max="3" step="1" value="2"')
  expect(html).toContain('--xtab-progress:50%')
})
