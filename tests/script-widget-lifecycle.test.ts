import { referencePath } from '../tools/reference-path.mjs'
import { expect, it, vi } from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'
import { effectScope, reactive, ref as vueRef, watch as vueWatch, nextTick } from 'vue'
import { jsonValue, scriptMessage as realScriptMessage, scriptMetadata as realScriptMetadata, scriptSource as realScriptSource } from '../native/script-model.js'
import { notesClipPath } from '../native/notes-surfaces.js'
import * as snapshotCache from '../native/card-snapshot.js'
import * as staticCards from '../native/static-card.js'
import {validateStaticTabs} from '../native/static-card-tabs.js'
import { createCardActivationQueue } from '../native/card-activation.js'
import { createCardLifecycle, createCardWakeScheduler } from '../native/card-lifecycle.js'
import {
  cardMenuItems,
  clearCardMenu,
  invokeCardMenu,
  registerCardMenu,
  unregisterCardMenu,
  updateCardMenu,
} from '../native/script-card-menu.js'

// 执行宿主真实生命周期，保留跨窗口清理回执的异步边界。
it('刷新先同步显示缓存，配置读取和启动队列阻塞时也不出现空白', async () => {
  const first = widget({ preview: false })
  await first.frame.attrs.onLoad(); first.receive('xtab-script:ready', null)
  await first.hosts[0].options.onStaticCard({ mode: 'entry', title: '已有卡片', action: { type: 'detail' } })
  await new Promise(resolve => setTimeout(resolve, 30))
  const second = widget({ preview: false, displayCache: first.displayCache, initialService: () => new Promise(() => {}) })
  expect(second.exposed.status().static).toBe(true)
  expect(second.exposed.status().running).toBe(false)
  expect(second.hosts).toHaveLength(0)
  expect(JSON.stringify(second.render())).toContain('xtab-static-card')
  first.unmount(); second.unmount()
})

it('普通卡片默认保存图片后卸载，热缓存不再启动 iframe', async () => {
  vi.useFakeTimers()
  try {
    const w = widget({ preview: false })
    await w.frame.attrs.onLoad(); w.receive('xtab-script:ready', null); w.receive('xtab-script:viewPainted', null)
    await vi.advanceTimersByTimeAsync(1000)
    expect(w.exposed.status().running).toBe(false)
    expect(w.hosts[0].stopped).toBe(true)
    const next = widget({ preview: false, displayCache: w.displayCache })
    expect(next.exposed.status().static).toBe(true)
    expect(next.hosts).toHaveLength(0)
    w.unmount(); next.unmount()
  } finally { vi.useRealTimers() }
})

it('首次配置迟到不重复启动已绘制实例，声明采集重试后仍冻结完整榜单', async () => {
  vi.useFakeTimers()
  try {
    const startedAt = Date.now()
    const w = widget({
      preview: false,
      initialService: (service: string) => service === 'scriptStorage'
        ? new Promise(resolve => setTimeout(() => resolve({}), 1000))
        : Promise.resolve(null),
      captureReply: () => Date.now() - startedAt < 1100
        ? { error: '卡片业务读取尚未结束', retryable: true }
        : { card: { width: 300, height: 140, theme: 'light', tree: { tag: 'div', children: ['完整榜单'] } } },
    })
    // 可见性检查先于配置 RPC 返回，模拟浏览器首帧的 IntersectionObserver 唤醒。
    w.listeners.get('document:visibilitychange')!()
    await w.mountCard()
    w.receive('xtab-script:ready', null)
    w.receive('xtab-script:viewPainted', null)
    const tabs = { active: 'a', boards: [{ id: 'a', label: '榜单', items: [{ title: '完整标题', url: 'https://example.com/news' }] }] }
    await w.hosts[0].options.onStaticCard({ mode: 'ready', action: { type: 'detail' }, tabs })
    await vi.advanceTimersByTimeAsync(1001)
    const frame = w.render().children[1].children[0].children.find((node: any) => node?.tag === 'iframe')
    expect(frame.attrs.style.opacity).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1500)
    expect(w.exposed.status()).toMatchObject({ static: true, running: false, error: '' })
    const record = w.displayCache.findLatest(['light', 'test', snapshotCache.snapshotSignature(w.props.data), 'light', '', 'package'])?.record
    expect(record?.tabs).toEqual(tabs)
    expect(w.messages.filter(message => message.type === 'xtab-script:init')).toHaveLength(1)
    w.unmount()
  } finally { vi.useRealTimers() }
})

it('组件声明展示更新时间不能绕过一小时自动调度下限', async () => {
  vi.useFakeTimers()
  try {
    const w = widget({ preview: false }), start = Date.now()
    await w.frame.attrs.onLoad(); w.receive('xtab-script:ready', null)
    await w.hosts[0].options.onStaticCard({ mode: 'entry', title: '入口', action: { type: 'detail' }, nextRefreshAt: start + 1000 })
    await vi.advanceTimersByTimeAsync(100)
    const record = w.displayCache.findLatest(['light','test',snapshotCache.snapshotSignature(w.props.data),'light','','package'])?.record
    expect(record?.nextRefreshAt).toBeGreaterThanOrEqual(start + 3600000)
    w.unmount()
  } finally { vi.useRealTimers() }
})

// 默认休眠必须继承宿主截止时间，详情打开仍立即提供加载反馈。
it('声明榜单后卸载组件，刷新复用全部榜单缓存且拒绝危险链接', async () => {
 vi.useFakeTimers()
 try {
  const w=widget({preview:false})
  await w.frame.attrs.onLoad();w.receive('xtab-script:ready',null)
  const tabs={active:'a',boards:[{id:'a',label:'百度',items:[{title:'头条',url:'https://example.com/'}]},{id:'b',label:'微博',items:[]}]}
  expect(()=>w.hosts[0].options.onStaticCard({mode:'ready',action:{type:'detail'},tabs:{...tabs,boards:[{id:'a',label:'榜单',items:[{title:'危险',url:'javascript:alert(1)'}]}]}})).toThrow()
  await w.hosts[0].options.onStaticCard({mode:'ready',action:{type:'detail'},tabs})
  await vi.advanceTimersByTimeAsync(100)
  expect(w.exposed.status().running).toBe(false)
  const record=w.displayCache.findLatest(['light','test',snapshotCache.snapshotSignature(w.props.data),'light','','package'])?.record
  expect(record?.tabs).toEqual(tabs)
  const next=widget({preview:false,displayCache:w.displayCache})
  expect(next.exposed.status().static).toBe(true)
  expect(next.hosts).toHaveLength(0)
  w.unmount();next.unmount()
 } finally {vi.useRealTimers()}
})

it('普通卡片继承轮询到期时间，点击立即打开详情并在关闭后重新运行', async () => {
  vi.useFakeTimers()
  try {
    const w=widget({preview:false})
    await w.frame.attrs.onLoad();w.receive('xtab-script:ready',null)
    const deadline=Date.now()+600000
    w.hosts[0].getWakeSchedule=()=>({nextRunAt:deadline})
    w.receive('xtab-script:viewPainted',null)
    await vi.advanceTimersByTimeAsync(1000)
    expect(w.exposed.status().running).toBe(false)
    expect(w.exposed.status().static).toBe(true)
    const record=w.displayCache.findLatest(['light','test',snapshotCache.snapshotSignature(w.props.data),'light','', 'package'])?.record
    expect(record?.nextRefreshAt).toBe(deadline)
    const card=w.render().children[1].children[0].children.find((n:any)=>n?.attrs?.class==='xtab-static-card')
    card.attrs.onClick({type:'click',stopPropagation(){}})
    await vi.advanceTimersByTimeAsync(1)
    expect(w.detailElement.open).toBe(true)
    expect(w.exposed.status().detail.loading).toBe(true)
    await w.exposed.changeView('card')
    expect(w.exposed.status().running).toBe(true)
    w.unmount()
  } finally {vi.useRealTimers()}
})

it('不可安全复制的卡片只保留通用入口并冻结，不复制私密区域', async () => {
  vi.useFakeTimers()
  try {
    const w=widget({preview:false,captureReply:()=>({error:'卡片包含私密区域'})})
    await w.frame.attrs.onLoad();w.receive('xtab-script:ready',null);w.receive('xtab-script:viewPainted',null)
    await vi.advanceTimersByTimeAsync(1000)
    expect(w.hosts[0].stopped).toBe(true)
    expect(w.exposed.status().static).toBe(true)
    w.unmount()
  }finally{vi.useRealTimers()}
})

it('自动休眠等待业务写入，显示缓存失败不让卡片永久常驻', async () => {
  vi.useFakeTimers()
  try {
    const w=widget({preview:false})
    await w.frame.attrs.onLoad();w.receive('xtab-script:ready',null)
    let busy=true;w.hosts[0].canSleep=()=>!busy
    w.receive('xtab-script:viewPainted',null)
    await vi.advanceTimersByTimeAsync(1000)
    expect(w.hosts[0].stopped).toBe(false)
    busy=false;w.displayCache.write=()=>false
    await vi.advanceTimersByTimeAsync(1000)
    expect(w.hosts[0].stopped).toBe(true)
    expect(w.exposed.status().static).toBe(true)
    w.unmount()
  }finally{vi.useRealTimers()}
})

// 运行时间与交互异常不能成为默认冻结的隐式豁免。
it('卡片启动时不可聚焦或输入，空首帧也会生成入口并冻结', async () => {
  vi.useFakeTimers()
  try {
    const w=widget({preview:false})
    expect(w.frame.attrs.inert).toBe(true)
    expect(w.frame.attrs.tabindex).toBe(-1)
    await w.frame.attrs.onLoad();w.receive('xtab-script:ready',null)
    await vi.advanceTimersByTimeAsync(17000)
    expect(w.hosts[0].stopped).toBe(true)
    expect(w.exposed.status().static).toBe(true)
    w.unmount()
  }finally{vi.useRealTimers()}
})

it('长业务读取完成或长详情关闭后仍会冻结', async () => {
  vi.useFakeTimers()
  try {
    for(const detail of [false,true]){
      const w=widget({preview:false})
      await w.frame.attrs.onLoad();w.receive('xtab-script:ready',null);w.receive('xtab-script:viewPainted',null)
      let busy=!detail;w.hosts[0].canSleep=()=>!busy
      if(detail)await w.exposed.changeView('detail')
      await vi.advanceTimersByTimeAsync(17000)
      expect(w.hosts[0].stopped).toBe(false)
      busy=false;if(detail)await w.exposed.changeView('card')
      await vi.advanceTimersByTimeAsync(6000)
      expect(w.hosts[0].stopped).toBe(true)
      w.unmount()
    }
  }finally{vi.useRealTimers()}
})

it('显式声明无法采集也使用通用入口冻结并保留声明动作', async () => {
  vi.useFakeTimers()
  try {
    const w=widget({preview:false,captureReply:()=>({error:'无法安全采集'})})
    await w.frame.attrs.onLoad();w.receive('xtab-script:ready',null);w.receive('xtab-script:viewPainted',null)
    await w.hosts[0].options.onStaticCard({mode:'ready',action:{type:'url',url:'https://example.test/'}})
    await vi.advanceTimersByTimeAsync(20000)
    expect(w.hosts[0].stopped).toBe(true)
    const record=w.displayCache.findLatest(['light','test',snapshotCache.snapshotSignature(w.props.data),'light','','package'])?.record
    expect(record?.action).toEqual({type:'url',url:'https://example.test/'})
    w.unmount()
  }finally{vi.useRealTimers()}
})

it('首屏封面采集遇到暂时读取忙会重试并缓存，刷新时继续显示旧卡片', async () => {
  vi.useFakeTimers()
  try {
    let calls=0
    const w=widget({preview:false,captureReply:()=>++calls===1?{error:'业务读取中',retryable:true}:{card:{width:300,height:140,theme:'light',tree:{tag:'div',children:['已加载']}}}})
    await w.frame.attrs.onLoad();w.receive('xtab-script:ready',null);w.receive('xtab-script:viewPainted',null)
    await vi.advanceTimersByTimeAsync(2000)
    expect(calls).toBe(2)
    const next=widget({preview:false,displayCache:w.displayCache,initialService:()=>new Promise(()=>{})})
    expect(next.exposed.status().static).toBe(true)
    w.unmount();next.unmount()
  }finally{vi.useRealTimers()}
})

// 无关组件的配置广播不能取消当前卡片的首次缓存。
it('配置变化取消旧声明后仍冻结，ready 空画面也保留兜底', async () => {
  vi.useFakeTimers()
  try {
    for (const declared of [false, true]) {
      const w = widget({ preview: false })
      await w.frame.attrs.onLoad(); w.receive('xtab-script:ready', null)
      let busy = true; w.hosts[0].canSleep = () => !busy
      if (declared) await w.hosts[0].options.onStaticCard({ mode: 'entry', title: '旧值', action: { type: 'detail' } })
      w.window.__XTAB_SERVICE = async () => ({ values: { city: '新城市' } })
      w.listeners.get('xtab:component-state-changed')!()
      await vi.advanceTimersByTimeAsync(10)
      busy = false
      await vi.advanceTimersByTimeAsync(20000)
      expect(w.hosts[0].stopped).toBe(true)
      expect(w.exposed.status().static).toBe(true)
      w.unmount()
    }
  } finally { vi.useRealTimers() }
})

it('相同配置通知不取消首屏封面采集，实际配置更新后仍重新保存', async () => {
  vi.useFakeTimers()
  try {
    const w=widget({preview:false})
    await w.frame.attrs.onLoad();w.receive('xtab-script:ready',null);w.receive('xtab-script:viewPainted',null)
    w.listeners.get('xtab:component-state-changed')!()
    await vi.advanceTimersByTimeAsync(1000)
    const next=widget({preview:false,displayCache:w.displayCache,initialService:()=>new Promise(()=>{})})
    expect(next.exposed.status().static).toBe(true)
    next.unmount()
    w.window.__XTAB_SERVICE=async()=>({values:{city:'上海'}})
    w.listeners.get('xtab:component-state-changed')!()
    await vi.advanceTimersByTimeAsync(1)
    await w.mountCard();w.receive('xtab-script:ready',null);w.receive('xtab-script:viewPainted',null)
    await vi.advanceTimersByTimeAsync(1000)
    const updated=widget({preview:false,displayCache:w.displayCache,initialService:()=>new Promise(()=>{})})
    expect(updated.exposed.status().static).toBe(true)
    updated.unmount();w.unmount()
  }finally{vi.useRealTimers()}
})

// 宽度变化不能在已命中缓存后重新露出加载占位。
it('刷新后网格尺寸变化仍保留旧封面，等待新尺寸画面接替', async () => {
  const first=widget({preview:false})
  await first.frame.attrs.onLoad();first.receive('xtab-script:ready',null)
  await first.hosts[0].options.onStaticCard({mode:'entry',title:'已有卡片',action:{type:'detail'}})
  await new Promise(resolve=>setTimeout(resolve,30))
  const scope=effectScope()
  const second=scope.run(()=>widget({reactive:true,preview:false,displayCache:first.displayCache,initialService:()=>new Promise(()=>{})}))!
  second.tree.attrs.ref.value={getBoundingClientRect:()=>({left:0,top:0,width:420,height:180,right:420,bottom:180})}
  await nextTick();await nextTick()
  expect(second.exposed.status().static).toBe(true)
  expect(second.render().children[1].children[0].children.some((n:any)=>n?.attrs?.class==='xtab-card-initial')).toBe(false)
  first.unmount();second.unmount();scope.stop()
})

it('无定时数据的展示卡片关闭详情后重新读取，入口卡片继续保持静态', async () => {
  for (const mode of ['ready', 'entry']) {
    const w = widget({ preview: false })
    await w.frame.attrs.onLoad(); w.receive('xtab-script:ready', null)
    await w.hosts[0].options.onStaticCard({ mode, title: '云盘', action: { type: 'detail' } })
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(w.exposed.status().static).toBe(true)
    await w.exposed.changeView('detail')
    await w.exposed.changeView('card')
    expect(w.exposed.status().static).toBe(true)
    expect(w.exposed.status().running).toBe(mode === 'ready')
    w.unmount()
  }
})

it('静态卡片详情打开时配置变化，关闭后重新启动卡片而不留下空白', async () => {
  const w = widget({ preview: false })
  await w.frame.attrs.onLoad(); w.receive('xtab-script:ready', null)
  await w.hosts[0].options.onStaticCard({ mode: 'entry', title: '入口', action: { type: 'detail' } })
  await new Promise(resolve => setTimeout(resolve, 30))
  expect(w.exposed.status().static).toBe(true)
  await w.exposed.changeView('detail')
  w.window.__XTAB_SERVICE = async () => ({ values: { preferences: { city: '上海' } } })
  w.listeners.get('xtab:component-state-changed')!()
  await new Promise(resolve => setImmediate(resolve))
  await w.exposed.changeView('card')
  expect(w.exposed.status().running).toBe(true)
  w.unmount()
})

it('配置通知取消旧静态声明的延迟重试，等待新画面重新声明', async () => {
  vi.useFakeTimers()
  try {
    const w = widget({ preview: false })
    await w.frame.attrs.onLoad(); w.receive('xtab-script:ready', null)
    let release!: () => void
    const idle = new Promise<void>(resolve => { release = resolve })
    w.hosts[0].waitForIdle = () => idle
    await w.hosts[0].options.onStaticCard({ mode: 'entry', title: '旧城市', action: { type: 'detail' } })
    await vi.advanceTimersByTimeAsync(1)
    w.window.__XTAB_SERVICE = async () => ({ values: { city: '新城市' } })
    w.listeners.get('xtab:component-state-changed')!()
    await vi.advanceTimersByTimeAsync(1)
    release()
    await vi.advanceTimersByTimeAsync(1000)
    expect(w.exposed.status().static).toBe(false)
    await w.hosts[0].options.onStaticCard({ mode: 'entry', title: '新城市', action: { type: 'detail' } })
    await vi.advanceTimersByTimeAsync(10)
    expect(w.exposed.status().static).toBe(true)
    w.unmount()
  } finally { vi.useRealTimers() }
})

it('详情排队超时取消任务，释放名额后不会迟到挂载', async () => {
  vi.useFakeTimers()
  const queue = createCardActivationQueue({ startupLimit: 1 })
  try {
    const w = widget({ queue })
    await w.frame.attrs.onLoad(); w.receive('xtab-script:ready', null)
    await Promise.resolve(); await Promise.resolve()
    let release!: () => void
    const blocker = queue.enqueue({ key: 'blocked', run: () => new Promise<void>(resolve => { release = resolve }) })
    await w.exposed.changeView('detail')
    await vi.advanceTimersByTimeAsync(15001)
    expect(w.exposed.status().detail.error).toContain('超时')
    release(); await blocker; await vi.advanceTimersByTimeAsync(1)
    expect(w.detail().children[1].children.some((n: any) => n?.tag === 'iframe')).toBe(false)
    w.unmount()
  } finally { queue.dispose(); vi.useRealTimers() }
})

it('刷新入队后页面隐藏，获得名额时仍不启动 iframe', async () => {
  const queue = createCardActivationQueue({ startupLimit: 1 })
  const w = widget({ preview: false, queue })
  await w.frame.attrs.onLoad(); w.receive('xtab-script:ready', null)
  await w.hosts[0].options.onStaticCard({ mode: 'entry', title: '入口', action: { type: 'detail' } })
  await new Promise(resolve => setTimeout(resolve, 30))
  let release!: () => void
  const blocker = queue.enqueue({ key: 'blocked', run: () => new Promise<void>(resolve => { release = resolve }) })
  w.window.__XTAB_SERVICE = async () => ({ values: { city: '上海' } })
  w.listeners.get('xtab:component-state-changed')!()
  await new Promise(resolve => setImmediate(resolve))
  w.document.hidden = true
  release(); await blocker; await new Promise(resolve => setImmediate(resolve))
  expect(w.exposed.status().running).toBe(false)
  w.document.hidden = false; w.listeners.get('document:visibilitychange')!()
  await new Promise(resolve => setImmediate(resolve))
  expect(w.exposed.status().running).toBe(true)
  w.unmount(); queue.dispose()
})

it('声明静态入口后卸载卡片，点击直接打开独立详情，ready 不提前移除加载层', async () => {
  const w = widget({ preview: false })
  await w.frame.attrs.onLoad(); w.receive('xtab-script:ready', null)
  await w.hosts[0].options.onStaticCard({ mode: 'entry', title: '入口', action: { type: 'detail' } })
  await new Promise(resolve => setTimeout(resolve, 20))
  await new Promise(resolve => setTimeout(resolve, 10))
  expect(w.render().children[1].children[0].children.some((n: any) => n?.tag === 'iframe')).toBe(false)
  expect(w.hosts[0].stopped).toBe(true)
  await w.exposed.changeView('detail')
  expect(w.detailElement.open).toBe(true)
  expect(w.exposed.status().detail.loading).toBe(true)
  const frame = w.detail().children[1].children.find((n: any) => n?.tag === 'iframe')
  const messages: any[] = [], source = { postMessage: (data: any) => messages.push(data) }
  frame.attrs.ref.value = { contentWindow: source }; await frame.attrs.onLoad()
  const send = (type: string) => w.listeners.get('message')!({ source, data: { run: messages[0].run, type: 'xtab-script:' + type } })
  send('ready'); expect(w.exposed.status().detail.loading).toBe(true)
  send('viewPainted'); expect(w.exposed.status().detail.loading).toBe(false)
  await w.exposed.changeView('card')
  expect(w.exposed.status().running).toBe(false)
  w.unmount()
})
it('关闭详情等待保存回执，拒绝错误来源及旧回执，失败保留窗口并可重试', async () => {
  const w = widget()
  await w.frame.attrs.onLoad()
  await w.exposed.changeView('detail')
  const frame = w.detail().children[1].children.find((node: any) => node?.tag === 'iframe')
  const messages: any[] = []
  const source = { postMessage: (data: any) => messages.push(data) }
  frame.attrs.ref.value = { contentWindow: source }
  await frame.attrs.onLoad()
  const run = messages[0].run
  const send = (type: string, value: any, from: any = source) => w.listeners.get('message')!({ source: from, data: { run, type: 'xtab-script:' + type, value } })
  send('detailCloseGuard', { enabled: true })
  const closing = w.exposed.changeView('card')
  const duplicate = w.exposed.changeView('card')
  const token = messages.find(m => m.type === 'xtab-script:beforeDetailClose').token
  expect(messages.filter(m => m.type === 'xtab-script:beforeDetailClose')).toHaveLength(1)
  expect(w.hosts[1].stopped).toBe(false)
  send('detailCloseResult', { token }, { postMessage() {} })
  send('detailCloseResult', { token: 'stale' })
  expect(w.detailElement.open).toBe(true)
  const rejected = Promise.all([expect(closing).rejects.toThrow('保存失败'), expect(duplicate).rejects.toThrow('保存失败')])
  send('detailCloseResult', { token, error: '保存失败' })
  await rejected
  expect(w.detailElement.open).toBe(true)
  const retry = w.exposed.changeView('card')
  send('detailCloseResult', { token: messages.filter(m => m.type === 'xtab-script:beforeDetailClose').at(-1).token })
  await retry
  expect(w.hosts[1].stopped).toBe(true)
  expect(w.detailElement.open).toBe(false)
})

it('冻结卡片的详情可保存后导航至画中画，失败保留原详情且不唤醒卡片', async () => {
  const w=widget({preview:false,extension:true})
  await w.frame.attrs.onLoad();w.receive('xtab-script:ready',null)
  await w.hosts[0].options.onStaticCard({mode:'entry',title:'云盘',action:{type:'detail'}})
  await new Promise(resolve=>setTimeout(resolve,30))
  expect(w.hosts[0].stopped).toBe(true)
  await w.exposed.changeView('detail')
  const frame=w.detail().children[1].children.find((node:any)=>node?.tag==='iframe'),messages:any[]=[]
  const source={postMessage:(data:any)=>messages.push(data)}
  frame.attrs.ref.value={contentWindow:source};await frame.attrs.onLoad()
  const host=w.hosts.at(-1),run=messages[0].run
  const send=(type:string,value:any)=>w.listeners.get('message')!({source,data:{run,type:'xtab-script:'+type,value}})
  send('detailCloseGuard',{enabled:true})
  const popup=fakeExternalWindow();w.window.documentPictureInPicture={requestWindow:async()=>popup}
  const params={form:'pip',options:{width:800,height:600},data:{file:'a.txt'}}
  const failed=host.options.onDetail('detail',params)
  expect(messages.at(-1).type).toBe('xtab-script:beforeDetailClose')
  const rejected=expect(failed).rejects.toThrow('保存失败')
  send('detailCloseResult',{token:messages.at(-1).token,error:'保存失败'});await rejected
  expect(host.stopped).toBe(false);expect(w.exposed.status().detail.form).toBe('dialog')
  const next=host.options.onDetail('detail',params)
  send('detailCloseResult',{token:messages.at(-1).token});await next
  expect(host.stopped).toBe(true);expect(w.exposed.status().detail).toMatchObject({form:'pip',open:true})
  expect(w.exposed.status().detail.options).toMatchObject({mask:false,maskBlur:false,shadow:false})
  expect(w.exposed.status().running).toBe(false)
  expect(w.messages.filter((m:any)=>m.type==='xtab-script:detailClose')).toHaveLength(0)
  const wrapper=popup.document.body.children[0],content=wrapper.children.find((child:any)=>child.children.some((item:any)=>item.tag==='iframe')),newFrame=content.children[0],nextMessages:any[]=[]
  newFrame.contentWindow={postMessage:(data:any)=>nextMessages.push(data)}
  popup.postMessage=(data:any)=>{if(data?.__xtabDetailHost)newFrame.contentWindow.postMessage(data.payload)}
  await newFrame.listeners.get('load')({target:newFrame})
  expect(nextMessages[0]).toMatchObject({view:'detail',detailData:{file:'a.txt'}})
  await w.hosts.at(-1).options.onDetail('detail',{form:'dialog',options:{title:'云盘'}})
  expect(popup.closed).toBe(true);expect(w.exposed.status().detail).toMatchObject({form:'dialog',open:true})
  w.unmount()
})

it.each(['stop', 'unmount', 'reopen', 'reject'] as const)('画中画导航待决时 %s 使迟到窗口失效，不挂载或覆盖新详情', async (action) => {
  const w = widget({ preview: false, extension: true })
  await w.frame.attrs.onLoad()
  await w.exposed.changeView('detail')
  const frame = w.detail().children[1].children.find((node: any) => node?.tag === 'iframe')
  frame.attrs.ref.value = { contentWindow: { postMessage() {} } }
  await frame.attrs.onLoad()
  let resolve!: (win: any) => void, reject!: (error: Error) => void
  w.window.documentPictureInPicture = { requestWindow: () => new Promise((ok, fail) => { resolve = ok; reject = fail }) }
  const navigating = w.hosts.at(-1).options.onDetail('detail', { form: 'pip', options: { title: '旧目标' } })
  await vi.waitFor(() => expect(resolve).toBeTypeOf('function'))
  if (action === 'unmount') w.unmount()
  else if (action === 'stop' || action === 'reject') { void w.exposed.stop(); w.reply() }
  else await w.exposed.changeView('detail', { options: { title: '新目标' } })
  const popup = fakeExternalWindow()
  if (action === 'reject') reject(Error('打开失败'))
  else resolve(popup)
  await navigating
  if (action !== 'reject') expect(popup.closed).toBe(true)
  expect(popup.document.body.children).toHaveLength(0)
  expect(w.exposed.status().detail).toMatchObject(action === 'reopen' ? { open: true, form: 'dialog', title: '新目标' } : { open: false })
  if (action !== 'unmount') w.unmount()
  w.reply()
})

it('组件内边界手势在卡片视图转发为桌面滚动事件，预览不转发', async () => {
  const w = widget({ preview: false })
  await w.frame.attrs.onLoad()
  w.receive('xtab-script:gesture', { kind: 'pan', phase: 'move', deltaY: 48 })
  expect(w.events.at(-1)).toMatchObject({
    type: 'xtab:desktop-gesture',
    detail: { kind: 'pan', phase: 'move', deltaY: 48 },
  })
  const preview = widget({ preview: true })
  await preview.frame.attrs.onLoad()
  preview.receive('xtab-script:gesture', { kind: 'wheel', deltaY: 120 })
  expect(preview.events).toEqual([])
})

it('详情打开携带数据并支持关闭回传，不写入存储', async () => {
  const w = widget()
  await w.frame.attrs.onLoad()
  await w.exposed.changeView('detail', { options: {}, data: { text: 'hello', result: '释义' } })
  const open = async () => {
    const frame = w.detail().children[1].children.find((node: any) => node?.tag === 'iframe')
    const messages: any[] = []
    const source = { postMessage: (data: any) => messages.push(data) }
    frame.attrs.ref.value = { contentWindow: source }
    await frame.attrs.onLoad()
    return { messages, host: w.hosts.at(-1) }
  }
  const first = await open()
  expect(first.messages[0]).toMatchObject({ type: 'xtab-script:init', view: 'detail', detailData: { text: 'hello', result: '释义' } })
  await first.host.options.onDetail('detail', { action: 'data', data: { text: 'edited', result: '新译文' } })
  await first.host.options.onDetail('card', {})
  expect(w.messages.filter((m) => m.type === 'xtab-script:detailClose').at(-1)).toMatchObject({
    type: 'xtab-script:detailClose',
    data: { text: 'edited', result: '新译文' },
  })
  expect(w.messages.filter((m) => m.value?.service === 'storage' || m.type === 'xtab-script:storage')).toEqual([])
  await w.exposed.changeView('detail', { options: {} })
  const second = await open()
  expect(second.messages[0].detailData).toBe(null)
  await second.host.options.onDetail('card', { data: { explicit: true } })
  expect(w.messages.filter((m) => m.type === 'xtab-script:detailClose').at(-1).data).toEqual({ explicit: true })
})

it('GM_openDetailForm 在独立浮出窗口内创建详情沙箱并支持关闭回传与窗口关闭', async () => {
  const w = widget({ preview: false, extension: true })
  await w.frame.attrs.onLoad()
  const openPopup = async (options: Record<string, any>, data: any) => {
    const popup = fakeExternalWindow()
    w.window.open = () => popup
    await w.exposed.changeView('detail', { form: 'popup', options, data })
    expect(w.exposed.status().detail).toMatchObject({ form: 'popup', open: true, loading: true })
    const wrapper = popup.document.body.children[0]
    const content = wrapper.children.find((child: any) => child.children.some((item: any) => item.tag === 'iframe'))
    const frame = content.children[0]
    const messages: any[] = []
    frame.contentWindow = { postMessage: (value: any) => messages.push(structuredClone(value)) }
    popup.postMessage = (data: any) => {
      if (data?.__xtabDetailHost) frame.contentWindow.postMessage(structuredClone(data.payload))
    }
    await frame.listeners.get('load')({ target: frame })
    return { popup, frame, messages }
  }

  const first = await openPopup({ width: 900, height: 620, header: true, title: '播放' }, { text: 'hello' })
  expect(first.popup.document.title).toBe('播放 · 详情')
  expect(first.messages[0]).toMatchObject({ type: 'xtab-script:init', view: 'detail', detailData: { text: 'hello' } })
  first.popup.dispatch('message', { source: first.frame.contentWindow, data: { run: first.messages[0].run, type: 'xtab-script:ready' } })
  expect(w.exposed.status().detail).toMatchObject({ form: 'popup', ready: true, loading: true })
  first.popup.dispatch('message', { source: first.frame.contentWindow, data: { run: first.messages[0].run, type: 'xtab-script:viewPainted' } })
  expect(w.exposed.status().detail.loading).toBe(false)
  w.hosts.at(-1).options.onDetail('detail', { action: 'data', data: { done: 1 } })
  await w.exposed.changeView('card')
  expect(first.popup.closed).toBe(true)
  expect(w.messages.filter((m) => m.type === 'xtab-script:detailClose').at(-1)).toMatchObject({ data: { done: 1 } })
  expect(w.exposed.status().detail.open).toBe(false)
  expect(first.popup.listeners.get('message')?.size || 0).toBe(0)

  const second = await openPopup({ header: false }, null)
  expect(second.popup.document.body.children[0].children).toHaveLength(1)
  second.popup.dispatch('pagehide', {})
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(second.popup.closed).toBe(true)
  expect(w.exposed.status().detail.open).toBe(false)
  w.unmount()
  w.reply()
})

it('GM_openDetailForm 画中画形态按尺寸请求窗口，缺少接口或被拦截时回退普通弹窗', async () => {
  const w = widget({ preview: false, extension: true })
  await w.frame.attrs.onLoad()
  const popup = fakeExternalWindow()
  const requested: any[] = []
  w.window.documentPictureInPicture = {
    requestWindow: async (size: any) => {
      requested.push(size)
      return popup
    },
  }
  await w.exposed.changeView('detail', { form: 'pip', options: { width: 820, height: 560 }, data: { mode: 'pip' } })
  expect(requested).toEqual([{ width: 820, height: 560 }])
  expect(w.exposed.status().detail).toMatchObject({ form: 'pip', open: true })
  expect(w.exposed.status().detail.options).toMatchObject({ mask: false, maskBlur: false, shadow: false })
  await w.exposed.changeView('card')
  expect(popup.closed).toBe(true)

  delete w.window.documentPictureInPicture
  await w.exposed.changeView('detail', { form: 'pip', options: {}, data: { mode: 'fallback' } })
  expect(w.exposed.status().detail).toMatchObject({ form: 'dialog', open: true })
  expect(w.detailElement.open).toBe(true)
  expect(w.detail().attrs.class).toEqual(expect.arrayContaining(['mask-hidden', 'mask-no-blur', 'no-shadow']))
  await w.exposed.changeView('card')
  expect(w.detailElement.open).toBe(false)

  w.window.documentPictureInPicture = {
    requestWindow: async () => {
      throw Error('没有用户手势')
    },
  }
  await w.exposed.changeView('detail', { form: 'pip', options: {} })
  expect(w.exposed.status().detail).toMatchObject({ form: 'dialog', open: true })
  expect(w.exposed.status().detail.options).toMatchObject({ mask: false, maskBlur: false, shadow: false })
  await w.exposed.changeView('card')
  await w.exposed.changeView('detail', { form: 'pip', options: { mask: true, maskBlur: true, shadow: true } })
  expect(w.exposed.status().detail.options).toMatchObject({ mask: true, maskBlur: true, shadow: true })
  await w.exposed.changeView('card')
  await w.exposed.changeView('detail')
  expect(w.exposed.status().detail).toMatchObject({ mask: true, maskBlur: true })
  expect(w.detail().attrs.class).not.toContain('no-shadow')
  await w.exposed.changeView('card')
  w.unmount()
  w.reply()
})

it('关闭前保存超时保留窗口，不无限等待', async () => {
  vi.useFakeTimers()
  try {
    const w = widget()
    await w.frame.attrs.onLoad()
    await w.exposed.changeView('detail')
    const frame = w.detail().children[1].children.find((node: any) => node?.tag === 'iframe')
    const messages: any[] = []
    const source = { postMessage: (data: any) => messages.push(data) }
    frame.attrs.ref.value = { contentWindow: source }
    await frame.attrs.onLoad()
    w.listeners.get('message')!({ source, data: { run: messages[0].run, type: 'xtab-script:ready' } })
    w.listeners.get('message')!({ source, data: { run: messages[0].run, type: 'xtab-script:viewPainted' } })
    w.listeners.get('message')!({ source, data: { run: messages[0].run, type: 'xtab-script:detailCloseGuard', value: { enabled: true } } })
    const closing = expect(w.exposed.changeView('card')).rejects.toThrow(/超时/)
    await vi.advanceTimersByTimeAsync(15000)
    await closing
    expect(w.detailElement.open).toBe(true)
    expect(w.hosts[1].stopped).toBe(false)
  } finally { vi.useRealTimers() }
})

it('本机缓存尚未返回时已通知沙箱准备 Vue，缓存完成后才初始化组件', async () => {
  let complete!: (value: unknown) => void
  const pending = new Promise((resolve) => { complete = resolve })
  const source = '// ==UserScript==\n// @name 缓存测试\n// @description 启动测试\n// @require vue3\n// ==/UserScript==\nroot.textContent="ready"'
  const w = widget({ preview: false, realMetadata: true, config: { sourceScript: source } })
  w.window.__XTAB_SERVICE = () => pending
  const started = w.frame.attrs.onLoad()
  expect(w.messages.map((message) => message.type)).toContain('xtab-script:prepare')
  expect(w.messages.some((message) => message.type === 'xtab-script:init')).toBe(false)
  complete({ source })
  await started
  expect(w.messages.find((message) => message.type === 'xtab-script:init')?.metadata.vue).toBe(true)
})

it('使用锁迟到时已卸载的组件立即释放，不创建宿主也不遗留活动占用', async () => {
  const release = vi.fn()
  let acquired!: (release: () => void) => void
  const w = widget({ retainPackage: () => new Promise(resolve => { acquired = resolve }) })
  const started = w.frame.attrs.onLoad()
  w.unmount()
  w.reply()
  acquired(release)
  await started
  expect(release).toHaveBeenCalledOnce()
  expect(w.hosts).toHaveLength(0)
})

/** 模拟画中画 / 独立弹窗的同源窗口与最小 DOM，用于验证外置详情宿主流程。 */
function fakeExternalWindow() {
  const listeners = new Map<string, Set<Function>>()
  const node = (tag: string) => {
    const child: any = {
      tag,
      style: { cssText: '' },
      attrs: {} as Record<string, string>,
      children: [] as any[],
      listeners: new Map<string, Function>(),
      textContent: '',
      parentElement: null,
      setAttribute(name: string, value: string) {
        this.attrs[name] = value
      },
      addEventListener(type: string, fn: Function) {
        this.listeners.set(type, fn)
      },
      removeEventListener(type: string) {
        this.listeners.delete(type)
      },
      append(...items: any[]) {
        for (const item of items) {
          item.parentElement = this
          this.children.push(item)
        }
      },
      appendChild(item: any) {
        this.append(item)
      },
      replaceChildren() {
        this.children = []
      },
    }
    return child
  }
  const document: any = { documentElement: node('html'), body: node('body'), title: '', createElement: node }
  document.documentElement.appendChild(document.body)
  const win: any = {
    closed: false,
    document,
    listeners,
    addEventListener(type: string, fn: Function) {
      let set = listeners.get(type)
      if (!set) listeners.set(type, (set = new Set()))
      set.add(fn)
    },
    removeEventListener(type: string, fn: Function) {
      listeners.get(type)?.delete(fn)
    },
    dispatch(type: string, event: any) {
      for (const fn of [...(listeners.get(type) || [])]) fn(event)
    },
    close() {
      this.closed = true
    },
  }
  return win
}

function widget(
  options: {
    reactive?: boolean
    source?: string
    resolveSource?: (key: string, source: string) => Promise<any>
    retainPackage?: (key: string) => Promise<() => void>
    preview?: boolean
    config?: Record<string, any>
    /** 桌面网格上下文，用于验证 GM_getCard().layout 的实际列数与格子度量。 */
    grid?: any
    /** 使用真实的头部解析，验证无源码预览必须由运行包接管。 */
    realMetadata?: boolean
    cachedSnapshot?: { image: string; width: number; height: number }
    saveSnapshot?: Function
    /** 模拟 Chromium 扩展环境，供画中画与独立浮出窗口路径使用。 */
    extension?: boolean
    localStorage?: { getItem: Function; setItem: Function }
    owner?: any
    queue?: ReturnType<typeof createCardActivationQueue>
    displayCache?: ReturnType<typeof staticCards.createStaticCardCache>
    initialService?: Function
    captureReply?: (message: any) => any
  } = {},
) {
  const messages: any[] = [],
    events: any[] = [],
    hosts: any[] = [],
    listeners = new Map<string, Function>()
  let restart!: Function, unmount!: Function
  const source = { postMessage: (value: any) => { messages.push(structuredClone(value)); if(value.type === 'xtab-script:staticCapture') queueMicrotask(()=>listeners.get('message')?.({ source, data: { type: 'xtab-script:staticCapture', run: value.run, value: options.captureReply ? {token:value.token,...options.captureReply(value)} : value.mode === 'entry' ? { token: value.token, safe: true } : { token: value.token, card: { width: 300, height: 140, theme: 'light', tree: { tag: 'div', children: ['缓存内容'] } } } } })) } }
  const rawConfig = { ...(options.config || {}) }
  const hasLegacySource = Object.prototype.hasOwnProperty.call(rawConfig, 'sourceScript')
  const explicitSource = options.source !== undefined ? options.source : hasLegacySource ? rawConfig.sourceScript : 'code'
  delete rawConfig.sourceScript
  const props = reactive({
    data: {
      id: 'test',
      size: '2x2',
      config: { scriptEnabled: true, pluginId: 'package', ...rawConfig },
    },
    preview: options.preview ?? true,
    source: explicitSource,
  })
  const staticValues = new Map<string, string>()
  const displayCache = options.displayCache || staticCards.createStaticCardCache({ getItem: key => staticValues.get(key) ?? null, setItem: (key, value) => { staticValues.set(key, value) }, removeItem: key => { staticValues.delete(key) }, key: index => [...staticValues.keys()][index] ?? null, get length() { return staticValues.size } })
  const context = vm.createContext({
    Date,
    AbortController,
    DOMException,
    ...staticCards,
    validateStaticTabs,
    staticCardCache: () => displayCache,
    cardActivationQueue: options.queue || createCardActivationQueue(),
    createCardLifecycle,
    cardWakeScheduler: createCardWakeScheduler({ setTimer: () => 0, clearTimer() {} }),
    localStorage: options.localStorage,
    ...snapshotCache,
    h: (tag: any, attrs: any, children: any) => ({ tag, attrs, children }),
    ref: options.reactive ? vueRef : (value: any) => ({ value }),
    inject: (key?: string) => (key === 'xtab-widget-grid' ? options.grid : key === 'xtab-media-owner' && options.owner ? options.owner : vueRef('light')),
    watch: options.reactive
      ? vueWatch
      : (_read: any, fn: Function) => {
          restart = fn
        },
    unmounted: (fn: Function) => {
      unmount = fn
    },
    onMounted: (fn: Function) => fn(),
    nextTick: async () => {},
    crypto,
    jsonValue,
    notesClipPath,
    registerCardMenu,
    updateCardMenu,
    unregisterCardMenu,
    clearCardMenu,
    setTimeout,
    clearTimeout,
    // 卡片坐标会扣掉所属分组面板的平移量，按测试元素自带的 transform 返回计算样式。
    getComputedStyle: (element: any) => ({ transform: element?.transform || 'none', borderRadius: element?.borderRadius || '' }),
    document: {
      addEventListener: (name: string, fn: Function) => listeners.set('document:' + name, fn),
      removeEventListener: (name: string) => listeners.delete('document:' + name),
      documentElement: { style: {} },
      activeElement: undefined,
    },
    window: {
      __XTAB_SERVICE: options.initialService,
      innerWidth: 1200,
      innerHeight: 800,
      addEventListener: (name: string, fn: Function) => listeners.set(name, fn),
      removeEventListener: (name: string) => listeners.delete(name),
      dispatchEvent: (event: any) => {
        events.push(event)
        return true
      },
    },
    CustomEvent: class {
      type: string
      detail: any
      constructor(type: string, init?: { detail?: any }) {
        this.type = type
        this.detail = init?.detail
      }
    },
    BUILTINS: [],
    LEGACY_BUILTINS: [],
    WidgetMoveHandle: {},
    scriptSource: options.realMetadata ? realScriptSource : (v: any) => v,
    scriptMetadata: options.realMetadata
      ? realScriptMetadata
      : (value: string) => ({ name: '测试', version: /@version\s+(\S+)/.exec(value)?.[1] || '' }),
    scriptPageCapable: () => false,
    registerDesktopCard: () => () => {},
    pageUrl: () => 'plugin.html',
    retainPluginPackage: options.retainPackage || (async () => () => {}),
    packageKeyOf: (config: any) => config.pluginId || config.scriptUid || config.packageKey || '',
    ...(options.extension ? { chrome: { runtime: { id: 'test-extension' } } } : {}),
    ...(options.resolveSource ? { resolvePluginSource: options.resolveSource } : {}),
    scriptMessage: (event: any, target: any, run: string) => realScriptMessage({ origin: 'null', ...event }, target, run),
    createScriptMedia: () => ({ handle: () => Promise.resolve(), sync() {}, destroy() {} }),
    createScriptHost: (options: any) => {
      const host = {
        options,
        stopped: false,
        paused: false,
        waitForIdle: async () => {},
        canSleep: () => true,
        getWakeSchedule: () => ({ nextRunAt: null }),
        stop() {
          this.stopped = true
        },
        pause() {
          this.paused = true
        },
        resume() {
          this.paused = false
        },
      }
      hosts.push(host)
      return host
    },
  })
  vm.runInContext(
    fs
      .readFileSync('native/script-widget.js', 'utf8')
      .replace(/^import .*;\r?\n/gm, '')
      .replace('export default', 'globalThis.Widget='),
    context,
  )
  let exposed: any
  // Vue 仅在 setup 声明两个参数时创建上下文，否则传入 null。
  const render = context.Widget.setup(
      props,
      context.Widget.setup.length > 1
        ? {
            expose: (value: any) => {
              exposed = value
            },
          }
        : null,
    ),
    tree = render(),
    popover = tree.children[1],
    surface = popover.children[0],
    frame = surface?.children.find((child: any) => child?.tag === 'iframe')
  // 详情弹窗是独立元素，用固定假元素承接 showModal/close，卡片弹窗不再参与详情。
  const detailElement = {
    open: false,
    modal: false,
    showModal() {
      this.open = true
      this.modal = true
    },
    close() {
      this.open = false
      this.modal = false
    },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 }),
  }
  tree.children[2].attrs.ref.value = detailElement
  if (frame) frame.attrs.ref.value = { contentWindow: source }
  const reply = () =>
    listeners.get('message')?.({
      source: frame.attrs.ref.value.contentWindow,
      data: { type: 'xtab-script:disposed', run: messages.find((m) => m.type === 'xtab-script:dispose').run },
    })
  return {
    exposed,
    displayCache,
    props,
    render,
    tree,
    popover,
    surface,
    frame,
    detail: () => render().children[2],
    detailElement,
    messages,
    events,
    hosts,
    listeners,
    window: context.window,
    document: context.document,
    restart: () => restart(),
    unmount: () => unmount(),
    reply,
    mountCard: async () => { const node=render().children[1].children[0].children.find((n:any)=>n?.tag==='iframe');node.attrs.ref.value={contentWindow:source};await node.attrs.onLoad() },
    receive: (type: string, value: any) =>
      listeners.get('message')?.({
        source: frame?.attrs.ref.value?.contentWindow || source,
        data: { type, value, run: messages.filter((m) => m.type === 'xtab-script:init').at(-1).run },
      }),
  }
}
it('详情首帧全屏，局部更新和重复打开保持外观，重新打开恢复默认', async () => {
  const w = widget()
  await w.frame.attrs.onLoad()
  await w.exposed.changeView('detail', { options: { fullscreen: true, header: false, width: 1100, height: 720 } })
  expect(w.detail().attrs.class).toContain('is-fullscreen')
  expect(w.detail().children[0].attrs.style.display).toBe('none')
  const revision = w.detail().children[1].children[0].attrs.key
  await w.exposed.updateDetail({ fullscreen: false, width: 900 })
  expect(w.detail().attrs.class).not.toContain('is-fullscreen')
  expect(w.detail().attrs.style['--script-detail-width']).toBe('900px')
  expect(w.detail().attrs.style['--script-detail-height']).toBe('720px')
  expect(w.detail().children[0].attrs.style.display).toBe('none')
  await w.exposed.changeView('detail', { options: {} })
  expect(w.detail().children[1].children[0].attrs.key).toBe(revision)
  expect(w.detail().children[0].attrs.style.display).toBe('none')
  await expect(w.exposed.updateDetail({ width: 800, header: 'false' })).rejects.toThrow('header')
  expect(w.detail().attrs.style['--script-detail-width']).toBe('900px')
  await w.exposed.changeView('card')
  await expect(w.exposed.updateDetail({ fullscreen: true })).rejects.toThrow('未打开')
  await w.exposed.changeView('detail')
  expect(w.detail().attrs.class).not.toContain('is-fullscreen')
  // header 默认隐藏，重新打开省略 header 时恢复默认不显示标题栏。
  expect(w.detail().children[0].attrs.style.display).toBe('none')
  expect(w.detail().attrs.class).toContain('has-custom-header')
  await w.exposed.changeView('card')
  // 显式传 header:true 才显示宿主标题栏。
  await w.exposed.changeView('detail', { options: { header: true } })
  expect(w.detail().children[0].attrs.style.display).toBe('flex')
  expect(w.detail().attrs.class).not.toContain('has-custom-header')
  await w.exposed.changeView('card')
})

it('未声明组件保持 live，不处理旧图片快照，不为显示缓存遍历组件', async () => {
  const w = widget({ preview: false })
  await w.frame.attrs.onLoad(); w.receive('xtab-script:ready', null)
  w.receive('xtab-script:snapshot', { width: 300, height: 140, tree: { tag: 'div' } })
  expect(w.exposed.status().running).toBe(true)
  expect(w.render().children[1].children[0].children.some((n: any) => n?.tag === 'img')).toBe(false)
  w.unmount(); w.reply()
})

it('百分比详情尺寸、拖拽和键盘调整保持响应式与实例，关闭或禁用后释放捕获', async () => {
  const w = widget()
  await w.frame.attrs.onLoad()
  await w.exposed.changeView('detail', { options: { width: '80%', height: '75%', resizable: true } })
  expect(w.detail().attrs.style['--script-detail-width']).toBe('80vw')
  expect(w.detail().attrs.style['--script-detail-height']).toBe('75dvh')
  const key = w.detail().children[1].children[0].attrs.key
  const handle = () => w.detail().children.find((node: any) => node?.attrs?.class === 'xtab-script-detail-resize')
  let captured = false
  const target = {
    setPointerCapture: () => {
      captured = true
    },
    releasePointerCapture: () => {
      captured = false
    },
  }
  const event = (x: number, y: number) => ({
    button: 0,
    pointerId: 7,
    clientX: x,
    clientY: y,
    currentTarget: target,
    preventDefault() {},
    stopPropagation() {},
  })
  w.detailElement.getBoundingClientRect = () => ({ left: 120, top: 100, width: 960, height: 600, right: 1080, bottom: 700 })
  handle().attrs.onPointerdown(event(1080, 700))
  expect(captured).toBe(true)
  handle().attrs.onPointermove(event(1110, 720))
  expect(w.exposed.status().detail.options).toMatchObject({ width: '85%', height: '80%', resizable: true })
  handle().attrs.onPointermove(event(9999, 9999))
  const options = w.exposed.status().detail.options
  expect(parseFloat(options.width)).toBeLessThanOrEqual((1160 / 1200) * 100)
  expect(parseFloat(options.height)).toBeLessThanOrEqual(95)
  expect(w.detail().children[1].children[0].attrs.key).toBe(key)
  await w.exposed.updateDetail({ resizable: false })
  expect(captured).toBe(false)
  expect(handle()).toBeFalsy()
  await w.exposed.updateDetail({ resizable: true, width: 600, height: 400 })
  w.detailElement.getBoundingClientRect = () => ({ left: 300, top: 200, width: 600, height: 400, right: 900, bottom: 600 })
  handle().attrs.onKeydown({ key: 'ArrowRight', shiftKey: false, preventDefault() {}, stopPropagation() {} })
  expect(w.exposed.status().detail.options.width).toBe(610)
  await w.exposed.updateDetail({ fullscreen: true })
  expect(handle()).toBeFalsy()
  await w.exposed.updateDetail({ fullscreen: false })
  handle().attrs.onPointerdown(event(900, 600))
  await w.exposed.changeView('card')
  expect(captured).toBe(false)
  await w.exposed.changeView('detail')
  expect(w.exposed.status().detail.options).toEqual({})
  expect(handle()).toBeFalsy()
  await w.exposed.changeView('card')
})

it('百分比参数校验原子拒绝非法尺寸，100%有效，圆角不接受百分比', async () => {
  const w = widget()
  await w.frame.attrs.onLoad()
  await w.exposed.changeView('detail', { options: { width: '100%', height: '88.5%' } })
  for (const bad of ['0%', '-1%', '101%', 'calc(100% - 1px)', '80px', 'NaN%', 'Infinity%', '']) {
    await expect(w.exposed.updateDetail({ width: '50%', height: bad })).rejects.toThrow()
    expect(w.exposed.status().detail.options.width).toBe('100%')
  }
  await expect(w.exposed.updateDetail({ radius: '20%' })).rejects.toThrow()
  await expect(w.exposed.updateDetail({ resizable: 'true' })).rejects.toThrow()
  await w.exposed.changeView('card')
})

it('拖拽中旧全屏接口和小屏自动全屏立即释放捕获并恢复内容命中', async () => {
  const w = widget()
  await w.frame.attrs.onLoad()
  await w.exposed.changeView('detail', { options: { resizable: true } })
  let captured = false
  const start = () => {
    const handle = w.detail().children.find((node: any) => node?.attrs?.class === 'xtab-script-detail-resize')
    handle.attrs.onPointerdown({
      button: 0,
      pointerId: 1,
      clientX: 600,
      clientY: 400,
      preventDefault() {},
      stopPropagation() {},
      currentTarget: {
        setPointerCapture() {
          captured = true
        },
        releasePointerCapture() {
          captured = false
        },
      },
    })
    expect(w.exposed.status().detail.resizing).toBe(true)
  }
  start()
  await w.exposed.changeView('detail', { fullscreen: true })
  expect(captured).toBe(false)
  expect(w.exposed.status().detail.resizing).toBe(false)
  await w.exposed.changeView('detail', { fullscreen: false })
  start()
  w.window.innerWidth = 700
  w.listeners.get('resize')?.()
  expect(captured).toBe(false)
  expect(w.exposed.status().detail.resizing).toBe(false)
  expect(w.detail().attrs.class).not.toContain('is-resizing')
  await w.exposed.changeView('card')
})

it('详情状态区分打开、脚本就绪和错误，不把加载提示消失当成就绪', async () => {
  const w = widget()
  await w.frame.attrs.onLoad()
  expect(w.exposed.status().ready).toBe(false)
  w.receive('xtab-script:ready', undefined)
  expect(w.exposed.status().ready).toBe(true)
  await w.exposed.changeView('detail', { options: { fullscreen: true, header: false } })
  expect(w.exposed.status().detail).toMatchObject({ open: true, ready: false, loading: true, fullscreen: true, header: false })
  const frame = w.detail().children[1].children.find((child: any) => child?.tag === 'iframe')
  const messages: any[] = []
  const target = { postMessage: (value: any) => messages.push(value) }
  frame.attrs.ref.value = { contentWindow: target }
  await frame.attrs.onLoad()
  const run = messages.find((m) => m.type === 'xtab-script:init').run
  w.listeners.get('message')?.({ source: target, data: { run, type: 'xtab-script:ready' } })
  expect(w.exposed.status().detail).toMatchObject({ open: true, ready: true, loading: true })
  w.listeners.get('message')?.({ source: target, data: { run, type: 'xtab-script:viewPainted' } })
  expect(w.exposed.status().detail.loading).toBe(false)
  w.listeners.get('message')?.({ source: target, data: { run, type: 'xtab-script:error', value: '详情失败' } })
  expect(w.exposed.status().detail).toMatchObject({ ready: false, error: '详情失败' })
  await w.exposed.changeView('card')
  expect(w.exposed.status().detail).toMatchObject({ open: false, ready: false, loading: false })
})

it('浮层通过普通容器打开，只有详情聚焦 dialog，尺寸与视图变化不重载 iframe', async () => {
  const scope = effectScope(),
    w = scope.run(() => widget({ reactive: true }))!
  let popup = false,
    modal = false
  // 分开模拟两个顶层入口，防止下拉再次调用 dialog.showPopover 抢走 iframe 焦点。
  const popover = {
    matches: () => popup,
    showPopover() {
      popup = true
    },
    hidePopover() {
      popup = false
    },
  }
  const element = {
    open: true,
    showPopover() {
      throw new Error('卡片浮层不能使用 dialog 的自动聚焦')
    },
    close() {
      this.open = false
      modal = false
    },
    show() {
      this.open = true
    },
    showModal() {
      this.open = true
      modal = true
    },
    querySelector: () => null,
  }
  w.tree.attrs.ref.value = { getBoundingClientRect: () => ({ left: 350, top: 280, width: 120, height: 120, right: 470, bottom: 400 }) }
  expect(w.popover.tag).toBe('div')
  expect(w.surface.attrs.popover).toBeUndefined()
  w.popover.attrs.ref.value = popover
  w.surface.attrs.ref.value = element
  try {
    await w.frame.attrs.onLoad()
    w.props.data.size = '2x4'
    await nextTick()
    await new Promise((resolve) => setImmediate(resolve))
    const layoutMessage = w.messages.at(-1)
    expect(layoutMessage).toMatchObject({
      type: 'xtab-script:layout',
      layout: { size: '2x4', cardBounds: { x: 350, y: 280, width: 120, height: 120 } },
    })
    // 预览没有桌面网格上下文，按容器宽高与声明列数推算格子尺寸。
    expect(layoutMessage?.layout).toMatchObject({
      rows: 2,
      columns: 4,
      renderedRows: 2,
      renderedColumns: 4,
      width: 120,
      height: 120,
      cell: 30,
      gap: 0,
      rowGap: 0,
      compressed: false,
    })
    expect(w.messages.some((m) => m.type === 'xtab-script:dispose')).toBe(false)
    // 预览不能创建覆盖桌面的浮窗；正式实例只接受有限矩形。
    w.receive('xtab-script:surfaces', [{ x: 90, y: 90, width: 210, height: 160 }])
    await nextTick()
    expect(popup).toBe(false)
    w.props.preview = false
    w.receive('xtab-script:surfaces', [{ x: 90, y: 90, width: 210, height: 160 }])
    await nextTick()
    await new Promise((resolve) => setImmediate(resolve))
    expect(popup).toBe(true)
    w.window.innerWidth = 300
    w.window.innerHeight = 200
    w.listeners.get('resize')?.()
    expect(popup).toBe(false)
    w.window.innerWidth = 1200
    w.window.innerHeight = 800
    w.listeners.get('resize')?.()
    expect(popup).toBe(true)
    expect(w.render().children[1].children[0].attrs.style['--script-surfaces-clip']).toContain('M90 90H300V250H90Z')
    await w.exposed.changeView('detail', { options: { width: 1080, height: 720, header: false, radius: 22 } })
    expect(w.detailElement.modal).toBe(true)
    expect(popup).toBe(false)
    expect(w.detail().attrs.style['--script-detail-width']).toBe('1080px')
    // 卡片弹窗永远是卡片视图，不承载详情。
    expect(w.render().children[1].children[0].attrs.class).not.toContain('is-detail')
    await w.exposed.changeView('card')
    expect(w.detailElement.modal).toBe(false)
    expect(popup).toBe(true)
    expect(w.messages.filter((m) => m.type === 'xtab-script:init')).toHaveLength(1)
    w.receive('xtab-script:surfaces', [])
    await nextTick()
    expect(popup).toBe(false)
    w.receive('xtab-script:surfaces', [{ x: 0, y: 0, width: 1200, height: 800 }])
    await nextTick()
    expect(popup).toBe(false)
    const stop = w.exposed.stop()
    w.receive('xtab-script:surfaces', [{ x: 90, y: 90, width: 210, height: 160 }])
    await nextTick()
    expect(popup).toBe(false)
    w.reply()
    await stop
  } finally {
    scope.stop()
  }
})
it('桌面网格列数不足时 layout 报告实际渲染列数与压缩状态', async () => {
  const w = widget({ reactive: true, preview: false, grid: vueRef({ cell: 76, gap: 20, rowGap: 20, columns: 3 }) })
  w.props.data.size = '2x4'
  w.tree.attrs.ref.value = {
    getBoundingClientRect: () => ({ left: 350, top: 280, width: 268, height: 156, right: 618, bottom: 436 }),
  }
  await w.frame.attrs.onLoad()
  await nextTick()
  await new Promise((resolve) => setImmediate(resolve))
  const layout = w.messages.filter((message) => message.type === 'xtab-script:layout').at(-1)?.layout
  expect(layout).toMatchObject({
    size: '2x4',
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
it('详情使用独立实例，打开时暂停卡片宿主，关闭后销毁详情并恢复卡片', async () => {
  const w = widget({ reactive: true, preview: false })
  w.tree.attrs.ref.value = { getBoundingClientRect: () => ({ left: 100, top: 120, width: 240, height: 160, right: 340, bottom: 280 }) }
  await w.frame.attrs.onLoad()
  expect(w.hosts).toHaveLength(1)
  await w.exposed.changeView('detail')
  // 卡片实例保持原样：不销毁、不重载、不再收到详情视图消息。
  expect(w.hosts[0].paused).toBe(true)
  expect(w.messages.filter((message) => message.type === 'xtab-script:init')).toHaveLength(1)
  expect(w.messages.some((message) => message.type === 'xtab-script:dispose')).toBe(false)
  expect(w.messages.some((message) => message.type === 'xtab-script:view')).toBe(false)
  const dialog = w.detail()
  expect(dialog.attrs.class).toContain('is-detail')
  const detailFrame = dialog.children[1].children.find((child: any) => child?.tag === 'iframe')
  const detailMessages: any[] = []
  detailFrame.attrs.ref.value = { contentWindow: { postMessage: (value: any) => detailMessages.push(structuredClone(value)) } }
  await detailFrame.attrs.onLoad()
  const init = detailMessages.find((message) => message.type === 'xtab-script:init')
  expect(init?.view).toBe('detail')
  expect(init?.code).toBe('code')
  expect(init?.layout.cardBounds).toEqual({ x: 100, y: 120, width: 240, height: 160 })
  expect(w.hosts).toHaveLength(2)
  expect(w.hosts[1].options.cacheComponent).toBe(w.hosts[0].options.component)
  expect(w.hosts[1].options.component).not.toBe(w.hosts[0].options.component)
  expect(w.hosts[1].stopped).toBe(false)
  await w.exposed.changeView('card')
  expect(w.detail().children[1].children.find((child: any) => child?.tag === 'iframe')).toBeUndefined()
  expect(w.hosts[1].stopped).toBe(true)
  expect(w.hosts[0].paused).toBe(false)
  expect(detailMessages.some((message) => message.type === 'xtab-script:dispose')).toBe(true)
  expect(w.messages.filter((message) => message.type === 'xtab-script:init')).toHaveLength(1)
})
it('桌面重新构造同值渲染条目时不销毁脚本 iframe', async () => {
  const scope = effectScope()
  const w = scope.run(() => widget({ reactive: true }))!
  try {
    await w.frame.attrs.onLoad()
    expect(w.exposed.status().error).toBe('')
    expect(w.messages.filter((m) => m.type === 'xtab-script:init')).toHaveLength(1)
    w.props.data = { ...w.props.data, config: { ...w.props.data.config } }
    await nextTick()
    expect(w.messages.filter((m) => m.type === 'xtab-script:dispose')).toHaveLength(0)
  } finally {
    scope.stop()
  }
})
it('宿主展开收起只改变裁切与偏移，iframe 始终保持相同视口', async () => {
  const w = widget({ preview: false })
  let popup = false
  w.tree.attrs.ref.value = { getBoundingClientRect: () => ({ left: 250, top: 180, width: 600, height: 80 }) }
  w.popover.attrs.ref.value = {
    matches: () => popup,
    showPopover() {
      popup = true
    },
    hidePopover() {
      popup = false
    },
  }
  const frameStyle = () => w.render().children[1].children[0].children[0].attrs.style
  await w.frame.attrs.onLoad()
  expect(w.messages.find((m) => m.type === 'xtab-script:init').layout.stableViewport).toBe(true)
  expect(frameStyle()).toMatchObject({ width: '1200px', height: '800px', left: '-250px', top: '-180px' })
  for (let count = 0; count < 3; count++) {
    w.receive('xtab-script:surfaces', [{ x: 250, y: 260, width: 300, height: 160 }])
    await nextTick()
    expect(popup).toBe(true)
    expect(frameStyle()).toMatchObject({ width: '1200px', height: '800px', left: '0px', top: '0px' })
    w.receive('xtab-script:surfaces', [])
    await nextTick()
    expect(popup).toBe(false)
    expect(frameStyle()).toMatchObject({ width: '1200px', height: '800px', left: '-250px', top: '-180px' })
  }
  expect(w.messages.filter((m) => m.type === 'xtab-script:init')).toHaveLength(1)
  expect(w.messages.some((m) => m.type === 'xtab-script:dispose')).toBe(false)
})

it('组件常驻时按「本组在前台」的坐标布局，切换分组只平移不再重新对齐', async () => {
  // 分组面板用 transform 整屏平移，非当前分组的卡片会带着平移量出现在屏幕外。
  const w = widget({ preview: false })
  const panel = { transform: 'matrix(1, 0, 0, 1, 0, 800)' }
  w.tree.attrs.ref.value = {
    getBoundingClientRect: () => ({ left: 682, top: 940, right: 1150, bottom: 987, width: 468, height: 47 }),
    closest: (selector: string) => (selector === '.app-icon-item' ? panel : null),
  }
  await w.frame.attrs.onLoad()
  // 沙箱根节点与 iframe 偏移使用同一个平移后的坐标，滑动期间内容自然跟随卡片。
  expect(w.messages.find((m) => m.type === 'xtab-script:init').layout.cardBounds).toEqual({ x: 682, y: 140, width: 468, height: 47 })
  const frameStyle = w.render().children[1].children[0].children[0].attrs.style
  expect(frameStyle).toMatchObject({ left: '-682px', top: '-140px' })
  // 面板滑到前台后 transform 归零，窗口尺寸与滚动事件重新同步时坐标才是屏幕真实位置。
  panel.transform = 'none'
  w.listeners.get('resize')?.()
  expect(w.messages.at(-1)).toMatchObject({ type: 'xtab-script:layout', layout: { cardBounds: { x: 682, y: 940 } } })
})

it('资源加载中重启，新 iframe 不被旧初始化阻塞', async () => {
  let complete!: (value: any) => void
  let calls = 0
  const w = widget({
    resolveSource: async (_key, source) =>
      ++calls === 1
        ? new Promise((resolve) => {
            complete = resolve
          })
        : { code: source },
  })
  const previous = w.frame.attrs.onLoad()
  await new Promise((resolve) => setImmediate(resolve))
  w.props.source = 'new code'
  const restart = w.restart()
  w.reply()
  await restart
  // watch 回调不返回重启 Promise，等待旧 iframe 的异步清理完成再模拟新 load。
  await new Promise((resolve) => setImmediate(resolve))
  await w.frame.attrs.onLoad()
  complete({ code: 'old code' })
  await previous
  expect(w.exposed.status().error).toBe('')
  expect(w.messages.filter((m) => m.type === 'xtab-script:init').map((m) => m.code)).toEqual(['new code'])
})
it('真实 Vue 调用约定下挂载预览并提供调试接口', () => {
  const w = widget()
  expect(w.exposed.status()).toMatchObject({ view: 'card', running: true })
  expect(w.exposed.changeView).toBeTypeOf('function')
  expect(w.exposed.stop).toBeTypeOf('function')
})
it('桌面实际 Vue 克隆脚本根节点时保留独立离场钩子和清理等待', async () => {
  // 使用扩展交付的 Vue，覆盖透传属性导致 cloneVNode 克隆 transition 的真实路径。
  const context = vm.createContext({ console })
  const vendor = fs.readFileSync(referencePath('public/xtab/chunks/vendor-vue-QiEyXJYV.js'), 'utf8')
  vm.runInContext(vendor.slice(0, vendor.lastIndexOf('export{')) + ';globalThis.api={cloneVNode:ao,h:lo};', context)
  const w = widget(),
    node = context.api.h('section')
  node.transition = w.tree.transition
  const cloned = context.api.cloneVNode(node, { class: 'desktop-card' }, false, true)
  expect(cloned.transition).not.toBe(node.transition)
  expect(() => context.api.cloneVNode(cloned, null, false, true)).not.toThrow()
  let removed = false
  cloned.transition.leave({}, () => {
    removed = true
  })
  await Promise.resolve()
  expect(removed).toBe(false)
  w.reply()
  await new Promise((resolve) => setImmediate(resolve))
  expect(removed).toBe(true)
})
it('清理等待期间的旧 iframe load 不创建新宿主', async () => {
  const w = widget(),
    pending = w.restart()
  w.frame.attrs.onLoad()
  expect(w.hosts).toHaveLength(0)
  expect(w.messages.map((m) => m.type)).toEqual(['xtab-script:dispose'])
  w.reply()
  await pending
})
it('暂停和删除等待清理回执后才移除 DOM，重复 load 不重复初始化', async () => {
  const w = widget()
  await w.frame.attrs.onLoad()
  const duplicate = w.frame.attrs.onLoad()
  // 沙箱存活回执：同一文档的重复 load 不应重建宿主。
  const ping = w.messages.find((message) => message.type === 'xtab-script:ping')
  w.listeners.get('message')?.({
    source: w.frame.attrs.ref.value.contentWindow,
    data: { type: 'xtab-script:pong', token: ping.token },
  })
  await duplicate
  expect(w.hosts).toHaveLength(1)
  w.props.data.config.scriptEnabled = false
  const pending = w.restart()
  expect(w.render().children[1].children[0].tag).toBe('dialog')
  w.reply()
  await pending
  expect(w.render().children[1].tag).toBe('div')
  const other = widget()
  await other.frame.attrs.onLoad()
  other.unmount()
  let removed = false
  other.tree.transition.leave({}, () => {
    removed = true
  })
  await Promise.resolve()
  expect(removed).toBe(false)
  other.reply()
  await new Promise((resolve) => setImmediate(resolve))
  expect(removed).toBe(true)
  expect(other.hosts[0].stopped).toBe(true)
})
it('iframe 文档重载后重新初始化沙箱，避免卡片永久空白', async () => {
  const w = widget()
  await w.frame.attrs.onLoad()
  expect(w.hosts).toHaveLength(1)
  w.receive('xtab-script:ready', undefined)
  expect(w.exposed.status().ready).toBe(true)
  // 重载后的新文档没有沙箱运行时，不会回应 ping；宿主应重建并重新下发初始化。
  const reloaded = w.frame.attrs.onLoad()
  await new Promise((resolve) => setTimeout(resolve, 350))
  await reloaded
  expect(w.hosts).toHaveLength(2)
  expect(w.hosts[0].stopped).toBe(true)
  expect(w.hosts[1].stopped).toBe(false)
  expect(w.messages.filter((message) => message.type === 'xtab-script:init')).toHaveLength(2)
  // 新文档必须重新报告就绪，不能沿用已销毁沙箱的 ready。
  expect(w.exposed.status().ready).toBe(false)
  w.receive('xtab-script:ready', undefined)
  expect(w.exposed.status().ready).toBe(true)
})
it('卡片句柄只作用于视觉外壳，停止脚本时撤销全部修改', async () => {
  const w = widget()
  const styles = new Map<string, { value: string; priority: string }>(),
    classes = new Set<string>(),
    attributes = new Map<string, string>()
  const parent = {
    style: {
      setProperty(name: string, value: string, priority = '') {
        styles.set(name, { value, priority })
      },
      removeProperty(name: string) {
        styles.delete(name)
      },
    },
    classList: {
      add(name: string) {
        classes.add(name)
      },
      remove(name: string) {
        classes.delete(name)
      },
    },
    setAttribute(name: string, value: string) {
      attributes.set(name, value)
    },
    removeAttribute(name: string) {
      attributes.delete(name)
    },
  }
  await w.frame.attrs.onLoad()
  w.tree.attrs.ref.value = {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 120, height: 120 }),
    parentElement: parent,
  }
  w.receive('xtab-script:card', { action: 'style', name: 'box-shadow', value: 'none', priority: 'important' })
  w.receive('xtab-script:card', { action: 'class-add', names: ['flat'] })
  w.receive('xtab-script:card', { action: 'attribute', name: 'data-flat', value: '1' })
  // 布局属性与事件特性被拒绝，不能借句柄接管桌面。
  w.receive('xtab-script:card', { action: 'style', name: 'position', value: 'fixed' })
  w.receive('xtab-script:card', { action: 'attribute', name: 'onclick', value: 'alert(1)' })
  expect(styles.get('box-shadow')).toEqual({ value: 'none', priority: 'important' })
  expect(classes.has('flat')).toBe(true)
  expect(attributes.get('data-flat')).toBe('1')
  expect(styles.has('position')).toBe(false)
  expect(attributes.has('onclick')).toBe(false)
  const stop = w.exposed.stop()
  w.reply()
  await stop
  expect([styles.size, classes.size, attributes.size]).toEqual([0, 0, 0])
})
it('详情标题栏默认隐藏，显式 header:true 才显示宿主标题栏', async () => {
  // 源码必须在创建时传入，避免 watch 触发重启后详情实例尚未拿到初始化结果。
  const w = widget({
    reactive: true,
    config: {
      sourceScript:
        "// ==UserScript==\n// @name 天气\n// @author 云创未来\n// @description 天气组件\n// ==/UserScript==\nclass:'wx-detail' weather-icon",
    },
  })
  const surface = {
    open: true,
    close() {
      this.open = false
    },
    show() {
      this.open = true
    },
    showModal() {
      this.open = true
    },
    querySelector: () => null,
  }
  w.surface.attrs.ref.value = surface
  await w.frame.attrs.onLoad()
  await w.exposed.changeView('detail')
  const dialog = w.detail()
  expect(dialog.attrs.class).toContain('is-detail')
  expect(dialog.attrs.class).toContain('has-custom-header')
  expect(dialog.children[0].attrs.style.display).toBe('none')
  await w.exposed.changeView('card')

  // 普通脚本省略 header 时同样默认隐藏标题栏。
  const normal = widget({
    reactive: true,
    config: {
      sourceScript: '// ==UserScript==\n// @name 其他\n// @description 普通组件\n// ==/UserScript==\nwx-detail weather-icon',
    },
  })
  normal.surface.attrs.ref.value = { ...surface, open: true }
  await normal.frame.attrs.onLoad()
  await normal.exposed.changeView('detail')
  const normalDialog = normal.detail()
  expect(normalDialog.attrs.class).toContain('has-custom-header')
  expect(normalDialog.children[0].attrs.style.display).toBe('none')
  expect(normal.exposed.status().detail.header).toBe(false)
  await normal.exposed.changeView('card')
})
it('天气静态入口沿用组件尺寸与深色加载底，不出现默认高度留白和白屏', async () => {
  vi.useFakeTimers()
  try {
    const pluginId = 'p-7b98e5524bd64d52bbcb80bb'
    const source = "// ==UserScript==\n// @name 天气\n// @description 原版天气卡片与详情\n// @version 1.3.17\n// @author 云创未来\n// ==/UserScript==\nclass:'wx-detail' weather-icon"
    const weather = { preview: false, source, config: { pluginId } }
    const first = widget(weather)
    await first.frame.attrs.onLoad()
    first.receive('xtab-script:ready', null)
    first.receive('xtab-script:viewPainted', null)
    await vi.advanceTimersByTimeAsync(1000)
    expect(first.exposed.status().static).toBe(true)
    const cachedAction = first.displayCache.findLatest([
      'light', 'test', snapshotCache.snapshotSignature(first.props.data), 'light', '', pluginId,
    ])?.record.action
    expect(cachedAction).toEqual({ type: 'detail', options: { header: true } })

    // 复现旧静态缓存的默认动作：点击后应恢复天气详情尺寸和深色底，而不是 960×760 白底默认框。
    const second = widget({ ...weather, displayCache: first.displayCache })
    expect(second.exposed.status().static).toBe(true)
    const nodes = (node: any): any[] =>
      node && typeof node === 'object' ? [node, ...(Array.isArray(node.children) ? node.children.flatMap(nodes) : [])] : []
    const card = nodes(second.render()).find((node) => typeof node.attrs?.class === 'string' && node.attrs.class.includes('xtab-static-card'))
    card.attrs.onClick({ type: 'click', stopPropagation() {} })
    await vi.advanceTimersByTimeAsync(10)
    expect(second.exposed.status().detail.options).toEqual({
      width: 920, height: 600, radius: 22, background: '#101623', color: '#e9edf5', header: false, closeOnBackdrop: true,
    })
    const dialog = second.detail()
    expect(dialog.attrs.style['--script-detail-width']).toBe('920px')
    expect(dialog.attrs.style['--script-detail-height']).toBe('600px')
    expect(dialog.attrs.style['--script-detail-bg']).toBe('#101623')
    expect(dialog.attrs.style['--script-detail-color']).toBe('#e9edf5')
    expect(dialog.attrs.class).toContain('has-custom-header')
    expect(dialog.children[0].attrs.style.display).toBe('none')
    // 点击详情窗口外的遮罩区域关闭天气详情。
    second.detailElement.getBoundingClientRect = () => ({ left: 100, top: 100, width: 920, height: 600, right: 1020, bottom: 700 })
    dialog.attrs.onClick({ clientX: 10, clientY: 10 })
    await vi.advanceTimersByTimeAsync(10)
    expect(second.detailElement.open).toBe(false)
    expect(second.exposed.status().view).toBe('card')

    // 旧版天气 open() 只传尺寸和圆角，同样补齐深色底与遮罩关闭，避免加载层保持白色。
    await second.exposed.changeView('detail', { options: { width: 920, height: 600, header: false, radius: 22 } })
    expect(second.exposed.status().detail.options).toMatchObject({
      width: 920, height: 600, background: '#101623', color: '#e9edf5', closeOnBackdrop: true,
    })
    // 显式传入 false 时仍可关闭遮罩关闭能力。
    await second.exposed.updateDetail({ closeOnBackdrop: false })
    expect(second.exposed.status().detail.options.closeOnBackdrop).toBe(false)
    first.unmount(); second.unmount()
  } finally { vi.useRealTimers() }
})
it('详情加载层跟随组件自定义底色与文字色，不覆盖为白底', () => {
  const css = fs.readFileSync('src/desktop/script-widget.css', 'utf8')
  expect(css).toMatch(/\.xtab-script-detail-loading\s*\{[^}]*background:\s*var\(--script-detail-bg, var\(--d-bg, #fff\)\)/)
  expect(css).toMatch(/\.xtab-script-detail-loading\s*\{[^}]*color:\s*var\(--script-detail-color, #50617a\)/)
})
it('预览等待云端运行包就绪后加载资源，不回写桌面实例', async () => {
  let finishDownload!: (value: any) => void
  let downloaded = false
  const pending = new Promise((resolve) => {
    finishDownload = resolve
  })
  const source = '// @version 2.0.0\nroot.textContent = "preview"'
  const w = widget({
    preview: true,
    config: { pluginId: 'p-cloud', pluginVersion: '1.0.0' },
    resolveSource: async (_key, code) => {
      if (!downloaded) throw Error('插件包尚未下载')
      return { code: code + '\n// assets ready' }
    },
  })
  const events: any[] = []
  w.window.CustomEvent = class {
    constructor(public type: string) {}
  }
  w.window.dispatchEvent = (event: any) => {
    events.push(event)
    return true
  }
  w.window.__XTAB_SERVICE = async (service: string, params: any) => {
    expect(service).toBe('pluginPackage')
    expect(params).toMatchObject({ action: 'runtime', id: 'p-cloud' })
    const runtime = await pending
    downloaded = true
    return runtime
  }
  const loading = w.frame.attrs.onLoad()
  await Promise.resolve()
  await Promise.resolve()
  expect(w.messages.some((message) => message.type === 'xtab-script:init')).toBe(false)
  finishDownload({ source, version: '2.0.0' })
  await loading
  expect(w.messages.find((message) => message.type === 'xtab-script:init')).toMatchObject({
    code: source + '\n// assets ready',
    preview: true,
  })
  expect(events).toEqual([])
})
it('插件包回源不会用旧版本源码覆盖已升级的本地插件', async () => {
  const source = (version: string) =>
    `// ==UserScript==\n// @name 测试\n// @version ${version}\n// ==/UserScript==\nroot.textContent = '${version}'`
  const local = widget({
    reactive: true,
    preview: false,
    config: { pluginPackage: true, pluginVersion: '1.1.0', sourceScript: source('1.1.0') },
  })
  local.window.__XTAB_SERVICE = async () => ({ source: source('1.0.0') })
  await local.frame.attrs.onLoad()
  const kept = local.messages.find((message) => message.type === 'xtab-script:init')
  expect(kept?.code).toContain('@version 1.1.0')
  expect(kept?.code).not.toContain('@version 1.0.0')

  // 服务端确实发布了更新版本时仍允许覆盖本地源码。
  const remote = widget({
    reactive: true,
    preview: false,
    config: { pluginPackage: true, pluginVersion: '1.1.0', sourceScript: source('1.0.0') },
  })
  remote.window.__XTAB_SERVICE = async () => ({ source: source('1.2.0') })
  await remote.frame.attrs.onLoad()
  const upgraded = remote.messages.find((message) => message.type === 'xtab-script:init')
  expect(upgraded?.code).toContain('@version 1.2.0')
})
it('商城预览没有本地源码时直接采用运行包，不被发布版本号拦下', async () => {
  const source = (version: string) =>
    `// ==UserScript==\n// @name 日历\n// @description 日历\n// @version ${version}\n// ==/UserScript==\nroot.textContent = '${version}'`
  // 云端记录升到 1.0.3、运行包内脚本仍是 1.0.2：预览没有本地源码，必须用运行包运行而不是报头部缺失。
  const preview = widget({
    preview: true,
    realMetadata: true,
    config: { pluginId: 'p-cloud', pluginVersion: '1.0.3', sourceScript: '' },
  })
  preview.window.__XTAB_SERVICE = async () => ({ source: source('1.0.2'), version: '1.0.2' })
  await preview.frame.attrs.onLoad()
  expect(preview.messages.find((message) => message.type === 'xtab-script:init')?.code).toContain('@version 1.0.2')

  // 运行包头部不完整时不能接管，应继续运行本地可用源码。
  const broken = widget({
    preview: true,
    realMetadata: true,
    config: { pluginId: 'p-cloud', pluginVersion: '1.0.3', sourceScript: source('1.0.3') },
  })
  broken.window.__XTAB_SERVICE = async () => ({ source: 'root.textContent = "旧包"', version: '2.0.0' })
  await broken.frame.attrs.onLoad()
  expect(broken.messages.find((message) => message.type === 'xtab-script:init')?.code).toContain('@version 1.0.3')
})
it('天气插件包回源即使版本号相同，也不恢复旧的滚动条、全屏缺失与来源栏', async () => {
  const weather = (extra: string) =>
    `// ==UserScript==\n// @name 天气\n// @version 1.2.0\n// @author 云创未来\n// ==/UserScript==\nwx-detail weather-icon wx-fullscreen\n${extra}`
  const local = widget({
    reactive: true,
    preview: false,
    config: { pluginPackage: true, pluginVersion: '1.2.0', sourceScript: weather('#root{overflow:hidden}') },
  })
  local.window.__XTAB_SERVICE = async () => ({
    source: weather("#root{overflow:auto}\n wx-source\n height:'92px'\n height:'150px'"),
  })
  await local.frame.attrs.onLoad()
  const kept = local.messages.find((message) => message.type === 'xtab-script:init')
  expect(kept?.code).toContain('#root{overflow:hidden}')
  expect(kept?.code).not.toContain('wx-source')
  expect(kept?.code).not.toContain("height:'92px'")
})
it('云端组件运行包升级后使用新源码并通知桌面更新全部实例配置', async () => {
  const source = (version: string) =>
    `// ==UserScript==\n// @name 测试\n// @version ${version}\n// ==/UserScript==\nroot.textContent = '${version}'`
  const w = widget({
    reactive: true,
    preview: false,
    config: { pluginId: 'p-cloud', pluginVersion: '1.0.0', sourceScript: source('1.0.0') },
  })
  const events: any[] = []
  w.window.CustomEvent = class {
    type: string
    detail: any
    constructor(type: string, init?: { detail?: any }) {
      this.type = type
      this.detail = init?.detail
    }
  }
  w.window.dispatchEvent = (event: any) => {
    events.push(event)
    return true
  }
  w.window.__XTAB_SERVICE = async () => ({ source: source('2.0.0'), version: '2.0.0' })
  await w.frame.attrs.onLoad()
  expect(w.messages.find((message) => message.type === 'xtab-script:init')?.code).toContain('@version 2.0.0')
  expect(events).toEqual([
    {
      type: 'xtab:plugin-runtime',
      detail: { pluginId: 'p-cloud', version: '2.0.0' },
    },
  ])

  // 旧运行包返回较低版本时不能覆盖已经升级的本地源码。
  const newer = widget({
    reactive: true,
    preview: false,
    config: { pluginId: 'p-cloud', pluginVersion: '2.0.0', sourceScript: source('2.0.0') },
  })
  newer.window.__XTAB_SERVICE = async () => ({ source: source('1.0.0'), version: '1.0.0' })
  await newer.frame.attrs.onLoad()
  expect(newer.messages.find((message) => message.type === 'xtab-script:init')?.code).toContain('@version 2.0.0')
})
it('脚本菜单项注册到卡片外壳，点击回传沙箱并在停止时清理', async () => {
  const w = widget()
  const id = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee:1'
  w.props.preview = false
  await w.frame.attrs.onLoad()
  w.receive('xtab-script:card', { action: 'menu-add', item: { id, label: '属性', divider: true } })
  expect(cardMenuItems.get('test')?.[0]).toMatchObject({ label: '属性', divider: true })
  expect(invokeCardMenu('card:' + id)).toBe(true)
  expect(w.messages.some((message) => message.type === 'xtab-script:menuClick' && message.id === id)).toBe(true)
  w.receive('xtab-script:card', { action: 'menu-update', id, patch: { label: '设置', disabled: true } })
  expect(cardMenuItems.get('test')?.[0]).toMatchObject({ label: '设置', disabled: true })
  const stop = w.exposed.stop()
  w.reply()
  await stop
  expect(cardMenuItems.has('test')).toBe(false)
  expect(invokeCardMenu('card:' + id)).toBe(false)
})

it('详情默认点击遮罩与 Esc 不关闭，显式开启后生效', async () => {
  const w = widget()
  await w.frame.attrs.onLoad()
  const outsideClick = () => {
    const dialog = w.detail()
    dialog.attrs.onClick({
      clientX: 9999,
      clientY: 9999,
      preventDefault() {},
      stopPropagation() {},
    })
  }
  const pressEsc = () => {
    let prevented = false
    w.detail().attrs.onCancel({
      preventDefault() {
        prevented = true
      },
    })
    return prevented
  }
  // 打开详情并接入详情 iframe 的 Esc 消息通道。
  const openDetail = async (options: Record<string, unknown> = {}) => {
    await w.exposed.changeView('detail', { options })
    const frame = w.detail().children[1].children.find((node: any) => node?.tag === 'iframe')
    const messages: any[] = []
    const source = { postMessage: (data: any) => messages.push(data) }
    frame.attrs.ref.value = { contentWindow: source }
    await frame.attrs.onLoad()
    const run = messages.find((message) => message.type === 'xtab-script:init')?.run
    return () => w.listeners.get('message')!({ source, data: { run, type: 'xtab-script:escape' } })
  }
  // 默认：点击遮罩、宿主 Esc 与详情内 Esc 都不关闭详情。
  let escape = await openDetail()
  expect(w.exposed.status().detail.open).toBe(true)
  outsideClick()
  expect(pressEsc()).toBe(true)
  escape()
  await nextTick()
  expect(w.exposed.status().detail.open).toBe(true)
  await w.exposed.changeView('card')
  expect(w.exposed.status().detail.open).toBe(false)

  // closeOnBackdrop:true：遮罩点击关闭，Esc 仍不关闭。
  await openDetail({ closeOnBackdrop: true })
  pressEsc()
  await nextTick()
  expect(w.exposed.status().detail.open).toBe(true)
  outsideClick()
  await nextTick()
  expect(w.exposed.status().detail.open).toBe(false)

  // closeOnEsc:true：宿主 Esc 与详情内 Esc 关闭，遮罩点击仍不关闭。
  escape = await openDetail({ closeOnEsc: true })
  outsideClick()
  await nextTick()
  expect(w.exposed.status().detail.open).toBe(true)
  pressEsc()
  await nextTick()
  expect(w.exposed.status().detail.open).toBe(false)
  escape = await openDetail({ closeOnEsc: true })
  escape()
  await nextTick()
  expect(w.exposed.status().detail.open).toBe(false)

  // 局部更新只改显式字段；非法值原子拒绝。
  await openDetail({ closeOnBackdrop: false, closeOnEsc: false })
  await expect(w.exposed.updateDetail({ closeOnEsc: 'false' })).rejects.toThrow('closeOnEsc')
  expect(w.exposed.status().detail.options).toMatchObject({ closeOnBackdrop: false, closeOnEsc: false })
  pressEsc()
  outsideClick()
  await nextTick()
  expect(w.exposed.status().detail.open).toBe(true)
  await w.exposed.changeView('card')
  expect(w.exposed.status().detail.open).toBe(false)
})

it('详情支持 title、showClose、mask、maskBlur 与 draggable 配置', async () => {
  const w = widget()
  await w.frame.attrs.onLoad()
  const header = () => w.detail().children[0]
  const actions = () => header().children[1]
  const closeButton = () => actions().children.find((node: any) => node?.attrs?.['data-close-detail'] !== undefined)

  // 默认：标题使用组件名，显示关闭按钮，显示遮罩与模糊。
  await w.exposed.changeView('detail')
  expect(header().children[0].children).toBe('测试')
  expect(closeButton()).toBeTruthy()
  expect(w.exposed.status().detail).toMatchObject({ title: '测试', showClose: true, mask: true, maskBlur: true })
  expect(w.detail().attrs.class).not.toContain('mask-hidden')
  expect(w.detail().attrs.class).not.toContain('mask-no-blur')
  await w.exposed.changeView('card')

  // 自定义标题、隐藏关闭按钮、关闭遮罩与模糊；非法参数原子拒绝。
  await w.exposed.changeView('detail', { options: { header: true, title: '  自定义标题  ', showClose: false, mask: false, maskBlur: false } })
  expect(header().children[0].children).toBe('自定义标题')
  expect(closeButton()).toBeFalsy()
  expect(w.detail().attrs.class).toContain('mask-hidden')
  expect(w.detail().attrs.class).toContain('mask-no-blur')
  expect(w.exposed.status().detail).toMatchObject({ title: '自定义标题', showClose: false, mask: false, maskBlur: false })
  await expect(w.exposed.updateDetail({ title: 123 })).rejects.toThrow('title')
  await expect(w.exposed.updateDetail({ title: 'x'.repeat(81) })).rejects.toThrow('title')
  await expect(w.exposed.updateDetail({ showClose: 'false' })).rejects.toThrow('showClose')
  await w.exposed.changeView('card')

  // 拖拽默认开启且显示宿主标题栏时生效，移动范围限制在视口内。
  w.detailElement.getBoundingClientRect = () => ({ left: 300, top: 200, width: 600, height: 400, right: 900, bottom: 600 })
  await w.exposed.changeView('detail', { options: { header: true } })
  expect(w.detail().attrs.class).toContain('is-draggable')
  await w.exposed.changeView('card')
  await w.exposed.changeView('detail', { options: { header: true, draggable: true } })
  let captured = false
  const target = {
    setPointerCapture() {
      captured = true
    },
    releasePointerCapture() {
      captured = false
    },
    closest: () => null,
  }
  const event = (x: number, y: number, extra: Record<string, unknown> = {}) => ({
    button: 0,
    pointerId: 7,
    clientX: x,
    clientY: y,
    target: { closest: () => null },
    currentTarget: target,
    preventDefault() {},
    stopPropagation() {},
    ...extra,
  })
  expect(w.detail().attrs.class).toContain('is-draggable')
  header().attrs.onPointerdown(event(400, 220))
  expect(captured).toBe(true)
  expect(w.exposed.status().detail.dragging).toBe(true)
  expect(w.detail().attrs.class).toContain('is-dragging')
  header().attrs.onPointermove(event(450, 260))
  expect(w.exposed.status().detail.options).toMatchObject({ draggable: true })
  expect(w.detail().attrs.style['--script-detail-x']).toBe('50px')
  expect(w.detail().attrs.style['--script-detail-y']).toBe('40px')
  // 超出视口时夹紧，保留 8px 边距。
  header().attrs.onPointermove(event(9999, 9999))
  expect(parseFloat(w.detail().attrs.style['--script-detail-x'])).toBe(1200 - 8 - 900)
  expect(parseFloat(w.detail().attrs.style['--script-detail-y'])).toBe(800 - 8 - 600)
  header().attrs.onPointerup(event(450, 260))
  expect(captured).toBe(false)
  expect(w.detail().attrs.class).not.toContain('is-dragging')
  expect(w.exposed.status().detail.dragging).toBe(false)
  // 关闭详情后重开恢复居中；按钮区域点击不触发拖动。
  await w.exposed.changeView('card')
  await w.exposed.changeView('detail', { options: { header: true, draggable: true } })
  expect(w.detail().attrs.style['--script-detail-x']).toBeUndefined()
  header().attrs.onPointerdown(event(400, 220, { target: { closest: (selector: string) => (selector === 'button' ? {} : null) } }))
  expect(captured).toBe(false)
  expect(w.exposed.status().detail.dragging).toBe(false)
  await w.exposed.changeView('card')
  // 显式关闭 draggable 时标题栏没有拖动事件。
  await w.exposed.changeView('detail', { options: { header: true, draggable: false } })
  expect(w.detail().attrs.class).not.toContain('is-draggable')
  await w.exposed.changeView('card')
})

it('沉浸式详情声明 dragRegion 后默认允许移动位置，draggable:false 可禁用', async () => {
  const w = widget()
  await w.frame.attrs.onLoad()
  const zone = () => w.detail().children.flat(Infinity).find((node: any) => typeof node?.attrs?.class === 'string' && node.attrs.class.includes('xtab-script-detail-dragzone'))
  await w.exposed.changeView('detail', { options: { header: false, dragRegion: { x: 0, y: 0, width: 240, height: 36 } } })
  expect(w.detail().attrs.class).toContain('is-draggable')
  expect(w.exposed.status().detail.draggable).toBe(true)
  expect(zone()?.attrs?.style).toMatchObject({ left: '0px', top: '0px', width: '240px', height: '36px' })
  await w.exposed.updateDetail({ draggable: false })
  expect(w.detail().attrs.class).not.toContain('is-draggable')
  expect(zone()).toBeFalsy()
})


it('详情拖动后缩小视口或增大尺寸会重新收回可见边界', async () => {
  const w = widget()
  await w.frame.attrs.onLoad()
  await w.exposed.changeView('detail', { options: { header: true, draggable: true, resizable: true } })
  const header = () => w.detail().children[0]
  const event = (x: number, y: number) => ({
    button: 0, pointerId: 7, clientX: x, clientY: y,
    target: { closest: () => null },
    currentTarget: { setPointerCapture() {}, releasePointerCapture() {} },
    preventDefault() {}, stopPropagation() {},
  })
  // 用随渲染偏移变化的真实边框模型，验证视口变小时旧位移被收回。
  let width = 600, height = 400
  w.detailElement.getBoundingClientRect = () => {
    const style = w.detail().attrs.style
    const left = (w.window.innerWidth - width) / 2 + (parseFloat(style['--script-detail-x']) || 0)
    const top = (w.window.innerHeight - height) / 2 + (parseFloat(style['--script-detail-y']) || 0)
    return { left, top, width, height, right: left + width, bottom: top + height }
  }
  header().attrs.onPointerdown(event(400, 220))
  header().attrs.onPointermove(event(650, 380))
  header().attrs.onPointerup(event(650, 380))
  w.window.innerWidth = 900
  w.window.innerHeight = 600
  w.listeners.get('resize')!()
  await Promise.resolve()
  expect(w.detailElement.getBoundingClientRect().right).toBeLessThanOrEqual(892)
  expect(w.detailElement.getBoundingClientRect().bottom).toBeLessThanOrEqual(592)
  // 脚本更新尺寸与用户拖拽缩放共用同一边界校正。
  width = 820
  height = 520
  await w.exposed.updateDetail({ width, height })
  await Promise.resolve()
  expect(w.detailElement.getBoundingClientRect().right).toBeLessThanOrEqual(892)
  expect(w.detailElement.getBoundingClientRect().bottom).toBeLessThanOrEqual(592)
  await w.exposed.changeView('card')
})

it('详情支持颜色、尺寸边界、对齐、动画、遮罩样式、锁滚动与标题栏按钮配置', async () => {
  const w = widget()
  await w.frame.attrs.onLoad()
  const rootStyle = w.document.documentElement.style
  rootStyle.overflow = 'auto'
  // 默认锁定背景滚动；关闭后恢复打开前内联值。
  await w.exposed.changeView('detail')
  expect(rootStyle.overflow).toBe('hidden')
  await w.exposed.changeView('card')
  expect(rootStyle.overflow).toBe('auto')

  await w.exposed.changeView('detail', {
    options: {
      header: true,
      background: '#112233',
      color: 'rgba(1, 2, 3, 0.5)',
      maskColor: '#00000080',
      padding: 12,
      minWidth: 400,
      minHeight: 300,
      maxWidth: 800,
      maxHeight: 600,
      offset: 30,
      align: 'top',
      animation: false,
      border: true,
      shadow: false,
      maskBlur: false,
      showOpenPage: false,
      showFullscreen: false,
      lockScroll: false,
      restoreFocus: false,
    },
  })
  const dialog = w.detail()
  expect(dialog.attrs.class).toEqual(
    expect.arrayContaining(['align-top', 'no-animation', 'has-border', 'no-shadow', 'mask-no-blur']),
  )
  expect(dialog.attrs.style).toMatchObject({
    '--script-detail-bg': '#112233',
    '--script-detail-color': 'rgba(1, 2, 3, 0.5)',
    '--script-detail-mask': '#00000080',
    '--script-detail-padding': '12px',
    '--script-detail-min-width': '400px',
    '--script-detail-min-height': '300px',
    '--script-detail-max-width': '800px',
    '--script-detail-max-height': '600px',
    '--script-detail-offset': '30px',
  })
  const actions = dialog.children[0].children[1]
  expect(actions.children.find((node: any) => node?.attrs?.class === 'xtab-script-detail-open')).toBeFalsy()
  expect(actions.children.find((node: any) => node?.attrs?.class === 'xtab-script-detail-full')).toBeFalsy()
  expect(actions.children.find((node: any) => node?.attrs?.['data-close-detail'] !== undefined)).toBeTruthy()
  expect(w.exposed.status().detail).toMatchObject({
    align: 'top',
    animation: false,
    lockScroll: false,
    restoreFocus: false,
    showOpenPage: false,
    showFullscreen: false,
  })
  expect(rootStyle.overflow).toBe('auto')
  // 非法颜色、布局枚举、边界与类型原子拒绝。
  for (const bad of [
    { background: '#fff;position:fixed' },
    { color: 'url(x)' },
    { maskColor: '' },
    { align: 'left' },
    { padding: '12' },
    { minWidth: 500, maxWidth: 400 },
    { minHeight: 500, maxHeight: 400 },
    { animation: 'false' },
  ])
    await expect(w.exposed.updateDetail(bad)).rejects.toThrow()
  // bottom 对齐可使用，局部更新保留其它选项。
  await w.exposed.updateDetail({ align: 'bottom', offset: 0 })
  expect(w.detail().attrs.class).toContain('align-bottom')
  expect(w.exposed.status().detail.options).toMatchObject({ align: 'bottom', offset: 0, background: '#112233' })
  await w.exposed.changeView('card')

  // 拖拽调整尺寸遵守 min/max 边界。
  await w.exposed.changeView('detail', {
    options: { width: 600, height: 400, resizable: true, minWidth: 500, maxWidth: 700, minHeight: 300, maxHeight: 500 },
  })
  const handle = () => w.detail().children.find((node: any) => node?.attrs?.class === 'xtab-script-detail-resize')
  for (let i = 0; i < 20; i++)
    handle().attrs.onKeydown({ key: 'ArrowRight', shiftKey: false, preventDefault() {}, stopPropagation() {} })
  expect(Number(w.exposed.status().detail.options.width)).toBeLessThanOrEqual(700)
  expect(Number(w.exposed.status().detail.options.width)).toBeGreaterThanOrEqual(500)
  for (let i = 0; i < 30; i++)
    handle().attrs.onKeydown({ key: 'ArrowLeft', shiftKey: false, preventDefault() {}, stopPropagation() {} })
  expect(Number(w.exposed.status().detail.options.width)).toBe(500)
  await w.exposed.changeView('card')

  // restoreFocus 默认恢复焦点，传 false 时不恢复。
  const focused = { isConnected: true, focused: 0, focus() { this.focused++ } }
  w.document.activeElement = focused
  await w.exposed.changeView('detail')
  await w.exposed.changeView('card')
  expect(focused.focused).toBe(1)
  await w.exposed.changeView('detail', { options: { restoreFocus: false } })
  await w.exposed.changeView('card')
  expect(focused.focused).toBe(1)
})

// 新安装缺包时等待可恢复的下载结果，不能把残缺源码交给沙箱。
it('已有完整本地源码的组件不等待网络运行包，先启动缓存内容', async () => {
  const w = widget({ preview: false, config: { pluginId: 'p-local-source', pluginPackage: false } })
  const service = vi.fn(async (_service: string, params: any) => {
    if (params.action === 'runtimeCached') return null
    return new Promise(() => {})
  })
  w.window.__XTAB_SERVICE = service
  void w.frame.attrs.onLoad()
  await vi.waitFor(() => expect(w.messages.some((m) => m.type === 'xtab-script:init' && m.code === 'code')).toBe(true))
  expect(service.mock.calls.map(([, params]) => params.action)).toEqual(['runtimeCached'])
  w.unmount()
})

it('作者送审预览不从公开运行包回填旧源码', async () => {
  const w = widget({ preview: false, config: { pluginId: 'p-author', localDraft: true, sourceScript: 'author code' } })
  const service = vi.fn(async () => ({ source: 'public old code', version: '1.0.0' }))
  w.window.__XTAB_SERVICE = service
  await w.frame.attrs.onLoad()
  expect(w.messages.some((m) => m.type === 'xtab-script:init' && m.code === 'author code')).toBe(true)
  expect(service).not.toHaveBeenCalled()
  w.unmount()
})

it('缺包保留组件名称与加载状态，同版本包就绪后自动恢复且不重复启动健康卡片', async () => {
  const w = widget({ config: { pluginId: 'p-cold', pluginPackage: true } })
  let cached = false
  let fail!: (error: Error) => void
  w.window.__XTAB_SERVICE = async (_service: string, params: any) => {
    if (params.action === 'runtimeCached') return cached ? { source: 'code', version: '1.0.0' } : null
    return new Promise((_resolve, reject) => { fail = reject })
  }
  const loading = w.frame.attrs.onLoad()
  await vi.waitFor(() => expect(fail).toBeTypeOf('function'))
  const status = () => w.render().children[1].children[0].children.find((n: any) => n?.attrs?.role === 'status')
  expect(status().attrs['aria-busy']).toBe('true')
  expect(JSON.stringify(status().children)).toContain('正在加载')
  fail(Error('Failed to fetch'))
  await loading
  expect(w.hosts).toHaveLength(0)
  expect(JSON.stringify(status().children)).toContain('正在加载')
  cached = true
  await w.listeners.get('xtab:plugin-package-ready')?.({ detail: { id: 'other' } })
  expect(w.hosts).toHaveLength(0)
  await w.listeners.get('xtab:plugin-package-ready')?.({ detail: { id: 'p-cold' } })
  expect(w.hosts).toHaveLength(1)
  expect(w.messages.some((m) => m.type === 'xtab-script:init')).toBe(true)
  w.receive('xtab-script:viewPainted', null)
  expect(status()).toBeUndefined()
  await w.listeners.get('xtab:plugin-package-ready')?.({ detail: { id: 'p-cold' } })
  expect(w.hosts).toHaveLength(1)
  w.unmount()
  expect(w.listeners.has('online')).toBe(false)
  expect(w.listeners.has('xtab:plugin-package-ready')).toBe(false)
})

it('下载失败按退避自动恢复，不需要刷新整个桌面', async () => {
  vi.useFakeTimers()
  try {
    const w = widget({ config: { pluginId: 'p-cold', pluginPackage: true } })
    let online = false
    w.window.__XTAB_SERVICE = async (_service: string, params: any) => {
      if (params.action === 'runtimeCached') return null
      if (!online) throw Error('offline')
      return { source: 'code' }
    }
    await w.frame.attrs.onLoad()
    expect(w.hosts).toHaveLength(0)
    online = true
    await vi.advanceTimersByTimeAsync(30_000)
    expect(w.hosts).toHaveLength(1)
    w.unmount()
    await vi.advanceTimersByTimeAsync(15_000)
    expect(vi.getTimerCount()).toBe(0)
  } finally { vi.useRealTimers() }
})

it('持续下载失败最多自动重试三次，卸载后不再下载', async () => {
  vi.useFakeTimers()
  try {
    const w = widget({ config: { pluginId: 'p-cold', pluginPackage: true } })
    const download = vi.fn(async (_service: string, params: any) => {
      if (params.action === 'runtimeCached') return null
      throw Error('offline')
    })
    w.window.__XTAB_SERVICE = download
    await w.frame.attrs.onLoad()
    await vi.advanceTimersByTimeAsync(300_000)
    expect(download.mock.calls.filter(([, p]) => p.action === 'runtime')).toHaveLength(4)
    expect(w.hosts).toHaveLength(0)
    await w.listeners.get('online')?.()
    expect(download.mock.calls.at(-1)?.[1].retry).toBe(true)
    w.unmount()
    const calls = download.mock.calls.length
    await vi.advanceTimersByTimeAsync(300_000)
    expect(download).toHaveBeenCalledTimes(calls)
  } finally { vi.useRealTimers() }
})

it('正式组件缺包直接补运行资源，预览详情检查不进入刷新路径', async () => {
  const w = widget({ preview: false, config: { pluginId: 'p-cold', pluginPackage: true } })
  const request = vi.fn(async (_service: string, params: any) => params.action === 'runtimeCached' ? null : { source: 'code' })
  w.window.__XTAB_SERVICE = request
  await w.frame.attrs.onLoad()
  expect(request.mock.calls.map(([, params]) => params.action)).toEqual(['runtimeCached', 'runtimeLocalFirst'])
  expect(w.hosts).toHaveLength(1)
  w.unmount()
})

it('组件下载中的旧请求失败不能覆盖新代次或触发重试', async () => {
  const w = widget({ config: { pluginId: 'p-cold', pluginPackage: true } })
  let reject!: (e: Error) => void
  w.window.__XTAB_SERVICE = async (_service: string, params: any) => {
    if (params.action === 'runtimeCached') return null
    return new Promise((_resolve, fail) => { reject = fail })
  }
  const first = w.frame.attrs.onLoad()
  await new Promise((resolve) => setImmediate(resolve))
  w.unmount()
  reject(Error('offline'))
  await first
  expect(w.hosts).toHaveLength(0)
  expect(w.listeners.has('online')).toBe(false)
})

it('本地记住用户调整的详情边框，跨实例重开恢复且最大化和小视口不污染普通窗口', async () => {
  const memory = new Map<string, string>()
  const localStorage = { getItem: (k: string) => memory.get(k) || null, setItem: (k: string, v: string) => memory.set(k, v) }
  const options = { header: true, draggable: true, resizable: true, width: 600, height: 400 }
  const make = async () => {
    const w = widget({ preview: false, localStorage })
    w.detailElement.getBoundingClientRect = () => {
      const s = w.detail().attrs.style
      const width = Math.min(parseFloat(s['--script-detail-width']) || 600, w.window.innerWidth - 40)
      const height = Math.min(parseFloat(s['--script-detail-height']) || 400, w.window.innerHeight - 40)
      const left = (w.window.innerWidth - width) / 2 + (parseFloat(s['--script-detail-x']) || 0)
      const top = (w.window.innerHeight - height) / 2 + (parseFloat(s['--script-detail-y']) || 0)
      return { left, top, width, height, right: left + width, bottom: top + height }
    }
    await w.frame.attrs.onLoad()
    return w
  }
  const a = await make()
  await a.exposed.changeView('detail', { options })
  const event = (x: number, y: number) => ({ button: 0, pointerId: 1, clientX: x, clientY: y,
    target: { closest: () => null }, currentTarget: { setPointerCapture() {}, releasePointerCapture() {} }, preventDefault() {}, stopPropagation() {} })
  a.detail().children[0].attrs.onPointerdown(event(400, 200))
  a.detail().children[0].attrs.onPointermove(event(470, 240))
  a.detail().children[0].attrs.onPointerup(event(470, 240))
  const resize = a.detail().children.find((n: any) => n?.attrs?.class === 'xtab-script-detail-resize')
  resize.attrs.onKeydown({ key: 'ArrowRight', shiftKey: true, preventDefault() {}, stopPropagation() {} })
  await Promise.resolve()
  const before = a.detailElement.getBoundingClientRect()
  await a.exposed.updateDetail({ fullscreen: true })
  await a.exposed.changeView('card')
  expect(memory.size).toBe(1)
  const b = await make()
  await b.exposed.changeView('detail', { options })
  expect(b.detailElement.getBoundingClientRect()).toEqual(before)
  expect(b.detail().attrs.class).toContain('no-animation')
  await b.exposed.changeView('card')
  b.window.innerWidth = 800; b.window.innerHeight = 300
  await b.exposed.changeView('detail', { options })
  const rect = b.detailElement.getBoundingClientRect()
  expect(rect.right).toBeLessThanOrEqual(792)
  expect(rect.bottom).toBeLessThanOrEqual(292)
  expect(rect.left).toBeGreaterThanOrEqual(8)
  await b.exposed.changeView('card')
  b.window.innerWidth = 320; b.window.innerHeight = 240
  const saved = [...memory.values()]
  await b.exposed.changeView('detail', { options })
  await b.exposed.changeView('card')
  expect([...memory.values()]).toEqual(saved)
})

// 恢复必须使用完整的账号/实例键，且百分比窗口不受像素选项的 1920 上限截断。
it('详情记忆按账号隔离并恢复大屏百分比尺寸，损坏缓存不阻止打开', async () => {
  const owner = vueRef('a'), memory = new Map<string, string>()
  const key = (id: string) => 'xtab:detail-bounds:v1:' + id + ':test'
  memory.set(key('a'), JSON.stringify({ left: 100, top: 70, width: 2688, height: 1600 }))
  memory.set(key('b'), JSON.stringify({ left: 50, top: 60, width: 900, height: 600 }))
  const w = widget({ preview: false, owner, localStorage: { getItem: (k: string) => memory.get(k) || null, setItem: (k: string, v: string) => memory.set(k, v) } })
  w.window.innerWidth = 3840; w.window.innerHeight = 2160
  w.detailElement.getBoundingClientRect = () => {
    const s = w.detail().attrs.style
    const px = (key: string, viewport: number) => parseFloat(s[key]) * (s[key]?.includes('v') ? viewport / 100 : 1)
    const width = px('--script-detail-width', w.window.innerWidth), height = px('--script-detail-height', w.window.innerHeight)
    const left = (w.window.innerWidth - width) / 2 + (parseFloat(s['--script-detail-x']) || 0)
    const top = (w.window.innerHeight - height) / 2 + (parseFloat(s['--script-detail-y']) || 0)
    return { left, top, width, height, right: left + width, bottom: top + height }
  }
  await w.frame.attrs.onLoad()
  const options = { draggable: true, resizable: true, header: true, width: '70%', height: '75%' }
  await w.exposed.changeView('detail', { options })
  expect(w.detailElement.getBoundingClientRect().width).toBeCloseTo(2688)
  await w.exposed.changeView('detail', { fullscreen: true }) // 保存 A 的内存边框
  await w.exposed.changeView('card')
  owner.value = 'b'
  await w.exposed.changeView('detail', { options })
  expect(w.detailElement.getBoundingClientRect()).toMatchObject({ left: 50, top: 60, width: 900, height: 600 })
  await w.exposed.changeView('card')
  owner.value = 'broken'; memory.set(key('broken'), '{')
  await expect(w.exposed.changeView('detail', { options })).resolves.toBeUndefined()
  await w.exposed.changeView('card')
})

// 配置确认未命中精确缓存时，旧图片只能展示，不能恢复旧动作或露出占位。
it('首次配置变化或读取失败时保留已命中的图片，直到新卡片接管', async () => {
 const first=widget({preview:false})
 await first.frame.attrs.onLoad();first.receive('xtab-script:ready',null)
 await first.hosts[0].options.onStaticCard({mode:'entry',title:'缓存入口',action:{type:'detail'}})
 await new Promise(resolve=>setTimeout(resolve,30))
 for(const initialService of [async()=>({values:{city:'新城市'}}),async()=>{throw Error('读取暂不可用')}]){
  const next=widget({preview:false,displayCache:first.displayCache,initialService})
  next.document.hidden=true
  await new Promise(resolve=>setImmediate(resolve))
  expect(next.exposed.status().static).toBe(true)
  expect(JSON.stringify(next.render())).not.toContain('xtab-card-initial')
  const cover=next.render().children[1].children[0].children.find((n:any)=>n?.attrs?.class==='xtab-static-card')
  expect(cover.attrs.role).toBe('img')
  await cover.attrs.onClick({stopPropagation(){}})
  expect(next.exposed.status().detail.open).toBe(false)
  expect(next.exposed.status().running).toBe(false)
  next.document.hidden=false;next.listeners.get('document:visibilitychange')!()
  await new Promise(resolve=>setImmediate(resolve))
  expect(next.exposed.status().running).toBe(true)
  next.unmount()
 }
 first.unmount()
})

// GM_notify 桌面右上侧提醒浮层：同 id 点击「我已知道了」后持久确认，不再重复弹出。
it('提醒浮层按 id 去重，点击我已知道了后不再弹出', async () => {
 const memory = new Map<string, string>()
 const localStorage = { getItem: (k: string) => memory.get(k) || null, setItem: (k: string, v: string) => memory.set(k, v) }
 const w = widget({ preview: false, localStorage })
 await w.frame.attrs.onLoad()
 const notify = w.hosts[0].options.onNotify
 expect(notify({ id: 'r1', title: '喝水', body: '记得补水' })).toEqual({ shown: true })
 const stack = () => w.render().children.find((n: any) => n?.attrs?.class === 'xtab-script-notify-stack')
 expect(stack().children).toHaveLength(1)
 expect(notify({ id: 'r1', title: '喝水' })).toMatchObject({ shown: false, duplicate: true })
 const ack = stack().children[0].children.find((n: any) => n?.tag === 'button')
 expect(ack.children).toBe('我已知道了')
 ack.attrs.onClick()
 expect(stack()).toBeUndefined()
 expect(notify({ id: 'r1', title: '喝水' })).toEqual({ shown: false, acknowledged: true })
 expect(notify({ id: 'r2', title: '开会' })).toEqual({ shown: true })
 w.unmount()
})

// 列表预览容器被宿主 transform 缩放后，布局必须报告未缩放尺寸，避免组件只绘制左上角。
it('列表预览使用未缩放尺寸作为卡片边界与视口', async () => {
  const w = widget({ reactive: true, preview: true })
  w.props.data.size = '3x4'
  w.tree.attrs.ref.value = {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 116, height: 87, right: 116, bottom: 87 }),
    clientWidth: 232,
    clientHeight: 174,
  }
  await w.frame.attrs.onLoad()
  await nextTick()
  await new Promise((resolve) => setImmediate(resolve))
  const layout = w.messages.filter((message) => message.type === 'xtab-script:layout').at(-1)?.layout
  expect(layout).toMatchObject({
    size: '3x4',
    width: 232,
    height: 174,
    cell: 58,
    cardBounds: { x: 0, y: 0, width: 232, height: 174 },
    viewport: { width: 232, height: 174 },
  })
  w.unmount()
})
