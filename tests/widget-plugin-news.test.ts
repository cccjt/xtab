import fs from 'node:fs'
import vm from 'node:vm'
// @ts-expect-error 原生调度模块为 JS，测试直接执行真实宿主缓存。
import { createScriptScheduler } from '../native/script-scheduler.js'
import { afterEach, expect, it, vi } from 'vitest'
import { computed, reactive, ref, watch } from 'vue'
import { inlinePluginAssets } from '../native/plugin-package.js'

const source = fs.readFileSync('plugins/news/main.js', 'utf8')
const cleanups: (() => void)[] = []

type Preferences = { subscriptions: string[]; active?: string; layout?: string }
type Result = { status: string; data: { title: string; link?: string }[]; updatedAt?: number; message?: string }
type PollOptions = {
  key: string
  interval: number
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
  retryAction: string
  error: string
  serviceMessage: string
  toast: { type: string; message: string } | null
  lists: Record<string, Result['data']>
  messages: Record<string, string>
}
type Exposed = {
  state: State
  select: (id: string) => void
  subscribe: (id: string, action?: 'add' | 'del') => void
  save: () => Promise<void>
  initialize: () => Promise<void>
  refresh: (id?: string) => Promise<void>
  open: (item: { link: string }) => void
  [key: string]: unknown
}

/** 执行真实插件入口，仅替换宿主 SDK 与挂载，保留 Vue 的真实响应式与 watcher。 */
async function newsPlugin(
  preferences: Preferences | null = null,
  readError = false,
  fetchOverride?: (...args: unknown[]) => Promise<unknown>,
  sourceOverride = source,
  userAgent = '',
  cache = new Map<string, unknown>(),
) {
  let exposed!: Exposed
  let template = ''
  let dispose = () => {}
  let viewChange = (_view: string) => {}
  let layoutChange = (_layout: { size: string; theme: string }) => {}
  let keydown = (_event: { key: string; preventDefault: () => void; stopImmediatePropagation: () => void }) => {}
  let stored = structuredClone(preferences)
  let changed = (_event: { key: string }) => {}
  const polls = new Map<string, { options: PollOptions; stop: ReturnType<typeof vi.fn>; refresh: ReturnType<typeof vi.fn> }>()
  const getItem = vi.fn(async (key: string) => {
    if (key !== 'preferences') return structuredClone(cache.get(key) ?? null)
    if (readError) throw Error('read unavailable')
    return structuredClone(stored)
  })
  const setItem = vi.fn(async (_key: string, value: Preferences) => {
    if (_key !== 'preferences') {
      cache.set(_key, structuredClone(value))
      return
    }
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
  const scheduler = createScriptScheduler({
    read: async (key: string) => cache.get(key),
    write: async (key: string, value: unknown) => {
      cache.set(key, structuredClone(value))
    },
    setTimer: () => 1,
    clearTimer: () => {},
    onError: () => {},
  })
  const context = vm.createContext({
    URL,
    AbortController,
    ...(userAgent ? { navigator: { userAgent } } : {}),
    document: {
      addEventListener: (_type: string, callback: typeof keydown) => {
        keydown = callback
      },
      removeEventListener: vi.fn(),
    },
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
    GM_info: { view: 'card', size: '2x4', theme: 'light' },
    GM_onLayoutChange: (callback: typeof layoutChange) => {
      layoutChange = callback
      return vi.fn()
    },
    GM_readFile: vi.fn(async (path: string) => {
      if (path.startsWith('data:')) throw Error('资源路径无效')
      return 'data:image/png;base64,AA=='
    }),
    GM_addStyle: vi.fn(),
    GM_fetch: fetchOverride || fetch,
    GM_cloudStorage: {
      getItem,
      setItem,
      onChange: (callback: typeof changed) => {
        changed = callback
        return () => {}
      },
    },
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
      if (options.key === 'news:categories:v1') return scheduler.register(options.key, options)
      const handle = { options, stop: vi.fn(), refresh: vi.fn(async () => {}) }
      polls.set(options.key, handle)
      return handle
    },
  })
  await vm.runInContext(sourceOverride, context)
  setItem.mockClear()
  cleanups.push(() => dispose())
  return {
    exposed,
    template,
    layoutChange: (layout: { size: string; theme: string }) => layoutChange(layout),
    keydown: (event: { key: string; preventDefault: () => void; stopImmediatePropagation: () => void }) => keydown(event),
    polls,
    getItem,
    setItem,
    fetch,
    openURL,
    dispose: () => dispose(),
    disconnect,
    unmount,
    stored: () => stored,
    change: (value: Preferences) => {
      stored = structuredClone(value)
      changed({ key: 'preferences' })
    },
  }
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

it('配置变化更新订阅与布局，空订阅不恢复默认榜单且不写入数据缓存', async () => {
  const plugin = await newsPlugin()
  plugin.change({ subscriptions: ['zhihu'], active: 'zhihu', layout: 'grid' })
  await new Promise((resolve) => setImmediate(resolve))
  expect(plugin.exposed.state.active).toBe('zhihu')
  expect(plugin.exposed.state.layout).toBe('grid')
  plugin.change({ subscriptions: [], layout: 'list' })
  await new Promise((resolve) => setImmediate(resolve))
  expect(plugin.exposed.state.subscriptions).toEqual([])
  expect(plugin.setItem).not.toHaveBeenCalled()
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
  expect(plugin.setItem.mock.calls.filter(([key]) => key === 'preferences')).toHaveLength(0)
  expect(plugin.stored()?.subscriptions).toEqual(['zhihu'])
})

it('迟到的配置通知读取不会覆盖用户正在保存的新选择', async () => {
  const plugin = await newsPlugin({ subscriptions: ['Jb0vmloB1G', 'zhihu'], active: 'Jb0vmloB1G', layout: 'list' })
  let finishRead!: (value: Preferences) => void
  plugin.getItem.mockImplementationOnce(
    () =>
      new Promise<Preferences>((resolve) => {
        finishRead = resolve
      }),
  )
  plugin.change({ subscriptions: ['Jb0vmloB1G'], active: 'Jb0vmloB1G', layout: 'list' })
  plugin.exposed.state.layout = 'grid'
  plugin.exposed.select('zhihu')
  finishRead({ subscriptions: ['Jb0vmloB1G'], active: 'Jb0vmloB1G', layout: 'list' })
  await new Promise((resolve) => setImmediate(resolve))
  expect(plugin.exposed.state.active).toBe('zhihu')
  expect(plugin.exposed.state.layout).toBe('grid')
  expect(plugin.exposed.state.ready).toBe(true)
  expect(plugin.stored()).toMatchObject({ active: 'zhihu', layout: 'grid' })
})

it('保存失败提示的重试重新保存当前修改而不是加载旧配置', async () => {
  const plugin = await newsPlugin({ subscriptions: ['Jb0vmloB1G'], active: 'Jb0vmloB1G', layout: 'list' })
  plugin.exposed.state.layout = 'grid'
  plugin.setItem.mockRejectedValueOnce(Error('offline'))
  await plugin.exposed.save()
  expect(plugin.exposed.state.error).toContain('保存失败')
  expect(plugin.exposed.state.retryAction).toBe('save')
  await (plugin.exposed.retry as () => Promise<void>)()
  expect(plugin.exposed.state.layout).toBe('grid')
  expect(plugin.stored()?.layout).toBe('grid')
})

it('榜单响应按键隔离，刷新失败保留旧数据并展示错误', async () => {
  const plugin = await newsPlugin()
  const baidu = plugin.polls.get('news:Jb0vmloB1G:v1')!
  plugin.exposed.select('zhihu')
  const zhihu = plugin.polls.get('news:zhihu:v1')!
  zhihu.options.onData({ status: 'ok', data: [{ title: '知乎新闻' }] }, { updatedAt: 10, stale: false })
  baidu.options.onData({ status: 'ok', data: [{ title: '迟到百度新闻' }] }, { updatedAt: 20, stale: false })
  expect(plugin.exposed.state.active).toBe('zhihu')
  expect(plugin.exposed.state.lists.zhihu[0].title).toBe('知乎新闻')
  zhihu.options.onError(Error('offline'))
  expect(plugin.exposed.state.lists.zhihu).toEqual([{ title: '知乎新闻' }])
  expect(plugin.exposed.state.messages.zhihu).toBe('热搜请求失败，请稍后重试')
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

it('根据真实网格尺寸切换小图标和宽卡热度', async () => {
  const plugin = await newsPlugin()
  const sizeMode = plugin.exposed.sizeMode as (size: string) => string
  expect(sizeMode('1x1')).toBe('logo')
  expect(sizeMode('1x2')).toBe('logo')
  expect(sizeMode('2x1')).toBe('logo')
  expect(sizeMode('2x2')).toBe('board')
  expect(sizeMode('2x4')).toBe('wide')
})

it('热度数值统一显示为一位小数的万', async () => {
  const plugin = await newsPlugin()
  const heat = plugin.exposed.heat as (value: unknown) => string
  const cardHot = plugin.exposed.cardHot as (item: { hotValue?: unknown }) => string
  expect(heat(7809264)).toBe('780.9万')
  expect(heat('5200000')).toBe('520.0万')
  expect(heat(9999)).toBe('9999')
  expect(heat('780.9万')).toBe('780.9万')
  expect(heat('')).toBe('')
  expect(cardHot({ hotValue: 7809264 })).toBe('780.9万')
})

it('手机端百度链接改用手机页，桌面端保留原始链接', async () => {
  const link = 'https://www.baidu.com/s?wd=test'
  const desktop = await newsPlugin()
  const desktopHref = desktop.exposed.itemHref as (item: { link?: string }) => string
  const desktopCard = desktop.exposed.cardHref as (item: { link?: string }) => string
  expect(desktopHref({ link })).toBe(link)
  expect(desktopCard({ link })).toBe(link)
  expect(desktopHref({})).toBe('')
  const mobile = await newsPlugin(
    null,
    false,
    undefined,
    undefined,
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148',
  )
  const mobileHref = mobile.exposed.itemHref as (item: { link?: string }) => string
  const mobileCard = mobile.exposed.cardHref as (item: { link?: string }) => string
  expect(mobileHref({ link })).toBe('https://m.baidu.com/s?wd=test')
  expect(mobileCard({ link })).toBe('https://m.baidu.com/s?wd=test')
})

it('订阅拖拽排序持久保存且拒绝越界', async () => {
  const plugin = await newsPlugin({ subscriptions: ['Jb0vmloB1G', 'zhihu'] })
  const reorder = plugin.exposed.reorder as (from: number, to: number) => void
  reorder(0, 1)
  expect(plugin.exposed.state.subscriptions).toEqual(['zhihu', 'Jb0vmloB1G'])
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(plugin.stored()?.subscriptions).toEqual(['zhihu', 'Jb0vmloB1G'])
  reorder(-1, 0)
  expect(plugin.exposed.state.subscriptions).toEqual(['zhihu', 'Jb0vmloB1G'])
})

it('搜索切换到全部分类，网格和列表均过滤结果', async () => {
  const plugin = await newsPlugin()
  plugin.exposed.state.category = '我的订阅'
  ;(plugin.exposed.state as State & { search: string }).search = '知乎'
  ;(plugin.exposed.searchChanged as () => void)()
  expect(plugin.exposed.state.category).toBe('全部')
  expect((plugin.exposed.filteredVisible as { value: { name: string }[] }).value.map((b) => b.name)).toEqual(['知乎'])
})

it('网格刷新所有可见榜单，列表刷新当前榜单', async () => {
  const plugin = await newsPlugin()
  plugin.exposed.state.view = 'detail'
  plugin.exposed.state.category = '全部'
  plugin.exposed.state.layout = 'grid'
  await new Promise<void>((resolve) => setImmediate(resolve))
  ;(plugin.exposed.refreshView as () => void)()
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(plugin.polls.get('news:Jb0vmloB1G:v1')!.refresh).toHaveBeenCalled()
  expect(plugin.polls.get('news:zhihu:v1')!.refresh).toHaveBeenCalled()
})

it('订阅始终保留一条且最多五条', async () => {
  const plugin = await newsPlugin({ subscriptions: ['Jb0vmloB1G'] })
  plugin.exposed.subscribe('Jb0vmloB1G', 'del')
  expect(plugin.exposed.state.subscriptions).toEqual(['Jb0vmloB1G'])
  expect((plugin.exposed.state as State & { toast: { message: string } }).toast.message).toContain('至少')
  for (const id of ['a', 'b', 'c', 'd']) plugin.exposed.subscribe(id, 'add')
  expect(plugin.exposed.state.subscriptions).toHaveLength(5)
  plugin.exposed.subscribe('e', 'add')
  expect(plugin.exposed.state.subscriptions).toHaveLength(5)
  expect((plugin.exposed.state as State & { toast: { message: string } }).toast.message).toContain('最多')
})

it('网格榜单请求并发不超过六个', async () => {
  let active = 0,
    maxActive = 0
  const releases: (() => void)[] = []
  const response = { ok: true, json: async () => ({ code: 200, data: { status: 'ok', data: [] } }) }
  const plugin = await newsPlugin(null, false, async (...args) => {
    if (String(args[0]).endsWith('/categories')) return response
    active++
    maxActive = Math.max(active, maxActive)
    await new Promise<void>((resolve) => releases.push(resolve))
    active--
    return response
  })
  for (let i = 0; i < 8; i++) plugin.exposed.select('board' + i)
  const jobs = [...plugin.polls.values()].map((entry) => entry.options.load({ signal: new AbortController().signal }))
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(maxActive).toBeLessThanOrEqual(6)
  while (releases.length || active) {
    releases.splice(0).forEach((release) => release())
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
  await Promise.all(jobs)
})

it('组件模板可由 Vue 编译', async () => {
  const plugin = await newsPlugin()
  const { compile } = await import('vue')
  expect(() => compile(plugin.template)).not.toThrow()
})

it('排队中的请求取消后不会继续发送', async () => {
  let active = 0
  const releases: (() => void)[] = []
  const response = { ok: true, json: async () => ({ code: 200, data: { status: 'ok', data: [] } }) }
  const plugin = await newsPlugin(null, false, async (...args) => {
    if (String(args[0]).endsWith('/categories')) return response
    active++
    await new Promise<void>((resolve) => releases.push(resolve))
    return response
  })
  for (let i = 0; i < 6; i++) plugin.exposed.select('board' + i)
  const controllers = [...plugin.polls.values()].map(() => new AbortController())
  const jobs = [...plugin.polls.values()].map((entry, i) => entry.options.load({ signal: controllers[i].signal }))
  await new Promise<void>((resolve) => setImmediate(resolve))
  const cancelled = jobs[6].then(
    () => false,
    () => true,
  )
  controllers[6].abort()
  expect(await Promise.race([cancelled, new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 20))])).toBe(true)
  releases.splice(0).forEach((release) => release())
  await Promise.allSettled(jobs)
  expect(active).toBe(6)
})

it('宿主调整尺寸与主题时无重启更新组件', async () => {
  const plugin = await newsPlugin()
  plugin.layoutChange({ size: '1x1', theme: 'dark' })
  expect(plugin.exposed.state).toMatchObject({ size: '1x1', theme: 'dark' })
  expect(plugin.unmount).not.toHaveBeenCalled()
})

it('搜索无结果时列表侧栏和过滤结果为空', async () => {
  const plugin = await newsPlugin()
  ;(plugin.exposed.state as State & { search: string }).search = '不存在的榜单'
  ;(plugin.exposed.searchChanged as () => void)()
  expect((plugin.exposed.filteredVisible as { value: unknown[] }).value).toEqual([])
  expect((plugin.exposed.sideBoards as { value: unknown[] }).value).toEqual([])
})

it('全部分类中订阅其他榜单不会切走当前未订阅榜单', async () => {
  const plugin = await newsPlugin({ subscriptions: ['Jb0vmloB1G', 'extra'] })
  plugin.exposed.state.category = '全部'
  plugin.exposed.select('zhihu')
  plugin.exposed.subscribe('extra')
  expect(plugin.exposed.state.active).toBe('zhihu')
})

it('连续排序的存储写入按顺序完成，不被迟到的旧顺序覆盖', async () => {
  const plugin = await newsPlugin({ subscriptions: ['Jb0vmloB1G', 'zhihu'] })
  let release!: () => void
  plugin.setItem.mockImplementationOnce(
    async () =>
      await new Promise<void>((resolve) => {
        release = resolve
      }),
  )
  const reorder = plugin.exposed.reorder as (from: number, to: number) => void
  reorder(0, 1)
  reorder(1, 0)
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(plugin.setItem).toHaveBeenCalledTimes(1)
  release()
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(plugin.setItem).toHaveBeenCalledTimes(2)
  expect(plugin.stored()?.subscriptions).toEqual(['Jb0vmloB1G', 'zhihu'])
})

it('拖拽取消后不会沿用旧的拖动来源排序', async () => {
  const plugin = await newsPlugin({ subscriptions: ['Jb0vmloB1G', 'zhihu'] })
  const start = plugin.exposed.dragStart as (id: string, event: object) => void
  const end = plugin.exposed.dragEnd as () => void
  const drop = plugin.exposed.dragDrop as (id: string, event: { preventDefault: () => void }) => void
  start('Jb0vmloB1G', {})
  end()
  drop('zhihu', { preventDefault() {} })
  expect(plugin.exposed.state.subscriptions).toEqual(['Jb0vmloB1G', 'zhihu'])
})

it('资源内联后仍通过包内路径读取 logo', async () => {
  const files = new Map([['assets/logo.svg', new TextEncoder().encode('<svg></svg>')]])
  const resolved = inlinePluginAssets(files, source).code
  const plugin = await newsPlugin(null, false, undefined, resolved)
  expect(plugin.exposed).toBeDefined()
})

it('已取消的请求进入满并发队列时立即拒绝', async () => {
  const releases: (() => void)[] = []
  const response = { ok: true, json: async () => ({ code: 200, data: { status: 'ok', data: [] } }) }
  const plugin = await newsPlugin(null, false, async (...args) => {
    if (String(args[0]).endsWith('/categories')) return response
    await new Promise<void>((resolve) => releases.push(resolve))
    return response
  })
  for (let i = 0; i < 6; i++) plugin.exposed.select('board' + i)
  const handles = [...plugin.polls.values()]
  const jobs = handles.slice(0, 6).map((entry) => entry.options.load({ signal: new AbortController().signal }))
  const controller = new AbortController()
  controller.abort()
  const cancelled = handles[6].options.load({ signal: controller.signal }).then(
    () => false,
    () => true,
  )
  expect(await Promise.race([cancelled, new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 20))])).toBe(true)
  releases.splice(0).forEach((release) => release())
  await Promise.all(jobs)
})

it('搜索框可展开、清空与失焦收起', async () => {
  const plugin = await newsPlugin()
  const state = plugin.exposed.state as State & { search: string; searchOpen: boolean }
  ;(plugin.exposed.openSearch as () => void)()
  expect(state.searchOpen).toBe(true)
  state.search = '知乎'
  ;(plugin.exposed.closeSearch as () => void)()
  expect(state.searchOpen).toBe(true)
  ;(plugin.exposed.clearSearch as () => void)()
  ;(plugin.exposed.closeSearch as () => void)()
  expect(state.search).toBe('')
  expect(state.searchOpen).toBe(false)
})

it('Escape 先关闭订阅面板及搜索，再交由宿主关闭详情', async () => {
  const plugin = await newsPlugin()
  const state = plugin.exposed.state as State & { manage: boolean; searchOpen: boolean; search: string }
  state.view = 'detail'
  state.manage = true
  state.searchOpen = true
  state.search = '知乎'
  const event = { key: 'Escape', preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() }
  plugin.keydown(event)
  expect(state.manage).toBe(false)
  expect(state.searchOpen).toBe(true)
  expect(event.preventDefault).toHaveBeenCalledTimes(1)
  plugin.keydown(event)
  expect(state.searchOpen).toBe(false)
  expect(state.search).toBe('')
  expect(event.preventDefault).toHaveBeenCalledTimes(2)
  plugin.keydown(event)
  expect(event.preventDefault).toHaveBeenCalledTimes(2)
})

// 跨实例复用成功时间，重新打开不能延长缓存或重复请求分类。
it('新闻榜单默认四小时，分类在有效期内重开不联网', async () => {
  const cache = new Map<string, unknown>()
  const first = await newsPlugin(null, false, undefined, source, '', cache)
  expect(first.polls.get('news:Jb0vmloB1G:v1')!.options.interval).toBe(14400000)
  expect(first.fetch).toHaveBeenCalledTimes(1)
  const second = await newsPlugin(null, false, undefined, source, '', cache)
  expect(second.fetch).not.toHaveBeenCalled()
  expect(second.exposed.state.serviceMessage).toContain('4 小时')
  cache.set('news:categories:v1', {
    data: { status: 'ok', data: [] },
    updatedAt: Date.now() - 14400001,
    nextRunAt: Date.now() - 1,
    interval: 14400000,
    retryInterval: 600000,
  })
  const expired = await newsPlugin(null, false, undefined, source, '', cache)
  expect(expired.fetch).toHaveBeenCalledTimes(1)
})
