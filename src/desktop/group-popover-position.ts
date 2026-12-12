/** 计算添加分组弹层在视口内的位置。 */
export function groupPopoverPosition(
  anchor: { left: number; right: number; top: number; height: number },
  panel: { width: number; height: number },
  side: string,
  viewport: { width: number; height: number },
) {
  const left = side === 'right' ? anchor.left - panel.width - 12 : anchor.right + 12
  const top = anchor.top + anchor.height / 2 - panel.height / 2
  // 以加号中心对齐，临近边缘时优先保证整张面板可见。
  return {
    left: Math.max(8, Math.min(left, viewport.width - panel.width - 8)),
    top: Math.max(8, Math.min(top, viewport.height - panel.height - 8)),
  }
}
