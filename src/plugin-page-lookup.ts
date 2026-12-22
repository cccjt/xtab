/** 独立页加载器使用的桌面条目最小结构：顶层分组与文件夹都只有 children，没有 type 字段。 */
export interface ScriptLookupItem {
  id?: string
  component?: string
  type?: string
  name?: string
  size?: string
  icon?: string
  scriptStorageId?: string
  children?: ScriptLookupItem[]
  config?: {
    scriptEnabled?: boolean
    scriptUid?: string
    pluginId?: string
    pluginVersion?: string
    pluginPackage?: boolean
    pluginOpenSource?: boolean
    builtinTemplate?: string
    localDraft?: boolean
    scriptShared?: boolean
    /** 静态 Web 应用条目：图标入口，点击打开 app.html 整页沙箱。 */
    webApp?: boolean
    webBase?: string
  }
}

/** 递归收集桌面分组与文件夹内的脚本组件：按 children 是否存在判断文件夹，兼容无 type 和历史 type:'folder'。 */
function collectScriptItems(items: ScriptLookupItem[] | undefined): ScriptLookupItem[] {
  const list: ScriptLookupItem[] = []
  const collect = (nodes: ScriptLookupItem[] | undefined) => {
    for (const node of nodes || []) {
      if (!node || typeof node !== 'object') continue
      if (Array.isArray(node.children)) collect(node.children)
      else if (node.component === 'xtabScript') list.push(node)
    }
  }
  collect(items)
  return list
}

export function findScriptItem(
  items: ScriptLookupItem[] | undefined,
  instance: string,
  uid: string,
): ScriptLookupItem | undefined {
  const list = collectScriptItems(items)
  if (instance) {
    const exact = list.find((node) => node.id === instance)
    if (exact) return exact
  }
  if (uid) return list.find((node) => node.config?.scriptUid === uid)
  return undefined
}

/** 分享详情页按公开组件标识查找桌面已安装实例，用于沿用同一存储身份。 */
export function findPluginItem(items: ScriptLookupItem[] | undefined, pluginId: string): ScriptLookupItem | undefined {
  if (!pluginId) return undefined
  return collectScriptItems(items).find((node) => node.config?.pluginId === pluginId)
}
