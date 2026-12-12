import { referencePath } from '../tools/reference-path.mjs'
import { expect, it } from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'
// 直接校验交付模块，覆盖内容区裁切和旧版尺寸兼容。
function helpers() {
  const context = vm.createContext({})
  vm.runInContext(fs.readFileSync('native/icon-size.js', 'utf8').replaceAll('export function', 'function'), context)
  return context
}
it('比例按原版行x列存储，兼容旧别名并拒绝非法跨度', () => {
  const h = helpers()
  expect(h.parseSize('3x7')).toEqual({ w: 7, h: 3 })
  expect(h.parseSize('medium')).toEqual({ w: 4, h: 2 })
  expect(h.parseSize('0x9999')).toEqual({ w: 1, h: 1 })
})
it('最大尺寸取实际可见网格宽高，扣除顶部留白与名称', () => {
  const h = helpers()
  expect(h.sizeLimits({ size: 60, x: 30, y: 30, column: 14 }, { width: 1250, height: 480, padding: 20, label: 20 })).toEqual({
    w: 14,
    h: 5,
  })
  expect(h.sizeLimits({ size: 60, x: 30, y: 30, column: 14 }, { width: 530, height: 290, padding: 20, label: 20 })).toEqual({ w: 6, h: 3 })
})
it('改变宽度时高度也限制到当前屏幕容量，最小为一格', () => {
  const h = helpers()
  expect(h.clampSize({ w: 20, h: 8 }, { w: 6, h: 3 })).toEqual({ w: 6, h: 3 })
  expect(h.clampSize({ w: 0, h: NaN }, { w: 1, h: 1 })).toEqual({ w: 1, h: 1 })
})
it('自定义组件比例保留受支持的内容模板', () => {
  const h = helpers()
  expect(h.contentSize('3x3')).toBe('2x2')
  expect(h.contentSize('2x7')).toBe('2x4')
  expect(h.contentSize('4x1')).toBe('2x1')
})
it('窄屏有效跨度限制到网格，放大后恢复原偏好', () => {
  const h = helpers()
  expect(h.effectiveSize('3x12', 6)).toEqual({ w: 6, h: 3 })
  expect(h.effectiveSize('3x12', 14)).toEqual({ w: 12, h: 3 })
})
it('生成运行时解析任意尺寸，缩窗不会返回旧缓存宽度', () => {
  const h = helpers(),
    source = fs.readFileSync(referencePath('public/xtab/chunks/globStorageState-Ci2MglOw.js'), 'utf8')
  h.xtabEffectiveSize = h.effectiveSize
  h.oe = { value: { column: 14 } }
  vm.runInContext(source.match(/function ne\(e="1x1"\)\{[^}]+\}/)![0], h)
  expect(h.ne('3x12')).toEqual({ w: 12, h: 3 })
  h.oe.value.column = 6
  expect(h.ne('3x12')).toEqual({ w: 6, h: 3 })
})

it('自定义范围约束宽高，旧图标仍使用页面容量', () => {
  const h = helpers(),
    range = { min: { w: 2, h: 2 }, max: { w: 5, h: 4 } }
  expect(h.fitLayout({ w: 1, h: 8 }, range, { w: 14, h: 10 })).toEqual({ w: 2, h: 4 })
  expect(h.layoutBounds(undefined, { w: 14, h: 10 })).toEqual({ min: { w: 1, h: 1 }, max: { w: 14, h: 10 } })
})
it('最小最大滑块联动，范围不会倒置', () => {
  const h = helpers(),
    limits = { w: 14, h: 10 }
  let range = { min: { w: 1, h: 1 }, max: { w: 3, h: 4 } }
  range = h.changeLayoutBound(range, 'min', 'w', 5, limits)
  expect(range).toEqual({ min: { w: 5, h: 1 }, max: { w: 5, h: 4 } })
  range = h.changeLayoutBound(range, 'max', 'w', 2, limits)
  expect(range).toEqual({ min: { w: 2, h: 1 }, max: { w: 2, h: 4 } })
})
it('窗口小于自定义最小布局时优先收进页面且不覆盖偏好', () => {
  const h = helpers(),
    range = { min: { w: 5, h: 4 }, max: { w: 8, h: 6 } }
  expect(h.fitLayout({ w: 7, h: 5 }, range, { w: 3, h: 2 })).toEqual({ w: 3, h: 2 })
  expect(range.min).toEqual({ w: 5, h: 4 })
})
it('文件夹子图标按自身跨度和桌面图标尺寸排版，不使用父文件夹尺寸', () => {
  const h = helpers()
  expect(h.folderItemLayout('2x3')).toEqual({ gridColumn: 'span 3', gridRow: 'span 2' })
  expect(h.folderItemLayout('1x1')).toEqual({ gridColumn: 'span 1', gridRow: 'span 1' })
  expect(h.folderPreviewMetrics('2x2', 60)).toEqual({ cell: 60, gap: 6, padding: 8 })
  expect(h.folderPreviewMetrics('4x6', 60)).toEqual(h.folderPreviewMetrics('2x2', 60))
  expect(h.folderPreviewMetrics('1x1', 60).cell).toBeLessThan(30)
})
it('关闭自动换行时按总占格缩进最大宽度，低于 24px 保底并允许溢出滚动', () => {
  const h = helpers()
  // 单行总占格较少时保持原图标尺寸，只把列数收敛为总占格。
  expect(h.singleRowMetrics({ columns: 10, width: 1000, size: 60, gapX: 30, gapY: 20, radius: 18 })).toEqual({
    column: 10,
    radius: 18,
    size: 60,
    x: 30,
    y: 20,
    width: '870px',
    gridTemplateColumns: 'repeat(10, 60px)',
    gridAutoRows: '60px',
  })
  // 图标较多时按可用宽度等比缩小尺寸、间距和圆角。
  const fitted = h.singleRowMetrics({ columns: 30, width: 1200, size: 60, gapX: 30, gapY: 20, radius: 18 })
  expect(fitted.size).toBeLessThan(60)
  expect(fitted.size).toBeGreaterThanOrEqual(24)
  expect(parseFloat(fitted.width)).toBeLessThanOrEqual(1200)
  // 缩到 24px 仍放不下时保留最小尺寸，由容器横向滚动承接。
  const overflow = h.singleRowMetrics({ columns: 100, width: 1000, size: 60, gapX: 30, gapY: 20, radius: 18 })
  expect(overflow.size).toBe(24)
  expect(parseFloat(overflow.width)).toBeGreaterThan(1000)
  expect(h.singleRowMetrics({ columns: 0, width: 1000, size: 60 })).toBeNull()
})
it('换行模式下窄屏图标最小缩放到 0.72，比原版 0.8 小 10%', () => {
  const expected = {
    [referencePath('public/xtab/chunks/globStorageState-Ci2MglOw.js')]: 'e<.72&&(e=.72)',
    [referencePath('public/xtab/chunks/App-uYcCyvUX.js')]: 'a<.72&&(a=.72)',
    [referencePath('public/xtab/chunks/staleAssetReload.lazy-CpYZwQoa.js')]: 't<.72&&(t=.72)',
  }
  for (const [file, snippet] of Object.entries(expected)) {
    const source = fs.readFileSync(file, 'utf8')
    expect(source).toContain(snippet)
    expect(source).not.toContain(snippet.replaceAll('.72', '.8'))
  }
})
it('交付的图标页包含自动换行开关，网格指标暴露开关状态', () => {
  const settings = fs.readFileSync(referencePath('public/xtab/chunks/icon-settings.js'), 'utf8')
  expect(settings).toContain('自动换行')
  expect(settings).toContain('props.data.icon.autoWrap!==false')
  const storage = fs.readFileSync(referencePath('public/xtab/chunks/globStorageState-Ci2MglOw.js'), 'utf8')
  expect(storage).toContain('autoWrap:t.autoWrap!==false')
})
it('展开文件夹按子项独立尺寸排版，宽度收进容器但不改变保存值', () => {
  const h = helpers(),
    grid = { size: 60, x: 20, y: 30 }
  expect(h.folderDialogLayout('2x4', grid, 500)).toEqual({ gridColumn: 'span 4', gridRow: 'span 2', width: '300px', height: '150px' })
  expect(h.folderDialogLayout('2x12', grid, 300)).toEqual({ gridColumn: 'span 4', gridRow: 'span 2', width: '300px', height: '150px' })
})
