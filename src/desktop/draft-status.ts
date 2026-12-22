/**
 * 桌面卡片的草稿状态来自草稿库的送审标记：
 * 已提交审核的草稿备份不算草稿，再次编辑保存为未送审草稿后恢复草稿标记。
 */
export interface DraftSubmissionState {
  id: string
  submitted?: boolean
}

/** 汇总当前已提交审核的草稿键，供桌面卡片按 scriptUid 匹配。 */
export function submittedDraftIds(drafts: DraftSubmissionState[] | null | undefined): Set<string> {
  const ids = new Set<string>()
  for (const draft of drafts || []) {
    if (draft?.submitted === true && typeof draft.id === 'string' && draft.id) ids.add(draft.id)
  }
  return ids
}

/** 卡片的草稿标记仅在本地草稿预览且对应草稿尚未送审时显示。 */
export function isSubmittedDraftCard(
  entry: { component?: string; config?: Record<string, unknown> } | null | undefined,
  submittedIds: ReadonlySet<string>,
): boolean {
  const config = entry?.config
  if (!entry || entry.component !== 'xtabScript' || !config || config.localDraft !== true) return false
  const scriptUid = typeof config.scriptUid === 'string' ? config.scriptUid : ''
  return !!scriptUid && submittedIds.has(scriptUid)
}
