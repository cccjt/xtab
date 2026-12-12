import { beforeEach, expect, it, vi } from 'vitest'
import { pluginService } from '../src/plugin-service'
import { api } from '../src/auth'
import { readStore, writeStore } from '../src/storage'

vi.mock('../src/auth', () => ({
  api: vi.fn(),
  ApiError: class ApiError extends Error {
    status = 400
  },
}))
vi.mock('../src/storage', () => ({ readStore: vi.fn(), writeStore: vi.fn(), withStoreLock: (run: () => unknown) => run() }))
const state = new Map<string, unknown>()
const draft = {
  name: '计数器',
  description: '点击计数',
  category: '工具',
  size: '1x2',
  source: '// ==UserScript==\n// @name 计数器\n// ==/UserScript==\nroot.textContent="1";',
}
const row = { ...draft, id: 'p1', author: '我', version: '1.0.0', installs: 0, rating: 0, updatedAt: '', published: false }
// 持久层保留序列化边界，网络用可控回执验证提交与离线回退。
beforeEach(() => {
  state.clear()
  vi.mocked(api).mockReset()
  vi.mocked(readStore).mockImplementation(async (key) => structuredClone(state.get(key)) as never)
  vi.mocked(writeStore).mockImplementation(async (key, value) => {
    state.set(key, structuredClone(value))
  })
})

it('未登录或网络失败的提交仅保存未发布草稿，公开列表不包含本机草稿', async () => {
  const result = (await pluginService({ params: { action: 'publish', ...draft } })) as any
  expect(result.plugin).toMatchObject({ local: true, published: false, status: 0 })
  state.set('session', { token: 'token', profile: { nickname: '我' } })
  vi.mocked(api).mockRejectedValue(Error('offline'))
  const retry = (await pluginService({ params: { action: 'publish', ...draft, id: result.plugin.id } })) as any
  expect(retry.plugin).toMatchObject({ id: result.plugin.id, status: 0, published: false })
  expect(await pluginService({ params: { action: 'list' } })).toEqual({ list: [] })
})

it('审核字段保留，旧接口 published 仍兼容，旧本机已发布记录降为草稿', async () => {
  state.set('session', { token: 'token', profile: {} })
  state.set('pluginDrafts', [{ ...row, id: 'local-old', published: true }])
  vi.mocked(api).mockResolvedValue({
    list: [
      { ...row, status: 3, reviewReason: '补充说明' },
      { ...row, id: 'old', published: true },
    ],
  })
  const result = (await pluginService({ params: { action: 'mine' } })) as any
  expect(result.list).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: 'p1', status: 3, reviewReason: '补充说明', published: false }),
      expect.objectContaining({ id: 'old', status: 1, published: true }),
      expect.objectContaining({ id: 'local-old', status: 0, published: false }),
    ]),
  )
})

it('本机草稿登录后提交不携带本地 id，成功后清理旧草稿并返回待审核记录', async () => {
  state.set('session', { token: 'token', profile: {} })
  state.set('pluginDrafts', [{ ...row, id: 'local-own', local: true }])
  vi.mocked(api).mockResolvedValue({ ...row, status: 2 })
  const result = (await pluginService({ params: { action: 'publish', ...draft, id: 'local-own' } })) as any
  expect(vi.mocked(api).mock.calls[0]?.[2]).not.toHaveProperty('id')
  expect(result.plugin).toMatchObject({ id: 'p1', status: 2, published: false })
  expect(result.previousLocalId).toBe('local-own')
  expect(state.get('pluginDrafts')).toEqual([])
})

it('提交在途期间另一标签页的新草稿不会被成功回执清理', async () => {
  state.set('session', { token: 'token', profile: {} })
  state.set('pluginDrafts', [{ ...row, id: 'local-own', local: true }])
  vi.mocked(api).mockImplementation(async () => {
    state.set('pluginDrafts', [{ ...row, id: 'local-own', local: true, source: draft.source + '\n// 较新编辑' }])
    return { ...row, status: 2 }
  })
  await pluginService({ params: { action: 'publish', ...draft, id: 'local-own' } })
  expect(state.get('pluginDrafts')).toEqual([expect.objectContaining({ source: draft.source + '\n// 较新编辑' })])
})
