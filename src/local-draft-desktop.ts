import type { Desktop, Json } from './native-model'

type Entry = Record<string, Json>
/** 仅明确标记的作者草稿预览属于本机；普通自定义组件保持原同步规则。 */
function isDraft(item: Entry): boolean {
  const config = item.config
  return item.component === 'xtabScript' && !!config && typeof config === 'object' && !Array.isArray(config) && config.localDraft === true
}
/** 本机预览不属于云端 dirty，但账号切换时仍必须保留其恢复副本。 */
export function hasLocalDraftPreviews(desktop: Desktop): boolean {
  const contains = (items: Json[]): boolean =>
    items.some(
      (raw) =>
        !!raw &&
        typeof raw === 'object' &&
        !Array.isArray(raw) &&
        (isDraft(raw) || (Array.isArray(raw.children) && contains(raw.children))),
    )
  return desktop.navConfig.some((group) => Array.isArray(group.children) && contains(group.children))
}
/** 云端布局及其比较指纹不包含本机草稿源码、资源引用和实例数据。 */
export function withoutLocalDraftPreviews(desktop: Desktop): Desktop {
  const next = structuredClone(desktop)
  const filter = (items: Json[]): Json[] =>
    items.filter((raw) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return true
      if (isDraft(raw)) return false
      if (Array.isArray(raw.children)) raw.children = filter(raw.children)
      return true
    })
  for (const group of next.navConfig) if (Array.isArray(group.children)) group.children = filter(group.children)
  // 容量溢出时创建的本机分组也不随草稿预览上传。
  next.navConfig = next.navConfig.filter(
    (group) => !(group.localDraftGroup === true && Array.isArray(group.children) && !group.children.length),
  )
  return next
}
/** 拉取布局保留当前浏览器的草稿预览；原文件夹/分组被远端删除时移到可用分组。 */
export function retainLocalDraftPreviews(remote: Desktop, local: Desktop, onOverflow?: () => void): Desktop {
  const next = withoutLocalDraftPreviews(remote)
  const visit = (items: Json[], target: Json[], fallback: Json[]): void => {
    for (const raw of items) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
      if (isDraft(raw)) {
        // 同 ID 的云端条目不能覆盖或冒充本机预览。
        const index = target.findIndex((entry) => !!entry && typeof entry === 'object' && !Array.isArray(entry) && entry.id === raw.id)
        if (index >= 0) target.splice(index, 1)
        let destination =
          target.length < 200
            ? target
            : fallback.length < 200
              ? fallback
              : next.navConfig.map((group) => group.children).find((items): items is Json[] => Array.isArray(items) && items.length < 200)
        if (!destination && next.navConfig.length < 30) {
          destination = []
          next.navConfig.push({
            id: 'local-previews-' + crypto.randomUUID(),
            name: '本机草稿',
            children: destination,
            localDraftGroup: true,
          })
        }
        // 全部三十组均满时不阻断合法云布局；由协调器单独保留不会被后续拉取覆盖的恢复记录。
        if (destination) destination.push(structuredClone(raw))
        else onOverflow?.()
      } else if (Array.isArray(raw.children)) {
        const folder = target.find(
          (entry) => !!entry && typeof entry === 'object' && !Array.isArray(entry) && entry.type === 'folder' && entry.id === raw.id,
        ) as Entry | undefined
        visit(raw.children, folder && Array.isArray(folder.children) ? folder.children : fallback, fallback)
      }
    }
  }
  for (const group of local.navConfig) {
    const target = next.navConfig.find((entry) => entry.id === group.id) || next.navConfig[0]
    if (target && Array.isArray(target.children) && Array.isArray(group.children)) visit(group.children, target.children, target.children)
  }
  return next
}
