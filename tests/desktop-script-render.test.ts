import { afterEach, expect, it, vi } from 'vitest'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import DesktopIcon from '../src/desktop/DesktopIcon.vue'
import DesktopItem from '../src/desktop/DesktopItem.vue'
import { readEntry } from '../src/desktop/layout'

afterEach(() => vi.unstubAllGlobals())

/** 从持久化条目走真实桌面转换和渲染，防止组件再次退回空白占位。 */
it('SSR 保留脚本外壳但不占用启动名额，暂停后显示暂停状态', async () => {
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
  expect(html).toContain('xtab-script-widget')
  expect(html).not.toContain('<iframe')
  const paused = { ...entry, config: { sourceScript: '', scriptEnabled: false } }
  const stopped = await renderToString(createSSRApp(DesktopIcon, { entry: paused, cell: 60 }))
  expect(stopped).toContain('脚本已暂停')
  expect(stopped).not.toContain('<iframe')
})

/** 静态 Web 应用入口只渲染桌面图标，不创建脚本卡片或隐藏沙箱。 */
it('静态 Web 应用桌面图标不进入脚本卡片渲染', async () => {
  vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {} })
  const entry = readEntry({
    id: 'webapp-icon',
    name: '静态应用',
    type: 'component',
    component: 'xtabScript',
    size: '1x1',
    config: { scriptEnabled: true, webApp: true, localDraft: true, scriptUid: 'local-static', pluginPackage: true },
  })!
  const html = await renderToString(createSSRApp(DesktopIcon, { entry, cell: 60 }))
  expect(html).toContain('静态')
  expect(html).toContain('data-xtab-text-icon')
  expect(html).not.toContain('xtab-script-widget')
  expect(html).not.toContain('<iframe')
})

/** 只有本机草稿预览组件在桌面卡片左上角显示草稿标记，云端已发布实例不显示。 */
it('桌面草稿组件卡片显示左上角草稿标记', async () => {
  vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {} })
  const base = {
    id: 'draft-card',
    name: '云盘',
    type: 'component',
    component: 'xtabScript',
    size: '2x2',
    config: {
      sourceScript: '// ==UserScript==\n// @name 云盘\n// @description 云盘\n// ==/UserScript==\nroot.textContent="云盘"',
      scriptEnabled: true,
      localDraft: true,
      scriptUid: 'draft-source',
    },
  }
  const props = { cell: 60, gap: 20, radius: 20, nameSize: 14, nameColor: '#fff' }
  const draftHtml = await renderToString(createSSRApp(DesktopItem, { ...props, entry: readEntry(base)! }))
  expect(draftHtml).toContain('app-item-draft-badge')
  expect(draftHtml).toContain('is-draft')
  expect(draftHtml).toContain('草稿')
  const published = {
    id: 'cloud-card',
    name: base.name,
    type: base.type,
    component: base.component,
    size: base.size,
    config: { sourceScript: base.config.sourceScript, scriptEnabled: true, pluginId: 'p-cloud', scriptUid: 'draft-source' },
  }
  const publishedHtml = await renderToString(createSSRApp(DesktopItem, { ...props, entry: readEntry(published)! }))
  expect(publishedHtml).not.toContain('app-item-draft-badge')
  expect(publishedHtml).not.toContain('is-draft')
  expect(publishedHtml).not.toContain('>草稿<')
})

/** 已提交审核的草稿不算草稿：桌面卡片不再显示草稿角标和黄色边框。 */
it('已提交审核的草稿桌面卡片不显示草稿标记', async () => {
  vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {} })
  const entry = readEntry({
    id: 'submitted-draft-card',
    name: '云盘',
    type: 'component',
    component: 'xtabScript',
    size: '2x2',
    config: {
      sourceScript: '// ==UserScript==\n// @name 云盘\n// @description 云盘\n// ==/UserScript==\nroot.textContent="云盘"',
      scriptEnabled: true,
      localDraft: true,
      scriptUid: 'submitted-source',
    },
  })!
  const props = { cell: 60, gap: 20, radius: 20, nameSize: 14, nameColor: '#fff' }
  const html = await renderToString(createSSRApp(DesktopItem, { ...props, entry, submittedDraft: true }))
  expect(html).not.toContain('app-item-draft-badge')
  expect(html).not.toContain('is-draft')
  expect(html).not.toContain('>草稿<')
})
