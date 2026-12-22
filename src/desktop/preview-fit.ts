/**
 * 卡片列表预留的预览窗口：无论组件尺寸多大，都把整张卡片等比缩放到内容区内，
 * 四周至少保留窗口自身的内边距，不放大原本就小于窗口的卡片。
 */
export function fitTileScale(
  naturalWidth: number,
  naturalHeight: number,
  availableWidth: number,
  availableHeight: number,
): number {
  if (
    !Number.isFinite(naturalWidth) ||
    !Number.isFinite(naturalHeight) ||
    !Number.isFinite(availableWidth) ||
    !Number.isFinite(availableHeight) ||
    naturalWidth <= 0 ||
    naturalHeight <= 0 ||
    availableWidth <= 0 ||
    availableHeight <= 0
  )
    return 1
  const scale = Math.min(1, availableWidth / naturalWidth, availableHeight / naturalHeight)
  // 向下保留三位小数，避免取整后超出可用区域贴边裁切。
  return Math.floor(scale * 1000) / 1000
}

function isDomElement(value: unknown): value is HTMLElement {
  const el = value as Partial<HTMLElement> | null | undefined
  return !!el && typeof el === 'object' && typeof el.getBoundingClientRect === 'function' && typeof el.querySelector === 'function'
}

/** 读取预留窗口与卡片自然尺寸，写入 `--xtab-tile-scale` 供 CSS 等比缩放。 */
export function fitPreviewArt(art: HTMLElement): void {
  const tile = art.querySelector<HTMLElement>('.xtab-tile')
  if (!tile) return
  const style = typeof getComputedStyle === 'function' ? getComputedStyle(art) : null
  const padX = (parseFloat(style?.paddingLeft || '0') || 0) + (parseFloat(style?.paddingRight || '0') || 0)
  const padY = (parseFloat(style?.paddingTop || '0') || 0) + (parseFloat(style?.paddingBottom || '0') || 0)
  const availableWidth = art.clientWidth - padX
  const availableHeight = art.clientHeight - padY
  const naturalWidth = tile.offsetWidth
  const naturalHeight = tile.offsetHeight
  if (availableWidth <= 0 || availableHeight <= 0 || naturalWidth <= 0 || naturalHeight <= 0) return
  art.style.setProperty('--xtab-tile-scale', String(fitTileScale(naturalWidth, naturalHeight, availableWidth, availableHeight)))
}

let observer: ResizeObserver | null = null

function ensureObserver(): ResizeObserver | null {
  if (observer || typeof ResizeObserver !== 'function') return observer
  observer = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const target = entry.target
      if (!isDomElement(target)) continue
      const art = target.classList.contains('xtab-tile') ? target.parentElement : target
      if (art) fitPreviewArt(art)
    }
  })
  return observer
}

/** 供卡片列表预留窗口使用：监听窗口与卡片尺寸变化并重新适配。 */
export const vFitPreview = {
  mounted(el: unknown) {
    if (!isDomElement(el)) return
    const art = el
    const tile = art.querySelector<HTMLElement>('.xtab-tile')
    const ro = ensureObserver()
    if (ro) {
      ro.observe(art)
      if (tile) ro.observe(tile)
    }
    fitPreviewArt(art)
  },
  updated(el: unknown) {
    if (!isDomElement(el)) return
    // 尺寸切换后卡片自然宽高已更新，需要立即按新比例重新适配。
    fitPreviewArt(el)
  },
  beforeUnmount(el: unknown) {
    if (!isDomElement(el) || !observer) return
    observer.unobserve(el)
    const tile = el.querySelector<HTMLElement>('.xtab-tile')
    if (tile) observer.unobserve(tile)
  },
}
