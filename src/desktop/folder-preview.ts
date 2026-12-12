import { entrySpan, type DesktopEntry } from './layout'

/** 桌面文件夹只缩小预览单元；跨度复用统一尺寸解析，包含 mini 等旧别名。 */
export function folderPreviewMetrics(entry: DesktopEntry, cell: number) {
  const { rows, cols } = entrySpan(entry)
  const compact = rows === 1 && cols === 1
  return { compact, cell: cell * (compact ? 0.32 : 0.6), gap: cell * 0.06, padding: cell * 0.1 }
}
