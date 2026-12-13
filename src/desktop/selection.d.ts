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
}): DesktopSelection
