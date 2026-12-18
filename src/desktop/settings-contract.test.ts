import { afterEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import DesktopSettings from './DesktopSettings.vue'
import { SettingsSlider } from './settings-controls'
import { SettingsColorParser } from './settings-color-parser.js'
import { clearDesktopCache, requestDesktopReset, resetSettingsSnapshot } from './settings-reset'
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
  it('重置按需调用defaults，成功只换指定分区，失败保留输入', async () => {
    const desktop = createBootstrapDesktop(),
      initial = createBootstrapDesktop()
    initial.navConfig = [{ id: 'reset-home', name: '默认', children: [] }]
    const before = JSON.stringify(desktop)
    freeze(desktop)
    const service = vi.fn().mockResolvedValue(initial)
    const icon = await resetSettingsSnapshot(desktop, 'icon', undefined, service)
    expect(service).toHaveBeenCalledWith('defaults', {})
    expect(icon.navConfig).toEqual(initial.navConfig)
    expect(icon.baseConfig).toEqual(desktop.baseConfig)
    expect(icon.storage.menuActiveId).toBe('reset-home')
    service.mockRejectedValueOnce(Error('加载失败'))
    await expect(resetSettingsSnapshot(desktop, 'base', undefined, service)).rejects.toThrow('加载失败')
    expect(JSON.stringify(desktop)).toBe(before)
    const cached = vi.fn()
    await resetSettingsSnapshot(desktop, 'base', initial, cached)
    expect(cached).not.toHaveBeenCalled()
  })
  it('基础重置只清本机缓存并交给宿主刷新，不写回默认快照', async () => {
    const desktop = createBootstrapDesktop()
    const before = JSON.stringify(desktop)
    const service = vi.fn().mockResolvedValue(undefined)
    const result = await requestDesktopReset('base', desktop, createBootstrapDesktop(), service)
    expect(service).toHaveBeenCalledWith('resetCache', {})
    expect(service).not.toHaveBeenCalledWith('defaults', {})
    expect(result).toBeUndefined()
    expect(JSON.stringify(desktop)).toBe(before)
    await expect(requestDesktopReset('base', desktop, createBootstrapDesktop())).rejects.toThrow('不支持清空本机缓存')
  })
  it('图标重置仍按需加载默认值且只替换导航分区', async () => {
    const desktop = createBootstrapDesktop(),
      initial = createBootstrapDesktop()
    initial.navConfig = [{ id: 'icon-reset-home', name: '默认', children: [] }]
    const service = vi.fn().mockResolvedValue(initial)
    const result = await requestDesktopReset('icon', desktop, undefined, service)
    expect(service).toHaveBeenCalledWith('defaults', {})
    expect(result?.navConfig).toEqual(initial.navConfig)
    expect(result?.baseConfig).toEqual(desktop.baseConfig)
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

  it('AI 连接通过独立菜单打开，账号页保留备份与重置', async () => {
    const desktop = createBootstrapDesktop()
    const account = await renderToString(h(DesktopSettings, { desktop, initialTab: 'account' }))
    const ai = await renderToString(h(DesktopSettings, { desktop, initialTab: 'ai' }))
    expect(account).toContain('name="AI 连接"')
    expect(account).toContain('id="xtab-account-host"')
    expect(account).toContain('管理备份')
    expect(account).toContain('重置设置')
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
