import type { DefineComponent } from 'vue'

/** 桌面和商城预览共用的隔离脚本执行器。 */
declare const ScriptWidget: DefineComponent<{
  data: { id?: string; name?: string; size?: string; config?: Record<string, any> }
  preview?: boolean
  debug?: boolean
  onDebug?: (event: Record<string, any>) => void
}>
export default ScriptWidget
