import type { Ref } from 'vue'
import type { Json } from '../native-model'

interface Point {
  x: number
  y: number
}
interface Size {
  width: number
  height: number
}
interface SelectionGridMetrics {
  cell: number
  gap: number
  rowGap: number
}
interface SelectionTileInfo {
  point: Point
  size: Size
  canvas: Size
  cell?: { x: number; y: number; w: number; h: number }
}
type GroupDropPayload =
  | { mode: 'dense'; groupId: string; targets: Map<string, Point> }
  | { mode: 'sparse'; groupId: string; moves: { id: string; point: Point; canvas: Size; size: Size }[] }

export interface DesktopSelection {
  (): void
  isSelected(id: string | number): boolean
  selectedIds(): string[]
  clear(): void
  /** 单项拖动交给原网格引擎时，让选中框跟随拖动克隆或原卡片。 */
  setDragging(id: string): void
  /** 右键菜单等入口直接选中指定卡片，显示框选框。 */
  select(ids: string[]): void
  /** 尺寸预览中只更新轮廓几何，不重建手柄，避免丢失指针捕获。 */
  refresh(): void
}

export function installDesktopSelection(options: {
  nav: Readonly<Ref<any[]>>
  active: Ref<string>
  save: (groupId: string, items: Json[]) => void
  context?: {
    mode: () => 'dense' | 'sparse'
    grid: () => SelectionGridMetrics
    item: (id: string) => SelectionTileInfo | undefined
  }
  dropGroup?: (payload: GroupDropPayload) => void
  /** 单选框选框四边的尺寸手柄按下时交给宿主开始尺寸会话。 */
  resizeEdge?: (event: PointerEvent, id: string, edge: 'top' | 'right' | 'bottom' | 'left') => void
  /** 布局锁定期间禁止整组拖动、合并到文件夹，并不生成尺寸手柄。 */
  locked?: () => boolean
}): DesktopSelection
