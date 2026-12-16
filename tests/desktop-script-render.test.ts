import { afterEach, expect, it, vi } from 'vitest'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import DesktopIcon from '../src/desktop/DesktopIcon.vue'
import { readEntry } from '../src/desktop/layout'

afterEach(() => vi.unstubAllGlobals())

/** 从持久化条目走真实桌面转换和渲染，防止组件再次退回空白占位。 */
it('导入脚本保留配置并创建隔离沙箱，暂停后显示暂停状态', async () => {
  vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {} })
  const entry = readEntry({
    id: 'imported-calendar',
    name: '日历',
    type: 'component',
    component: 'xtabScript',
    size: '2x2',
    config: {
      sourceScript: '// ==UserScript==\n// @name 日历\n// @description 日历\n// ==/UserScript==\nroot.textContent="日历"',
      scriptEnabled: true,
      pluginId: 'local-calendar',
    },
  })!
  const html = await renderToString(createSSRApp(DesktopIcon, { entry, cell: 60 }))
  expect(html).toMatch(/src="\/sandbox\/widget\.html(?:\?v=[^"]+)?"/)
  expect(html).toContain('sandbox="allow-scripts"')
  const paused = { ...entry, config: { sourceScript: '', scriptEnabled: false } }
  const stopped = await renderToString(createSSRApp(DesktopIcon, { entry: paused, cell: 60 }))
  expect(stopped).toContain('脚本已暂停')
  expect(stopped).not.toContain('<iframe')
})
