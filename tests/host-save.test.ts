import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'
import { createDesktop } from '../src/native-model'
import { desktopChanged, stable } from '../src/notes-sync'

// 执行宿主实际保存函数，覆盖无待保存内容时错误保留 Promise 的回归。
const source = readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8')
const start = source.indexOf('function flush(')
const end = source.indexOf('/** 打开账号', start)
const implementation = ts.transpileModule(source.slice(start, end), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
it('空 flush 后继续编辑仍然提交，并允许后续多轮保存', async () => {
  const result = await vm.runInNewContext(
    `(async()=>{
 let pending,saveTask,saving=false,blocked=false,revision=0,lastSnapshot=JSON.stringify(createDesktop()),count=0;
 const checkpointId='test',writeExitCheckpoint=()=>({}),clearExitCheckpoint=()=>{};
 const state={value:{key:'guest',document:{version:0}}},error={value:''};
 const send=()=>{};
 const request=async()=>{count++;return {key:'guest',document:{version:count}};};
 ${implementation}
 await flush();pending=createDesktop();pending.navConfig[0].name='first';await flush();await flush();pending=createDesktop();pending.navConfig[0].name='second';await flush();
 return {count,version:state.value.document.version,blocked,taskCleared:saveTask===undefined};
 })()`,
    { createDesktop, desktopChanged, refresh: async () => {} },
  )
  expect(result).toEqual({ count: 2, version: 2, blocked: false, taskCleared: true })
})

// 生命周期变化不能额外保存或绕过正常同步防抖。
it('宿主与运行时不注册关闭保存事件，隐藏只管理刷新轮询', () => {
  const bridge = readFileSync(new URL('../native/bridge.js', import.meta.url), 'utf8')
  for (const code of [source, bridge]) expect(code).not.toMatch(/addEventListener\(['"](?:beforeunload|pagehide)['"]/)
  expect(bridge).not.toMatch(/addEventListener\(['"]visibilitychange['"]/)
})

// 配置资料读取期间编辑可能已经保存完毕，不能只检查 saving/pending 瞬时标记。
it('配置读取等待期间完成的编辑不会被较早响应覆盖', async () => {
  const code = source.slice(source.indexOf('async function refresh('), source.indexOf('/** 显式恢复默认'))
  const before = { key: 'guest', document: { version: 1, snapshot: { name: 'before' } } },
    after = { key: 'guest', document: { version: 2, snapshot: { name: 'saved edit' } } }
  let release!: (value: unknown) => void
  const reloadDesktop = vi.fn()
  const context = vm.createContext({
    state: { value: before },
    ready: { value: true },
    saving: false,
    pending: undefined,
    accountBusy: { value: false },
    blocked: false,
    busy: { value: false },
    refreshing: false,
    showAuthNotice: vi.fn(),
    revision: 0,
    initConfig: { value: undefined },
    lastSnapshot: JSON.stringify(before.document.snapshot),
    editing: false,
    panel: { value: '' },
    accountTarget: { value: null },
    request: async () => ({ ...before, init: { ready: true } }),
    readRuntimeConfig: () =>
      new Promise((resolve) => {
        release = resolve
      }),
    reloadDesktop,
    stable,
  })
  const task = vm.runInContext(
    ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText + '\nrefresh()',
    context,
  )
  await vi.waitFor(() => expect(release).toBeTypeOf('function'))
  context.state.value = after
  context.lastSnapshot = JSON.stringify(after.document.snapshot)
  release({ version: 'config' })
  await task
  expect(context.state.value).toEqual(after)
  expect(reloadDesktop).not.toHaveBeenCalled()
})

it.each(['refresh', 'accountState'])('%s 收到仅字段顺序不同的桌面不重载，真实编辑仍重载', async (action) => {
  const code =
    action === 'refresh'
      ? source.slice(source.indexOf('async function refresh('), source.indexOf('/** 显式恢复默认'))
      : source.slice(source.indexOf('function accountState('), source.indexOf('function close('))
  const before = createDesktop()
  // 模拟后台持久化按键排序，内容与当前运行桌面完全相同。
  const snapshot = JSON.parse(stable(before))
  const next = { key: 'guest', document: { snapshot } }
  const reloadDesktop = vi.fn()
  const context = vm.createContext({
    state: { value: { key: 'guest', document: { snapshot: before } } },
    ready: { value: true },
    saving: false,
    pending: undefined,
    accountBusy: { value: false },
    blocked: false,
    busy: { value: false },
    refreshing: false,
    showAuthNotice: vi.fn(),
    revision: 0,
    initConfig: { value: {} },
    lastSnapshot: JSON.stringify(before),
    editing: false,
    panel: { value: '' },
    accountTarget: { value: null },
    request: async () => next,
    next,
    reloadDesktop,
    stable,
  })
  vm.runInContext(ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
  const invoke = () => vm.runInContext(action === 'refresh' ? 'refresh()' : 'accountState(next)', context)
  await invoke()
  expect(reloadDesktop).not.toHaveBeenCalled()
  snapshot.navConfig[0].name = '真正修改的分组'
  await invoke()
  expect(reloadDesktop).toHaveBeenCalledOnce()
})
