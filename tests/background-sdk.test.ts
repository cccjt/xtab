import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'
import { createBackgroundBridge, listBackgroundRuntimes } from '../native/script-background-client.js'
import { createPageChannel } from '../native/script-page-channel.js'

const flush = () => new Promise((resolve) => setImmediate(resolve))

function runner() {
  const messages: any[] = []
  const handlers: Record<string, Function> = {}
  const root: any = { style: {} }
  const parent = { postMessage: (data: any) => messages.push(data) }
  const window: any = {
    addEventListener: (type: string, fn: Function) => {
      handlers[type] = fn
    },
  }
  const document: any = {
    addEventListener() {},
    dispatchEvent() {
      return true
    },
    getElementById: () => root,
    createElement: () => ({}),
    head: { append() {} },
  }
  const ctx = vm.createContext({
    parent,
    window,
    document,
    Request,
    Headers,
    Blob,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    ArrayBuffer,
    AbortController,
    URL,
    Event,
    setTimeout,
    clearTimeout,
    queueMicrotask,
    btoa,
    atob,
  })
  vm.runInContext(fs.readFileSync('native/script-runner.js', 'utf8'), ctx)
  const send = (data: any) => handlers.message!({ source: parent, data: { run: 'r', ...data } })
  return {
    messages,
    root,
    send,
    async start(code: string, view = 'card') {
      await send({
        type: 'xtab-script:init',
        code,
        metadata: { name: '测试', description: '测试' },
        initialData: {},
        layout: { size: '2x2', theme: 'light' },
        view,
      })
      await flush()
    },
  }
}

afterEach(() => {
  delete (globalThis as any).chrome
  vi.restoreAllMocks()
})

describe('后台视图沙箱 API', () => {
  it('后台视图处理消息请求、广播、停止钩子并拒绝界面专用能力', async () => {
    const r = runner()
    await r.start(
      `root.calls=0;GM_onBackgroundMessage(async (msg)=>{if(msg.fail)throw Error('处理失败');return {echo:msg};});GM_onBackgroundStop(()=>{root.stopCalled=(root.stopCalled||0)+1;});GM_backgroundBroadcast({status:'ready'});root.cardError='';try{GM_getCard()}catch(error){root.cardError=error.message};root.connectError='';try{GM_backgroundConnect()}catch(error){root.connectError=error.message};root.pageError='';try{GM_pagePostMessage({x:1})}catch(error){root.pageError=error.message};`,
      'background',
    )
    expect(r.messages.find((m) => m.type === 'xtab-script:ready')).toBeDefined()
    expect(r.messages.find((m) => m.type === 'xtab-script:backgroundBroadcast')?.value).toEqual({
      data: { status: 'ready' },
    })
    expect(r.root.cardError).toContain('后台上下文没有桌面卡片')
    expect(r.root.connectError).toContain('后台上下文不能连接后台自身')
    expect(r.root.pageError).toContain('后台上下文不支持跨页面消息')

    await r.send({ type: 'xtab-script:backgroundMessage', requestId: 'q1', data: { hi: 1 } })
    await flush()
    expect(
      r.messages.filter((m) => m.type === 'xtab-script:backgroundReply').at(-1)?.value,
    ).toEqual({ requestId: 'q1', value: { echo: { hi: 1 } } })

    await r.send({ type: 'xtab-script:backgroundMessage', requestId: 'q2', data: { fail: true } })
    await flush()
    expect(
      r.messages.filter((m) => m.type === 'xtab-script:backgroundReply').at(-1)?.value,
    ).toEqual({ requestId: 'q2', error: '处理失败' })

    // 超限回复必须报错而非静默截断。
    await r.send({ type: 'xtab-script:backgroundMessage', requestId: 'q3', data: { big: 'x'.repeat(300 * 1024) } })
    await flush()
    expect(
      r.messages.filter((m) => m.type === 'xtab-script:backgroundReply').at(-1)?.value.error,
    ).toContain('256 KB')

    await r.send({ type: 'xtab-script:dispose' })
    expect(r.root.stopCalled).toBe(1)
    expect(r.messages.some((m) => m.type === 'xtab-script:disposed')).toBe(true)
  })

  it('未注册消息处理函数时明确报错', async () => {
    const r = runner()
    await r.start('', 'background')
    await r.send({ type: 'xtab-script:backgroundMessage', requestId: 'q1', data: {} })
    await flush()
    expect(
      r.messages.filter((m) => m.type === 'xtab-script:backgroundReply').at(-1)?.value,
    ).toEqual({ requestId: 'q1', error: '后台未注册消息处理函数' })
  })

  it('组件界面通过端口连接后台、收发消息并接收状态与广播', async () => {
    const r = runner()
    await r.start(
      `root.states=[];GM_onBackgroundStateChange((info)=>root.states.push(info));GM_backgroundConnect().then((port)=>{root.port=port;port.onMessage((data)=>{root.got=data});port.postMessage({ping:1}).then((value)=>{root.reply=value});try{port.postMessage('x'.repeat(300*1024))}catch(error){root.bigError=error.message}}).catch((error)=>{root.connectError=error.message});`,
    )
    const connect = r.messages.filter((m) => m.type === 'xtab-script:service' && m.value.service === 'background').at(-1)
    expect(connect.value.params).toEqual({ action: 'connect', start: true })
    await r.send({
      type: 'xtab-script:serviceResult',
      id: connect.value.id,
      value: { state: 'starting', startedAt: 5, error: '' },
    })
    await flush()
    expect(r.root.port.state).toBe('starting')
    expect(r.root.bigError).toContain('256 KB')

    const post = r.messages.filter((m) => m.type === 'xtab-script:service' && m.value.service === 'background').at(-1)
    expect(post.value.params).toEqual({ action: 'post', data: { ping: 1 } })
    await r.send({ type: 'xtab-script:serviceResult', id: post.value.id, value: { pong: 2 } })
    await flush()
    expect(r.root.reply).toEqual({ pong: 2 })

    await r.send({ type: 'xtab-script:backgroundBroadcast', data: { title: '歌曲' } })
    expect(r.root.got).toEqual({ title: '歌曲' })
    await r.send({ type: 'xtab-script:backgroundState', state: 'running', startedAt: 5, error: '' })
    expect(r.root.states.at(-1)).toEqual({ state: 'running', startedAt: 5, error: '' })
    expect(r.root.port.state).toBe('running')
  })

  it('同组件页面广播在沙箱与宿主之间传递', async () => {
    const r = runner()
    await r.start(
      `root.received=[];GM_onPageMessage((data)=>root.received.push(data));GM_pagePostMessage({route:'/player'});`,
    )
    const outbound = r.messages.find((m) => m.type === 'xtab-script:pageMessage')
    expect(outbound?.value).toEqual({ data: { route: '/player' } })
    await r.send({ type: 'xtab-script:pageMessage', data: { from: 'page' } })
    expect(r.root.received).toEqual([{ from: 'page' }])
  })
})

describe('后台连接客户端', () => {
  function setupChrome() {
    const messages: any[] = []
    const sentToSw: any[] = []
    const listeners = { message: [] as Array<(message: any) => void>, disconnect: [] as Array<() => void> }
    const port = {
      sent: [] as any[],
      postMessage(message: any) {
        port.sent.push(message)
      },
      disconnect: vi.fn(() => {
        for (const listener of [...listeners.disconnect]) listener()
      }),
      onMessage: { addListener: (listener: (message: any) => void) => listeners.message.push(listener) },
      onDisconnect: { addListener: (listener: () => void) => listeners.disconnect.push(listener) },
      emit(message: any) {
        for (const listener of [...listeners.message]) listener(message)
      },
    }
    const chrome = {
      runtime: {
        id: 'ext-id',
        connect: vi.fn(() => port),
        sendMessage: vi.fn(async (message: any) => {
          sentToSw.push(message)
          if (message.action === 'ensure') return { ok: true, data: { state: 'running', startedAt: 10, error: '' } }
          if (message.action === 'stop') return { ok: true, data: { state: 'stopped', startedAt: 0, error: '' } }
          if (message.action === 'list') {
            return { ok: true, data: { supported: true, limit: 4, items: [] } }
          }
          return { ok: true, data: { itemId: message.itemId, autoStartEnabled: true } }
        }),
      },
    }
    ;(globalThis as any).chrome = chrome
    return { chrome, port, sentToSw }
  }

  it('连接、发送消息、接收回复/广播/状态、停止与释放', async () => {
    const { chrome, port, sentToSw } = setupChrome()
    const broadcasts: unknown[] = []
    const states: string[] = []
    const bridge = createBackgroundBridge('music', {
      onBroadcast: (data) => broadcasts.push(data),
      onState: (state) => states.push(state.state),
    })
    expect(await bridge.connect()).toEqual({ state: 'running', startedAt: 10, error: '' })
    expect(sentToSw[0]).toMatchObject({ type: 'backgroundRuntime', action: 'ensure', itemId: 'music', start: true })
    expect(chrome.runtime.connect).toHaveBeenCalledWith({ name: 'xtab-background-client:music' })
    expect(states).toEqual(['running'])

    const pending = bridge.post({ type: 'play' })
    const posted = port.sent.at(-1)
    expect(posted).toMatchObject({ kind: 'post', data: { type: 'play' } })
    port.emit({ kind: 'reply', requestId: posted.requestId, value: { ok: true } })
    await expect(pending).resolves.toEqual({ ok: true })

    port.emit({ kind: 'broadcast', data: { title: '歌' } })
    expect(broadcasts).toEqual([{ title: '歌' }])
    port.emit({ kind: 'state', state: 'stopped', startedAt: 0, error: '' })
    expect(states.at(-1)).toBe('stopped')

    await expect(bridge.post('x'.repeat(300 * 1024))).rejects.toThrow('256 KB')

    await bridge.connect()
    expect(await bridge.stop()).toEqual({ state: 'stopped', startedAt: 0, error: '' })
    expect(sentToSw.some((message) => message.action === 'stop')).toBe(true)

    bridge.dispose()
    expect(port.disconnect).toHaveBeenCalled()
  })

  it('非扩展环境拒绝后台运行请求', async () => {
    await expect(listBackgroundRuntimes()).rejects.toThrow('当前环境不支持后台运行')
  })
})

describe('同组件页面通道', () => {
  it('在页面之间广播普通 JSON，忽略自身消息并拒绝超限', async () => {
    const first: unknown[] = []
    const second: unknown[] = []
    const a = createPageChannel('item-1', (data) => first.push(data))
    const b = createPageChannel('item-1', (data) => second.push(data))
    a.start()
    b.start()
    a.post({ route: '/play' })
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(second).toEqual([{ route: '/play' }])
    expect(first).toEqual([])
    expect(() => a.post('x'.repeat(300 * 1024))).toThrow('256 KB')
    a.dispose()
    b.dispose()
  })
})
