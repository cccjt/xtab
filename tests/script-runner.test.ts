import { expect, it, vi } from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'
const flush = () => new Promise((resolve) => setImmediate(resolve))

it('公开静态入口和天气示例在真实 SDK 中声明动作，配置监听先于初读且业务数据不进配置', async () => {
  const ctx = vm.createContext({ window: {} })
  vm.runInContext(fs.readFileSync('site/assets/js/widget-doc-data.js', 'utf8'), ctx)
  const section = ctx.window.XTAB_WIDGET_DOC.find((section: any) => section.id === 'static-card')
  expect(section).toBeDefined()
  const examples = section.blocks.filter((block: any) => block.type === 'code')
  const entry = runner(); await entry.start(examples.find((block: any) => block.title === '静态入口：详情独立初始化').text)
  expect(entry.messages.find(m => m.value?.service === 'staticCard')?.value.params).toMatchObject({ mode: 'entry', action: { type: 'detail' } })
  const weather = runner(); await weather.start(examples.find((block: any) => block.title === '天气：沿用业务轮询，更新后再静态化').text.replace("const WEATHER_URL = '';", "const WEATHER_URL = 'https://weather.example.test/forecast';"))
  const storage = weather.messages.filter(m => m.value?.service === 'storage')
  expect(storage.map(m => m.value.params.action)).toEqual(['subscribe', 'get'])
  await weather.send({ type: 'xtab-script:serviceResult', id: storage[1].value.id, value: { city: '杭州' } })
  await flush()
  const poll = weather.messages.find(m => m.value?.service === 'poll' && m.value.params.action === 'register')
  expect(poll).toBeDefined()
  await weather.send({ type: 'xtab-script:pollData', taskId: poll.value.params.taskId, data: { temp: 26, condition: '多云' }, info: { updatedAt: 1000, fromCache: true } })
  await flush()
  expect(weather.root.textContent).toContain('26°C')
  expect(weather.messages.find(m => m.value?.service === 'staticCard')?.value.params.mode).toBe('ready')
  expect(weather.messages.some(m => m.value?.service === 'storage' && m.value.params.action === 'set')).toBe(false)
})

it('静态入口经宿主验证后受理，详情视图明确拒绝休眠声明', async () => {
  const r = runner()
  await r.start("GM_staticCard.entry({title:'天气',action:{type:'detail'}}).then(()=>root.accepted=true).catch(e=>root.error=e.message)")
  const request = r.messages.find(m => m.type === 'xtab-script:service' && m.value.service === 'staticCard')
  expect(request?.value.params).toMatchObject({ mode: 'entry', title: '天气', action: { type: 'detail' } })
  await r.send({ type: 'xtab-script:serviceResult', id: request.value.id, value: null })
  await flush(); expect(r.root.accepted).toBe(true)
  const detail = runner()
  await detail.start("GM_staticCard.ready({action:{type:'detail'}}).catch(e=>root.error=e.message)", undefined, 'detail')
  await flush(); expect(detail.root.error).toMatch(/卡片/)
  expect(detail.messages.some(m => m.value?.service === 'staticCard')).toBe(false)
})
it('媒体画面设置在create/load/setPicture透传且无效字段不会发起RPC', async () => {
  const r = runner()
  await r.start(`root.create=GM_createMedia;root.pending=GM_createMedia({url:'https://example.com/a.mp4',rect:{x:0,y:0,width:320,height:180},picture:{brightness:1.2,fit:'cover'}})`)
  let request = r.messages.filter(m => m.value?.service === 'media').at(-1).value
  expect(request.params.picture).toEqual({ brightness: 1.2, fit: 'cover' })
  await r.send({ type: 'xtab-script:serviceResult', id: request.id, value: { id: 'm1' } })
  const media = await r.root.pending
  const before = r.messages.length
  for (const picture of [null, [], { fit: 'stretch' }, { brightness: -1 }, { contrast: 3 }, { saturation: NaN }, { temperature: -2 }, { temperature: Infinity }, { aspect: '16:9' }, { contrast: '1' }]) {
    expect(() => media.setPicture(picture)).toThrow()
    expect(() => media.load('https://example.com/b.mp4', { picture })).toThrow()
    await expect(r.root.create({ url: 'https://example.com/a.mp4', rect: { x: 0, y: 0, width: 320, height: 180 }, picture })).rejects.toThrow()
  }
  expect(r.messages).toHaveLength(before)
  let pending = media.setPicture({ temperature: 0.5, saturation: 0 })
  request = r.messages.at(-1).value
  expect(request.params).toEqual({ action: 'picture', mediaId: 'm1', picture: { temperature: 0.5, saturation: 0 } })
  await r.send({ type: 'xtab-script:serviceResult', id: request.id, value: null }); await pending
  pending = media.load('https://example.com/b.mp4', { picture: { fit: 'fill' } })
  request = r.messages.at(-1).value
  expect(request.params.picture).toEqual({ fit: 'fill' })
  await r.send({ type: 'xtab-script:serviceResult', id: request.id, value: null }); await pending
})

it('内置 player 库绑定当前实例媒体、配置和销毁接口，不发起库下载', async () => {
  let sdk: any
  const controller = { ready: Promise.resolve() }, cleanup = vi.fn()
  const create = vi.fn((container, options, currentSdk) => { sdk = currentSdk; return controller })
  const r = runner(false, { XtabPlayer: { createPlayer: create } })
  await r.start(`(async()=>{root.library=await GM_loadLibrary('player');root.same=root.library===await GM_loadLibrary('player');root.player=root.library.createPlayer(root,{url:'https://example.com/a.mp4'});})().catch(e=>root.fail=e.message)`)
  expect(r.root.fail).toBeUndefined()
  expect(r.root.player).toBe(controller)
  expect(r.root.same).toBe(true)
  expect(create).toHaveBeenCalledWith(r.root, { url: 'https://example.com/a.mp4' }, sdk)
  expect(r.messages.some(m => m.value?.service === 'fetch' || m.value?.service === 'file')).toBe(false)
  const write = sdk.storage.setItem('player:settings', { volume: 0.5 })
  let request = r.messages.at(-1).value
  expect(request.params).toMatchObject({ kind: 'config', action: 'set', key: 'player:settings', value: { volume: 0.5 } })
  await r.send({ type: 'xtab-script:serviceResult', id: request.id, value: null }); await write
  const media = sdk.createMedia({ url: 'https://example.com/a.mp4', rect: { x: 0, y: 0, width: 320, height: 180 }, pauseIndicator: true })
  request = r.messages.at(-1).value
  expect(request.params).toMatchObject({ action: 'create', pauseIndicator: true })
  await r.send({ type: 'xtab-script:serviceResult', id: request.id, value: { id: 'm1' } })
  const handle = await media
  expect(() => handle.load('https://example.com/b.mp4', { pauseIndicator: 'yes' })).toThrow('参数')
  const load = handle.load('https://example.com/b.mp4', { pauseIndicator: false })
  request = r.messages.at(-1).value
  expect(request.params).toMatchObject({ action: 'load', pauseIndicator: false })
  await r.send({ type: 'xtab-script:serviceResult', id: request.id, value: null }); await load
  sdk.onDispose(cleanup)
  const cancelled = vi.fn(); sdk.onDispose(cancelled)()
  await r.send({ type: 'xtab-script:dispose' })
  expect(cleanup).toHaveBeenCalledOnce()
  expect(cancelled).not.toHaveBeenCalled()
  expect(() => r.root.library.createPlayer(r.root, {})).toThrow()
})

it('内置 player 库在后台和资源缺失时明确拒绝', async () => {
  for (const view of ['background', 'card']) {
    const r = runner()
    await r.start(`GM_loadLibrary('player').catch(e=>root.fail=e.message)`, undefined, view)
    expect(r.root.fail).toMatch(view === 'background' ? /后台/ : /播放器库/)
    expect(r.messages.some(m => m.value?.service === 'file')).toBe(false)
  }
})

it('GM_ui 按需共享内置库，同步主题并随沙箱销毁', async () => {
  const ui = { register: vi.fn(), install: vi.fn(), enhance: vi.fn(), setTheme: vi.fn(), dispose: vi.fn() }
  const create = vi.fn(() => ui)
  const r = runner(false, { XtabWidgetUI: { createWidgetUI: create } })
  await r.start('GM_ui.register();GM_ui.enhance(root);root.library=GM_ui;')
  expect(create).toHaveBeenCalledTimes(1)
  expect(ui.register).toHaveBeenCalledTimes(1)
  expect(ui.enhance).toHaveBeenCalledWith(r.root)
  await r.send({ type: 'xtab-script:layout', layout: { size: '2x2', theme: 'dark' } })
  expect(ui.setTheme).toHaveBeenLastCalledWith('dark')
  await r.send({ type: 'xtab-script:dispose' })
  expect(ui.dispose).toHaveBeenCalledTimes(1)
  expect(() => r.root.library.register()).toThrow()
})

it('后台明确拒绝 UI，未使用 UI 的脚本不初始化组件库', async () => {
  const create = vi.fn()
  const r = runner(false, { XtabWidgetUI: { createWidgetUI: create } })
  await r.start('try{GM_ui.register()}catch(e){root.error=e.message}', undefined, 'background')
  expect(r.root.error).toMatch(/后台/)
  expect(create).not.toHaveBeenCalled()
  const plain = runner(false, { XtabWidgetUI: { createWidgetUI: create } })
  await plain.start('root.ok=true')
  expect(create).not.toHaveBeenCalled()
})

it('GM_ui 消息、通知和加载提示共用内置库，不经过服务 RPC', async () => {
  const handle = { update: vi.fn(), close: vi.fn() }
  const message = Object.assign(vi.fn(() => handle), { success: vi.fn(() => handle) })
  const ui = { message, notification: vi.fn(() => handle), loading: vi.fn(() => handle), dispose: vi.fn() }
  const r = runner(false, { XtabWidgetUI: { createWidgetUI: () => ui } })
  await r.start(`GM_ui.message.success('已保存');GM_ui.notification({title:'通知',message:'完成'});const h=GM_ui.loading('加载');h.update('即将完成');h.close();`)
  expect(message.success).toHaveBeenCalledWith('已保存')
  expect(ui.notification).toHaveBeenCalledWith({ title: '通知', message: '完成' })
  expect(ui.loading).toHaveBeenCalledWith('加载')
  expect(handle.update).toHaveBeenCalledWith('即将完成')
  expect(handle.close).toHaveBeenCalledOnce()
  expect(r.messages.some(m => m.type === 'xtab-script:service')).toBe(false)
})

it('GM_getLocation 通过只读定位 RPC 交付当前城市', async () => {
  const runtime = runner()
  await runtime.start('GM_getLocation().then(value=>{root.location=value;});')
  const message = runtime.messages.find((item) => item.type === 'xtab-script:service' && item.value.service === 'location')
  expect(message).toBeDefined()
  await runtime.send({ type: 'xtab-script:serviceResult', id: message.value.id, value: { status: 'unavailable', city: null } })
  await flush()
  expect(runtime.root.location).toEqual({ status: 'unavailable', city: null })
})

it('详情关闭前等待异步保存，失败回执不销毁沙箱且可重试', async () => {
  const r = runner()
  await r.start(
    `root.attempt=0;GM_onBeforeDetailClose(async()=>{root.attempt++;await GM_cloudStorage.setItem('settings',{attempt:root.attempt});});`,
    undefined,
    'detail',
  )
  expect(r.messages.some((m) => m.type === 'xtab-script:detailCloseGuard' && m.value.enabled)).toBe(true)
  const first = r.send({ type: 'xtab-script:beforeDetailClose', token: 'first' })
  await flush()
  const save = r.messages.filter((m) => m.type === 'xtab-script:service').at(-1)
  expect(save.value.service).toBe('storage')
  expect(r.messages.some((m) => m.type === 'xtab-script:detailCloseResult')).toBe(false)
  await r.send({ type: 'xtab-script:serviceResult', id: save.value.id, error: '云端不可用' })
  await first
  expect(r.messages.filter((m) => m.type === 'xtab-script:detailCloseResult').at(-1).value).toEqual({ token: 'first', error: '云端不可用' })
  const retry = r.send({ type: 'xtab-script:beforeDetailClose', token: 'retry' })
  await flush()
  await r.send({
    type: 'xtab-script:serviceResult',
    id: r.messages.filter((m) => m.type === 'xtab-script:service').at(-1).value.id,
    value: null,
  })
  await retry
  expect(r.messages.filter((m) => m.type === 'xtab-script:detailCloseResult').at(-1).value).toEqual({ token: 'retry' })
  expect(r.root.attempt).toBe(2)
})

it('关闭前监听可取消，非详情视图不能注册', async () => {
  const r = runner()
  await r.start(`const off=GM_onBeforeDetailClose(()=>{});off();`, undefined, 'detail')
  expect(r.messages.filter((m) => m.type === 'xtab-script:detailCloseGuard').map((m) => m.value.enabled)).toEqual([true, false])
  const card = runner()
  await card.start(`try{GM_onBeforeDetailClose(()=>{});}catch(e){root.error=e.message;}`)
  expect(card.root.error).toMatch(/详情/)
})
it('GM_cloudStorage 配置与备忘录专用正文接口隔离，并支持变更监听', async () => {
  const runtime = runner()
  await runtime.start(
    `root.supported=typeof GM_cloudStorage.getItem==='function'&&typeof notesStorage.getItem==='function'&&typeof GM_notes==='undefined';GM_cloudStorage.onChange(event=>{root.changed=event;});notesStorage.onChange(event=>{root.notesChanged=event;});void GM_cloudStorage.getItem('preferences');void notesStorage.getItem('notes:v1');`,
  )
  expect(runtime.root.supported).toBe(true)
  const requests = runtime.messages.filter((message) => message.type === 'xtab-script:service').map((message) => message.value)
  expect(requests.some((message) => message.service === 'storage' && message.params?.kind === 'config')).toBe(true)
  expect(requests.some((message) => message.service === 'storage' && message.params?.kind === 'notes')).toBe(true)
  await runtime.send({ type: 'xtab-script:storageChange', kind: 'config', event: { key: 'preferences', remote: true } })
  expect(runtime.root.changed).toEqual({ key: 'preferences', remote: true })
  expect(runtime.root.notesChanged).toBeUndefined()
  await runtime.send({ type: 'xtab-script:storageChange', kind: 'notes', event: { key: 'notes:v1', remote: false } })
  expect(runtime.root.notesChanged).toEqual({ key: 'notes:v1', remote: false })
  expect(runtime.root.changed).toEqual({ key: 'preferences', remote: true })
})

it('组件内部到达滚动边界后把滚轮和触摸增量转交宿主', async () => {
  const r = runner(false, { getComputedStyle: () => ({ overflowY: 'visible' }) })
  await r.start('root.ready=1')
  const wheel = {
    deltaY: 120,
    deltaX: 0,
    ctrlKey: false,
    defaultPrevented: false,
    target: { nodeType: 1, parentElement: null },
    preventDefault() {
      this.defaultPrevented = true
    },
  }
  r.fire('wheel', wheel)
  expect(wheel.defaultPrevented).toBe(true)
  expect(r.messages.filter((m) => m.type === 'xtab-script:gesture').at(-1)?.value).toMatchObject({
    kind: 'wheel',
    phase: 'move',
    deltaY: 120,
  })
  r.fire('touchstart', { touches: [{ clientY: 300 }] })
  const move = {
    touches: [{ clientY: 220 }],
    defaultPrevented: false,
    target: { nodeType: 1, parentElement: null },
    preventDefault() {
      this.defaultPrevented = true
    },
  }
  r.fire('touchmove', move)
  expect(move.defaultPrevented).toBe(true)
  expect(r.messages.filter((m) => m.type === 'xtab-script:gesture').at(-1)?.value).toMatchObject({
    kind: 'pan',
    phase: 'move',
    deltaY: 80,
  })
  r.fire('touchend', {})
  expect(r.messages.filter((m) => m.type === 'xtab-script:gesture').at(-1)?.value).toMatchObject({ kind: 'pan', phase: 'end' })
})

it('组件内部还有可滚动区域时滚轮不被宿主接管', async () => {
  const r = runner(false, { getComputedStyle: () => ({ overflowY: 'auto' }) })
  await r.start('root.ready=1')
  const scroller = { nodeType: 1, scrollHeight: 1000, clientHeight: 400, scrollTop: 100, parentElement: null }
  const inner = { nodeType: 1, scrollHeight: 0, clientHeight: 0, parentElement: scroller }
  let prevented = false
  r.fire('wheel', {
    deltaY: 120,
    deltaX: 0,
    ctrlKey: false,
    defaultPrevented: false,
    target: inner,
    preventDefault() {
      prevented = true
    },
  })
  expect(prevented).toBe(false)
  expect(r.messages.some((m) => m.type === 'xtab-script:gesture')).toBe(false)
})

function runner(debug = false, extraContext: Record<string, unknown> = {}) {
  const messages: any[] = [],
    handlers: Record<string, Function> = {},
    docHandlers: Record<string, Function[]> = {},
    dispatched: any[] = [],
    root: any = { style: {} }
  const parent = { postMessage: (data: any) => messages.push(data) }
  const window: any = {
    addEventListener: (type: string, fn: Function) => {
      handlers[type] = fn
    },
  }
  const document: any = {
    addEventListener(type: string, fn: Function) {
      ;(docHandlers[type] ||= []).push(fn)
    },
    dispatchEvent(event: any) {
      dispatched.push(event)
      for (const fn of docHandlers[event.type] || []) fn(event)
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
    ...extraContext,
  })
  vm.runInContext(fs.readFileSync('native/script-runner.js', 'utf8'), ctx)
  const send = (data: any) => handlers.message!({ source: parent, data: { run: 'r', ...data } })
  return {
    messages,
    document,
    root,
    send,
    dispatched,
    /** 触发沙箱内的右键事件：先走 window 捕获监听，再交给组件文档监听，返回默认行为是否被阻止。 */
    async contextmenu(target: any, component?: (event: any) => void) {
      let prevented = false,
        stopped = false
      const event: any = {
        target,
        defaultPrevented: false,
        clientX: 12,
        clientY: 34,
        preventDefault() {
          prevented = true
          this.defaultPrevented = true
        },
        stopPropagation() {
          stopped = true
        },
        stopImmediatePropagation() {
          stopped = true
        },
      }
      handlers.contextmenu?.(event)
      if (!stopped) {
        component?.(event)
        for (const fn of docHandlers.contextmenu || []) fn(event)
      }
      await Promise.resolve()
      return prevented
    },
    /** 模拟真实点击/键盘手势，供 GM_openURL 的用户手势校验通过。 */
    gesture(type = 'click') {
      for (const fn of docHandlers[type] || []) fn({ type, isTrusted: true })
    },
    /** 触发沙箱窗口事件，用于验证滚轮/触摸边界转发。 */
    fire(type: string, event: any) {
      const fn = handlers[type]
      if (!fn) throw Error('未注册事件：' + type)
      return fn(event)
    },
    async start(code: string, layout: any = { size: '2x2', theme: 'light' }, view = 'card', extra: Record<string, unknown> = {}) {      await send({
        type: 'xtab-script:init',
        code,
        metadata: { name: '测试', description: '测试' },
        initialData: {},
        layout,
        view,
        preview: debug,
        debug,
        ...extra,
      })
      await flush()
    },
  }
}

it('后台 rAF 停止时仍确认稳定内容，尺寸恢复也会重新检查首帧', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  try {
    let resize: Function = () => {}, width = 0
    const r = runner(false, {
      MutationObserver: class { observe() {} disconnect() {} },
      ResizeObserver: class { constructor(fn: Function) { resize = fn } observe() {} disconnect() {} },
      requestAnimationFrame: () => 1, cancelAnimationFrame() {},
      getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1', getPropertyValue: () => '' }),
    })
    r.root.childNodes = [{ nodeType: 1, localName: 'div', getBoundingClientRect: () => ({ width, height: 140 }), childNodes: [{ nodeType: 3, textContent: '已加载' }] }]
    await r.start('', undefined, 'detail')
    await vi.advanceTimersByTimeAsync(1000)
    expect(r.messages.some(m => m.type === 'xtab-script:viewPainted')).toBe(false)
    width = 300; resize()
    await vi.advanceTimersByTimeAsync(1000)
    expect(r.messages.filter(m => m.type === 'xtab-script:viewPainted')).toHaveLength(1)
    await r.send({ type: 'xtab-script:dispose' })
    expect(vi.getTimerCount()).toBe(0)
  } finally { vi.useRealTimers() }
})

it('后台停止绘制回调时采集不会超时退成通用入口', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  try {
    const r = runner(false, { requestAnimationFrame: () => 1, cancelAnimationFrame() {}, getComputedStyle: () => ({ display: 'block', visibility: 'visible', getPropertyValue: () => '' }) })
    Object.assign(r.root, { nodeType: 1, localName: 'main', attributes: [], querySelector: () => null, getBoundingClientRect: () => ({ width: 300, height: 140 }), childNodes: [{ nodeType: 3, textContent: '真实内容' }] })
    await r.start('', undefined, 'card')
    await r.send({ type: 'xtab-script:staticCapture', token: 'hidden', mode: 'auto' })
    await vi.advanceTimersByTimeAsync(1000)
    expect(r.messages.find(m => m.type === 'xtab-script:staticCapture')?.value.card.tree.children).toEqual(['真实内容'])
    await r.send({ type: 'xtab-script:dispose' })
    expect(vi.getTimerCount()).toBe(0)
  } finally { vi.useRealTimers() }
})

it('详情可见首屏跨两帧交接，隐藏或空内容不误报，销毁后停止观察', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  let mutation: Function = () => {}
  const frames: Function[] = []
  const disconnect = vi.fn()
  const r = runner(false, {
    MutationObserver: class {
      constructor(fn: Function) {
        mutation = fn
      }
      observe() {}
      disconnect = disconnect
    },
    requestAnimationFrame: (fn: Function) => {
      frames.push(fn)
      return frames.length
    },
    cancelAnimationFrame() {},
    getComputedStyle: (node: any) => ({
      getPropertyValue: () => '',
      display: node.hidden ? 'none' : 'block',
      visibility: 'visible',
      opacity: '1',
    }),
  })
  r.root.childNodes = []
  r.root.querySelectorAll = () => []
  r.root.getBoundingClientRect = () => ({ width: 300, height: 140 })
  await r.start('', undefined, 'detail')
  await vi.advanceTimersByTimeAsync(200)
  expect(r.messages.some((m) => m.type === 'xtab-script:ready')).toBe(true)
  expect(r.messages.some((m) => m.type === 'xtab-script:viewPainted')).toBe(false)
  // 空壳和隐藏内容不能撤掉快照，第二帧前内容消失也不能误报。
  r.root.childNodes = [{ nodeType: 1, localName: 'div', hidden: true, childNodes: [{ nodeType: 3, textContent: '隐藏内容' }] }]
  mutation()
  await vi.advanceTimersByTimeAsync(100)
  frames.shift()?.()
  frames.shift()?.()
  expect(r.messages.some((m) => m.type === 'xtab-script:viewPainted')).toBe(false)
  r.root.childNodes = [{ nodeType: 1, localName: 'div', childNodes: [] }]
  mutation()
  await vi.advanceTimersByTimeAsync(100)
  frames.shift()?.()
  frames.shift()?.()
  expect(r.messages.some((m) => m.type === 'xtab-script:viewPainted')).toBe(false)
  r.root.childNodes = [{ nodeType: 3, textContent: '内容' }]
  mutation()
  await vi.advanceTimersByTimeAsync(100)
  frames.shift()?.()
  expect(r.messages.some((m) => m.type === 'xtab-script:viewPainted')).toBe(false)
  r.root.childNodes = []
  frames.shift()?.()
  expect(r.messages.some((m) => m.type === 'xtab-script:viewPainted')).toBe(false)
  r.root.childNodes = [{ nodeType: 3, textContent: '内容' }]
  mutation()
  await vi.advanceTimersByTimeAsync(200)
  frames.shift()?.()
  frames.shift()?.()
  expect(r.messages.filter((m) => m.type === 'xtab-script:viewPainted')).toHaveLength(1)
  await r.send({ type: 'xtab-script:dispose' })
  mutation()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(disconnect).toHaveBeenCalled()
  expect(r.messages.some((m) => m.type === 'xtab-script:snapshot')).toBe(false)
  vi.useRealTimers()
})

it('只按请求采集白名单节点，保留原位图，输入区阻止休眠且不生成 Canvas', async () => {
  const draw = vi.fn()
  const r = runner(false, { TextEncoder, getComputedStyle: () => ({ display: 'block', visibility: 'visible', getPropertyValue: () => '' }) })
  Object.assign(r.root, { nodeType: 1, localName: 'main', attributes: [], querySelector: () => null, getBoundingClientRect: () => ({ width: 300, height: 140 }), childNodes: [{ nodeType: 3, textContent: '晴' }, { nodeType: 1, localName: 'img', complete: true, naturalWidth: 20, src: 'data:image/png;base64,aGVsbG8=', childNodes: [] }] })
  const create = r.document.createElement
  r.document.createElement = (name: string) => { if (name === 'canvas') draw(); return create(name) }
  await r.start('', undefined, 'card')
  expect(r.messages.some(m => m.type === 'xtab-script:staticCapture')).toBe(false)
  await r.send({ type: 'xtab-script:staticCapture', token: 'a' })
  const captured = r.messages.find(m => m.type === 'xtab-script:staticCapture')
  expect(captured.value.card.tree.children[1].attrs.src).toBe('data:image/png;base64,aGVsbG8=')
  expect(draw).not.toHaveBeenCalled()
  r.root.querySelector = () => ({ tagName: 'INPUT' })
  await r.send({ type: 'xtab-script:staticCapture', token: 'b' })
  expect(r.messages.at(-1).value).toMatchObject({ token: 'b', error: expect.stringContaining('交互') })
})

it('默认冻结允许销毁旧卡片通知监听，但仍拒绝复制输入内容', async () => {
  const r=runner(false,{TextEncoder,getComputedStyle:()=>({display:'block',visibility:'visible',getPropertyValue:()=>''})})
  Object.assign(r.root,{nodeType:1,localName:'main',querySelector:()=>null,getBoundingClientRect:()=>({width:300,height:140}),childNodes:[{nodeType:3,textContent:'卡片'}]})
  await r.start('GM_onDetailClose(()=>{})',undefined,'card')
  await r.send({type:'xtab-script:staticCapture',token:'auto',mode:'auto'})
  expect(r.messages.at(-1).value.card).toBeDefined()
  r.root.querySelector=()=>({tagName:'INPUT'})
  await r.send({type:'xtab-script:staticCapture',token:'input',mode:'auto'})
  expect(r.messages.at(-1).value.error).toContain('交互')
})

it('大型月历样式去重后可采集，业务读取未结束的拒绝允许稍后重试', async () => {
  const r = runner(false, {TextEncoder, getComputedStyle: () => ({display:'block',visibility:'visible',getPropertyValue:(key:string)=> key==='font-family'||key==='font-variant'?'x'.repeat(900):''})})
  Object.assign(r.root,{nodeType:1,localName:'main',querySelector:()=>null,getBoundingClientRect:()=>({width:360,height:170}),childNodes:Array.from({length:200},()=>({nodeType:1,localName:'span',childNodes:[{nodeType:3,textContent:'21'}]}))})
  await r.start('GM_cloudStorage.getItem("preferences")', undefined, 'card')
  await r.send({type:'xtab-script:staticCapture',token:'busy',mode:'cover'})
  expect(r.messages.at(-1).value.retryable).toBe(true)
  const request=r.messages.find(m=>m.value?.service==='storage')
  await r.send({type:'xtab-script:serviceResult',id:request.value.id,value:null})
  await r.send({type:'xtab-script:staticCapture',token:'ready',mode:'cover'})
  expect(r.messages.at(-1).value.error).toBeUndefined()
  expect(JSON.stringify(r.messages.at(-1).value.card).length).toBeLessThan(50000)
})

it('初始化标记等待结束后再采集，不立即冻结加载画面', async () => {
 const r=runner(false,{getComputedStyle:()=>({display:'block',visibility:'visible',getPropertyValue:()=>''})})
 let busy=true
 Object.assign(r.root,{nodeType:1,localName:'main',matches:(selector:string)=>busy&&selector.includes('data-xtab-loading'),querySelector:()=>null,getBoundingClientRect:()=>({width:300,height:140}),childNodes:[{nodeType:3,textContent:'新闻'}]})
 await r.start('',undefined,'card');await r.send({type:'xtab-script:staticCapture',token:'busy',mode:'auto'})
 expect(r.messages.at(-1).value).toMatchObject({retryable:true})
 busy=false;await r.send({type:'xtab-script:staticCapture',token:'ready',mode:'auto'})
 expect(r.messages.at(-1).value.card).toBeDefined()
})

it('静态按钮保留自动宽度，避免计算样式小数截断使中文标题多换一行', async () => {
  const r=runner(false,{TextEncoder,getComputedStyle:()=>({display:'block',visibility:'visible',getPropertyValue:(key:string)=>key==='width'?'102.984px':''})})
  const button={nodeType:1,localName:'button',computedStyleMap:()=>new Map([['width',{value:'auto'}]]),childNodes:[{nodeType:3,textContent:'2026年12月'}]}
  Object.assign(r.root,{nodeType:1,localName:'main',querySelector:()=>null,getBoundingClientRect:()=>({width:360,height:170}),childNodes:[button]})
  await r.start('',undefined,'card');await r.send({type:'xtab-script:staticCapture',token:'width',mode:'cover'})
  const value=r.messages.at(-1).value.card
  expect(value.styles[value.tree.children[0].style].width).toBe('auto')
})

it('字体与绘制等待期间新增私密区域，最终采集仍拒绝保存', async () => {
  const frames: Function[] = []
  const r = runner(false, { TextEncoder, requestAnimationFrame: (fn: Function) => frames.push(fn), getComputedStyle: () => ({ display: 'block', visibility: 'visible', getPropertyValue: () => '' }) })
  Object.assign(r.root, { nodeType: 1, localName: 'main', attributes: [], querySelector: () => null, getBoundingClientRect: () => ({ width: 300, height: 140 }), childNodes: [{ nodeType: 3, textContent: '原内容' }] })
  await r.start('', undefined, 'card')
  await r.send({ type: 'xtab-script:staticCapture', token: 'private' })
  r.root.querySelector = () => ({ dataset: { xtabPrivate: '' } })
  frames.shift()?.(); frames.shift()?.(); await flush()
  expect(r.messages.at(-1).value).toMatchObject({ token: 'private', error: expect.stringContaining('私密') })
})

it('准备 Vue 与宿主读缓存并行；初始化复用在途依赖且依赖完成前不运行组件', async () => {
  const r = runner()
  const scripts: any[] = []
  r.document.head.append = (node: any) => {
    if (node.src) scripts.push(node)
  }
  await r.send({ type: 'xtab-script:prepare', vue: true })
  expect(scripts).toHaveLength(1)
  expect(r.messages.some((m) => m.type === 'xtab-script:ready')).toBe(false)
  const started = r.start('root.executed=true', undefined, 'card', { metadata: { vue: true } })
  expect(r.root.executed).toBeUndefined()
  expect(scripts).toHaveLength(1)
  scripts[0].onload()
  await started
  expect(r.root.executed).toBe(true)
})

it('预加载 Vue 失败会由初始化报告，组件不会提前执行', async () => {
  const r = runner()
  const scripts: any[] = []
  r.document.head.append = (node: any) => {
    if (node.src) scripts.push(node)
  }
  await r.send({ type: 'xtab-script:prepare', vue: true })
  scripts[0].onerror()
  await r.start('root.executed=true', undefined, 'card', { metadata: { vue: true } })
  expect(r.root.executed).toBeUndefined()
  expect(r.messages.some((message) => message.type === 'xtab-script:error')).toBe(true)
  expect(scripts).toHaveLength(1)
})

it('无需 Vue 的准备消息不加载库', async () => {
  const r = runner()
  const append = vi.fn()
  r.document.head.append = append
  await r.send({ type: 'xtab-script:prepare', vue: false })
  expect(append).not.toHaveBeenCalled()
})
it('宿主稳定视口内的卡片不随浮层开关重新布局，详情和独立页恢复正常尺寸', async () => {
  const r = runner()
  const layout = {
    size: '1x7',
    theme: 'light',
    stableViewport: true,
    viewport: { width: 1200, height: 800 },
    cardBounds: { x: 250, y: 180, width: 600, height: 80 },
  }
  await r.start('root.ready=true', layout)
  const cardStyle = { position: 'absolute', left: '250px', top: '180px', width: '600px', height: '80px' }
  expect(r.root.style).toMatchObject(cardStyle)
  await r.send({ type: 'xtab-script:layout', layout: { ...layout, floating: true } })
  expect(r.root.style).toMatchObject(cardStyle)
  await r.send({ type: 'xtab-script:layout', layout })
  expect(r.root.style).toMatchObject(cardStyle)
  await r.send({ type: 'xtab-script:view', view: 'detail' })
  expect(r.root.style).toMatchObject({ left: '', top: '', width: '100%', height: '100%' })
  await r.send({ type: 'xtab-script:view', view: 'card' })
  expect(r.root.style).toMatchObject(cardStyle)
  const page = runner()
  await page.start('root.ready=true', layout, 'page')
  expect(page.root.style).toMatchObject({ left: '', top: '', width: '100%', height: '100%' })
})
it('组件内默认禁止浏览器原生右键菜单，输入框与组件自行阻止传播也不例外', async () => {
  const r = runner()
  await r.start('root.ready=1')
  // 输入框与普通区域都阻止浏览器原生菜单；组件未自行处理时，卡片视图仍通知宿主显示组件菜单。
  expect(await r.contextmenu({ closest: () => ({}) })).toBe(true)
  expect(await r.contextmenu({ closest: () => null })).toBe(true)
  expect(r.messages.filter((m) => m.type === 'xtab-script:context').map((m) => m.value)).toEqual([
    { x: 12, y: 34 },
    { x: 12, y: 34 },
  ])
  // 组件自行 preventDefault 或停止传播视为已处理，不再弹出宿主组件菜单。
  expect(await r.contextmenu({ closest: () => null }, (event) => event.preventDefault())).toBe(true)
  expect(await r.contextmenu({ closest: () => null }, (event) => event.stopPropagation())).toBe(true)
  expect(r.messages.filter((m) => m.type === 'xtab-script:context')).toHaveLength(2)
})

it('组件自身右键监听仍收到事件并可弹出自绘菜单', async () => {
  const r = runner()
  await r.start("root.menu=false;document.addEventListener('contextmenu',event=>{root.menu=true;event.preventDefault();})")
  expect(await r.contextmenu({ closest: () => null })).toBe(true)
  expect(r.root.menu).toBe(true)
  expect(r.messages.some((m) => m.type === 'xtab-script:context')).toBe(false)
})

it('浮层外点击由宿主转来合成事件，组件按外部点击关闭下拉', async () => {
  const r = runner()
  await r.start("root.closed=0;document.addEventListener('pointerdown',()=>{root.closed++})")
  await r.send({ type: 'xtab-script:outside' })
  expect(r.dispatched.map((event) => event.type)).toEqual(['pointerdown'])
  expect(r.root.closed).toBe(1)
})

it('布局更新保留实例并实时通知尺寸和主题，取消监听后不再回调', async () => {
  const r = runner()
  await r.start('root.info=GM_info;root.events=[];root.card=GM_getCard();root.stop=GM_onLayoutChange(v=>root.events.push(v));root.started=1')
  expect(r.root.info.size).toBe('2x2')
  expect(r.root.card.layout).toMatchObject({
    size: '2x2',
    rows: 2,
    columns: 2,
    renderedRows: 2,
    renderedColumns: 2,
    width: 0,
    height: 0,
    cell: 0,
    gap: 0,
    rowGap: 0,
    compressed: false,
  })
  await r.send({ type: 'xtab-script:layout', layout: { size: '1x2', theme: 'dark' } })
  expect(r.root.info.size).toBe('1x2')
  expect(r.root.info.theme).toBe('dark')
  expect(r.root.events).toEqual([
    {
      size: '1x2',
      theme: 'dark',
      rows: 1,
      columns: 2,
      renderedRows: 1,
      renderedColumns: 2,
      width: 0,
      height: 0,
      cell: 0,
      gap: 0,
      rowGap: 0,
      compressed: false,
    },
  ])
  r.root.stop()
  await r.send({ type: 'xtab-script:layout', layout: { size: '2x4', theme: 'light' } })
  expect(r.root.events).toHaveLength(1)
  expect(r.root.started).toBe(1)
})
it('卡片句柄的 layout 提供实际行列、像素尺寸与压缩状态', async () => {
  const r = runner()
  await r.start('root.read=()=>GM_getCard().layout;root.first=root.read();root.frozen=Object.isFrozen(root.first)')
  expect(r.root.first).toMatchObject({ size: '2x2', rows: 2, columns: 2, renderedColumns: 2, compressed: false })
  expect(r.root.frozen).toBe(true)
  await r.send({
    type: 'xtab-script:layout',
    layout: {
      size: '2x4',
      theme: 'light',
      rows: 2,
      columns: 4,
      renderedRows: 2,
      renderedColumns: 3,
      width: 268,
      height: 156,
      cell: 76,
      gap: 20,
      rowGap: 20,
      compressed: true,
    },
  })
  expect(r.root.read()).toEqual({
    size: '2x4',
    theme: 'light',
    rows: 2,
    columns: 4,
    renderedRows: 2,
    renderedColumns: 3,
    width: 268,
    height: 156,
    cell: 76,
    gap: 20,
    rowGap: 20,
    compressed: true,
  })
})
it('自定义详情尺寸和标题选项经 RPC 传递，全屏独立操作', async () => {
  const r = runner()
  await r.start('GM_openDetail({width:1080,height:720,header:false,radius:22});GM_setDetailFullscreen(true)')
  const calls = r.messages.filter((m) => m.value?.service === 'detail').map((m) => m.value.params)
  expect(calls).toEqual([{ view: 'detail', options: { width: 1080, height: 720, header: false, radius: 22 } }, { fullscreen: true }])
})
it('打开时全屏与局部详情设置通过同一详情服务传递', async () => {
  const r = runner()
  await r.start('GM_openDetail({fullscreen:true,header:false});GM_setDetailOptions({width:900})')
  const calls = r.messages.filter((m) => m.value?.service === 'detail').map((m) => m.value.params)
  expect(calls).toEqual([
    { view: 'detail', options: { fullscreen: true, header: false } },
    { action: 'update', options: { width: 900 } },
  ])
})
it('GM_openDetailForm 卡片打开、详情导航，独立页和后台拒绝', async () => {
  const r = runner()
  await r.start(
    `root.opened=GM_openDetailForm('pip',{width:800,height:600,data:{fromOption:true}});GM_openDetailForm('popup',{title:'播放'},{text:'hello'});GM_openDetailForm('dialog');`,
  )
  expect(r.messages.filter((m) => m.value?.service === 'detail').map((m) => m.value.params)).toEqual([
    { view: 'detail', form: 'pip', options: { width: 800, height: 600 }, data: { fromOption: true } },
    { view: 'detail', form: 'popup', options: { title: '播放' }, data: { text: 'hello' } },
    { view: 'detail', form: 'dialog', options: {} },
  ])
  const bad = runner()
  await bad.start(
    `root.errors=[];for(const args of [['tab'],['pip','bad'],['popup',[]],['pip',null]]){try{GM_openDetailForm(...args)}catch(e){root.errors.push(e.message)}}`,
  )
  expect(bad.root.errors).toEqual([
    '详情形态无效，仅支持 dialog、pip 或 popup',
    '详情选项必须为对象',
    '详情选项必须为对象',
    '详情选项必须为对象',
  ])
  expect(bad.messages.some((m) => m.value?.service === 'detail')).toBe(false)
  const detail = runner()
  await detail.start(`GM_openDetailForm('pip',{title:'预览'},{file:'a.txt'})`, undefined, 'detail')
  expect(detail.messages.find((m) => m.value?.service === 'detail')?.value.params).toMatchObject({form:'pip',data:{file:'a.txt'}})
  for(const view of ['page','background']){
    const other=runner();await other.start(`try{GM_openDetailForm('pip')}catch(e){root.error=e.message}`,undefined,view)
    expect(other.root.error).toMatch(/卡片或详情/)
    expect(other.messages.some((m)=>m.value?.service==='detail')).toBe(false)
  }
})
it('详情打开与关闭通过参数传递内存数据，卡片监听回调可取消', async () => {
  const r = runner()
  await r.start(
    'root.received=[];root.detail=GM_info.detailData;root.off=GM_onDetailClose(v=>root.received.push(v));GM_openDetail({width:900},{text:"hello",n:1});GM_openDetail({data:{fromOption:true}});GM_closeDetail({result:"ok"})',
  )
  const calls = r.messages.filter((m) => m.value?.service === 'detail').map((m) => m.value.params)
  expect(calls).toEqual([
    { view: 'detail', options: { width: 900 }, data: { text: 'hello', n: 1 } },
    { view: 'detail', options: {}, data: { fromOption: true } },
    { view: 'card', data: { result: 'ok' } },
  ])
  expect(r.root.detail).toBe(null)
  await r.send({ type: 'xtab-script:detailClose', data: { result: 'back' } })
  await r.send({ type: 'xtab-script:detailClose', data: null })
  expect(r.root.received).toEqual([{ result: 'back' }, null])
  r.root.off()
  await r.send({ type: 'xtab-script:detailClose', data: { result: 'after' } })
  expect(r.root.received).toHaveLength(2)
  expect(r.messages.filter((m) => m.value?.service === 'storage')).toEqual([])
})
it('详情读取 GM_info.detailData，可更新并随关闭回传数据', async () => {
  const r = runner()
  await r.start(
    'root.detailData=GM_info.detailData;root.bad=(()=>{try{GM_onDetailClose(()=>{})}catch(e){return e.message}})();GM_setDetailData({updated:1});GM_closeDetail({done:true})',
    undefined,
    'detail',
    { detailData: { text: 'hello', result: '译文' } },
  )
  expect(r.root.detailData).toEqual({ text: 'hello', result: '译文' })
  expect(r.root.bad).toMatch(/卡片/)
  expect(r.messages.filter((m) => m.value?.service === 'detail').map((m) => m.value.params)).toEqual([
    { action: 'data', data: { updated: 1 } },
    { view: 'card', data: { done: true } },
  ])
  const card = runner()
  await card.start('root.bad=(()=>{try{GM_setDetailData({x:1})}catch(e){return e.message}})()')
  expect(card.root.bad).toMatch(/详情/)
})
it('打开网页默认新标签页，传 newTab:false 改为当前标签页', async () => {
  const r = runner()
  await r.start('root.open=(url, options)=>GM_openURL(url, options)')
  r.gesture()
  r.root.open('https://www.baidu.com/s?wd=a')
  r.gesture()
  r.root.open('https://www.baidu.com/s?wd=b', { newTab: false })
  expect(r.messages.filter((m) => m.type === 'xtab-script:open').map((m) => m.value)).toEqual([
    { url: 'https://www.baidu.com/s?wd=a', newTab: true },
    { url: 'https://www.baidu.com/s?wd=b', newTab: false },
  ])
  // 离开真实点击手势后立即拒绝，定时器与 Promise 回调不能被动打开网页。
  expect(() => r.root.open('https://www.baidu.com/s?wd=c')).toThrow('点击')
})
it('打开聚合搜索校验手势与参数，并发送 1-4 个引擎的核验载荷', async () => {
  const r = runner()
  await r.start('root.open=(options)=>GM_openAggregateSearch(options)')
  expect(() =>
    r.root.open({
      query: '测试',
      engines: [{ key: 'baidu', title: '百度', url: 'https://www.baidu.com/s?wd=a' }],
    }),
  ).toThrow('点击')
  r.gesture()
  expect(() => r.root.open({ query: '', engines: [] })).toThrow('搜索内容')
  expect(() => r.root.open({ query: '测试', engines: [] })).toThrow('1-4')
  expect(() => r.root.open({ query: '测试', engines: [{ key: 'x', title: 'X', url: 'javascript:alert(1)' }] })).toThrow(
    'HTTP/HTTPS',
  )
  // 失败调用不消耗手势，合法调用后立即失效。
  r.root.open({
    query: ' 多引擎 ',
    engines: [
      { key: 'baidu', title: '百度', url: 'https://www.baidu.com/s?wd=a' },
      { key: 'bing', title: '必应', url: 'https://www.bing.com/search?q=a' },
    ],
    newTab: false,
  })
  expect(r.messages.filter((m) => m.type === 'xtab-script:aggregate').map((m) => m.value)).toEqual([
    {
      query: '多引擎',
      engines: [
        { key: 'baidu', title: '百度', url: 'https://www.baidu.com/s?wd=a' },
        { key: 'bing', title: '必应', url: 'https://www.bing.com/search?q=a' },
      ],
      newTab: false,
    },
  ])
  expect(() =>
    r.root.open({
      query: '测试',
      engines: [{ key: 'baidu', title: '百度', url: 'https://www.baidu.com/s?wd=a' }],
    }),
  ).toThrow('点击')
})
it('桌面浮动区域通过专用消息报告，布局提供有限视口与卡片坐标', async () => {
  const r = runner()
  await r.start('root.info=GM_info;GM_setSurfaces([{x:90,y:90,width:210,height:160}])')
  expect(r.messages.find((m) => m.type === 'xtab-script:surfaces').value).toEqual([{ x: 90, y: 90, width: 210, height: 160 }])
  await r.send({
    type: 'xtab-script:layout',
    layout: {
      size: '2x2',
      theme: 'light',
      viewport: { width: 1200, height: 800 },
      cardBounds: { x: 350, y: 280, width: 120, height: 120 },
      floating: true,
    },
  })
  expect(r.root.info.viewport).toEqual({ width: 1200, height: 800 })
  expect(r.root.info.cardBounds).toEqual({ x: 350, y: 280, width: 120, height: 120 })
})
it('卡片句柄把外观修改转给宿主，布局属性直接拒绝', async () => {
  const r = runner()
  await r.start(
    "const card=GM_getCard();root.same=GM_getCard()===card;card.style.setProperty('boxShadow','none','important');card.classList.add('flat');card.classList.toggle('bright',true);card.setAttribute('data-flat','1');root.flat=card.style.getPropertyValue('box-shadow');root.has=card.classList.contains('flat');try{card.style.setProperty('position','fixed')}catch(error){root.blocked=error.message}",
  )
  expect(r.messages.filter((m) => m.type === 'xtab-script:card').map((m) => m.value)).toEqual([
    { action: 'style', name: 'box-shadow', value: 'none', priority: 'important' },
    { action: 'class-add', names: ['flat'] },
    { action: 'class-add', names: ['bright'] },
    { action: 'attribute', name: 'data-flat', value: '1' },
  ])
  expect(r.root.same).toBe(true)
  expect(r.root.flat).toBe('none')
  expect(r.root.has).toBe(true)
  expect(r.root.blocked).toContain('布局')
})
it('卡片菜单可逐项添加、更新与移除，点击回调留在沙箱', async () => {
  const r = runner()
  await r.start(
    "const menu=GM_getCard().menu;root.item=menu.add({label:'属性',divider:true},()=>{root.clicked=(root.clicked||0)+1});root.item.update({label:'设置',disabled:true});root.bad='';try{menu.add({label:''},()=>{})}catch(error){root.bad=error.message}",
  )
  const ops = r.messages.filter((m) => m.type === 'xtab-script:card').map((m) => m.value)
  expect(ops.map((op) => op.action)).toEqual(['menu-add', 'menu-update'])
  expect(ops[0].item).toMatchObject({ label: '属性', divider: true, disabled: false })
  expect(ops[1]).toMatchObject({ id: r.root.item.id, patch: { label: '设置', disabled: true } })
  expect(r.root.bad).toContain('菜单名称无效')
  await r.send({ type: 'xtab-script:menuClick', id: r.root.item.id })
  expect(r.root.clicked).toBe(1)
  r.root.item.remove()
  expect(r.messages.filter((m) => m.type === 'xtab-script:card').at(-1)!.value).toEqual({
    action: 'menu-remove',
    id: r.root.item.id,
  })
})
it('独立页没有卡片句柄，销毁后修改立即拒绝', async () => {
  const page = runner()
  await page.start("root.error='';try{GM_getCard()}catch(error){root.error=error.message}", { size: '2x2', theme: 'light' }, 'page')
  expect(page.root.error).toContain('独立页')
  const r = runner()
  await r.start('root.card=GM_getCard()')
  await r.send({ type: 'xtab-script:dispose' })
  const run = () => r.root.card.style.setProperty('opacity', '1')
  expect(run).toThrow('组件或任务已停止')
  expect(() => r.root.card.menu.add({ label: '属性' }, () => {})).toThrow('组件或任务已停止')
})
it('仅调试预览回传 console 和错误堆栈，循环对象与 getter 不阻断运行', async () => {
  const r = runner(true)
  await r.start(
    "const a={};a.self=a;Object.defineProperty(a,'getter',{enumerable:true,get(){throw Error('不能读取')}});console.log('hello',a,12n);throw Error('debug failure');",
  )
  const logs = r.messages.filter((m) => m.type === 'xtab-script:debug')
  expect(logs.some((m) => m.value.level === 'log' && JSON.stringify(m.value.args).includes('hello'))).toBe(true)
  expect(logs.some((m) => JSON.stringify(m.value).includes('debug failure') && m.value.stack)).toBe(true)
  const plain = runner()
  await plain.start("console.log('normal');")
  expect(plain.messages.some((m) => m.type === 'xtab-script:debug')).toBe(false)
})
it('异步存储等待宿主回执，实时 view 和销毁清理只执行一次', async () => {
  const r = runner()
  await r.start(
    "GM_onDispose(()=>root.disposed=(root.disposed||0)+1);GM_onViewChange(v=>root.view=v);GM_storage.setItem('a',1).then(()=>root.saved=true);",
  )
  const request = r.messages.find((m) => m.value?.service === 'storage')
  expect(request).toBeTruthy()
  expect(r.root.saved).toBeUndefined()
  await r.send({ type: 'xtab-script:serviceResult', id: request.value.id, value: null })
  await flush()
  expect(r.root.saved).toBe(true)
  await r.send({ type: 'xtab-script:view', view: 'detail' })
  expect(r.root.view).toBe('detail')
  await r.send({ type: 'xtab-script:dispose' })
  await r.send({ type: 'xtab-script:dispose' })
  expect(r.root.disposed).toBe(1)
})
it('网络请求传递鉴权头和正文，返回可重复读取二进制响应', async () => {
  const r = runner()
  await r.start(
    "GM_fetch('http://127.0.0.1/a',{method:'POST',headers:{Authorization:'Bearer own'},body:'hi'}).then(async res=>{root.text=await res.text();root.again=await res.text();root.bytes=Array.from(new Uint8Array(await res.arrayBuffer()));});",
  )
  const request = r.messages.find((m) => m.value?.service === 'fetch')
  expect(request.value.params.options.headers.authorization).toBe('Bearer own')
  expect(request.value.params.options.body).toEqual([104, 105])
  await r.send({ type: 'xtab-script:serviceResult', id: request.value.id, value: { status: 200, ok: true, headers: {}, body: [104, 105] } })
  await flush()
  expect(r.root).toMatchObject({ text: 'hi', again: 'hi', bytes: [104, 105] })
})
it('轮询只注册一次，共用句柄，停止后拒绝刷新', async () => {
  const r = runner()
  await r.start(
    "const opts={key:'weather',interval:1000,load:async()=>({temp:2}),onData:data=>root.temp=data.temp};root.same=GM_poll(opts)===GM_poll(opts);root.task=GM_poll(opts);",
  )
  const register = r.messages.filter((m) => m.value?.service === 'poll' && m.value.params.action === 'register')
  expect(register).toHaveLength(1)
  expect(r.root.same).toBe(true)
  await r.send({ type: 'xtab-script:pollLoad', taskId: register[0].value.params.taskId, callId: 'load1' })
  await flush()
  expect(r.messages.find((m) => m.type === 'xtab-script:pollResult').value.data).toEqual({ temp: 2 })
  r.root.task.stop()
  await expect(r.root.task.refresh()).rejects.toMatchObject({ name: 'AbortError' })
})
it('poll 自动提高间隔并限制单任务，失败注册和 stop 释放名额', async () => {
  const r = runner(true)
  await r.start("root.register=key=>GM_poll({key,interval:1000,retryInterval:600000,load:async()=>1,onData(){}});root.task=root.register('a');")
  const registration = r.messages.find(m => m.value?.service === 'poll')
  expect(registration.value.params).toMatchObject({ interval: 3600000, retryInterval: 3600000 })
  expect(r.messages.some(m => m.type === 'xtab-script:debug' && JSON.stringify(m).includes('1 小时'))).toBe(true)
  expect(() => r.root.register('b')).toThrow('一个')
  await r.send({ type: 'xtab-script:serviceResult', id: registration.value.id, error: '注册失败' })
  await flush()
  expect(() => { r.root.task = r.root.register('b') }).not.toThrow()
  r.root.task.stop()
  expect(() => r.root.register('c')).not.toThrow()
})
it('强制刷新需要真实用户手势，自动调用不能绕过轮询周期', async () => {
  const r = runner()
  await r.start("root.task=GM_poll({key:'a',interval:3600000,load:async()=>1,onData(){}})")
  await expect(r.root.task.refresh({ force: true })).rejects.toThrow('点击或键盘')
  const register = r.messages.find(m => m.value?.service === 'poll')
  await r.send({ type: 'xtab-script:serviceResult', id: register.value.id })
  r.gesture()
  const refreshed = r.root.task.refresh({ force: true })
  await flush()
  const refresh = r.messages.find(m => m.value?.service === 'poll' && m.value.params.action === 'refresh')
  expect(refresh.value.params.force).toBe(true)
  await r.send({ type: 'xtab-script:serviceResult', id: refresh.value.id })
  await refreshed
  await expect(r.root.task.refresh({ force: true })).rejects.toThrow('点击或键盘')
})
it('注册回执未到达时停止也立即拒绝正在等待的刷新', async () => {
  const r = runner()
  await r.start(
    "root.task=GM_poll({key:'waiting',interval:1000,load:async()=>1,onData(){}});root.wait=root.task.refresh().catch(e=>root.error=e.name);",
  )
  r.root.task.stop()
  await r.root.wait
  expect(r.root.error).toBe('AbortError')
  expect(r.messages.filter((m) => m.type === 'xtab-script:error')).toHaveLength(0)
})
it('并发在线库只下载执行一次，下载失败可重试，回调清理异常不阻断', async () => {
  const r = runner()
  await r.start(
    "root.load=()=>GM_loadLibrary('https://library.test/a.js');root.a=root.load();root.b=root.load();GM_onDispose(()=>{throw Error('清理失败')});GM_onDispose(()=>root.cleaned=true);",
  )
  const requests = r.messages.filter((m) => m.value?.service === 'fetch')
  expect(requests).toHaveLength(1)
  await r.send({
    type: 'xtab-script:serviceResult',
    id: requests[0].value.id,
    value: { status: 200, ok: true, body: Array.from(new TextEncoder().encode('window.loaded=(window.loaded||0)+1')), headers: {} },
  })
  await Promise.all([r.root.a, r.root.b])
  await r.root.load()
  expect(r.messages.filter((m) => m.value?.service === 'fetch')).toHaveLength(1)
  await r.send({ type: 'xtab-script:dispose' })
  expect(r.root.cleaned).toBe(true)
  expect(r.messages.some((m) => m.type === 'xtab-script:error' && m.value === '清理失败')).toBe(true)
})
it('GM_createMedia 经宿主 RPC 创建媒体、更新矩形并接收事件', async () => {
  const r = runner()
  await r.start(`
    root.events=[];root.log=[];
    (async()=>{
      await GM_createMedia({url:'file:///x',rect:{x:0,y:0,width:10,height:10}}).catch(e=>root.log.push('bad:'+e.message));
      const media=await GM_createMedia({url:'https://example.com/a.m3u8',rect:{x:1,y:2,width:320,height:180},autoplay:true,title:'测试'});
      media.on('error',data=>root.events.push(data));
      media.on('timeupdate',data=>root.time=data.currentTime);
      await media.setRect({x:10,y:20,width:640,height:360});
      try{media.setOverlayRects(Array(9).fill({x:0,y:0,width:10,height:10}));}catch(e){root.badOverlays=e.message;}
      await media.setOverlayRects([{x:500,y:100,width:60,height:120}]);
      await media.play();
      await media.setMuted(true);
      await media.seek(12);
      try{media.setPlaybackRate(5);}catch(e){root.badRate=e.message;}
      await media.setPlaybackRate(1.5);
      root.state=await media.state();
      await media.close();
      await media.play().catch(e=>{root.afterClose=e.name;});
    })().catch(e=>{root.fail=String(e.message||e)});
  `)
  await flush()
  expect(r.root.log).toEqual(['bad:媒体地址只支持 HTTP/HTTPS'])
  const pending = () => r.messages.filter((m) => m.type === 'xtab-script:service' && m.value.service === 'media')
  let request = pending().at(-1).value
  expect(request.params).toMatchObject({
    action: 'create',
    url: 'https://example.com/a.m3u8',
    rect: { x: 1, y: 2, width: 320, height: 180 },
    autoplay: true,
    title: '测试',
  })
  await r.send({ type: 'xtab-script:serviceResult', id: request.id, value: { id: 'm1' } })
  await flush()
  await r.send({ type: 'xtab-script:mediaEvent', mediaId: 'm1', event: 'error', data: { message: '线路不可用' } })
  expect(r.root.events).toEqual([{ message: '线路不可用' }])
  await r.send({ type: 'xtab-script:mediaEvent', mediaId: 'm1', event: 'timeupdate', data: { currentTime: 4 } })
  expect(r.root.time).toBe(4)

  request = pending().at(-1).value
  expect(request.params).toMatchObject({ action: 'rect', mediaId: 'm1', rect: { x: 10, y: 20, width: 640, height: 360 } })
  await r.send({ type: 'xtab-script:serviceResult', id: request.id, value: null })
  await flush()
  request = pending().at(-1).value
  expect(r.root.badOverlays).toContain('8')
  expect(request.params).toMatchObject({ action: 'overlays', mediaId: 'm1', rects: [{ x: 500, y: 100, width: 60, height: 120 }] })
  await r.send({ type: 'xtab-script:serviceResult', id: request.id, value: null })
  await flush()
  request = pending().at(-1).value
  expect(request.params).toMatchObject({ action: 'play', mediaId: 'm1' })
  await r.send({ type: 'xtab-script:serviceResult', id: request.id, value: null })
  await flush()
  request = pending().at(-1).value
  expect(request.params).toMatchObject({ action: 'muted', mediaId: 'm1', muted: true })
  await r.send({ type: 'xtab-script:serviceResult', id: request.id, value: null })
  await flush()
  request = pending().at(-1).value
  expect(request.params).toMatchObject({ action: 'seek', mediaId: 'm1', seconds: 12 })
  await r.send({ type: 'xtab-script:serviceResult', id: request.id, value: null })
  await flush()
  request = pending().at(-1).value
  expect(r.root.badRate).toContain('倍速')
  expect(request.params).toMatchObject({ action: 'rate', mediaId: 'm1', playbackRate: 1.5 })
  await r.send({ type: 'xtab-script:serviceResult', id: request.id, value: null })
  await flush()
  request = pending().at(-1).value
  expect(request.params).toMatchObject({ action: 'state', mediaId: 'm1' })
  await r.send({ type: 'xtab-script:serviceResult', id: request.id, value: { paused: false } })
  await flush()
  expect(r.root.state).toEqual({ paused: false })
  request = pending().at(-1).value
  expect(request.params).toMatchObject({ action: 'close', mediaId: 'm1' })
  await r.send({ type: 'xtab-script:serviceResult', id: request.id, value: null })
  await flush()
  expect(r.root.fail).toBeUndefined()
  expect(r.root.afterClose).toBe('AbortError')
})

it('GM_renderPage 提交页面地址和脚本提取规则，返回宿主结构化结果', async () => {
  const r = runner()
  await r.start(
    "GM_renderPage('https://top.baidu.com/board?tab=realtime',{mode:'window',waitFor:['[data-rank-list]'],timeout:12000,delay:100,extract:{title:{selector:'title'},items:{selector:'[data-rank-list] > div',limit:10,fields:{title:{selector:'[data-rank-title-text]'}}}}}).then(v=>root.result=v).catch(e=>root.error=e.message);",
  )
  const request = r.messages.find((m) => m.type === 'xtab-script:service' && m.value?.service === 'render')
  expect(request.value.params).toMatchObject({
    url: 'https://top.baidu.com/board?tab=realtime',
    options: {
      mode: 'window',
      waitFor: ['[data-rank-list]'],
      timeout: 12000,
      delay: 100,
      extract: {
        title: { selector: 'title' },
        items: { selector: '[data-rank-list] > div', limit: 10, fields: { title: { selector: '[data-rank-title-text]' } } },
      },
    },
  })
  await r.send({
    type: 'xtab-script:serviceResult',
    id: request.value.id,
    value: { url: 'https://top.baidu.com/board?tab=realtime', title: '百度热搜', mode: 'window', data: { items: [] } },
  })
  await flush()
  expect(r.root.result.title).toBe('百度热搜')

  const bad = runner()
  await bad.start(
    "GM_renderPage('file:///a').catch(e=>root.url=e.message);GM_renderPage('https://a.test/',{unknown:1}).catch(e=>root.option=e.message);",
  )
  await flush()
  expect(bad.root.url).toBe('只支持 HTTP/HTTPS 地址')
  expect(bad.root.option).toContain('不支持')
})

it('GM_renderPage 的取消信号通过沙箱取消消息通知宿主', async () => {
  const r = runner()
  await r.start(
    "const c=new AbortController();GM_renderPage('https://a.test/',{extract:{title:{selector:'title'}},signal:c.signal}).catch(e=>root.cancel=e.name);c.abort();",
  )
  await flush()
  expect(r.root.cancel).toBe('AbortError')
  const request = r.messages.find((m) => m.type === 'xtab-script:service' && m.value?.service === 'render')
  expect(r.messages.some((m) => m.type === 'xtab-script:cancel' && m.value.id === request.value.id)).toBe(true)
})

// 图片仅复制已绘制像素，不把 SVG 源码或外站 URL 带进宿主。
it('已加载 SVG 图片转成内嵌位图，未加载图片返回可重试错误', async () => {
  const r=runner(false,{getComputedStyle:()=>({display:'block',visibility:'visible',getPropertyValue:()=>''})})
  const img={nodeType:1,localName:'img',complete:true,naturalWidth:64,naturalHeight:64,src:'data:image/svg+xml;base64,PHN2Zy8+',childNodes:[],getBoundingClientRect:()=>({width:32,height:32})}
  Object.assign(r.root,{nodeType:1,localName:'main',querySelector:()=>null,getBoundingClientRect:()=>({width:300,height:140}),childNodes:[img]})
  r.document.createElement=()=>({getContext:()=>({drawImage(){}}),toDataURL:()=> 'data:image/png;base64,AAAA'})
  await r.start('',undefined,'card');await r.send({type:'xtab-script:staticCapture',token:'image',mode:'cover'})
  expect(r.messages.at(-1).value.card?.tree.children[0].attrs.src).toBe('data:image/png;base64,AAAA')
  img.complete=false
  await r.send({type:'xtab-script:staticCapture',token:'waiting',mode:'cover'})
  expect(r.messages.at(-1).value.retryable).toBe(true)
})

// 图片采集恢复原生按钮和亚像素宽度，进度环不能退化成完整圆环。
it('采集保留网格双向居中，根节点交由宿主统一圆角裁切', async () => {
 const r=runner(false,{getComputedStyle:()=>({display:'grid',visibility:'visible',getPropertyValue:(key:string)=>({'justify-items':'center','justify-self':'end','border-radius':'18px'}[key]||'')})})
 Object.assign(r.root,{nodeType:1,localName:'main',querySelector:()=>null,getBoundingClientRect:()=>({width:300,height:140}),childNodes:[{nodeType:1,localName:'div',childNodes:[]}]})
 await r.start('',undefined,'card');await r.send({type:'xtab-script:staticCapture',token:'alignment',mode:'cover'})
 const card=r.messages.at(-1).value.card
 expect(card.styles[card.tree.style]['border-radius']).toBe('0px')
 expect(card.styles[card.tree.children[0].style]).toMatchObject({'justify-items':'center','justify-self':'end','border-radius':'18px'})
})

it('图片采集保留按钮、精确尺寸和 SVG 虚线进度', async () => {
 const r=runner(false,{getComputedStyle:()=>({display:'block',visibility:'visible',getPropertyValue:(key:string)=>({'width':'94.9531px','grid-template-columns':'23.3906px 23.3906px','stroke-dasharray':'0, 188.5','stroke-dashoffset':'2'}[key]||'')})})
 const button={nodeType:1,localName:'button',childNodes:[{nodeType:3,textContent:'♪'}]}
 const circle={nodeType:1,localName:'circle',namespaceURI:'http://www.w3.org/2000/svg',childNodes:[],attributes:[{name:'stroke-dasharray',value:'0 188.5'}]}
 Object.assign(r.root,{nodeType:1,localName:'main',querySelector:()=>null,getBoundingClientRect:()=>({width:300,height:140}),childNodes:[button,circle]})
 await r.start('',undefined,'card');await r.send({type:'xtab-script:staticCapture',token:'image-layout',mode:'cover'})
 const card=r.messages.at(-1).value.card
 expect(card.tree.children[0].tag).toBe('button')
 expect(card.styles[card.tree.children[0].style].width).toBe('94.953125px')
 expect(card.styles[card.tree.children[0].style]['grid-template-columns']).toBe('23.390625px 23.390625px')
 expect(card.styles[card.tree.children[1].style]['stroke-dasharray']).toBe('0, 188.5')
 expect(card.tree.children[1].attrs['stroke-dasharray']).toBe('0 188.5')
})

// 只复制已经嵌入组件样式的字体，不发网络请求；变动中的布局须稍后重试。
it('采集携带正在使用的内嵌字体，布局在绘制等待期间变化则重试', async () => {
 const frames:Function[]=[];let width=300
 const r=runner(false,{requestAnimationFrame:(fn:Function)=>frames.push(fn),getComputedStyle:()=>({display:'block',visibility:'visible',getPropertyValue:(key:string)=>key==='font-family'?'HarmonyOS_Sans, sans-serif':''})})
 Object.assign(r.root,{nodeType:1,localName:'main',querySelector:()=>null,childNodes:[{nodeType:3,textContent:'日历'}],getBoundingClientRect:()=>({x:0,y:0,width,height:140})})
 r.document.styleSheets=[{cssRules:[{type:5,style:{getPropertyValue:(key:string)=>({'font-family':'HarmonyOS_Sans',src:'url("data:font/woff;base64,AAAA") format("woff")'}[key]||'')}}]}]
 await r.start('',undefined,'card');await r.send({type:'xtab-script:staticCapture',token:'moving',mode:'cover'})
 width=320;frames.shift()?.();frames.shift()?.();await flush()
 expect(r.messages.at(-1).value).toMatchObject({token:'moving',retryable:true})
 await r.send({type:'xtab-script:staticCapture',token:'stable',mode:'cover'})
 frames.shift()?.();frames.shift()?.();await flush()
 expect(r.messages.at(-1).value.card.fonts).toEqual([{family:'HarmonyOS_Sans',src:'data:font/woff;base64,AAAA',weight:'normal',style:'normal',stretch:'normal'}])
})
