import { afterEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import DesktopSettings from './DesktopSettings.vue'
import ClearSettingsDialog from './ClearSettingsDialog.vue'
import { SettingsSlider } from './settings-controls'
import { SettingsColorParser } from './settings-color-parser.js'
import {
  clearAccountLocalCaches,
  clearDesktopCache,
  clearOptionalLocalData,
  requestClearSettings,
  requestResetAccount,
} from './settings-reset'
import { createBootstrapDesktop } from '../native-model'
import type { Desktop, Json } from '../native-model'

// 渲染检查不启动真实 AI 桥接，连接行为由独立桥接测试覆盖。
vi.mock('../ai-ui', async () => {
  const { ref } = await import('vue')
  return { useAiBridgeStore: () => ({ settings: ref(), state: ref() }) }
})

/** 冻结输入快照，防止设置叶子初始化时直接修改用户数据。 */
function freeze(value: object): void {
  Object.freeze(value)
  for (const child of Object.values(value)) if (child && typeof child === 'object') freeze(child)
}
afterEach(() => vi.unstubAllGlobals())

describe('独立设置页迁移契约', () => {
  it('颜色解析沿用原版命名色/RGB/HSL/透明格式，透明不复用前一个色值', () => {
    expect(new SettingsColorParser('red').toHexString()).toBe('#ff0000')
    expect(new SettingsColorParser('rgb(1,2,3)').toHexString()).toBe('#010203')
    expect(new SettingsColorParser('hsl(120,100%,50%)').toHexString()).toBe('#00ff00')
    expect(new SettingsColorParser('transparent').toHsv()).toEqual({ h: 0, s: 0, v: 0, a: 0 })
    expect(new SettingsColorParser('invalid').isValid).toBe(false)
  })
  it('清空设置按勾选范围交给宿主，未传服务时明确拒绝', async () => {
    const service = vi.fn().mockResolvedValue(undefined)
    await requestClearSettings({ session: true, media: true }, service)
    expect(service).toHaveBeenCalledWith('clearSettings', {
      options: { session: true, drafts: false, media: true, backup: false },
    })
    await expect(requestClearSettings({}, undefined)).rejects.toThrow('不支持清空设置')
  })
  it('重置账号交由宿主清理本地与云端，未传服务时明确拒绝', async () => {
    const service = vi.fn().mockResolvedValue(undefined)
    await requestResetAccount(service)
    expect(service).toHaveBeenCalledWith('resetAccount', {})
    await expect(requestResetAccount(undefined)).rejects.toThrow('不支持重置账号')
  })
  it('可选清理范围只清理对应浏览器端存储', async () => {
    const remove = vi.fn().mockResolvedValue(undefined)
    const clearDatabase = vi.fn().mockResolvedValue(undefined)
    await clearOptionalLocalData(
      { session: true, drafts: true, media: true, backup: true },
      { remove, clearDatabase },
    )
    expect(remove.mock.calls.map(([key]) => key)).toEqual(
      expect.arrayContaining([
        'session',
        'browserSession',
        'browserLogout',
        'browserPreviousUser',
        'pluginDrafts',
        'mediaManifestV1',
        'localComponentBackup',
      ]),
    )
    expect(clearDatabase.mock.calls.map(([name]) => name)).toEqual(
      expect.arrayContaining([
        'xtab-script-drafts-v1',
        'xtab-script-resources-v1',
        'xtab-wallpapers',
        'xtab-wallpaper-v1',
        'xtab-static-media-v1',
        'xtab-remote-media-v1',
        'xtab-assets-v1',
        'xtab-local-backup-v1',
      ]),
    )
    remove.mockClear()
    clearDatabase.mockClear()
    await clearOptionalLocalData({}, { remove, clearDatabase })
    expect(remove).not.toHaveBeenCalled()
    expect(clearDatabase).not.toHaveBeenCalled()
  })
  it('重置账号本地清理保留登录会话并清空其余缓存', async () => {
    vi.stubGlobal('localStorage', { length: 0, key: () => null, getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {} })
    const remove = vi.fn().mockResolvedValue(undefined)
    const clearAllDatabases = vi.fn().mockResolvedValue(undefined)
    const clearLocalStorage = vi.fn()
    const clearCaches = vi.fn().mockResolvedValue(undefined)
    await clearAccountLocalCaches({
      listKeys: async () => ['session', 'guest', 'initConfig', 'pluginDrafts'],
      remove,
      clearAllDatabases,
      clearLocalStorage,
      clearCaches,
    })
    expect(remove.mock.calls.map(([key]) => key)).toEqual(['guest', 'initConfig', 'pluginDrafts'])
    expect(clearAllDatabases).toHaveBeenCalledTimes(1)
    expect(clearLocalStorage).toHaveBeenCalledTimes(1)
    expect(clearCaches).toHaveBeenCalledTimes(1)
  })
  it('清缓存只删除桌面配置键，保留会话与默认配置缓存', async () => {
    const remove = vi.fn().mockResolvedValue(undefined),
      removeSidebar = vi.fn()
    vi.stubGlobal('localStorage', { removeItem: removeSidebar })
    await clearDesktopCache('user-1', remove)
    expect(remove.mock.calls.map(([key]) => key)).toEqual(['guest', 'user:user-1', 'browserRecovery:user-1'])
    expect(removeSidebar).toHaveBeenCalledWith('sidebarColor')
    await clearDesktopCache(undefined, remove)
    expect(remove).toHaveBeenCalledTimes(4)
  })
  it('图标页只初始化隔离草稿，保持调用方快照不变', async () => {
    const desktop: Desktop = createBootstrapDesktop()
    delete (desktop.baseConfig.icon as Record<string, Json>).xysync
    const before = JSON.stringify(desktop)
    freeze(desktop)
    const html = await renderToString(h(DesktopSettings, { desktop, initialTab: 'icon' }))
    expect(JSON.stringify(desktop)).toBe(before)
    expect(html).toContain('class="d-layout mask-shadow xtab-settings-layout"')
    expect(html).toContain('图标最大宽度')
    expect(html).toContain('aria-label="关闭设置"')
    expect(html).toContain('/media/setting/icon_icon.svg')
    expect(html).not.toContain('/xtab/chunks/')
  })

  it('桌面外观包含侧边栏设置，搜索栏设置已移入搜索组件', async () => {
    vi.stubGlobal('document', { documentElement: { style: { getPropertyValue: () => '#1681ff' } } })
    const desktop = createBootstrapDesktop()
    const appearance = await renderToString(h(DesktopSettings, { desktop, initialTab: 'layout' }))
    const sidebar = await renderToString(h(DesktopSettings, { desktop, initialTab: 'sidebar' }))
    // 时间设置已移入开源时钟组件，搜索栏设置已移入搜索组件的「搜索设置」，宿主外观页只留主题与侧边栏。
    expect(appearance).not.toContain('时间 / 日期')
    expect(appearance).not.toContain('aria-label="搜索栏"')
    expect(appearance).not.toContain('搜索栏高度')
    expect(appearance).toContain('鼠标滚轮滚动分组')
    expect(appearance).toContain('aria-label="侧边栏"')
    expect(appearance).not.toContain('name="侧边栏"')
    expect(sidebar).toContain('鼠标滚轮滚动分组')
    expect(sidebar).not.toContain('aria-label="搜索栏"')
    expect(sidebar).not.toContain('搜索栏高度')
    expect(sidebar).toContain('data-xtab-sidebar-settings')
  })

  it('清空设置弹窗展示固定默认范围与四个可选项', async () => {
    const html = await renderToString(h(ClearSettingsDialog))
    expect(html).toContain('清空设置')
    expect(html).toContain('默认：本机配置缓存')
    expect((html.match(/type="checkbox"/g) || []).length).toBe(5)
    for (const label of ['登录会话', '组件草稿', '壁纸与媒体缓存', '本地备份']) expect(html).toContain(label)
  })
  it('AI 连接通过独立菜单打开，账号页保留备份与清空重置', async () => {
    const desktop = createBootstrapDesktop()
    const account = await renderToString(h(DesktopSettings, { desktop, initialTab: 'account' }))
    const ai = await renderToString(h(DesktopSettings, { desktop, initialTab: 'ai' }))
    expect(account).toContain('name="AI 连接"')
    expect(account).toContain('id="xtab-account-host"')
    expect(account).toContain('管理备份')
    expect(account).toContain('清空设置')
    expect(account).toContain('重置账号')
    expect(account).not.toContain('重置设置')
    expect(account).not.toContain('重置图标')
    expect(account).not.toContain('允许 AI 连接')
    expect(ai).toContain('允许 AI 连接')
    expect(ai).toContain('访问状态')
    expect(ai).not.toContain('桥接端口')
    expect(ai).not.toContain('本机端口')
    expect(ai).toContain('aria-label="示例"')
    expect(ai).not.toContain('AI 接入帮助')
    expect(ai).toContain('复制 AI 安装提示词')
    expect(ai).not.toContain('id="xtab-account-host"')
    expect(ai).not.toContain('管理备份')
    expect(ai).not.toContain('/media/setting/icon_ai.svg')
  })

  it('关于之后提供用户反馈入口，未登录提示先登录', async () => {
    const desktop = createBootstrapDesktop()
    const html = await renderToString(h(DesktopSettings, { desktop, initialTab: 'feedback' }))
    expect(html).toContain('name="用户反馈"')
    expect(html).toContain('/media/setting/icon_feedback.svg')
    expect(html).toContain('提交反馈')
    expect(html).toContain('登录后可提交反馈并查看客服回复')
    expect(html).toContain('去登录')
  })

  it('滑块保留数值范围及小数精度，避免透明度显示口径漂移', async () => {
    const html = await renderToString(h(SettingsSlider, { modelValue: 1, min: 0.2, max: 1, step: 0.01, title: '不透明度', unit: '%' }))
    expect(html).toContain('class="d-flex-between d-slider" min="0.2" max="1" step="0.01"')
    expect(html).toContain('value="1.00"')
    expect(html).toContain('aria-valuemin="0.2"')
    expect(html).toContain('aria-valuemax="1"')
  })
})
