import { describe, it, expect } from 'vitest'
// 单元夹具使用固定骨架，避免完整默认分组干扰编辑场景。
import { createBootstrapDesktop as createDesktop, type Json } from '../src/native-model'
import {
  activeGroupId,
  addEntry,
  addGroup,
  createEntry,
  findEntry,
  mergeIntoFolder,
  moveEntry,
  moveIntoFolder,
  removeEntry,
  removeGroup,
  releaseFolder,
  renameGroup,
  setActiveGroup,
  updateEntry,
} from '../src/desktop/model'

/** 构造一个带两个分组的桌面，供移动、合并、删除等编辑操作使用。 */
function fixture() {
  const desktop = createDesktop()
  desktop.navConfig[0].children = [
    { id: 'a', name: 'A', type: 'icon', url: 'https://a.example' },
    { id: 'b', name: 'B', type: 'icon', url: 'https://b.example' },
    { id: 'f', name: '文件夹', type: 'folder', size: '1x1', children: [{ id: 'c', name: 'C', type: 'icon' }] },
  ]
  desktop.navConfig.push({ id: 'group-2', name: '第二组', icon: '', children: [{ id: 'd', name: 'D', type: 'icon' }] })
  return desktop
}

const ids = (desktop: ReturnType<typeof fixture>, groupId = 'home') =>
  (desktop.navConfig.find((group) => group.id === groupId)?.children as { id: string }[]).map((item) => item.id)

describe('桌面编辑操作', () => {
  it('尺寸编辑保存行列跨度，拒绝非法尺寸且不影响同组条目', () => {
    const desktop = fixture()
    updateEntry(desktop, 'c', { size: '2x4' })
    expect(findEntry(desktop, 'c')?.node.size).toBe('2x4')
    updateEntry(desktop, 'c', { size: '0x2' })
    expect(findEntry(desktop, 'c')?.node.size).toBe('2x4')
    expect(findEntry(desktop, 'f')?.node.size).toBe('1x1')
  })
  it('分组内排序、跨分组移动与追加到末尾', () => {
    const desktop = fixture()
    expect(moveEntry(desktop, 'b', 'home', 'a')).toBe(true)
    expect(ids(desktop)).toEqual(['b', 'a', 'f'])
    expect(moveEntry(desktop, 'a', 'group-2')).toBe(true)
    expect(ids(desktop)).toEqual(['b', 'f'])
    expect(ids(desktop, 'group-2')).toEqual(['d', 'a'])
    expect(findEntry(desktop, 'a')?.groupId).toBe('group-2')
  })

  it('移入文件夹后可从文件夹移出', () => {
    const desktop = fixture()
    expect(moveIntoFolder(desktop, 'a', 'f')).toBe(true)
    expect(ids(desktop)).toEqual(['b', 'f'])
    expect(findEntry(desktop, 'a')).toMatchObject({ folderId: 'f', groupId: 'home' })
    expect(moveEntry(desktop, 'a', 'home')).toBe(true)
    expect(ids(desktop)).toEqual(['b', 'f', 'a'])
    expect(findEntry(desktop, 'a')?.folderId).toBeUndefined()
  })

  it('拖到图标上合并为文件夹，目标在前、被拖入的在后', () => {
    const desktop = fixture()
    expect(mergeIntoFolder(desktop, 'b', 'a')).toBe(true)
    expect(ids(desktop)).toHaveLength(2)
    const folder = (desktop.navConfig[0].children as unknown[])[0] as { type: string; children: { id: string }[] }
    expect(folder.type).toBe('folder')
    expect(folder.children.map((child) => child.id)).toEqual(['a', 'b'])
    // 文件夹内部的条目不能再合并，避免嵌套。
    expect(mergeIntoFolder(desktop, 'a', 'c')).toBe(false)
  })

  it('删除条目时文件夹连同内容一起删除', () => {
    const desktop = fixture()
    expect(removeEntry(desktop, 'f')).toBe(true)
    expect(ids(desktop)).toEqual(['a', 'b'])
    expect(findEntry(desktop, 'c')).toBeNull()
    expect(removeEntry(desktop, 'missing')).toBe(false)
  })

  it('释放文件夹只移除容器，子项按原版顺序追加且配置不变', () => {
    const desktop = fixture()
    const folder = findEntry(desktop, 'f')!.node
    const original = JSON.stringify(folder.children)
    expect(releaseFolder(desktop, 'f')).toBe(true)
    expect(findEntry(desktop, 'f')).toBeNull()
    expect(findEntry(desktop, 'c')?.folderId).toBeUndefined()
    expect(JSON.stringify((desktop.navConfig[0].children as Json[]).slice(2))).toBe(original)
    expect(releaseFolder(desktop, 'c')).toBe(false)
  })

  it('编辑名称、网址与背景色，名称按 trim 结果写入', () => {
    const desktop = fixture()
    expect(updateEntry(desktop, 'a', { name: ' 新名字 ', url: 'https://new.example', backgroundColor: '#000' })).toBe(true)
    const node = findEntry(desktop, 'a')?.node
    expect(node).toMatchObject({ name: '新名字', url: 'https://new.example', backgroundColor: '#000' })
    updateEntry(desktop, 'a', { name: '   ' })
    expect(findEntry(desktop, 'a')?.node.name).toBe('')
    expect(updateEntry(desktop, 'missing', { name: 'x' })).toBe(false)
  })

  it('桌面条目名称均可清空，不影响其他字段', () => {
    const desktop = fixture()
    expect(updateEntry(desktop, 'f', { name: '  ' })).toBe(true)
    expect(findEntry(desktop, 'f')?.node.name).toBe('')
    expect(updateEntry(desktop, 'a', { name: '' })).toBe(true)
    expect(findEntry(desktop, 'a')?.node.name).toBe('')
    expect(findEntry(desktop, 'a')?.node.url).toBe('https://a.example')
  })

  it('新增图标与分组、重命名、删除分组并保留至少一个', () => {
    const desktop = fixture()
    const entry = createEntry('新图标', 'https://new.example')
    expect(addEntry(desktop, 'home', entry)).toBe(true)
    expect(ids(desktop)).toContain(entry.id as string)
    const groupId = addGroup(desktop, '工作')
    expect(desktop.navConfig.map((group) => group.name)).toContain('工作')
    const created = desktop.navConfig.find((group) => group.id === groupId)!
    expect((created.children as any[]).map((item) => item.config?.scriptUid)).toEqual(['xtab-open-clock', 'xtab-open-search'])
    // 新分组使用独立标识，不能与既有分组或组件冲突。
    const allIds = desktop.navConfig.flatMap((group) => [group.id as string, ...(group.children as any[]).map((item) => item.id)])
    expect(new Set(allIds).size).toBe(allIds.length)
    expect(renameGroup(desktop, groupId, '效率')).toBe(true)
    expect(desktop.navConfig.map((group) => group.name)).toContain('效率')
    expect(removeGroup(desktop, groupId)).toBe(true)
    expect(removeGroup(desktop, 'home')).toBe(true)
    // 只剩一个分组时不再删除，避免空桌面。
    expect(removeGroup(desktop, 'group-2')).toBe(false)
    expect(desktop.navConfig).toHaveLength(1)
  })

  it('当前分组写入 storage 并可读回', () => {
    const desktop = createDesktop()
    setActiveGroup(desktop, 'group-9')
    expect(activeGroupId(desktop)).toBe('group-9')
    expect(activeGroupId(createDesktop())).toBe('')
  })
})
