/** 工作稿、脚本草稿与云端作品只通过明确关联识别，不能按名称合并。 */
export interface ComponentRecord {
  id: string
  pluginId?: string
  local?: boolean
  draft?: boolean
  submitted?: boolean
  status?: number
  updatedAt?: string | number
}

/** 返回统一作品标识；链路缺失保留已知标识，异常环按稳定键收敛。 */
export function componentIdentity(records: ComponentRecord[]): (id: string) => string {
  const links = new Map<string, string>()
  for (const item of records) {
    if ((item.local || item.draft) && item.pluginId && item.pluginId !== item.id) links.set(item.id, item.pluginId)
  }
  return (id) => {
    const visited = new Set<string>()
    let key = id
    while (links.has(key)) {
      if (visited.has(key)) return [...visited].sort()[0] || id
      visited.add(key)
      key = links.get(key)!
    }
    return key
  }
}

/** 同一作品一个管理入口：审核操作优先，其次未提交修改，最后公开记录与已提交备份。 */
export function mergeComponentRecords<T extends ComponentRecord>(items: T[], records: ComponentRecord[] = items) {
  const identity = componentIdentity(records)
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const key = identity(item.id)
    const group = groups.get(key) || []
    group.push(item)
    groups.set(key, group)
  }
  const time = (item: ComponentRecord) => typeof item.updatedAt === 'number' ? item.updatedAt : Date.parse(item.updatedAt || '') || 0
  return [...groups].map(([componentId, group]) => {
    const related = records.filter((item) => identity(item.id) === componentId)
    const submittedScript = related.some((item) => item.draft && item.submitted === true)
    const active = (item: ComponentRecord) =>
      !!(item.draft || item.local) && item.submitted !== true && !(item.local && item.submitted === undefined && submittedScript)
    const rank = (item: ComponentRecord) => {
      if (!item.local && !item.draft && [2, 4].includes(item.status ?? -1)) return 5
      if (active(item)) return 4
      return !item.local && !item.draft ? 2 : 1
    }
    const selected = [...group].sort((a, b) => rank(b) - rank(a) || time(b) - time(a) || Number(!!b.draft) - Number(!!a.draft))[0]!
    const script = related.filter((item) => item.draft).sort((a, b) => time(b) - time(a))[0]
    return {
      ...selected,
      componentId,
      // 最新内容来自插件工作稿时仍复用原脚本键，避免编辑器再生成一个脚本草稿。
      ...(selected.local && script ? { scriptUid: script.id } : {}),
      // 缺少旧提交标记时不猜测审核快照是否含有本机改动。
      hasLocalChanges: related.some((item) => (item.local || item.draft) && item.submitted === false),
    }
  })
}
