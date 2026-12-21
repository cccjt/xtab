import { expect, it, vi } from 'vitest'
import { createDesktop, type Desktop } from '../src/native-model'
import { restoreScriptBackup } from '../src/script-backup'

it('导入恢复只校验并提交配置，不再搬运内联业务数据', async () => {
  const snapshot = createDesktop()
  const current = createDesktop()
  current.navConfig[0]!.name = '当前桌面'
  const commit = vi.fn(async () => 'ok')
  await expect(restoreScriptBackup(snapshot, commit, current)).resolves.toBe('ok')
  expect(commit).toHaveBeenCalledWith(snapshot, current)
})

it('导入前先拒绝携带源码、业务数据或运行数据的旧配置', async () => {
  const invalid = createDesktop()
  ;(invalid.navConfig[0]!.children as Record<string, any>[]).push({
    id: 'legacy',
    type: 'component',
    component: 'xtabScript',
    name: '旧组件',
    config: { scriptStorage: { count: 1 } },
  })
  const commit = vi.fn(async () => 'never')
  await expect(restoreScriptBackup(invalid, commit)).rejects.toThrow('业务数据')
  expect(commit).not.toHaveBeenCalled()
})

it('提交失败时向上传递错误，不吞掉导入失败', async () => {
  const snapshot = createDesktop()
  await expect(
    restoreScriptBackup(snapshot, async () => {
      throw Error('桌面提交失败')
    }),
  ).rejects.toThrow('桌面提交失败')
})

it('当前桌面无效时拒绝生成恢复副本', async () => {
  const snapshot = createDesktop()
  const current = createDesktop() as Desktop
  ;(current as any).storage.weather = { now: { tmp: 20 } }
  const commit = vi.fn(async () => 'never')
  await expect(restoreScriptBackup(snapshot, commit, current)).rejects.toThrow('组件存储字段无效')
  expect(commit).not.toHaveBeenCalled()
})
