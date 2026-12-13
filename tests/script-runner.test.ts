import { expect, it } from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'
const flush = () => new Promise((resolve) => setImmediate(resolve))
function runner(debug = false) {
  const messages: any[] = [],
    handlers: Record<string, Function> = {},
    root: any = {}
  const parent = { postMessage: (data: any) => messages.push(data) }
  const window: any = {
    addEventListener: (type: string, fn: Function) => {
      handlers[type] = fn
    },
  }
  const ctx = vm.createContext({
    parent,
    window,
    document: { addEventListener() {}, getElementById: () => root, createElement: () => ({}), head: { append() {} } },
    Request,
    Headers,
    Blob,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    ArrayBuffer,
    AbortController,
    URL,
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
    async start(code: string, layout: any = { size: '2x2', theme: 'light' }, view = 'card') {
      await send({
        type: 'xtab-script:init',
        code,
        metadata: { name: '测试', description: '测试' },
        initialData: {},
        layout,
        view,
        preview: debug,
        debug,
      })
      await flush()
    },
  }
}
it('布局更新保留实例并实时通知尺寸和主题，取消监听后不再回调', async () => {
  const r = runner()
  await r.start('root.info=GM_info;root.events=[];root.stop=GM_onLayoutChange(v=>root.events.push(v));root.started=1')
  expect(r.root.info.size).toBe('2x2')
  await r.send({ type: 'xtab-script:layout', layout: { size: '1x2', theme: 'dark' } })
  expect(r.root.info.size).toBe('1x2')
  expect(r.root.info.theme).toBe('dark')
  expect(r.root.events).toEqual([{ size: '1x2', theme: 'dark' }])
  r.root.stop()
  await r.send({ type: 'xtab-script:layout', layout: { size: '2x4', theme: 'light' } })
  expect(r.root.events).toHaveLength(1)
  expect(r.root.started).toBe(1)
})
it('自定义详情尺寸和标题选项经 RPC 传递，全屏独立操作', async () => {
  const r = runner()
  await r.start('GM_openDetail({width:1080,height:720,header:false,radius:22});GM_setDetailFullscreen(true)')
  const calls = r.messages.filter((m) => m.value?.service === 'detail').map((m) => m.value.params)
  expect(calls).toEqual([{ view: 'detail', options: { width: 1080, height: 720, header: false, radius: 22 } }, { fullscreen: true }])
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
