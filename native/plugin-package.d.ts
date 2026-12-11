/** 插件包解析结果：manifest 校验后的可保存字段。 */
export interface PluginPackage {
  name: string
  version: string
  description: string
  category: string
  size: string
  source: string
  files: number
  entry: string
}

/** 读取 zip 插件包；校验入口、资源路径与大小限制。 */
export function readPluginPackage(file: Blob): Promise<PluginPackage>
