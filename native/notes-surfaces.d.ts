/** 生成卡片及浮动便签的有限视口命中区域。 */
export function notesClipPath(
  card: { left: number; top: number; right: number; bottom: number } | null | undefined,
  windows: Array<{ x: number; y: number; width: number; height: number }>,
  width: number,
  height: number,
): string
