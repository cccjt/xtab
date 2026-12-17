import { expect, it } from 'vitest'
import { createDesktop } from '../src/native-model'
import { preserveComponentState, runtimeDesktopChanged } from '../src/component-config-view'

it('配置与正文写入不重建运行环境，真正布局变动仍重建', () => {
  const before = createDesktop(),
    after = structuredClone(before)
  after.componentConfig!.instances = { card: { preferences: { sourceMode: true } } }
  after.notes = [{ id: 'one', title: '', content: '编辑中的正文' }]
  expect(runtimeDesktopChanged(before, after)).toBe(false)
  after.navConfig[0].name = '新分组'
  expect(runtimeDesktopChanged(before, after)).toBe(true)
})

it('布局旧副本不能恢复已清空的配置正文，保留结果不共享可变引用', () => {
  const draft = createDesktop(),
    current = createDesktop()
  draft.componentConfig!.instances = { card: { preferences: { sourceMode: true } } }
  draft.notes = [{ id: 'deleted', title: '', content: '已经删除' }]
  delete current.componentConfig!.instances
  const cleaned = preserveComponentState(draft, current)
  expect(cleaned.componentConfig).not.toHaveProperty('instances')
  expect(cleaned.notes).toEqual([])
  current.componentConfig!.instances = { card: { preferences: { sourceMode: false } } }
  current.notes = [{ id: 'kept', title: '', content: '保留正文' }]
  const retained = preserveComponentState(draft, current)
  ;(retained.componentConfig!.instances as any).card.preferences.sourceMode = true
  ;(retained.notes[0] as any).content = '修改返回副本'
  expect((current.componentConfig!.instances as any).card.preferences.sourceMode).toBe(false)
  expect(current.notes[0]).toMatchObject({ content: '保留正文' })
  expect(draft.notes[0]).toMatchObject({ id: 'deleted' })
})
