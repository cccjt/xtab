import { beforeEach, describe, expect, it, vi } from 'vitest'

/** 本地存储替身：验证游客与登录账号分别去重。 */
const store = vi.hoisted(() => ({ data: new Map<string, unknown>() }))
vi.mock('../src/storage', () => ({
  readStore: async (key: string) => structuredClone(store.data.get(key)),
  writeStore: async (key: string, value: unknown) => {
    store.data.set(key, structuredClone(value))
  },
}))
const api = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('../src/auth', () => ({ api }))

import { claimMessages, normalizeMessageInbox } from '../src/message-center'

/** 构造一条合法消息，便于覆盖不同场景。 */
function message(id: number, type = 'activity') {
  return {
    id,
    type,
    title: '活动标题 ' + id,
    content: '活动正文 ' + id,
    link: 'https://xtab.ycwlsoft.com/site/',
    time: '2026-12-18T06:00:00Z',
  }
}

beforeEach(() => {
  store.data.clear()
  api.mockClear()
})

describe('xTab 消息中心', () => {
  it('校验配置消息字段，跳过损坏条目并保留有效链接', () => {
    const inbox = normalizeMessageInbox({
      count: 3,
      list: [message(1), { ...message(2), type: 'unknown' }, { id: 'bad', title: '', content: '' }],
    })
    expect(inbox?.count).toBe(3)
    expect(inbox?.list.map((item) => item.id)).toEqual([1])
    expect(inbox?.list[0].link).toBe('https://xtab.ycwlsoft.com/site/')
    expect(normalizeMessageInbox({ list: 'bad' })).toBeUndefined()
  })

  it('游客消息写入本地已读，重复配置不再弹出', async () => {
    const inbox = normalizeMessageInbox({ count: 2, list: [message(1), message(2)] })!
    expect((await claimMessages(inbox)).map((item) => item.id)).toEqual([1, 2])
    expect(await claimMessages(inbox)).toEqual([])
    expect(api).not.toHaveBeenCalled()
    expect(store.data.get('messageSeen:guest')).toEqual(['1|2026-12-18T06:00:00Z', '2|2026-12-18T06:00:00Z'])
  })

  it('登录用户按账号隔离去重，并回写服务端已读', async () => {
    store.data.set('session', { token: 'token-1', profile: { userId: 'user-1' } })
    const inbox = normalizeMessageInbox({ count: 1, list: [message(9)] })!
    expect((await claimMessages(inbox)).map((item) => item.id)).toEqual([9])
    expect(api).toHaveBeenCalledWith('/xtab/messages/read', 'token-1', { ids: [9] })
    expect(store.data.has('messageSeen:user:user-1')).toBe(true)
    // 换一个账号仍能看到同一条广播，本地已读按账号隔离。
    store.data.set('session', { token: 'token-2', profile: { userId: 'user-2' } })
    expect((await claimMessages(inbox)).map((item) => item.id)).toEqual([9])
  })
})
