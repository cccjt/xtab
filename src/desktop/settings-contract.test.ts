import { afterEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import DesktopSettings from './DesktopSettings.vue'
import { SettingsSlider } from './settings-controls'
import { SettingsColorParser } from './settings-color-parser.js'
import { resetSettingsSnapshot } from './settings-reset'
import { createBootstrapDesktop } from '../native-model'
import type { Desktop, Json } from '../native-model'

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

  it('外观与侧边栏叶子可在自有Vue运行时渲染', async () => {
    vi.stubGlobal('document', { documentElement: { style: { getPropertyValue: () => '#1681ff' } } })
    const desktop = createBootstrapDesktop()
    const appearance = await renderToString(h(DesktopSettings, { desktop, initialTab: 'layout' }))
    const sidebar = await renderToString(h(DesktopSettings, { desktop, initialTab: 'sidebar' }))
    expect(appearance).toContain('class="d-font-family d-flex-between"')
    expect(appearance).toMatch(/class="[^"]*el-select el-select--small[^"]*"/)
    expect(appearance).not.toContain('<select')
    expect(sidebar).toContain('鼠标滚轮滚动分组')
    expect(sidebar).toContain('data-v-267c01c1')
  })

  it('滑块保留数值范围及小数精度，避免透明度显示口径漂移', async () => {
    const html = await renderToString(h(SettingsSlider, { modelValue: 1, min: 0.2, max: 1, step: 0.01, title: '不透明度', unit: '%' }))
    expect(html).toContain('class="d-flex-between d-slider" min="0.2" max="1" step="0.01"')
    expect(html).toContain('value="1.00"')
    expect(html).toContain('aria-valuemin="0.2"')
    expect(html).toContain('aria-valuemax="1"')
  })
})
