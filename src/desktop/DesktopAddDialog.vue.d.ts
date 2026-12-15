import type { DefineComponent } from 'vue'
import type { Desktop } from '../native-model'
import type { CatalogItem } from '../init-config'

/** 原版商城 JavaScript 视图与宿主之间的目录、服务和快照接口。 */
declare const DesktopAddDialog: DefineComponent<{
  desktop: Desktop
  active?: string
  catalog?: CatalogItem[]
  grid?: { size: number; x: number; y: number; column: number }
  placementColumns?: number
  legacyColumns?: number
  canvasTop?: number
  service?: (name: string, params: Record<string, any>) => Promise<unknown>
  panel?: 'store' | 'library'
  pendingShare?: string
  editingEntry?: Record<string, any>
  detailEntry?: Record<string, any>
  onChange?: (snapshot: Desktop) => void
  onClose?: () => void
  onShareConsumed?: () => void
}>
export default DesktopAddDialog
