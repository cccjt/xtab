import { afterEach, expect, it, vi } from 'vitest'
import { publishTaskFile } from '../native/script-task-output.js'
import { createTaskFileOutputs } from '../src/script-task-outputs'

afterEach(() => vi.restoreAllMocks())

it('宿主保留 Blob URL 直到浏览器确认完成，失败也释放资源', async () => {
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:chrome-extension://xtab/test')
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  let finish!: () => void
  const save = vi.fn(() => new Promise<void>((resolve) => { finish = resolve }))
  const task = publishTaskFile({ blob: new Blob(['hello']), filename: '报告.txt' }, save)
  expect(save).toHaveBeenCalledWith('blob:chrome-extension://xtab/test', '报告.txt')
  expect(revoke).not.toHaveBeenCalled()
  finish(); await task
  expect(revoke).toHaveBeenCalledTimes(1)
  await expect(publishTaskFile({ blob: new Blob(['x']), filename: 'x.txt' }, async () => { throw Error('已取消') })).rejects.toThrow('已取消')
  expect(revoke).toHaveBeenCalledTimes(2)
})

it('下载不接受目录跳转或非 Blob，浏览器任务按实例隔离', async () => {
  await expect(publishTaskFile({ blob: 'not a blob', filename: 'x' }, vi.fn())).rejects.toThrow('Blob')
  await expect(publishTaskFile({ blob: new Blob(), filename: '../x' }, vi.fn())).rejects.toThrow('文件名')
  const download = vi.fn(async () => 12)
  const search = vi.fn(async () => [{ state: 'in_progress', bytesReceived: 4, totalBytes: 10 }])
  const manager = createTaskFileOutputs({ download, search } as any, 'chrome-extension://xtab/')
  await expect(manager.start('a', 'https://example.com/file', 'x')).rejects.toThrow('地址')
  expect(await manager.start('a', 'blob:chrome-extension://xtab/123', 'x')).toBe(12)
  await expect(manager.status('b', 12)).rejects.toThrow('不属于')
  expect(await manager.status('a', 12)).toMatchObject({ state: 'in_progress', bytesReceived: 4 })
  search.mockResolvedValue([{ state: 'complete', bytesReceived: 10, totalBytes: 10 }] as any)
  expect(await manager.status('a', 12)).toMatchObject({ state: 'complete' })
  await expect(manager.status('a', 12)).rejects.toThrow('不属于')
})
