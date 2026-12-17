import { expect, it } from 'vitest'
import { createDesktop, validateDesktop, type Json } from '../src/native-model'
import { withoutLocalDraftPreviews, retainLocalDraftPreviews } from '../src/local-draft-desktop'
import { desktopChanged, layoutFingerprint } from '../src/notes-sync'

const preview = () => ({
  id: 'preview',
  name: '本机预览',
  size: '1x2',
  type: 'component',
  component: 'xtabScript',
  config: { localDraft: true, sourceScript: 'private draft', scriptUid: 'local-editor-test', scriptStorage: { secret: 'local' } },
})
it('本机草稿预览编辑需要本地保存，但不改变云端布局指纹和上传内容', async () => {
  const before = createDesktop(),
    after = structuredClone(before)
  ;(after.navConfig[0].children as Json[]).push(preview())
  expect(desktopChanged(before, after)).toBe(true)
  expect(await layoutFingerprint(after)).toBe(await layoutFingerprint(before))
  expect(withoutLocalDraftPreviews(after)).toEqual(before)
  expect(JSON.stringify(after)).toContain('private draft')
})
it.each([true, false])('拉取云布局保留嵌套本机草稿，远端文件夹存在=%s', (keepFolder) => {
  const local = createDesktop(),
    remote = createDesktop()
  local.navConfig[0].children = [{ id: 'folder', type: 'folder', children: [preview()] }]
  remote.navConfig[0].children = keepFolder ? [{ id: 'folder', type: 'folder', children: [] }] : []
  const result = retainLocalDraftPreviews(remote, local)
  expect(JSON.stringify(result)).toContain('private draft')
  expect(withoutLocalDraftPreviews(result)).toEqual(remote)
  expect(JSON.stringify(remote)).not.toContain('private draft')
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
  expect(JSON.stringify(merged)).toContain('private draft')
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
