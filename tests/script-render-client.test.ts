import { afterEach, expect, it, vi } from 'vitest'
import { disposeScriptPageRenders, renderScriptPage } from '../src/script-render-client'
import { extractRenderedPage, probeHiddenFrame } from '../src/script-page-render'

// 模拟浏览器导航边界，执行真实客户端与注入函数，避免将空白页误判成目标页面。
function hiddenBrowser() {
  let frame: any
  let targetReady = false
  const document: any = {
    readyState: 'complete',
    querySelector: () => null,
    createElement: () => ({ style: {}, setAttribute() {}, remove: vi.fn() }),
    documentElement: {
      appendChild: (element: any) => {
        frame = element
      },
    },
  }
  const api = {
    runtime: { id: 'extension', getURL: (path: string) => 'chrome-extension://extension/' + path },
    tabs: { getCurrent: async () => ({ id: 1 }) },
    webNavigation: {
      getAllFrames: async () => [
        { frameId: 0, parentFrameId: -1, url: 'chrome-extension://extension/newtab.html' },
        ...(frame
          ? [
              { frameId: 7, parentFrameId: 0, url: 'chrome-extension://extension/sandbox/widget.html' },
              // Chromium 的 webNavigation 不返回扩展协议框架。
              ...(frame.src?.startsWith('chrome-extension:') ? [] : [{ frameId: 8, parentFrameId: 0, url: frame.src || 'about:blank' }]),
            ]
          : []),
      ],
      getFrame: async () => ({ url: targetReady ? 'https://example.com/' : 'about:blank' }),
    },
    scripting: {
      executeScript: async ({ target, func, args }: any) => {
        if (func === extractRenderedPage)
          return [{ result: { title: target.frameIds[0] === 8 && targetReady ? '目标页面' : '错误页面', data: {} } }]
        vi.stubGlobal('location', {
          protocol: targetReady ? 'https:' : 'about:',
          href: targetReady ? 'https://example.com/' : 'about:blank',
        })
        return [{ result: func(...args) }]
      },
    },
  }
  vi.stubGlobal('chrome', api)
  vi.stubGlobal('document', document)
  return {
    ready: () => {
      targetReady = true
    },
    frame: () => frame,
  }
}

afterEach(() => {
  disposeScriptPageRenders()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('只提取自己创建的框架，并等待空白文档完成目标导航', async () => {
  vi.useFakeTimers()
  const browser = hiddenBrowser()
  let completed = false
  const task = renderScriptPage({ requestKey: 'one', url: 'https://example.com/', options: { extract: { title: { selector: 'h1' } } } })
  void task.then(() => {
    completed = true
  })
  await vi.advanceTimersByTimeAsync(500)
  expect(completed).toBe(false)
  browser.ready()
  await vi.advanceTimersByTimeAsync(1000)
  expect(await task).toMatchObject({ title: '目标页面', mode: 'hidden' })
  expect(browser.frame().remove).toHaveBeenCalledOnce()
})

it('空白页与扩展引导页不能满足隐藏框架的就绪条件', () => {
  vi.stubGlobal('document', { readyState: 'complete', querySelector: () => ({}) })
  for (const protocol of ['about:', 'chrome-extension:', 'moz-extension:']) {
    vi.stubGlobal('location', { protocol })
    expect(probeHiddenFrame([]).found).toBe(false)
    expect(probeHiddenFrame(['body']).found).toBe(false)
  }
})
