import type { Desktop } from './native-model'
import { stable } from './notes-sync'

/** 组件偏好与正文变化由存储通知处理，不销毁正在编辑的沙箱。 */
export function runtimeDesktopChanged(before: Desktop, after: Desktop): boolean {
  const layout = (desktop: Desktop) => {
    const componentConfig = { ...desktop.componentConfig }
    delete componentConfig.instances
    return { ...desktop, componentConfig, notes: [] }
  }
  return stable(layout(before)) !== stable(layout(after))
}

/** 布局草稿不能覆盖独立存储已经保存的组件偏好和正文，显式导入不走此合并。 */
export function preserveComponentState(draft: Desktop, current: Desktop): Desktop {
  const componentConfig = { ...draft.componentConfig }
  if (current.componentConfig && Object.hasOwn(current.componentConfig, 'instances'))
    componentConfig.instances = JSON.parse(JSON.stringify(current.componentConfig.instances))
  else delete componentConfig.instances
  return {
    ...draft,
    ...(draft.componentConfig || current.componentConfig ? { componentConfig } : {}),
    notes: JSON.parse(JSON.stringify(current.notes)),
  }
}
