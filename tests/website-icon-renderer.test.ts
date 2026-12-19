import { afterEach, expect, it, vi } from 'vitest'
import { createWebsiteIconRenderer } from '../src/website-icon-renderer'
import { collectRenderedWebsiteIcons } from '../src/website-icon-renderer'
import vm from 'node:vm'

/** 浏览器 API 是外部边界；标签页集合用于验证真实生命周期效果。 */
function browser() {
  const tabs = new Set<number>()
  const removed = new Set<(id: number) => void>()
  const updated = new Set<(...args: any[]) => void>()
  const api = {
    runtime: { id: 'extension', getURL: (path: string) => 'chrome-extension://extension/' + path },
    tabs: {
      create: vi.fn(async (_options: unknown) => {
        tabs.add(10)
        return { id: 10, active: true }
      }),
      update: vi.fn(async () => ({})),
      get: vi.fn(async () => ({ status: 'complete', url: 'https://example.com/', favIconUrl: 'https://example.com/favicon.ico' })),
      remove: vi.fn(async (id: number) => {
        tabs.delete(id)
      }),
      onRemoved: {
        addListener: (fn: (id: number) => void) => removed.add(fn),
        removeListener: (fn: (id: number) => void) => removed.delete(fn),
      },
      onUpdated: {
        addListener: (fn: (...args: any[]) => void) => updated.add(fn),
        removeListener: (fn: (...args: any[]) => void) => updated.delete(fn),
      },
    },
    scripting: {
      executeScript: vi.fn(async (_options: unknown) => [
        { result: { name: '动态网站', url: 'https://example.com/', icons: [{ href: 'https://example.com/logo.png' }], manifests: [] } },
      ]),
    },
  }
  const sender = {
    id: 'extension',
    url: 'chrome-extension://extension/newtab.html',
    frameId: 0,
    tab: { id: 1 },
    documentId: 'document-a',
  } as chrome.runtime.MessageSender
  const renderer = createWebsiteIconRenderer(api as unknown as typeof chrome)
  return { api, tabs, removed, updated, sender, renderer }
}
afterEach(() => vi.useRealTimers())

it('等待页面 JS 后读取图标，关闭非激活临时标签并移除监听', async () => {
  vi.useFakeTimers()
  const b = browser()
  const task = b.renderer({ requestKey: 'one', url: 'https://example.com/' }, b.sender)
  await vi.advanceTimersByTimeAsync(2500)
  expect(await task).toMatchObject({ name: '动态网站', icons: expect.arrayContaining([{ href: 'https://example.com/logo.png' }]) })
  expect(b.api.tabs.create).toHaveBeenCalledWith({ url: 'https://example.com/', active: false })
  expect(b.api.tabs.update).toHaveBeenCalledWith(1, { active: true })
  expect(b.tabs.size).toBe(0)
  expect(b.removed.size).toBe(0)
})

it.each(['https://example.com/', 'chrome-extension://extension/sandbox/widget.html'])('拒绝内容脚本/沙箱来源 %s', async (url) => {
  const b = browser()
  await expect(b.renderer({ requestKey: 'one', url: 'https://example.com/' }, { ...b.sender, url })).rejects.toThrow('来源')
  expect(b.tabs.size).toBe(0)
})

it('取消发生在标签页创建完成前，迟到的标签页仍被关闭', async () => {
  const b = browser()
  let finish!: (tab: { id: number; active: boolean }) => void
  b.api.tabs.create.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  const task = b.renderer({ requestKey: 'one', url: 'https://example.com/' }, b.sender)
  const caught = task.catch((error) => error.message)
  await b.renderer({ action: 'abort', requestKey: 'one' }, b.sender)
  expect(await caught).toContain('取消')
  b.tabs.add(10)
  finish({ id: 10, active: false })
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(b.tabs.size).toBe(0)
})

it('注入挂起达到期限后关闭临时页，不拖住获取操作', async () => {
  vi.useFakeTimers()
  const b = browser()
  b.api.scripting.executeScript.mockImplementation(() => new Promise(() => {}))
  const caught = b.renderer({ requestKey: 'one', url: 'https://example.com/' }, b.sender).catch((error) => error.message)
  await vi.advanceTimersByTimeAsync(12000)
  expect(await caught).toContain('超时')
  expect(b.tabs.size).toBe(0)
})

it('关闭发起页会取消；其他发起页不能取消同名请求', async () => {
  vi.useFakeTimers()
  const b = browser()
  const caught = b.renderer({ requestKey: 'one', url: 'https://example.com/' }, b.sender).catch((error) => error.message)
  await vi.advanceTimersByTimeAsync(100)
  await b.renderer({ action: 'abort', requestKey: 'one' }, { ...b.sender, tab: { id: 2 } as chrome.tabs.Tab })
  expect(b.tabs.size).toBe(1)
  for (const fn of b.removed) fn(1)
  expect(await caught).toContain('取消')
  expect(b.tabs.size).toBe(0)
})

it('取消期间迟到的 tabs.get 不得启动新计时器或注入', async () => {
  vi.useFakeTimers()
  const b = browser()
  let finish!: (tab: any) => void
  b.api.tabs.get.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  const caught = b.renderer({ requestKey: 'one', url: 'https://example.com/' }, b.sender).catch((error) => error.message)
  await vi.advanceTimersByTimeAsync(0)
  await b.renderer({ requestKey: 'one', action: 'abort' }, b.sender)
  await caught
  finish({ status: 'complete' })
  await vi.advanceTimersByTimeAsync(0)
  expect(vi.getTimerCount()).toBe(0)
  expect(b.api.scripting.executeScript).not.toHaveBeenCalled()
})

it('序列化采集函数可独立执行，发现动态相对图标、清单和 CSS Logo 并排除危险 URL', () => {
  const node = (attrs: Record<string, string>) => ({ getAttribute: (name: string) => attrs[name] || null })
  const doc = {
    baseURI: 'https://cdn.example/app/',
    title: ' 动态网站 ',
    images: [],
    querySelectorAll: (selector: string) =>
      selector === 'link[rel]'
        ? [
            node({ rel: 'icon', href: 'icons/large.png', sizes: '192x192' }),
            node({ rel: 'icon', href: 'javascript:alert(1)' }),
            node({ rel: 'icon', href: 'https://user:password@example.com/icon' }),
            node({ rel: 'manifest', href: '/app.webmanifest' }),
          ]
        : selector.startsWith('[class')
          ? [{}]
          : [],
  }
  const result = vm.runInNewContext(`(${collectRenderedWebsiteIcons.toString()})()`, {
    document: doc,
    location: { href: 'https://example.com/home' },
    URL,
    getComputedStyle: () => ({ backgroundImage: 'url("https://cdn.example/logo.png")' }),
  })
  expect(result).toEqual({
    name: '动态网站',
    url: 'https://example.com/home',
    icons: [
      { href: 'https://cdn.example/app/icons/large.png', sizes: '192x192' },
      { href: 'https://cdn.example/logo.png', sizes: '' },
    ],
    manifests: ['https://cdn.example/app.webmanifest'],
  })
})
