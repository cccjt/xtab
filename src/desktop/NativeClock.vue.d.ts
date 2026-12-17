import type { DefineComponent } from 'vue'
/** 内置时钟编译视图，只接受本地设置和保存事件。 */
declare const NativeClock: DefineComponent<{
  data?: Record<string, any>
  values?: Record<string, any>
  settingsOpen?: boolean
  onSave?: (key: string, value: unknown) => void
  onClose?: () => void
}>
export default NativeClock
