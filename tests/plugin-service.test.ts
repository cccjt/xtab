import { beforeEach, expect, it, vi } from 'vitest'
import { pluginService } from '../src/plugin-service'
import { api, apiForm, ApiError } from '../src/auth'
import { readStore, writeStore } from '../src/storage'
import { OFFICIAL_CLOUD_PLUGIN_IDS } from '../src/desktop/official-cloud-plugin-ids'

vi.mock('../src/auth', () => ({
  api: vi.fn(),
  apiForm: vi.fn(),
  ApiError: class ApiError extends Error {
    constructor(
      message: string,
      public status: number,
    ) {
      super(message)
    }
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

it('新建草稿缺省闭源，仅显式 openSource:true 开放源码，存量读取仍按开源兼容', async () => {
  const local = (await pluginService({ params: { action: 'save', ...draft } })) as any
  expect(local.plugin.openSource).toBe(false)
  const open = (await pluginService({ params: { action: 'save', ...draft, openSource: true } })) as any
  expect(open.plugin.openSource).toBe(true)
  state.set('session', { token: 'token', profile: {} })
  vi.mocked(api).mockResolvedValue({ list: [{ ...row, id: 'legacy' }] })
  const legacy = (await pluginService({ params: { action: 'mine' } })) as any
  expect(legacy.list[0].openSource).toBe(true)
})

it('图文说明随本机草稿保存并随审核请求上传和回读', async () => {
  const introduction = JSON.stringify([
    { type: 'text', text: '详细使用说明' },
    { type: 'image', src: 'data:image/png;base64,iVBORw0KGgo=', caption: '截图' },
  ])
  const local = (await pluginService({ params: { action: 'save', ...draft, introduction } })) as any
  expect(local.plugin.introduction).toBe(introduction)
  state.set('session', { token: 'token', profile: {} })
  vi.mocked(api).mockResolvedValue({ ...row, introduction, status: 2 })
  const published = (await pluginService({ params: { action: 'publish', ...draft, introduction, id: local.plugin.id } })) as any
  expect(vi.mocked(api).mock.calls[0]?.[2]).toMatchObject({ introduction })
  expect(published.plugin.introduction).toBe(introduction)
})

it('显式送审的新源码保留在草稿中，失败回执同样不能覆盖在途编辑', async () => {
  const local = (await pluginService({ params: { action: 'save', ...draft } })) as any
  state.set('session', { token: 'token', profile: {} })
  const submitted = draft.source + '\n// submitted'
  vi.mocked(api).mockResolvedValue({ ...row, source: submitted, status: 2 })
  await pluginService({ params: { action: 'publish', ...draft, source: submitted, id: local.plugin.id } })
  expect((state.get('pluginDrafts') as any[])[0].source).toBe(submitted)
  const newer = submitted + '\n// newer'
  vi.mocked(api).mockImplementation(async () => {
    await pluginService({ params: { action: 'save', ...draft, source: newer, id: local.plugin.id } })
    throw Error('network interrupted')
  })
  const result = (await pluginService({ params: { action: 'publish', ...draft, source: submitted, id: local.plugin.id } })) as any
  expect(result.plugin.source).toBe(newer)
  expect((state.get('pluginDrafts') as any[])[0].source).toBe(newer)
})

it.each([true, false])('准备资源期间发生新编辑时拒绝旧提交，不回写旧源码，登录=%s', async (loggedIn) => {
  const saved = (await pluginService({ params: { action: 'save', ...draft } })) as any
  const newer = draft.source + '\n// newer while preparing package'
  await pluginService({ params: { action: 'save', ...draft, id: saved.plugin.id, source: newer } })
  if (loggedIn) state.set('session', { token: 'token', profile: {} })
  await expect(
    pluginService({
      params: {
        action: 'publish',
        ...draft,
        id: saved.plugin.id,
        expectedDraft: { source: saved.plugin.source, updatedAt: saved.plugin.updatedAt },
      },
    }),
  ).rejects.toThrow('准备提交期间更新')
  expect((state.get('pluginDrafts') as any[])[0].source).toBe(newer)
  expect(api).not.toHaveBeenCalled()
})

it('声明支持尺寸随本机草稿保存，并在发布请求中上传', async () => {
  const sizes = ['2x3', '4x2']
  const local = (await pluginService({ params: { action: 'save', ...draft, sizes } })) as any
  expect(local.plugin.sizes).toEqual(sizes)
  const fromSource = draft.source.replace('// ==/UserScript==', '// @sizes 2x3 4x2\n// ==/UserScript==')
  const parsed = (await pluginService({ params: { action: 'save', ...draft, source: fromSource } })) as any
  expect(parsed.plugin.sizes).toEqual(sizes)
  state.set('session', { token: 'token', profile: {} })
  vi.mocked(api).mockResolvedValue({ ...row, status: 2, sizes })
  const published = (await pluginService({ params: { action: 'publish', ...draft, sizes, id: local.plugin.id } })) as any
  expect(vi.mocked(api).mock.calls[0]?.[2]).toMatchObject({ sizes })
  expect(published.plugin.sizes).toEqual(sizes)
})

it('AI 桥接保存的草稿保留 aiManaged，后续普通保存继续保留', async () => {
  const first = (await pluginService({ params: { action: 'save', ...draft, aiManaged: true } })) as any
  expect(first.plugin).toMatchObject({ local: true, aiManaged: true })
  const second = (await pluginService({ params: { action: 'save', ...draft, id: first.plugin.id } })) as any
  expect(second.plugin).toMatchObject({ aiManaged: true })
  const ordinary = (await pluginService({ params: { action: 'save', ...draft, name: '普通保存' } })) as any
  expect(ordinary.plugin.aiManaged).toBeUndefined()
})

it('作者未发布的插件详情从我的插件读取，避免公开详情必然返回 404', async () => {
  state.set('session', { token: 'draft-detail-owner', profile: {} })
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === '/xtab/plugin/mine') return { list: [{ ...row, liveVersion: '' }] } as never
    throw new ApiError('插件不存在或未发布', 404)
  })
  await expect(pluginService({ params: { action: 'detail', id: row.id } })).resolves.toMatchObject({
    plugin: { id: row.id, source: draft.source, published: false },
  })
  expect(vi.mocked(api).mock.calls.map(([path]) => path)).toEqual(['/xtab/plugin/mine'])
})
// 持久层保留序列化边界，网络用可控回执验证提交与离线回退。
beforeEach(() => {
  state.clear()
  vi.mocked(api).mockReset()
  vi.mocked(apiForm).mockReset()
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

it('本机草稿送审后保留源码并关联原作品，方便下次继续编辑送审', async () => {
  state.set('session', { token: 'token', profile: {} })
  state.set('pluginDrafts', [{ ...row, id: 'local-own', local: true }])
  vi.mocked(api).mockResolvedValue({ ...row, status: 2 })
  const result = (await pluginService({ params: { action: 'publish', ...draft, id: 'local-own' } })) as any
  expect(vi.mocked(api).mock.calls[0]?.[2]).not.toHaveProperty('id')
  expect(result.plugin).toMatchObject({ id: 'p1', status: 2, published: false })
  expect(result.previousLocalId).toBe('local-own')
  expect(state.get('pluginDrafts')).toEqual([
    expect.objectContaining({ id: 'local-own', pluginId: 'p1', source: draft.source, local: true }),
  ])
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

const backgroundSource =
  '// ==UserScript==\n// @name 后台组件\n// @description 关闭 xTab 继续运行\n// @background\n// ==/UserScript==\nroot.textContent="1";'

it('后台运行标记同时兼容服务端字段与源码声明，闭源也可以标记', async () => {
  state.set('session', { token: 'token', profile: {} })
  vi.mocked(api).mockResolvedValue({
    list: [
      { ...row, id: 'bg-source', source: backgroundSource },
      { ...row, id: 'bg-server', background: true, openSource: false },
      { ...row, id: 'bg-plain' },
    ],
  })
  const result = (await pluginService({ params: { action: 'list' } })) as any
  expect(result.list.map((item: any) => [item.id, item.background])).toEqual([
    ['bg-source', true],
    ['bg-server', true],
    ['bg-plain', false],
  ])
  // 本机草稿没有服务端字段时按源码解析。
  state.set('session', null)
  const local = (await pluginService({ params: { action: 'save', ...draft, source: backgroundSource } })) as any
  expect(local.plugin).toMatchObject({ background: true, local: true })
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

it('编辑云端记录保存为本机副本，保留开源设置且不访问云端', async () => {
  state.set('session', { token: 'token', profile: {} })
  vi.mocked(api).mockResolvedValue({ ...row, id: 'p1', openSource: false })
  const saved = (await pluginService({ params: { action: 'save', ...draft, id: 'p1', openSource: false } })) as any
  expect(saved.plugin).toMatchObject({ openSource: false, hasPackage: false, packageSize: 0 })
  expect(saved.plugin.local).toBe(true)
  expect(saved.plugin.id).toMatch(/^local-/)
  expect(api).not.toHaveBeenCalled()
  // 旧接口没有 openSource 时按开源展示，避免历史组件突然全部闭源。
  vi.mocked(api).mockResolvedValue({ list: [{ ...row, id: 'legacy' }] })
  const legacy = (await pluginService({ params: { action: 'mine' } })) as any
  expect(legacy.list[0]).toMatchObject({ openSource: true, hasPackage: false })
})

it('登录后新建或编辑本机草稿只保存本机，不访问云端', async () => {
  state.set('session', { token: 'token', profile: {} })
  const created = (await pluginService({ params: { action: 'save', ...draft } })) as any
  expect(created.plugin).toMatchObject({ local: true, status: 0, published: false })
  expect(vi.mocked(api)).not.toHaveBeenCalled()
  const updated = (await pluginService({ params: { action: 'save', ...draft, id: created.plugin.id, name: '改名' } })) as any
  expect(updated.plugin).toMatchObject({ id: created.plugin.id, local: true, name: '改名' })
  expect(vi.mocked(api)).not.toHaveBeenCalled()
})

it('本机草稿不限制数量，超过 24 个仍可保存、读取和继续编辑', async () => {
  const ids: string[] = []
  for (let index = 0; index < 26; index += 1) {
    const created = (await pluginService({ params: { action: 'save', ...draft, name: `草稿 ${index}` } })) as any
    ids.push(created.plugin.id)
  }
  const list = (await pluginService({ params: { action: 'mine' } })) as any
  expect(list.list.map((item: any) => item.id).sort()).toEqual([...ids].sort())
  const oldest = ids[0]
  const updated = (await pluginService({ params: { action: 'save', ...draft, id: oldest, name: '改名' } })) as any
  expect(updated.plugin).toMatchObject({ id: oldest, name: '改名' })
  expect((state.get('pluginDrafts') as any[]).filter((item) => item.id === oldest)).toHaveLength(1)
})

it('切换开源状态走独立接口，不进入保存/发布流程', async () => {
  state.set('session', { token: 'token', profile: {} })
  vi.mocked(api).mockResolvedValue({ ...row, id: 'p1', openSource: true })
  const result = (await pluginService({ params: { action: 'visibility', id: 'p1', openSource: true } })) as any
  expect(result.plugin.openSource).toBe(true)
  expect(vi.mocked(api).mock.calls[0]?.[0]).toBe('/xtab/plugin/visibility')
  expect(vi.mocked(api).mock.calls[0]?.[2]).toEqual({ id: 'p1', openSource: true })
})

it('删除组件走独立接口并清理本机草稿，未登录时也能删除本地草稿', async () => {
  state.set('session', { token: 'token', profile: {} })
  state.set('pluginDrafts', [
    { ...row, id: 'p1' },
    { ...row, id: 'p2' },
  ])
  vi.mocked(api).mockResolvedValue({ ok: true })
  await pluginService({ params: { action: 'delete', id: 'p1' } })
  expect(vi.mocked(api).mock.calls[0]?.[0]).toBe('/xtab/plugin/delete')
  expect(vi.mocked(api).mock.calls[0]?.[2]).toEqual({ id: 'p1' })
  expect((state.get('pluginDrafts') as any[]).map((item) => item.id)).toEqual(['p2'])

  // 未登录只删本机草稿，远端记录不会被误删。
  state.set('session', null)
  await expect(pluginService({ params: { action: 'delete', id: 'p2' } })).resolves.toEqual({ id: 'p2' })
  expect(state.get('pluginDrafts')).toEqual([])
  await expect(pluginService({ params: { action: 'delete', id: 'missing' } })).rejects.toThrow('组件不存在或已删除')
})

it('已登录删除 local-* 草稿只清理本机，不请求远端删除接口', async () => {
  state.set('session', { token: 'token', profile: {} })
  state.set('pluginDrafts', [{ ...row, id: 'local-draft', local: true }])
  await expect(pluginService({ params: { action: 'delete', id: 'local-draft' } })).resolves.toEqual({ id: 'local-draft' })
  expect(vi.mocked(api)).not.toHaveBeenCalled()
  expect(state.get('pluginDrafts')).toEqual([])
})

it('网络失败时删除保留本机草稿，业务错误原样提示', async () => {
  state.set('session', { token: 'token', profile: {} })
  state.set('pluginDrafts', [{ ...row, id: 'p1' }])
  vi.mocked(api).mockRejectedValueOnce(Error('offline'))
  await expect(pluginService({ params: { action: 'delete', id: 'p1' } })).rejects.toThrow('删除失败，请检查网络后重试')
  expect((state.get('pluginDrafts') as any[]).map((item) => item.id)).toEqual(['p1'])

  const business = new ApiError('只能删除自己的组件', 403)
  vi.mocked(api).mockRejectedValueOnce(business)
  await expect(pluginService({ params: { action: 'delete', id: 'p1' } })).rejects.toThrow('只能删除自己的组件')
})

it('取消审核走独立接口并同步本机草稿状态，网络失败不改动原状态', async () => {
  state.set('session', { token: 'token', profile: {} })
  state.set('pluginDrafts', [{ ...row, id: 'p1', status: 2 }])
  vi.mocked(api).mockResolvedValue({ ...row, status: 0, reviewReason: '' })
  const result = (await pluginService({ params: { action: 'cancelAudit', id: 'p1' } })) as any
  expect(vi.mocked(api).mock.calls[0]?.[0]).toBe('/xtab/plugin/cancel-audit')
  expect(vi.mocked(api).mock.calls[0]?.[2]).toEqual({ id: 'p1' })
  expect(result.plugin).toMatchObject({ status: 0 })
  expect(state.get('pluginDrafts')).toEqual([expect.objectContaining({ id: 'p1', status: 0, published: false, reviewReason: '' })])

  state.set('pluginDrafts', [{ ...row, id: 'p1', status: 2 }])
  vi.mocked(api).mockRejectedValueOnce(Error('offline'))
  await expect(pluginService({ params: { action: 'cancelAudit', id: 'p1' } })).rejects.toThrow('取消审核失败，请检查网络后重试')
  expect((state.get('pluginDrafts') as any[])[0].status).toBe(2)
})

it('云端官方插件按固定标识展示官方标记，作者名相同也不算', async () => {
  state.set('session', { token: 'token', profile: {} })
  vi.mocked(api).mockResolvedValue({
    list: [
      { ...row, id: OFFICIAL_CLOUD_PLUGIN_IDS.weather, author: 'xTab 官方', openSource: true },
      { ...row, id: 'p-fake-official', author: 'xTab 官方', openSource: true },
    ],
  })
  const result = (await pluginService({ params: { action: 'list' } })) as any
  expect(result.list[0]).toMatchObject({ id: OFFICIAL_CLOUD_PLUGIN_IDS.weather, official: OFFICIAL_CLOUD_PLUGIN_IDS.weather })
  expect(result.list[1]).toMatchObject({ id: 'p-fake-official', official: '' })
})

// 发布包与元信息共用一次请求，失败时草稿保留且不能落入独立上传接口。
it('ZIP 与元信息一次提交审核，成功仍保留本机工作副本', async () => {
  state.set('session', { token: 'token', profile: {} })
  state.set('pluginDrafts', [{ ...row, id: 'local-zip', local: true }])
  const packageFile = new Blob(['zip'], { type: 'application/zip' })
  vi.mocked(apiForm).mockResolvedValue({ ...row, status: 2, hasPackage: true })
  const result = await pluginService({ params: { action: 'publish', ...draft, id: 'local-zip', packageFile } })
  expect(result).toMatchObject({ plugin: { id: 'p1', status: 2, hasPackage: true } })
  expect(api).not.toHaveBeenCalled()
  const [path, , form] = vi.mocked(apiForm).mock.calls[0]!
  expect(path).toBe('/xtab/plugin/publish')
  expect(JSON.parse(await (form.get('params') as Blob).text())).toMatchObject({ source: draft.source })
  expect(await (form.get('file') as Blob).text()).toBe('zip')
  expect(state.get('pluginDrafts')).toEqual([expect.objectContaining({ id: 'local-zip', pluginId: 'p1' })])
})

it('首次提交撤回返回已删除标识，不尝试解析成云端草稿', async () => {
  state.set('session', { token: 'token', profile: {} })
  vi.mocked(api).mockResolvedValue({ id: 'p1', removed: true })
  await expect(pluginService({ params: { action: 'cancelAudit', id: 'p1' } })).resolves.toEqual({ id: 'p1', removed: true })
})

// 远端作品的草稿换成本机身份后仍保留目标，重复保存不增殖，提交更新原作品。
it('同一公开组件重复保存复用本机副本，送审才使用原云端标识', async () => {
  state.set('session', { token: 'token', profile: {} })
  const first = (await pluginService({ params: { action: 'save', ...draft, id: 'p1' } })) as any
  const second = (await pluginService({ params: { action: 'save', ...draft, id: 'p1', name: '更新' } })) as any
  expect(first.plugin.id).toBe(second.plugin.id)
  expect(second.plugin).toMatchObject({ local: true, pluginId: 'p1', name: '更新' })
  expect(api).not.toHaveBeenCalled()
  vi.mocked(api).mockResolvedValue({ ...row, status: 2 })
  await pluginService({ params: { action: 'publish', ...draft, id: second.plugin.id } })
  expect(vi.mocked(api).mock.calls[0]?.[2]).toMatchObject({ id: 'p1' })
})

// 版本记录里未发布/未审核的时间字段为 null，不能让一条记录导致整份「我的组件」被静默吞掉。
it('版本记录含 null 时间与非法版本号时仍返回全部作者组件', async () => {
  state.set('session', { token: 'token', profile: {} })
  vi.mocked(api).mockResolvedValue({
    list: [
      {
        ...row,
        versions: [
          {
            version: '1.0.1',
            modifiedAt: '2026-12-24T08:37:33.655Z',
            published: true,
            publishedAt: '2026-12-24T08:37:41.550Z',
            reviewStatus: 1,
            reviewTime: '2026-12-24T08:37:41.550Z',
            reviewReason: '',
          },
          {
            version: '1.0.0',
            modifiedAt: '2026-12-24T08:37:17.662Z',
            published: false,
            publishedAt: null,
            reviewStatus: 0,
            reviewTime: null,
            reviewReason: '',
          },
          { version: 123, modifiedAt: null, published: false, publishedAt: null, reviewStatus: 0, reviewTime: null, reviewReason: null },
        ],
      },
      { ...row, id: 'p2' },
    ],
  })
  const result = (await pluginService({ params: { action: 'mine' } })) as any
  expect(result.list.map((item: any) => item.id)).toEqual(['p1', 'p2'])
  expect(result.list[0].versions).toEqual([
    expect.objectContaining({ version: '1.0.1', publishedAt: '2026-12-24T08:37:41.550Z' }),
    expect.objectContaining({ version: '1.0.0', publishedAt: '', reviewTime: '' }),
  ])
})

it('组件源码不再按 200,000 字符限制，超过旧字符上限但组件包未超 20 MB 仍可保存', async () => {
  const source = draft.source + '\n// ' + 'a'.repeat(210_000)
  const saved = (await pluginService({ params: { action: 'save', ...draft, source } })) as any
  expect(saved.plugin.source.length).toBeGreaterThan(200_000)
  expect(saved.plugin.local).toBe(true)
})

it('待上架组件可按分享链接读取，作者点击上架调用 apply-publish 后进入商城', async () => {
  state.set('session', { token: 'token', profile: {} })
  vi.mocked(api).mockImplementation(async (url) => {
    if (url === '/xtab/plugin/mine') return { list: [] }
    if (url === '/xtab/plugin/apply-publish') return { ...row, status: 1, published: true, shareable: true, listed: true }
    return { ...row, status: 5, published: false, shareable: true, listed: false }
  })
  const shared = (await pluginService({ params: { action: 'detail', id: 'p1' } })) as any
  expect(shared.plugin.status).toBe(5)
  expect(shared.plugin.published).toBe(false)
  expect(shared.plugin.shareable).toBe(true)
  const listed = (await pluginService({ params: { action: 'applyPublish', id: 'p1' } })) as any
  expect(vi.mocked(api).mock.calls.at(-1)?.[0]).toBe('/xtab/plugin/apply-publish')
  expect(listed.plugin.published).toBe(true)
  expect(listed.plugin.listed).toBe(true)
})

it('工作稿送审后标记已提交，再修改沿用 ID 并恢复未提交状态', async () => {
  const local = (await pluginService({ params: { action: 'save', ...draft } })) as any
  state.set('session', { token: 'token', profile: {} })
  vi.mocked(api).mockResolvedValue({ ...row, status: 2 })
  await pluginService({ params: { action: 'publish', ...draft, id: local.plugin.id } })
  const mine = (await pluginService({ params: { action: 'mine' } })) as any
  expect(mine.list.find((p: any) => p.id === local.plugin.id)).toMatchObject({ pluginId: row.id, submitted: true })
  const updated = (await pluginService({ params: { action: 'save', ...draft, id: row.id, source: draft.source + '\n// new' } })) as any
  expect(updated.plugin).toMatchObject({ id: local.plugin.id, pluginId: row.id, submitted: false })
  expect(state.get('pluginDrafts')).toHaveLength(1)
})

it('送审成功回执不能把期间保存的新编辑标成已提交', async () => {
  const local = (await pluginService({ params: { action: 'save', ...draft } })) as any
  state.set('session', { token: 'token', profile: {} })
  const newer = draft.source + '\n// saved while submitting'
  vi.mocked(api).mockImplementation(async () => {
    await pluginService({ params: { action: 'save', ...draft, id: local.plugin.id, source: newer } })
    return { ...row, status: 2 }
  })
  await pluginService({ params: { action: 'publish', ...draft, id: local.plugin.id } })
  expect((state.get('pluginDrafts') as any[])[0]).toMatchObject({ id: local.plugin.id, pluginId: row.id, source: newer, submitted: false })
})
