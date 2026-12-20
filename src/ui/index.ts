import * as Vue from 'vue'
import { createWidgetUI } from '../../native/widget-ui.js'
import './theme.css'

// 宿主与插件使用同一底层实现；安装后即可声明 XSelect 等标签。
export const WidgetUI = createWidgetUI({ vue: Vue })
export const { XButton, XInput, XSelect, XSwitch, XDialog } = WidgetUI.components!
export { createWidgetUI }
