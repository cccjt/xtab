import type { DefineComponent } from 'vue'
import type { Json } from '../native-model'

/** 迁入的原版 JavaScript 表单对宿主暴露的快照接口。 */
declare const DesktopIconDialog: DefineComponent<{
  item?: Record<string, Json> | null
  groups: Json[]
  active: string
  saveIcon: (value: { id?: string; groupId: string; fields: Record<string, Json> }) => void | Promise<void>
  service: (name: string, params: Record<string, any>) => Promise<unknown>
  onClose?: () => void
}>
export default DesktopIconDialog
