import { describe, it, expect } from 'vitest'
import { validateDesktop, normalizeUrl, moveItem } from '../src/model'
import { legacyDesktop } from './fixtures/legacy'
describe('桌面与备份边界', () => {
  it('旧版备份结构通过完整校验', () => expect(validateDesktop(legacyDesktop()).schemaVersion).toBe(1))
  it('拒绝脚本链接和非法结构', () => {
    expect(() => normalizeUrl('javascript:alert(1)')).toThrow()
    expect(() => validateDesktop({ schemaVersion: 9 })).toThrow()
  })
  it('校验嵌套文件夹中的危险网址', () => {
    const d = legacyDesktop()
    d.groups[0].items = [
      {
        id: 'f',
        kind: 'folder',
        name: '文件夹',
        color: '#fff',
        children: [{ id: 'x', kind: 'link', name: '坏链接', color: '#fff', url: 'data:text/html,x' }],
      },
    ]
    expect(() => validateDesktop(d)).toThrow()
  })
  it('拒绝重复标识和超大备份', () => {
    const d = legacyDesktop()
    d.groups.push(d.groups[0])
    expect(() => validateDesktop(d)).toThrow()
    const x = legacyDesktop()
    x.widgets[0].text = 'x'.repeat(1048576)
    expect(() => validateDesktop(x)).toThrow()
  })
  it('移动图标保留同组所有项目', () => {
    const d = legacyDesktop()
    const ids = d.groups[0].items.map((x: { id: string }) => x.id)
    moveItem(d, ids[0], d.groups[0].id, ids[2])
    expect(d.groups[0].items.map((x: { id: string }) => x.id)).toEqual([ids[1], ids[0], ...ids.slice(2)])
  })
})
