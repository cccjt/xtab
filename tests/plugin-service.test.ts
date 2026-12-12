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

const pageSource =
  '// ==UserScript==\n// @name 页面脚本\n// @description 在网页里运行\n// @match https://a.test/*\n// ==/UserScript==\nroot.textContent="1";'

it('匹配规则与扩展字段共同决定仅扩展可用，列表缺源码时依赖服务端字段', async () => {
  state.set('session', { token: 'token', profile: {} })
  vi.mocked(api).mockResolvedValue({
    list: [
      { ...row, id: 'page-source', source: pageSource },
      { ...row, id: 'server-flag', extensionOnly: true },
      { ...row, id: 'plain' },
    ],
  })
  const result = (await pluginService({ params: { action: 'mine' } })) as any
  expect(result.list.map((item: any) => [item.id, item.extensionOnly])).toEqual([
    ['page-source', true],
    ['server-flag', true],
    ['plain', false],
  ])
  // 未登录草稿同样按源码推导，网页版刷新后仍能拦安装。
  state.set('session', null)
  const local = (await pluginService({ params: { action: 'save', ...draft, source: pageSource } })) as any
  expect(local.plugin).toMatchObject({ extensionOnly: true, local: true })
})

it('保存和发布把匹配规则算成 extensionOnly 一起提交，非法规则直接拒绝', async () => {
  state.set('session', { token: 'token', profile: {} })
  vi.mocked(api).mockResolvedValue({ ...row, id: 'p1', extensionOnly: true })
  await pluginService({ params: { action: 'publish', ...draft, source: pageSource } })
  expect(vi.mocked(api).mock.calls[0]?.[2]).toMatchObject({ extensionOnly: true })
  await expect(
    pluginService({ params: { action: 'publish', ...draft, source: pageSource.replace('https://a.test/*', '不是规则') } }),
  ).rejects.toThrow('@match 格式无效')
  await expect(
    pluginService({ params: { action: 'save', ...draft, source: pageSource.replace('https://a.test/*', 'https://a.test') } }),
  ).rejects.toThrow('@match 格式无效')
})

it('开源状态缺省为开源，保存时随内容提交，闭源记录保留可见性字段', async () => {
  state.set('session', { token: 'token', profile: {} })
  vi.mocked(api).mockResolvedValue({ ...row, id: 'p1', openSource: false })
  const saved = (await pluginService({ params: { action: 'save', ...draft, openSource: false } })) as any
  expect(saved.plugin).toMatchObject({ openSource: false, hasPackage: false, packageSize: 0 })
  expect(vi.mocked(api).mock.calls[0]?.[2]).toMatchObject({ openSource: false })
  // 旧接口没有 openSource 时按开源展示，避免历史组件突然全部闭源。
  vi.mocked(api).mockResolvedValue({ list: [{ ...row, id: 'legacy' }] })
  const legacy = (await pluginService({ params: { action: 'mine' } })) as any
  expect(legacy.list[0]).toMatchObject({ openSource: true, hasPackage: false })
})

it('切换开源状态走独立接口，不进入保存/发布流程', async () => {
  state.set('session', { token: 'token', profile: {} })
  vi.mocked(api).mockResolvedValue({ ...row, id: 'p1', openSource: true })
  const result = (await pluginService({ params: { action: 'visibility', id: 'p1', openSource: true } })) as any
  expect(result.plugin.openSource).toBe(true)
  expect(vi.mocked(api).mock.calls[0]?.[0]).toBe('/xtab/plugin/visibility')
  expect(vi.mocked(api).mock.calls[0]?.[2]).toEqual({ id: 'p1', openSource: true })
})
