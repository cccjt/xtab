import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { it, expect, vi } from 'vitest'

// 执行真实重置入口：加载模块不联网，重置失败不先把桌面清成骨架。
it('原生重置按需加载默认值，失败保留内容，成功使用服务器分组 ID 和外观', async () => {
  const nav = { value: [{ id: 'local' }] },
    base = { value: { theme: 'local' } },
    activate = vi.fn(),
    save = vi.fn()
  const service = vi
    .fn()
    .mockRejectedValueOnce(Error('离线'))
    .mockResolvedValue({ navConfig: [{ id: 'server' }], baseConfig: { theme: 'server' } })
  const source = readFileSync('native/reset-config.js', 'utf8')
    .replace(/^import[^\n]+\n/, '')
    .replace('export {reset as R};', '')
  const context = vm.createContext({
    navState: () => nav,
    baseState: () => base,
    activate,
    save,
    window: { __XTAB_SERVICE: service },
    structuredClone,
  })
  vm.runInContext(source, context)
  expect(service).not.toHaveBeenCalled()
  await vm.runInContext("reset('icon')", context)
  expect(nav.value).toEqual([{ id: 'local' }])
  expect(save).not.toHaveBeenCalled()
  await vm.runInContext("reset('icon')", context)
  expect(nav.value).toEqual([{ id: 'server' }])
  expect(activate).toHaveBeenCalledWith('server')
  expect(save).toHaveBeenCalledOnce()
  await vm.runInContext("reset('base')", context)
  expect(base.value).toEqual({ theme: 'server' })
})
