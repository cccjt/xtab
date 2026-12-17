import { beforeEach, it, expect, vi } from 'vitest'
import { createDesktop } from '../src/native-model'
import type { LocalDocument } from '../src/sync'
const mocks = vi.hoisted(() => ({ api: vi.fn() }))
vi.mock('../src/auth', async (original) => ({ ...(await original<object>()), api: mocks.api }))
import { syncNotes, withoutNotes, notesChanged, desktopChanged, markChanges } from '../src/notes-sync'
beforeEach(() => {
  mocks.api.mockReset()
})
const note = (content = '正文') => ({ id: 'n1', title: '标题', content, fixed: true, ct: 1, ut: 2 })
const doc = (): LocalDocument => ({ snapshot: { ...createDesktop(), notes: [note()] }, version: 1, baseRevision: 1, dirty: false })
it('componentConfig 中的天气偏好属于配置修改，不属于备忘录数据', async () => {
  const document = doc()
  const next = structuredClone(document.snapshot)
  next.componentConfig!.weather = { autoLocate: false, location: { id: 'bj', coords: '116,39' }, recentCities: [] }
  expect(desktopChanged(document.snapshot, next)).toBe(true)
  await markChanges(document, next)
  expect(document.dirty).toBe(true)
  expect(document.notesSync?.dirty).not.toBe(true)
})
// 天气状态仍须落盘供下次打开使用，但不能因此产生配置冲突。
it('天气选城允许本地保存但不标记配置待上传', async () => {
  const d = doc()
  const next = structuredClone(d.snapshot)
  next.storage.weather = { location: { id: 'bj', coords: '116,39' } }
  expect(desktopChanged(d.snapshot, next)).toBe(true)
  await markChanges(d, next)
  expect(d.dirty).toBe(false)
  expect(d.notesSync?.dirty).not.toBe(true)
})
it('桌面上传剥离正文与旧摘要，本地备份保持完整', () => {
  const d = doc()
  d.snapshot.storage['db:notes'] = [note()]
  const clean = withoutNotes(d.snapshot)
  expect(clean.notes).toEqual([])
  expect(clean.storage['db:notes']).toBeUndefined()
  expect(d.snapshot.notes).toEqual([note()])
  expect(notesChanged(d.snapshot, { ...d.snapshot, notes: [note('改动')] })).toBe(true)
})
it('官方备忘录嵌入的旧本地正文不能随配置上传，原始备份不受影响', () => {
  const document = doc()
  document.snapshot.navConfig[0].children = [
    {
      id: 'memo',
      type: 'component',
      component: 'xtabScript',
      name: '备忘录',
      config: {
        pluginId: 'p-32d72fc788094a7ca827f910',
        scriptStorage: { 'notes:v1': { version: 1, notes: [note()] }, preferences: { sourceMode: true } },
      },
    },
  ]
  const clean: any = (withoutNotes(document.snapshot).navConfig[0].children as any[])[0]
  expect(clean.config.scriptStorage).toEqual({ preferences: { sourceMode: true } })
  const original: any = (document.snapshot.navConfig[0].children as any[])[0]
  expect(original.config.scriptStorage['notes:v1'].notes).toEqual([note()])
})
it('首次迁移调用独立接口，成功后记录备忘录版本', async () => {
  const d = doc()
  mocks.api
    .mockResolvedValueOnce({ revision: 0, notes: [], md5: null })
    .mockResolvedValueOnce({ revision: 1, notes: [note()], md5: 'a'.repeat(32) })
  await syncNotes(d, 'test')
  expect(d.notesSync?.initialized).toBe(true)
  expect(d.notesSync?.dirty).toBe(false)
  expect(mocks.api.mock.calls.map((c) => c[0])).toEqual(['/xtab/notes', '/xtab/notes'])
  expect(mocks.api.mock.calls[1][2].notes).toEqual([note()])
})
it('旧云端正文迁入空本地和空独立接口，不遗漏旧数据', async () => {
  const d = doc()
  d.snapshot.notes = []
  mocks.api.mockResolvedValueOnce({ revision: 0, notes: [] }).mockResolvedValueOnce({ revision: 1, notes: [note()], md5: 'a'.repeat(32) })
  await syncNotes(d, 'test', [note()])
  expect(d.snapshot.notes).toEqual([note()])
  expect(mocks.api.mock.calls[1][2].notes).toEqual([note()])
})
it('接口未发布时保留本地且不标记迁移成功', async () => {
  const d = doc()
  mocks.api.mockRejectedValue(Error('接口不存在'))
  await syncNotes(d, 'test')
  expect(d.snapshot.notes).toEqual([note()])
  expect(d.notesSync?.initialized).not.toBe(true)
  expect(d.notesSync?.error).toContain('接口不存在')
})
it('未变化只读取摘要，本地编辑只写备忘录接口', async () => {
  const d = doc()
  d.notesSync = { initialized: true, baseRevision: 2, dirty: true, cloudMd5: 'a'.repeat(32) }
  mocks.api
    .mockResolvedValueOnce({ revision: 2, unchanged: true, md5: 'a'.repeat(32), notes: null })
    .mockResolvedValueOnce({ revision: 3, notes: [note()], md5: 'b'.repeat(32) })
  await syncNotes(d, 'test')
  expect(mocks.api.mock.calls[0][3]).toEqual({ knownRevision: '2', knownMd5: 'a'.repeat(32) })
  expect(d.notesSync.dirty).toBe(false)
})
it('两端同时编辑保留本地并报告冲突，显式选择云端才替换', async () => {
  const d = doc()
  d.notesSync = { initialized: true, baseRevision: 1, dirty: true }
  mocks.api.mockResolvedValue({ revision: 2, notes: [note('云端')], md5: 'b'.repeat(32) })
  await syncNotes(d, 'test')
  expect(d.notesSync.conflict?.revision).toBe(2)
  expect(d.snapshot.notes).toEqual([note()])
  expect(mocks.api).toHaveBeenCalledTimes(1)
  await syncNotes(d, 'test', [], 'cloud')
  expect(d.snapshot.notes).toEqual([note('云端')])
  expect(d.backup?.notes).toEqual([note()])
})
it('迁移上传失败后重试不重复生成旧内容副本', async () => {
  const d = doc()
  mocks.api.mockResolvedValueOnce({ revision: 0, notes: [] }).mockRejectedValueOnce(Error('offline'))
  await syncNotes(d, 'test', [note('旧云端不同内容')])
  expect(d.snapshot.notes).toHaveLength(2)
  const before = structuredClone(d.snapshot.notes)
  mocks.api
    .mockResolvedValueOnce({ revision: 0, notes: [] })
    .mockImplementationOnce(async (_p, _t, body) => ({ revision: 1, notes: body.notes }))
  await syncNotes(d, 'test', [note('旧云端不同内容')])
  expect(d.snapshot.notes).toEqual(before)
  expect(d.notesSync?.initialized).toBe(true)
})
it('服务器已保存但关闭时丢失回执，下次核对相同内容后确认成功', async () => {
  const d = doc()
  d.notesSync = { initialized: true, baseRevision: 1, dirty: true }
  mocks.api.mockResolvedValue({ revision: 2, notes: [note()] })
  await syncNotes(d, 'test')
  expect(d.notesSync.dirty).toBe(false)
  expect(d.notesSync.baseRevision).toBe(2)
  expect(mocks.api).toHaveBeenCalledTimes(1)
})
it('云端回退和错误保存回执不清除本地待提交内容', async () => {
  const d = doc()
  d.notesSync = { initialized: true, baseRevision: 2, dirty: true }
  mocks.api.mockResolvedValueOnce({ revision: 1, notes: [note()] })
  await syncNotes(d, 'test')
  expect(d.notesSync.conflict?.revision).toBe(1)
  expect(d.notesSync.dirty).toBe(true)
  mocks.api.mockResolvedValueOnce({ revision: 2, notes: [note('旧内容')] }).mockResolvedValueOnce({ revision: 3, notes: [] })
  await syncNotes(d, 'test')
  expect(d.notesSync.error).toContain('回执')
  expect(d.notesSync.dirty).toBe(true)
  expect(d.snapshot.notes).toEqual([note()])
})
