/**
 * 云端官方插件标识：天气、日历、新闻与备忘录在官网管理后台创建后由服务端生成。
 * 客户端用固定标识识别官方产物，避免仅凭作者名被伪造。
 */
export const OFFICIAL_CLOUD_PLUGIN_IDS = {
  weather: 'p-7b98e5524bd64d52bbcb80bb',
  calendar: 'p-90e9f29331b94c4f9fbbac80',
  news: 'p-7f967b23ab974582b38566ae',
  notes: 'p-32d72fc788094a7ca827f910',
} as const

export type OfficialCloudPluginKind = keyof typeof OFFICIAL_CLOUD_PLUGIN_IDS

/** 已从实际安装记录与线上接口核实的退役编号，只允许迁移到对应官方组件。 */
export function retiredOfficialCloudPluginKind(id: string): OfficialCloudPluginKind | '' {
  return id === 'p-16dac78d7d6c4a9ea58ec6cb' ? 'calendar' : ''
}

/** 云端官方组件的展示资料；旧实例迁移和「已添加」列表缺少目录记录时使用。 */
export const OFFICIAL_CLOUD_PLUGIN_META: Record<OfficialCloudPluginKind, { name: string; description: string; size: string }> = {
  weather: {
    name: '天气',
    description: '城市查询、自动定位、逐小时与七日预报，卡片与详情一体。',
    size: '2x4',
  },
  calendar: {
    name: '日历',
    description: '公历、农历、节日节气、黄历与日期计算，离线可用。',
    size: '2x2',
  },
  news: {
    name: '新闻',
    description: '聚合百度、微博、抖音等热榜，支持榜单订阅、搜索、排序与自动刷新。',
    size: '2x4',
  },
  notes: {
    name: '备忘录',
    description: '随手记录与富文本编辑，可搜索、固定到桌面，登录后多端同步。',
    size: '2x2',
  },
}

/** 是否为随云端商城发布的官方插件。 */
export function isOfficialCloudPluginId(value: unknown): boolean {
  const id = typeof value === 'string' ? value.trim() : ''
  return (Object.values(OFFICIAL_CLOUD_PLUGIN_IDS) as string[]).includes(id)
}

/** 按插件标识读取官方组件类型；非官方标识返回空值。 */
export function officialCloudPluginKind(id: unknown): OfficialCloudPluginKind | '' {
  const value = typeof id === 'string' ? id.trim() : ''
  return (
    (Object.keys(OFFICIAL_CLOUD_PLUGIN_IDS) as OfficialCloudPluginKind[]).find((kind) => OFFICIAL_CLOUD_PLUGIN_IDS[kind] === value) || ''
  )
}
