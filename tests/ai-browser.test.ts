import { afterEach, expect, it, vi } from 'vitest'
import { createAiBrowserTools } from '../src/ai-browser'

function event() {
  const listeners = new Set<(...args: any[]) => void>()
  return {
    addListener(fn: (...args: any[]) => void) {
      listeners.add(fn)
    },
    removeListener(fn: (...args: any[]) => void) {
      listeners.delete(fn)
    },
    emit(...args: any[]) {
      for (const fn of listeners) fn(...args)
    },
    get size() {
      return listeners.size
    },
  }
}

function fixture() {
  const attached = new Set<number>()
  const requests: any[] = []
  const api: any = {
    runtime: { getManifest: () => ({ permissions: ['debugger', 'tabs'] }), lastError: undefined },
    permissions: { getAll: async () => ({ permissions: ['debugger', 'tabs'], origins: ['<all_urls>'] }) },
    tabs: {
      onUpdated: event(),
      rows: [{ id: 7, title: 'crawler' }],
      async query() {
        return this.rows
      },
      async update() {
        return { id: 7 }
      },
      legacy(callback: any) {
        callback('callback result')
      },
      fail(callback: any) {
        api.runtime.lastError = { message: 'permission denied' }
        callback()
        api.runtime.lastError = undefined
      },
    },
    debugger: {
      onEvent: event(),
      onDetach: event(),
      async attach(target: any) {
        attached.add(target.tabId)
      },
      async detach(target: any) {
        attached.delete(target.tabId)
      },
      async sendCommand(target: any, method: string, params: any) {
        if (!attached.has(target.tabId)) throw Error('not attached')
        requests.push({ target, method, params })
        if (method === 'Runtime.evaluate') return { result: { type: 'string', value: 'done' } }
        if (method === 'Page.getLayoutMetrics') return { cssContentSize: { x: 0, y: 0, width: 800, height: 2400 } }
        if (method === 'Page.captureScreenshot') return { data: 'cG5n' }
        return {}
      },
    },
  }
  const tools = createAiBrowserTools(api)
  return { api, tools, attached, requests }
}
afterEach(() => vi.useRealTimers())

it('发现实际 API 和权限，调用保留接收者并返回同步与异步结果', async () => {
  const { tools } = fixture()
  const caps: any = await tools.execute('browser.capabilities', {})
  expect(caps.methods).toContain('tabs.query')
  expect(caps.events).toContain('tabs.onUpdated')
  expect(caps.permissions.origins).toEqual(['<all_urls>'])
  expect(caps.debugger).toBe(true)
  expect(await tools.execute('browser.call', { api: 'tabs.query', args: [{}] })).toEqual([{ id: 7, title: 'crawler' }])
  expect(await tools.execute('browser.call', { api: 'runtime.getManifest' })).toEqual({ permissions: ['debugger', 'tabs'] })
})

it('callback API 返回结果和 runtime.lastError，不重复执行', async () => {
  const { tools } = fixture()
  expect(await tools.execute('browser.call', { api: 'tabs.legacy', callback: true })).toBe('callback result')
  await expect(tools.execute('browser.call', { api: 'tabs.fail', callback: true })).rejects.toThrow('permission denied')
})

it('不能沿原型链获取构造函数或直接注册不可序列化事件监听', async () => {
  const { tools } = fixture()
  for (const api of ['tabs.query.constructor', '__proto__.toString', 'tabs.toString', 'tabs.onUpdated.addListener']) {
    await expect(tools.execute('browser.call', { api })).rejects.toThrow()
  }
  await expect(tools.execute('browser.call', { api: 'tabs.query', args: {} })).rejects.toThrow('args')
})

it('事件按游标读取并报告丢失，取消订阅后不继续采集', async () => {
  const { api, tools } = fixture()
  const subscription: any = await tools.execute('browser.subscribe', { event: 'tabs.onUpdated' })
  for (let i = 0; i < 520; i++) api.tabs.onUpdated.emit(7, { title: String(i) })
  const page: any = await tools.execute('browser.events', { after: 0, limit: 2 })
  expect(page.dropped).toBe(true)
  expect(page.events).toHaveLength(2)
  expect(page.events[0].args).toEqual([7, { title: '8' }])
  const next: any = await tools.execute('browser.events', { after: page.cursor, limit: 2 })
  expect(next.events[0].args[1].title).toBe('10')
  await tools.execute('browser.unsubscribe', { id: subscription.id })
  expect(api.tabs.onUpdated.size).toBe(0)
  await tools.reset()
})

it('调试自动启用日志和网络，事件只收本连接的目标，支持子会话', async () => {
  const { tools, api, requests } = fixture()
  await tools.execute('debugger.attach', { tabId: 7 })
  expect(requests.map((r) => r.method)).toEqual(['Runtime.enable', 'Log.enable', 'Network.enable'])
  api.debugger.onEvent.emit({ tabId: 8 }, 'Runtime.consoleAPICalled', { args: [] })
  api.debugger.onEvent.emit({ tabId: 7, sessionId: 'frame' }, 'Runtime.consoleAPICalled', { args: [{ value: 'hi' }] })
  const result: any = await tools.execute('browser.events', {})
  expect(result.events).toHaveLength(1)
  expect(result.events[0]).toMatchObject({ source: { tabId: 7, sessionId: 'frame' }, method: 'Runtime.consoleAPICalled' })
  await tools.execute('debugger.command', { target: { tabId: 7, sessionId: 'frame' }, method: 'DOM.getDocument' })
  expect(requests.at(-1).target.sessionId).toBe('frame')
  await tools.reset()
})

it('页面执行保留 CDP 结果和异常信息，DOM 参数不拼接执行代码', async () => {
  const { tools, requests, api } = fixture()
  expect(await tools.execute('page.evaluate', { tabId: 7, expression: 'await Promise.resolve(1)', contextId: 12 })).toEqual({
    result: { type: 'string', value: 'done' },
  })
  expect(requests.at(-1)).toMatchObject({ method: 'Runtime.evaluate', params: { awaitPromise: true, returnByValue: true, contextId: 12 } })
  await tools.execute('page.dom', { tabId: 7, depth: 3 })
  expect(requests.at(-1)).toMatchObject({ method: 'DOM.getDocument', params: { depth: 3, pierce: true } })
  api.debugger.sendCommand = async () => ({ exceptionDetails: { text: 'Uncaught', exception: { description: 'Error: bad selector' } } })
  await expect(tools.execute('page.evaluate', { tabId: 7, expression: 'throw new Error()' })).rejects.toThrow('bad selector')
  await tools.reset()
})

it('整页截图使用 CSS 内容尺寸，并返回可直接保存的 data URL', async () => {
  const { tools, requests } = fixture()
  expect(await tools.execute('page.screenshot', { tabId: 7, fullPage: true })).toMatchObject({ dataUrl: 'data:image/png;base64,cG5n' })
  expect(requests.at(-1)).toMatchObject({
    method: 'Page.captureScreenshot',
    params: {
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: 800, height: 2400, scale: 1 },
    },
  })
  await tools.reset()
})

it('重置释放调试和监听，不会解除其他连接的调试', async () => {
  const { tools, attached, api } = fixture()
  attached.add(90)
  await tools.execute('browser.call', { api: 'debugger.attach', args: [{ tabId: 7 }, '1.3'] })
  await tools.execute('browser.subscribe', { event: 'tabs.onUpdated' })
  await tools.reset()
  expect([...attached]).toEqual([90])
  expect(api.tabs.onUpdated.size).toBe(0)
  expect(api.debugger.onEvent.size).toBe(0)
  await expect(tools.execute('debugger.command', { tabId: 90, method: 'DOM.getDocument' })).rejects.toThrow('attach')
})

it('断开期间尚未完成的 attach 完成后立即释放', async () => {
  const { tools, api, attached } = fixture()
  let finish!: () => void
  api.debugger.attach = () =>
    new Promise<void>((resolve) => {
      finish = () => {
        attached.add(7)
        resolve()
      }
    })
  const pending = tools.execute('debugger.attach', { tabId: 7 })
  const assertion = expect(pending).rejects.toThrow('断开')
  await tools.reset()
  finish()
  await assertion
  expect(attached.size).toBe(0)
})

it('浏览器主动解除后事件不再采集，命令明确要求重新 attach', async () => {
  const { tools, api } = fixture()
  await tools.execute('debugger.attach', { tabId: 7 })
  api.debugger.onDetach.emit({ tabId: 7 }, 'canceled_by_user')
  await expect(tools.execute('debugger.command', { tabId: 7, method: 'Runtime.enable' })).rejects.toThrow('attach')
  const result: any = await tools.execute('browser.events', {})
  expect(result.events[0]).toMatchObject({ method: 'debugger.detached', params: { reason: 'canceled_by_user' } })
  await tools.reset()
})

it('不支持 debugger 的浏览器明确报告能力，普通 API 仍然可用', async () => {
  const { api } = fixture()
  delete api.debugger
  const tools = createAiBrowserTools(api)
  expect(await tools.execute('browser.capabilities', {})).toMatchObject({ debugger: false })
  await expect(tools.execute('page.dom', { tabId: 7 })).rejects.toThrow('debugger')
})

it('命令超时有明确错误，大结果不静默丢失', async () => {
  const { api, tools } = fixture()
  api.tabs.stall = () => new Promise(() => {})
  api.tabs.large = () => 'x'.repeat(7 * 1024 * 1024)
  vi.useFakeTimers()
  const stalled = expect(tools.execute('browser.call', { api: 'tabs.stall', timeoutMs: 1000 })).rejects.toThrow('超时')
  await vi.advanceTimersByTimeAsync(1000)
  await stalled
  await expect(tools.execute('browser.call', { api: 'tabs.large' })).rejects.toThrow('过大')
})

it('网络事件和 API 返回中的二进制数据保留字节，不静默变成空对象', async () => {
  const { api, tools } = fixture()
  await tools.execute('browser.subscribe', { event: 'tabs.onUpdated' })
  api.tabs.onUpdated.emit({ bytes: new Uint8Array([0, 127, 255]).buffer })
  const result: any = await tools.execute('browser.events', {})
  expect(result.events[0].args[0].bytes).toEqual({ type: 'binary', encoding: 'base64', data: 'AH//', byteLength: 3 })
  api.tabs.binary = () => new Uint8Array(new Uint8Array([1, 2, 3, 4]).buffer, 1, 2)
  expect(await tools.execute('browser.call', { api: 'tabs.binary' })).toEqual({
    type: 'binary',
    encoding: 'base64',
    data: 'AgM=',
    byteLength: 2,
  })
  await tools.reset()
})

it('page.antiDebug 在文档启动前注入通用反调试与登录弹窗关闭并默认刷新', async () => {
  const { tools, requests } = fixture()
  const result: any = await tools.execute('page.antiDebug', { tabId: 7 })
  expect(result).toMatchObject({ tabId: 7, installed: true, closeLoginPopups: true, reloaded: true })
  const injected = requests.find((r) => r.method === 'Page.addScriptToEvaluateOnNewDocument')
  expect(injected.params.source).toContain('__xtabAntiDebugInstalled')
  expect(injected.params.source).toContain('__xtabClosedLoginPopups')
  expect(requests).toContainEqual(expect.objectContaining({ method: 'Debugger.setSkipAllPauses', params: { skip: true } }))
  expect(requests.some((r) => r.method === 'Page.reload')).toBe(true)
  await tools.reset()
})

it('page.antiDebug 可关闭登录弹窗清理与自动刷新', async () => {
  const { tools, requests } = fixture()
  const result: any = await tools.execute('page.antiDebug', { tabId: 7, reload: false, closeLoginPopups: false })
  expect(result).toMatchObject({ closeLoginPopups: false, reloaded: false })
  const injected = requests.find((r) => r.method === 'Page.addScriptToEvaluateOnNewDocument')
  expect(injected.params.source).toContain('__xtabAntiDebugInstalled')
  expect(injected.params.source).not.toContain('__xtabClosedLoginPopups')
  expect(requests.some((r) => r.method === 'Page.reload')).toBe(false)
  await tools.reset()
})

it('mouse.click 按选择器拟人化移动后点击，并可显示可见指针图层', async () => {
  const { tools, requests, api } = fixture()
  api.debugger.sendCommand = async (target: any, method: string, params: any) => {
    requests.push({ target, method, params })
    if (method === 'Runtime.evaluate' && params.expression.includes('getBoundingClientRect'))
      return { result: { type: 'object', value: { x: 120, y: 60 } } }
    return {}
  }
  const result: any = await tools.execute('mouse.click', {
    tabId: 7,
    selector: 'a.job-name',
    steps: 3,
    jitter: 0,
    hoverMs: 0,
    holdMs: 10,
    fromX: 10,
    fromY: 10,
    showCursor: true,
  })
  expect(result).toMatchObject({ tabId: 7, to: { x: 120, y: 60 }, steps: 3, clicked: true, showCursor: true })
  const inputs = requests.filter((r) => r.method === 'Input.dispatchMouseEvent')
  expect(inputs.map((r) => r.params.type)).toEqual(['mouseMoved', 'mouseMoved', 'mouseMoved', 'mousePressed', 'mouseReleased'])
  expect(inputs.at(-1)).toMatchObject({ params: { x: 120, y: 60, button: 'left', buttons: 0, pointerType: 'mouse' } })
  expect(requests.filter((r) => r.method === 'Runtime.evaluate').length).toBeGreaterThan(2)
  await tools.reset()
})

it('mouse.move 默认不点击，并记住指针位置供后续操作衔接', async () => {
  const { tools, requests } = fixture()
  const moved: any = await tools.execute('mouse.move', {
    tabId: 7,
    x: 200,
    y: 100,
    steps: 3,
    jitter: 0,
    hoverMs: 0,
    holdMs: 10,
    fromX: 100,
    fromY: 100,
  })
  expect(moved).toMatchObject({ clicked: false, to: { x: 200, y: 100 } })
  expect(requests.filter((r) => r.method === 'Input.dispatchMouseEvent').map((r) => r.params.type)).toEqual([
    'mouseMoved',
    'mouseMoved',
    'mouseMoved',
  ])
  const clicked: any = await tools.execute('mouse.click', { tabId: 7, x: 240, y: 120, steps: 3, jitter: 0, hoverMs: 0, holdMs: 10 })
  expect(clicked.from).toEqual({ x: 200, y: 100 })
  expect(requests.filter((r) => r.method === 'Input.dispatchMouseEvent').some((r) => r.params.type === 'mousePressed')).toBe(true)
  await tools.reset()
})
