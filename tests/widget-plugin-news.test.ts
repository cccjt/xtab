import fs from 'node:fs'
import vm from 'node:vm'
import { afterEach, expect, it, vi } from 'vitest'
import { computed, reactive, ref, watch } from 'vue'

const source = fs.readFileSync('plugins/news/main.js', 'utf8')
const cleanups: (() => void)[] = []

type Preferences = { subscriptions: string[]; active?: string; layout?: string }
type Result = { status: string; data: { title: string; link?: string }[]; updatedAt?: number; message?: string }
type PollOptions = {
  key: string
  load: (input: { signal: AbortSignal }) => Promise<Result>
  onData: (result: Result, info: { updatedAt: number; stale: boolean }) => void
  onError: (error: Error) => void
}
type State = {
  view: string
  category: string
  active: string
  subscriptions: string[]
  layout: string
  ready: boolean
  error: string
  lists: Record<string, Result['data']>
  messages: Record<string, string>
}
type Exposed = {
  state: State
  select: (id: string) => void
  subscribe: (id: string) => void
  save: () => Promise<void>
  initialize: () => Promise<void>
  refresh: (id?: string) => Promise<void>
  open: (item: { link: string }) => void
  [key: string]: unknown
}

/** 执行真实插件入口，仅替换宿主 SDK 与挂载，保留 Vue 的真实响应式与 watcher。 */
async function newsPlugin(preferences: Preferences | null = null, readError = false) {
  let exposed!: Exposed
  let template = ''
  let dispose = () => {}
  let viewChange = (_view: string) => {}
  let stored = structuredClone(preferences)
  const polls = new Map<string, { options: PollOptions; stop: ReturnType<typeof vi.fn>; refresh: ReturnType<typeof vi.fn> }>()
  const getItem = vi.fn(async () => {
    if (readError) throw Error('read unavailable')
    return structuredClone(stored)
  })
  const setItem = vi.fn(async (_key: string, value: Preferences) => {
    stored = structuredClone(value)
  })
  const fetch = vi.fn(async () => ({
    ok: true,
    json: async () => ({
      code: 200,
      data: {
        data: [
          { id: 'Jb0vmloB1G', name: '百度' },
          { id: 'zhihu', name: '知乎' },
        ],
        status: 'ok',
      },
    }),
  }))
  const openURL = vi.fn()
  const disconnect = vi.fn()
  const unmount = vi.fn()
  const context = vm.createContext({
    URL,
    AbortController,
    root: { style: { setProperty: vi.fn() }, clientHeight: 200, textContent: '' },
    Vue: {
      reactive,
      computed,
      ref,
      watch,
      createApp: (options: { setup: () => Exposed; template: string }) => {
        exposed = options.setup()
        template = options.template
        return { mount: vi.fn(), unmount }
      },
    },
    ResizeObserver: class {
      observe() {}
      disconnect = disconnect
    },
    GM_info: { view: 'card' },
    GM_readFile: vi.fn(async () => 'data:image/png;base64,AA=='),
    GM_addStyle: vi.fn(),
    GM_fetch: fetch,
    GM_storage: { getItem, setItem },
    GM_openURL: openURL,
    GM_openDetail: vi.fn(async () => {
      viewChange('detail')
    }),
    GM_onViewChange: (callback: (view: string) => void) => {
      viewChange = callback
      return vi.fn()
    },
    GM_onDispose: (callback: () => void) => {
      dispose = callback
    },
    GM_poll: (options: PollOptions) => {
      const handle = { options, stop: vi.fn(), refresh: vi.fn(async () => {}) }
      polls.set(options.key, handle)
      return handle
    },
  })
  await vm.runInContext(source, context)
  cleanups.push(() => dispose())
  return { exposed, template, polls, getItem, setItem, fetch, openURL, dispose: () => dispose(), disconnect, unmount, stored: () => stored }
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

it('没有有效 active 时从已保存订阅中选择首项', async () => {
  const plugin = await newsPlugin({ subscriptions: ['zhihu'], layout: 'grid' })
  expect(plugin.exposed.state.active).toBe('zhihu')
  expect(plugin.exposed.state.subscriptions).toEqual(['zhihu'])
})

it('读取失败不会用默认订阅覆盖已有配置', async () => {
  const plugin = await newsPlugin({ subscriptions: ['zhihu'] }, true)
  plugin.exposed.subscribe('zhihu')
  await plugin.exposed.save()
  expect(plugin.exposed.state.ready).toBe(false)
  expect(plugin.setItem).not.toHaveBeenCalled()
  expect(plugin.stored()?.subscriptions).toEqual(['zhihu'])
})

it('保存失败提示的重试重新保存当前修改而不是加载旧配置', async () => {
  const plugin = await newsPlugin({ subscriptions: ['Jb0vmloB1G'], active: 'Jb0vmloB1G', layout: 'list' })
  plugin.exposed.state.layout = 'grid'
  plugin.setItem.mockRejectedValueOnce(Error('offline'))
  await plugin.exposed.save()
  expect(plugin.exposed.state.error).toContain('保存失败')
  const action = plugin.template.match(/<p v-if="state\.error"[^>]*>[\s\S]*?<button @click="([\w]+)"/u)?.[1]
  expect(action).toBeTruthy()
  await (plugin.exposed[action!] as () => Promise<void>)()
  expect(plugin.exposed.state.layout).toBe('grid')
  expect(plugin.stored()?.layout).toBe('grid')
})

it('榜单响应按键隔离，刷新失败保留已展示新闻', async () => {
  const plugin = await newsPlugin()
  const baidu = plugin.polls.get('news:Jb0vmloB1G:v1')!
  plugin.exposed.select('zhihu')
  const zhihu = plugin.polls.get('news:zhihu:v1')!
  zhihu.options.onData({ status: 'ok', data: [{ title: '知乎新闻' }] }, { updatedAt: 10, stale: false })
  baidu.options.onData({ status: 'ok', data: [{ title: '迟到百度新闻' }] }, { updatedAt: 20, stale: false })
  expect(plugin.exposed.state.active).toBe('zhihu')
  expect(plugin.exposed.state.lists.zhihu[0].title).toBe('知乎新闻')
  zhihu.options.onError(Error('offline'))
  expect(plugin.exposed.state.lists.zhihu[0].title).toBe('知乎新闻')
  expect(plugin.exposed.state.messages.zhihu).toContain('显示上次数据')
})

it('手动刷新复用现有任务并请求强制更新', async () => {
  const plugin = await newsPlugin()
  const handle = plugin.polls.get('news:Jb0vmloB1G:v1')!
  await plugin.exposed.refresh()
  expect(handle.refresh).toHaveBeenCalledWith({ force: true })
  expect(plugin.polls.size).toBe(1)
})

it('离开全部榜单网格时停止非订阅榜单的轮询', async () => {
  const plugin = await newsPlugin()
  plugin.exposed.state.view = 'detail'
  plugin.exposed.state.category = '全部'
  plugin.exposed.state.layout = 'grid'
  await new Promise<void>((resolve) => setImmediate(resolve))
  const zhihu = plugin.polls.get('news:zhihu:v1')!
  expect(zhihu).toBeDefined()
  plugin.exposed.state.view = 'card'
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(zhihu.stop).toHaveBeenCalled()
  expect(plugin.polls.get('news:Jb0vmloB1G:v1')!.stop).not.toHaveBeenCalled()
})

it('仅真实用户事件传入的 HTTP 链接可以交给宿主，拒绝脚本协议', async () => {
  const plugin = await newsPlugin()
  plugin.exposed.open({ link: 'javascript:alert(1)' })
  expect(plugin.openURL).not.toHaveBeenCalled()
  plugin.exposed.open({ link: 'https://example.com/news?a=1' })
  expect(plugin.openURL).toHaveBeenCalledWith('https://example.com/news?a=1')
  expect(plugin.template).not.toMatch(/v-html|innerHTML/u)
})

it('榜单请求使用公开接口和宿主取消信号，异常响应不能进入缓存', async () => {
  const plugin = await newsPlugin()
  const handle = plugin.polls.get('news:Jb0vmloB1G:v1')!
  const signal = new AbortController().signal
  await handle.options.load({ signal })
  expect(plugin.fetch).toHaveBeenLastCalledWith(
    'https://api.ycwlsoft.com/xtab/widgets/hot/list?id=Jb0vmloB1G&size=50',
    expect.objectContaining({ signal, timeout: 15000 }),
  )
  plugin.fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ code: 500, data: { data: [], status: 'ok' } }) })
  await expect(handle.options.load({ signal })).rejects.toThrow()
})

it('销毁后停止轮询、观察器和应用，丢弃迟到的榜单回调', async () => {
  const plugin = await newsPlugin()
  const handle = plugin.polls.get('news:Jb0vmloB1G:v1')!
  plugin.dispose()
  expect(handle.stop).toHaveBeenCalled()
  expect(plugin.disconnect).toHaveBeenCalled()
  expect(plugin.unmount).toHaveBeenCalled()
  handle.options.onData({ status: 'ok', data: [{ title: '销毁后的响应' }] }, { updatedAt: 1, stale: false })
  expect(plugin.exposed.state.lists.Jb0vmloB1G).toBeUndefined()
})
