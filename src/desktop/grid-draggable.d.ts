export interface DragResult {
  dragId: string
  fromDraggableId: string
  toDraggableId: string
  fromIndex: number
  toIndex: number
  willFolder: boolean
  willFolderTargetId: string
  layoutMode: 'dense' | 'sparse'
  gridPlaced: boolean
  moved: boolean
  movedItems: { id: string; x: number; y: number; w: number; h: number }[]
  folderData?: { folder: Record<string, any>; replaceId: string }
}
export class GridDraggable {
  constructor(config: {
    id: string
    root: HTMLElement
    dropRoot?: HTMLElement
    scrollContainer: HTMLElement
    selector: string
    layout: string
    appendToBody: boolean
    canFolder: (source: string, target: string) => boolean
    isFolder: (id: string) => boolean
    canDrop: () => boolean
  })
  on(event: string, handler: (event: any) => void): this
  setLayout(layout: string): void
  destroy(): void
}
export const gridDraggableState: { dragId: string | null; cloneElement: HTMLElement | null }
export function cancelGridDrag(): void
