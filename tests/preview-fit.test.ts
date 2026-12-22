import { expect, it, vi } from 'vitest'
import { fitPreviewArt, fitTileScale, vFitPreview } from '../src/desktop/preview-fit'

it('任意尺寸的卡片都等比缩放到预览窗口内并留出边距', () => {
  // 3×4 卡片自然尺寸 232×174，在 300×108 的可用区域里按高度收缩并保留两侧边距。
  const tall = fitTileScale(232, 174, 300, 108)
  expect(tall).toBe(0.62)
  expect(232 * tall).toBeLessThanOrEqual(300)
  expect(174 * tall).toBeLessThanOrEqual(108)
  // 4×2 卡片在同样高度下略缩小，不越界。
  const wide = fitTileScale(232, 116, 300, 108)
  expect(wide).toBe(0.931)
  expect(116 * wide).toBeLessThanOrEqual(108)
  // 超宽卡片按宽度收缩，不裁切。
  const ultraWide = fitTileScale(522, 58, 250, 108)
  expect(ultraWide).toBe(0.478)
  expect(522 * ultraWide).toBeLessThanOrEqual(250)
  expect(58 * ultraWide).toBeLessThanOrEqual(108)
})

it('小于预览窗口的卡片保持原始大小，不放大', () => {
  expect(fitTileScale(58, 58, 300, 108)).toBe(1)
  expect(fitTileScale(116, 58, 300, 108)).toBe(1)
})

it('异常尺寸回退为原始比例', () => {
  expect(fitTileScale(0, 58, 300, 108)).toBe(1)
  expect(fitTileScale(58, 58, 0, 108)).toBe(1)
  expect(fitTileScale(Number.NaN, 58, 300, 108)).toBe(1)
})

it('预留窗口把适配比例写入自定义属性，非 DOM 节点安全跳过', () => {
  const setProperty = vi.fn()
  const art = {
    clientWidth: 300,
    clientHeight: 108,
    querySelector: () => ({ offsetWidth: 232, offsetHeight: 174 }),
    style: { setProperty },
  } as unknown as HTMLElement
  fitPreviewArt(art)
  expect(setProperty).toHaveBeenCalledWith('--xtab-tile-scale', '0.62')
  // 无 DOM 能力的渲染节点（如测试渲染器）不报错。
  expect(() => vFitPreview.mounted({})).not.toThrow()
  expect(() => vFitPreview.updated({})).not.toThrow()
  expect(() => vFitPreview.beforeUnmount({})).not.toThrow()
})
