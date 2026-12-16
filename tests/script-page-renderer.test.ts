import { afterEach, expect, it, vi } from 'vitest'
import { createScriptPageRenderer, extractRenderedPage, normalizeScriptRender, probeRenderedPage } from '../src/script-page-render'

function browser() {
  const tabs = new Set<number>([1])
  const windows = new Set<number>()
  const removed = new Set<(id: number) => void>()
  const updated = new Set<(id: number, change: any) => void>()
  const state = { status: 'complete' as string, probeFound: true }
  const api = {
    runtime: { id: 'extension', getURL: (path: string) => 'chrome-extension://extension/' + path },
    tabs: {
      create: vi.fn(async (_options: unknown) => {
        tabs.add(10)
        return { id: 10, windowId: 1 }
      }),
      get: vi.fn(async (id: number) => {
        if (!tabs.has(id)) throw Error('No tab')
        if (id === 10) return { id, status: state.status, url: 'https://top.baidu.com/board?tab=realtime' }
        return { id, status: 'complete', url: 'chrome-extension://extension/newtab.html' }
      }),
      query: vi.fn(async () => [{ id: 10 }]),
      remove: vi.fn(async (id: number) => {
        tabs.delete(id)
        for (const fn of [...removed]) fn(id)
      }),
      onRemoved: {
        addListener: (fn: (id: number) => void) => removed.add(fn),
        removeListener: (fn: (id: number) => void) => removed.delete(fn),
      },
      onUpdated: {
        addListener: (fn: (id: number, change: any) => void) => updated.add(fn),
        removeListener: (fn: (id: number, change: any) => void) => updated.delete(fn),
      },
    },
    windows: {
      create: vi.fn(async (_options: unknown) => {
        windows.add(9)
        tabs.add(10)
        return { id: 9, tabs: [{ id: 10 }] }
      }),
      remove: vi.fn(async (id: number) => {
        windows.delete(id)
        if (id === 9) tabs.delete(10)
      }),
    },
    scripting: {
      executeScript: vi.fn(async (options: { func: unknown }) => {
        if (options.func === probeRenderedPage) return [{ result: { found: state.probeFound } }]
        if (options.func === extractRenderedPage)
          return [{ result: { title: '百度热搜', data: { items: [{ title: '榜首', url: 'https://www.baidu.com/s?wd=a' }] } } }]
        return []
      }),
    },
  }
  const sender = {
    id: 'extension',
    url: 'chrome-extension://extension/newtab.html',
    frameId: 0,
    tab: { id: 1 },
    documentId: 'document-a',
  } as chrome.runtime.MessageSender
  const renderer = createScriptPageRenderer(api as unknown as typeof chrome)
  return { api, tabs, windows, removed, updated, state, sender, renderer }
}

const options = {
  mode: 'tab',
  waitFor: '[data-rank-list]',
  extract: {
    items: {
      selector: '[data-rank-list] > div',
      limit: 10,
      fields: { title: { selector: '[data-rank-title-text]' } },
    },
  },
}

afterEach(() => vi.useRealTimers())

it('后台标签页模式等待脚本指定节点后提取数据，并回收临时标签页', async () => {
  vi.useFakeTimers()
  const b = browser()
  const task = b.renderer({ requestKey: 'one', url: 'https://top.baidu.com/board?tab=realtime', options }, b.sender)
  await vi.advanceTimersByTimeAsync(200)
  const result = await task
  expect(result).toMatchObject({
    title: '百度热搜',
    mode: 'tab',
    url: 'https://top.baidu.com/board?tab=realtime',
    data: { items: [{ title: '榜首', url: 'https://www.baidu.com/s?wd=a' }] },
  })
  expect(b.api.tabs.create).toHaveBeenCalledWith({ url: 'https://top.baidu.com/board?tab=realtime', active: false })
  expect(b.api.tabs.get).toHaveBeenCalledWith(10)
  expect(b.tabs.size).toBe(1)
  expect(b.removed.size).toBe(0)
  expect(b.updated.size).toBe(0)
})

it('最小化窗口模式创建非聚焦 popup 窗口并在结束后移除窗口', async () => {
  vi.useFakeTimers()
  const b = browser()
  const task = b.renderer(
    { requestKey: 'one', url: 'https://top.baidu.com/board?tab=realtime', options: { ...options, mode: 'window' } },
    b.sender,
  )
  await vi.advanceTimersByTimeAsync(200)
  const result = await task
  expect(result?.mode).toBe('window')
  expect(b.api.windows.create).toHaveBeenCalledWith({
    url: 'https://top.baidu.com/board?tab=realtime',
    type: 'popup',
    focused: false,
    state: 'minimized',
  })
  expect(b.windows.size).toBe(0)
  expect(b.api.tabs.remove).not.toHaveBeenCalled()
})

it('拒绝沙箱、内容脚本与独立 iframe 来源，且不创建临时页', async () => {
  vi.useFakeTimers()
  for (const patch of [
    { url: 'chrome-extension://extension/sandbox/widget.html' },
    { url: 'https://top.baidu.com/board' },
    { frameId: 1 },
    { origin: 'null' },
  ]) {
    const b = browser()
    await expect(b.renderer({ requestKey: 'one', url: 'https://top.baidu.com/board', options }, { ...b.sender, ...patch })).rejects.toThrow(
      '来源',
    )
    expect(b.api.tabs.create).not.toHaveBeenCalled()
  }
})

it('取消发生在标签页创建完成前，迟到的标签页仍被关闭', async () => {
  vi.useFakeTimers()
  const b = browser()
  let finish!: (tab: any) => void
  b.api.tabs.create.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  const task = b.renderer({ requestKey: 'one', url: 'https://top.baidu.com/board', options }, b.sender)
  const caught = task.catch((error) => error.message)
  await b.renderer({ action: 'abort', requestKey: 'one' }, b.sender)
  expect(await caught).toContain('取消')
  b.tabs.add(10)
  finish({ id: 10 })
  await vi.advanceTimersByTimeAsync(0)
  expect(b.tabs.has(10)).toBe(false)
})

it('页面长期未加载完成时超时并回收临时页', async () => {
  vi.useFakeTimers()
  const b = browser()
  b.state.status = 'loading'
  const task = b.renderer(
    {
      requestKey: 'one',
      url: 'https://top.baidu.com/board',
      options: { mode: 'tab', timeout: 1000, extract: { title: { selector: 'title' } } },
    },
    b.sender,
  )
  const caught = task.catch((error) => error.message)
  await vi.advanceTimersByTimeAsync(1200)
  expect(await caught).toContain('加载超时')
  expect(b.tabs.has(10)).toBe(false)
})

it('声明式提取规则校验 URL、选项与字段，拒绝额外参数和危险字段', () => {
  const valid = normalizeScriptRender({
    url: 'https://top.baidu.com/board?tab=realtime',
    options: { waitFor: '[data-rank-list]', timeout: 99999, delay: 200, extract: { title: { selector: 'title' } } },
  })
  expect(valid.options).toMatchObject({ mode: 'hidden', waitFor: ['[data-rank-list]'], timeout: 30000, delay: 200 })
  expect(valid.options.extract.title).toMatchObject({ selector: 'title', mode: 'text', all: false, limit: 20 })
  const grouped = normalizeScriptRender({ url: 'https://a.test/', options: { extract: { list: options.extract.items } } })
  expect(grouped.options.extract.list).toMatchObject({ all: true, limit: 10 })
  for (const value of [
    { url: 'file:///a', options: { extract: { title: { selector: 'title' } } } },
    { url: 'https://a.test/', options: { extract: {} } },
    { url: 'https://a.test/', options: { bad: 1, extract: { title: { selector: 'title' } } } },
    { url: 'https://a.test/', options: { extract: { title: { selector: 'title', mode: 'attr' } } } },
    { url: 'https://a.test/', options: { extract: { title: { selector: 'title', mode: 'attr', attr: 'onclick' } } } },
    {
      url: 'https://a.test/',
      options: { extract: JSON.parse('{"__proto__":{"selector":"title"}}') },
    },
    { url: 'https://a.test/', options: { extract: { title: { selector: 'title', all: true, limit: 999 } } } },
  ])
    expect(() => normalizeScriptRender(value)).toThrow()
})

it('提取函数按字段规则输出文本、属性和列表，不执行页面脚本', () => {
  const nodes: any[] = [
    {
      textContent: '  第一名  标题 ',
      innerHTML: ' <b>第一名</b> ',
      getAttribute: (name: string) => (name === 'href' ? '/s?wd=a' : null),
    },
    { textContent: ' 第二名 ', innerHTML: ' 第二名 ', getAttribute: () => null },
  ]
  for (const node of nodes)
    node.querySelectorAll = (selector: string) => {
      if (selector === '[data-rank-title-text]') return [{ textContent: node.textContent }]
      if (selector === '[data-rank-desc]') return [{ textContent: ' 描述 ' }]
      return []
    }
  const fakeDocument = {
    title: ' 百度热搜 ',
    querySelectorAll(selector: string) {
      if (selector === '[data-rank-list] > div') return nodes
      if (selector === '[data-rank-missing]') return []
      if (selector === '[data-rank-single]') return [nodes[0]]
      return []
    },
  }
  const original = globalThis.document
  ;(globalThis as any).document = fakeDocument
  try {
    const result = extractRenderedPage({
      title: { selector: '[data-rank-single]', mode: 'text', all: false },
      content: { selector: '[data-rank-single]', mode: 'html', all: false },
      items: {
        selector: '[data-rank-list] > div',
        fields: {
          title: { selector: '[data-rank-title-text]', mode: 'text', all: false },
          desc: { selector: '[data-rank-desc]', mode: 'text', all: false },
        },
      },
      links: { selector: '[data-rank-single]', mode: 'attr', attr: 'href', all: true, limit: 5 },
      missing: { selector: '[data-rank-missing]', mode: 'text', all: false },
    })
    expect(result.title).toBe('百度热搜')
    expect(result.data?.title).toBe('第一名 标题')
    expect(result.data?.content).toBe('<b>第一名</b>')
    expect(result.data?.items).toEqual([
      { title: '第一名 标题', desc: '描述' },
      { title: '第二名', desc: '描述' },
    ])
    expect(result.data?.links).toEqual(['/s?wd=a'])
    expect(result.data?.missing).toBeNull()
  } finally {
    ;(globalThis as any).document = original
  }
})

it('后台渲染器拒绝 hidden 模式，隐藏框架必须由宿主页面执行', async () => {
  const b = browser()
  await expect(
    b.renderer(
      {
        requestKey: 'hidden-1',
        url: 'https://top.baidu.com/board',
        options: { mode: 'hidden', extract: { title: { selector: 'title' } } },
      },
      b.sender,
    ),
  ).rejects.toThrow('宿主页面')
  expect(b.api.tabs.create).not.toHaveBeenCalled()
})

it('隐藏框架模式在无扩展环境直接拒绝', async () => {
  const { renderScriptPage } = await import('../src/script-render-client')
  const original = globalThis.chrome
  try {
    delete (globalThis as any).chrome
    await expect(
      renderScriptPage({
        requestKey: 'hidden-2',
        url: 'https://top.baidu.com/board',
        options: { mode: 'hidden', extract: { title: { selector: 'title' } } },
      }),
    ).rejects.toThrow('仅')
  } finally {
    ;(globalThis as any).chrome = original
  }
})
