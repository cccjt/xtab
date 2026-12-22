import { expect, it } from 'vitest'
import { createDesktop, validateDesktop, type Json } from '../src/native-model'
import { withoutLocalDraftPreviews, retainLocalDraftPreviews } from '../src/local-draft-desktop'
import { isSubmittedDraftCard, submittedDraftIds } from '../src/desktop/draft-status'
import { desktopChanged, layoutFingerprint } from '../src/notes-sync'

const preview = () => ({
  id: 'preview',
  name: '本机预览',
  size: '1x2',
  type: 'component',
  component: 'xtabScript',
  config: { localDraft: true, scriptUid: 'local-editor-test' },
})
it('本机草稿预览编辑需要本地保存，但不改变云端布局指纹和上传内容', async () => {
  const before = createDesktop(),
    after = structuredClone(before)
  ;(after.navConfig[0].children as Json[]).push(preview())
  expect(desktopChanged(before, after)).toBe(true)
  expect(await layoutFingerprint(after)).toBe(await layoutFingerprint(before))
  expect(withoutLocalDraftPreviews(after)).toEqual(before)
  expect(JSON.stringify(after)).toContain('local-editor-test')
})
it.each([true, false])('拉取云布局保留嵌套本机草稿，远端文件夹存在=%s', (keepFolder) => {
  const local = createDesktop(),
    remote = createDesktop()
  local.navConfig[0].children = [{ id: 'folder', type: 'folder', children: [preview()] }]
  remote.navConfig[0].children = keepFolder ? [{ id: 'folder', type: 'folder', children: [] }] : []
  const result = retainLocalDraftPreviews(remote, local)
  expect(JSON.stringify(result)).toContain('local-editor-test')
  expect(withoutLocalDraftPreviews(result)).toEqual(remote)
  expect(JSON.stringify(remote)).not.toContain('local-editor-test')
})
it('远端携带的草稿预览被丢弃，不作为本机源码或配置接纳', () => {
  const remote = createDesktop(),
    local = createDesktop()
  ;(remote.navConfig[0].children as Json[]).push(preview())
  expect(retainLocalDraftPreviews(remote, local)).toEqual(local)
})

it('云端分组满两百条时本机预览移到有空位分组，不阻断同步', () => {
  const local = createDesktop(),
    remote = createDesktop()
  local.navConfig[0].children = [preview()]
  remote.navConfig[0].children = Array.from({ length: 200 }, (_, i) => ({
    id: 'icon-' + i,
    type: 'icon',
    name: '网站',
    url: 'https://example.com',
  }))
  const merged = retainLocalDraftPreviews(remote, local)
  expect(() => validateDesktop(merged)).not.toThrow()
  expect(merged.navConfig[0].children).toHaveLength(200)
  expect(JSON.stringify(merged)).toContain('local-editor-test')
  expect(withoutLocalDraftPreviews(merged)).toEqual(remote)
})

it('所有分组满容量时通知宿主独立归档，仍返回有效云布局', () => {
  const remote = createDesktop(),
    local = createDesktop()
  local.navConfig[0].children = [preview()]
  remote.navConfig = Array.from({ length: 30 }, (_, g) => ({
    id: 'group-' + g,
    name: '分组' + g,
    children: Array.from({ length: 200 }, (_, i) => ({ id: 'icon-' + g + '-' + i, type: 'icon', name: '网站' })),
  }))
  let overflow = false
  const result = retainLocalDraftPreviews(remote, local, () => {
    overflow = true
  })
  expect(overflow).toBe(true)
  expect(result).toEqual(remote)
  expect(() => validateDesktop(result)).not.toThrow()
})

it('草稿送审标记只匹配已提交审核的草稿键，桌面草稿卡片按 scriptUid 隐藏', () => {
  const submitted = submittedDraftIds([
    { id: 'draft-submitted', submitted: true },
    { id: 'draft-open', submitted: false },
    { id: 'draft-plain' },
  ])
  expect([...submitted]).toEqual(['draft-submitted'])
  const card = (config: Record<string, unknown>) => ({ component: 'xtabScript', config })
  expect(isSubmittedDraftCard(card({ localDraft: true, scriptUid: 'draft-submitted' }), submitted)).toBe(true)
  // 再次编辑后草稿不再带送审标记，卡片恢复草稿；其他草稿和云端实例不受影响。
  expect(isSubmittedDraftCard(card({ localDraft: true, scriptUid: 'draft-open' }), submitted)).toBe(false)
  expect(isSubmittedDraftCard(card({ localDraft: true, scriptUid: 'draft-submitted' }), submittedDraftIds([]))).toBe(false)
  expect(isSubmittedDraftCard(card({ pluginId: 'cloud', scriptUid: 'draft-submitted' }), submitted)).toBe(false)
})
