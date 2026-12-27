import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { extensionDetailTarget } from '../src/share-takeover'
import { sharedDetailIdentity, sharedDetailLayout } from '../src/plugin-detail-share'
import { entrySharePluginId } from '../src/desktop/share-link'

const PLUGIN_ID = 'p-7b98e5524bd64d52bbcb80bb'
const OFFICIAL_LINK = `https://xtab.ycwlsoft.com/plugin.html#/detail/${PLUGIN_ID}`
const EXTENSION_PAGE = 'chrome-extension://abcdefghijklmnop/plugin.html'

it('固定官网详情链接转换为扩展内同一页面地址，其他域名、路径与路由不接管', () => {
  expect(extensionDetailTarget(OFFICIAL_LINK, EXTENSION_PAGE)).toBe(`chrome-extension://abcdefghijklmnop/plugin.html#/d/${PLUGIN_ID}`)
  expect(extensionDetailTarget(`https://xtab.ycwlsoft.com/plugin.html?from=share#/detail/${PLUGIN_ID}`, EXTENSION_PAGE)).toBe(
    `chrome-extension://abcdefghijklmnop/plugin.html?from=share#/d/${PLUGIN_ID}`,
  )
  expect(extensionDetailTarget(`https://xtab.ycwlsoft.com/plugin.html?c=AB12CD#/d/${PLUGIN_ID}`, EXTENSION_PAGE)).toBe(
    `chrome-extension://abcdefghijklmnop/plugin.html?c=AB12CD#/d/${PLUGIN_ID}`,
  )
  expect(extensionDetailTarget(`http://xtab.ycwlsoft.com/plugin.html#/detail/${PLUGIN_ID}`, EXTENSION_PAGE)).toBe('')
  expect(extensionDetailTarget(`https://xtab.ycwlsoft.com.evil.test/plugin.html#/detail/${PLUGIN_ID}`, EXTENSION_PAGE)).toBe('')
  expect(extensionDetailTarget(`https://xtab.ycwlsoft.com/newtab.html#/detail/${PLUGIN_ID}`, EXTENSION_PAGE)).toBe('')
  expect(extensionDetailTarget(`https://xtab.ycwlsoft.com/plugin.html#/p/${PLUGIN_ID}`, EXTENSION_PAGE)).toBe('')
  expect(extensionDetailTarget(`https://xtab.ycwlsoft.com/plugin.html#/detail/local-abc`, EXTENSION_PAGE)).toBe('')
  expect(extensionDetailTarget(OFFICIAL_LINK, 'javascript:alert(1)')).toBe('')
  expect(extensionDetailTarget('not a url', EXTENSION_PAGE)).toBe('')
})

it('官网接管脚本与后台消息接线完整：固定官网匹配、文档开始注入、标签页切换到扩展页', () => {
  const manifest = JSON.parse(readFileSync('public/manifest.json', 'utf8'))
  const entry = manifest.content_scripts.find((item: any) => (item.js || []).includes('content/share-takeover.js'))
  expect(entry).toMatchObject({ matches: ['https://xtab.ycwlsoft.com/*'], run_at: 'document_start', all_frames: false })
  const content = readFileSync('src/content/share-takeover.ts', 'utf8')
  expect(content).toContain("type: 'shareTakeover'")
  expect(content).toContain("location.pathname !== '/plugin.html'")
  expect(content).toContain("location.hash.startsWith('#/d/')")
  expect(content).toContain("location.hash.startsWith('#/detail/')")
  const background = readFileSync('src/background.ts', 'utf8')
  expect(background).toContain("message.type === 'shareTakeover'")
  expect(background).toContain("chrome.runtime.getURL('plugin.html')")
  expect(background).toContain('chrome.tabs.update(tabId, { url: target })')
  expect(readFileSync('package.json', 'utf8')).toContain('vite.share-content.config.ts')
  expect(readFileSync('vite.share-content.config.ts', 'utf8')).toContain("'content/share-takeover.js'")
})

it('分享详情身份优先沿用已安装实例，未安装时使用 share-<pluginId> 隔离命名空间', () => {
  expect(sharedDetailIdentity(PLUGIN_ID, null)).toEqual({
    pluginId: PLUGIN_ID,
    component: 'share-' + PLUGIN_ID,
    storageComponent: 'share-' + PLUGIN_ID,
    uid: PLUGIN_ID,
    instanceId: '',
    installed: false,
  })
  expect(
    sharedDetailIdentity(PLUGIN_ID, {
      id: 'instance-1',
      component: 'xtabScript',
      scriptStorageId: 'storage-1',
      config: { pluginId: PLUGIN_ID, scriptUid: 'uid-1' },
    }),
  ).toEqual({
    pluginId: PLUGIN_ID,
    component: 'instance-1',
    storageComponent: 'storage-1',
    uid: 'uid-1',
    instanceId: 'instance-1',
    installed: true,
  })
  expect(() => sharedDetailIdentity('local-123', null)).toThrow('组件标识无效')
})

it('整页详情布局占满视口并校验尺寸与主题', () => {
  expect(sharedDetailLayout({ size: '2x4', theme: 'dark', width: 1280, height: 720 })).toEqual({
    size: '2x4',
    theme: 'dark',
    rows: 2,
    columns: 4,
    renderedRows: 2,
    renderedColumns: 4,
    width: 1280,
    height: 720,
    cell: 0,
    gap: 0,
    rowGap: 0,
    compressed: false,
    viewport: { width: 1280, height: 720 },
  })
  expect(sharedDetailLayout({ size: 'bad', theme: 'light', width: 320, height: 240 })).toMatchObject({
    size: '2x2',
    theme: 'light',
    rows: 2,
    columns: 2,
    viewport: { width: 320, height: 240 },
  })
})

it('仅已关联商城的桌面组件可分享，本地草稿和分享导入组件不显示分享入口', () => {
  expect(entrySharePluginId({ pluginId: PLUGIN_ID, scriptShared: false })).toBe(PLUGIN_ID)
  expect(entrySharePluginId({ pluginId: 'local-123' })).toBe('')
  expect(entrySharePluginId({ pluginId: PLUGIN_ID, localDraft: true })).toBe('')
  expect(entrySharePluginId({ pluginId: PLUGIN_ID, scriptShared: true })).toBe('')
  expect(entrySharePluginId({ scriptUid: 'draft-1', localDraft: true })).toBe('')
  expect(entrySharePluginId({ scriptUid: 'draft-1' })).toBe('')
  expect(entrySharePluginId(null)).toBe('')
})

it('整页详情页以 detail 视图运行公开组件，并支持关闭与详情内跳转', () => {
  const page = readFileSync('src/plugin-page.ts', 'utf8')
  expect(page).toContain('parseDetailUrl(location.href')
  expect(page).toContain("view: 'detail'")
  expect(page).toContain('detailData: initialDetailData')
  expect(page).toContain('openSharedDetail(detail.pluginId, detail.data)')
  expect(page).toContain('renderDetailSurface(initialData)')
  expect(page).toContain('mountDetailFrame(initialData)')
  expect(page).toContain("type: 'xtab-script:beforeDetailClose'")
  expect(page).toContain('mountDetailFrame(params.data ?? null)')
  expect(page).toContain('ensureDefaultConfig')
  expect(page).toContain('info.privateDraft === true || (info.shareable !== true && info.published !== true)')
  expect(readFileSync('src/plugin-page.css', 'utf8')).toContain('.xtab-page-loading')
})

it('扩展接管保留分享邀请码参数', () => {
  const query = '?data=' + encodeURIComponent(JSON.stringify({ inviteCode: 'AB12CD' }))
  expect(extensionDetailTarget(`https://xtab.ycwlsoft.com/plugin.html${query}#/detail/${PLUGIN_ID}`, EXTENSION_PAGE)).toBe(`${EXTENSION_PAGE}${query}#/d/${PLUGIN_ID}`)
  expect(extensionDetailTarget(`https://xtab.ycwlsoft.com/plugin.html?c=AB12CD#/d/${PLUGIN_ID}`, EXTENSION_PAGE)).toBe(
    `${EXTENSION_PAGE}?c=AB12CD#/d/${PLUGIN_ID}`,
  )
})

it('独立页沉浸式不再渲染宿主标题栏，整块视口交给组件自绘顶栏', () => {
  const page = readFileSync('src/plugin-page.ts', 'utf8')
  const css = readFileSync('src/plugin-page.css', 'utf8')
  expect(page).not.toContain('xtab-page-bar')
  expect(page).not.toContain('xtab-page-action')
  expect(page).not.toContain('组件页面')
  expect(css).not.toContain('.xtab-page-bar')
  expect(css).not.toContain('.xtab-page-action')
  // 错误与暂停态仍保留「打开桌面」入口，组件也可通过 __XTAB_OPEN 自行提供。
  expect(page).toContain('__XTAB_OPEN')
  expect(page).toContain('组件已暂停')
})

it('分享入口位于组件详情顶栏右侧图标区，弹窗展示链接并支持复制', () => {
  const shell = readFileSync('src/desktop/DesktopShell.vue', 'utf8')
  // 桌面右键菜单不再包含分享项；详情页把公开组件标识交给宿主生成分享弹窗。
  expect(shell).not.toContain("key: 'share'")
  expect(shell).toContain('@share="shareDetailPlugin"')
  expect(shell).toContain(':share-open="!!shareTarget"')
  expect(shell).toContain('shareablePluginId(target?.pluginId)')
  expect(shell).toContain('<DesktopShareDialog')
  expect(shell).toContain("showDesktopMessage('分享链接已复制', 'success')")
  const addDialog = readFileSync('src/desktop/DesktopAddDialog.vue', 'utf8')
  expect(addDialog).toContain("import { entrySharePluginId } from './share-link'")
  expect(addDialog).toContain('if (item.desktop) return entrySharePluginId(item.desktop.config)')
  expect(addDialog).toContain('[1, 4, 5].includes(status) || item.shareable === true ? shareablePluginId(item.id) :')
  expect(addDialog).toContain("class: 'xtab-icon-btn xtab-store-share'")
  expect(addDialog).toContain('detailOpen.value && detailSharePluginId(current.value)')
  expect(addDialog).toContain("emit('share', { pluginId, name: componentDisplayName(item), version: item.version || '' })")
  expect(addDialog).toContain('if (props.aiOpen || props.shareOpen) return')
  // 分享弹窗需压在组件商城遮罩（z-index 4000）之上。
  expect(readFileSync('src/desktop/DesktopShareDialog.vue', 'utf8')).toContain('z-index: 4500;')
  const dialog = readFileSync('src/desktop/DesktopShareDialog.vue', 'utf8')
  expect(dialog).toContain('navigator.clipboard.writeText')
  expect(dialog).toContain('role="dialog"')
  expect(dialog).toContain('分享链接')
})
