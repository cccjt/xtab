import type { DefineComponent } from 'vue'
/** 内置搜索编译视图，保留引擎、外观、历史与设置交互。 */
declare const NativeSearch: DefineComponent<{
  data?: Record<string, any>
  values?: Record<string, any>
  settingsOpen?: boolean
  onSave?: (key: string, value: unknown) => void
  onClose?: () => void
}>
export default NativeSearch
