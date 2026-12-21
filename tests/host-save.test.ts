import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'
import { createDesktop } from '../src/native-model'
import { desktopChanged, stable } from '../src/notes-sync'
import { preserveComponentState, runtimeDesktopChanged } from '../src/component-config-view'

// 执行宿主实际保存函数，覆盖无待保存内容时错误保留 Promise 的回归。
const source = readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8')
const baselineCode = ts.transpileModule(
  source.slice(source.indexOf('/** 读取上次确认的基线快照'), source.indexOf('/** 顶部错误条')),
  { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
).outputText
const start = source.indexOf('function flush(')
const end = source.indexOf('/** 打开账号', start)
const implementation = ts.transpileModule(source.slice(start, end), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText

it.each([false, true])('备份导出保留布局草稿，但使用最新组件配置和正文（已删除：%s）', async (deleted) => {
  const begin = source.indexOf('async function exportBackup(')
  const code = ts.transpileModule(source.slice(begin, source.indexOf('/** 先恢复脚本记录', begin)), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText
  const draft = createDesktop()
  draft.navConfig[0].name = '未提交布局'
  draft.componentConfig!.instances = { notes: { preferences: { sourceMode: false } } }
  draft.notes = [{ id: 'notes:same', title: '旧标题', content: '旧正文' }]
  const current = structuredClone(draft)
  current.navConfig[0].name = '已保存布局'
  current.componentConfig!.instances = deleted ? {} : { notes: { preferences: { sourceMode: true } } }
  current.notes = deleted ? [] : [{ id: 'notes:same', title: '新标题', content: '新正文' }]
  const exportBackupArchive = vi.fn(async () => new ArrayBuffer(4))
  const context = vm.createContext({
    draft,
    state: { value: { document: { snapshot: current, componentNotesMigrated: ['notes'] } } },
    preserveComponentState,
    exportBackupArchive,
    Blob,
    URL: { createObjectURL: vi.fn(() => 'blob:backup'), revokeObjectURL: vi.fn() },
    document: { createElement: vi.fn(() => ({ click: vi.fn() })) },
    setTimeout: vi.fn(),
    error: { value: '' },
  })
  vm.runInContext(code, context)
  await context.exportBackup()
  expect(context.error.value).toBe('')
  expect(exportBackupArchive).toHaveBeenCalledExactlyOnceWith({ ...draft, componentConfig: current.componentConfig, notes: current.notes })
  expect(draft.notes[0]).toMatchObject({ content: '旧正文' })
})

it('首屏基线尚未写入时提交编辑使用当前桌面为基线，不产生空 JSON 解析错误', async () => {
  const flushBegin = source.indexOf('function flush(')
  const flushCode =
    baselineCode +
    ts.transpileModule(source.slice(flushBegin, source.indexOf('/** 打开账号', flushBegin)), {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText
  const base = createDesktop()
  const changed = structuredClone(base)
  changed.navConfig[0].name = '首屏编辑'
  const request = vi.fn(async () => ({
    key: 'guest',
    document: { snapshot: structuredClone(changed), version: 1 },
  }))
  const context = vm.createContext({
    state: { value: { key: 'guest', document: { snapshot: structuredClone(base), version: 0 } } },
    error: { value: '' },
    blocked: false,
    pending: changed,
    draft: structuredClone(changed),
    saving: false,
    revision: 0,
    saveTask: undefined,
    lastSnapshot: '',
    checkpointId: 'tab',
    desktopChanged,
    writeExitCheckpoint: vi.fn(() => ({ key: 'guest', id: 'tab', token: 'token' })),
    clearExitCheckpoint: vi.fn(),
    request,
    refresh: vi.fn(async () => {}),
  })
  vm.runInContext(flushCode, context)
  await context.flush()
  expect(context.error.value).toBe('')
  expect(request).toHaveBeenCalledTimes(1)
  expect(context.lastSnapshot).toBe(JSON.stringify(changed))
})

it('自有桌面保持较新的乐观草稿，旧回执期间继续编辑不会丢字段', () => {
  const begin = source.indexOf('function commitDesktop(')
  const code = ts.transpileModule(source.slice(begin, source.indexOf('/** 账号操作返回', begin)), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText
  const context = vm.createContext({
    componentSyncPending: { value: false },
    ownDesktop: { value: true },
    busy: { value: false },
    ownDraft: { value: undefined },
    state: { value: { document: { snapshot: createDesktop() } } },
    error: { value: '' },
    validateDesktop: structuredClone,
    preserveComponentState,
    flush: async () => {},
    draft: undefined,
    pending: undefined,
  })
  vm.runInContext(code, context)
  const a = createDesktop(),
    b = structuredClone(a)
  b.baseConfig.time = { ...(b.baseConfig.time as object), size: 70 }
  context.input = b
  vm.runInContext('commitDesktop(input)', context)
  // A 的落盘响应先回来，模板继续取 ownDraft，下一次修改从 B 产生。
  const visible = context.ownDraft.value || a
  const c = structuredClone(visible)
  c.baseConfig.icon = { ...(c.baseConfig.icon as object), nameSize: 16 }
  context.input = c
  vm.runInContext('commitDesktop(input)', context)
  expect(context.pending.baseConfig.time.size).toBe(70)
  expect(context.pending.baseConfig.icon.nameSize).toBe(16)
  expect(source).toContain(':desktop="ownDraft || state.document.snapshot"')
  // 导入锁期间，旧异步回调不能把正在恢复的桌面覆盖成旧副本。
  context.busy.value = true
  context.input = a
  vm.runInContext('commitDesktop(input)', context)
  expect(context.pending.baseConfig.time.size).toBe(70)
  expect(context.pending.baseConfig.icon.nameSize).toBe(16)
  expect(context.ownDraft.value).toEqual(c)
  context.busy.value = false
  vm.runInContext('commitDesktop(input)', context)
  expect(context.pending).toEqual(a)
})

it('启动时旧编辑归档成功后清理记录，不弹提示、不阻塞保存，重试不重复恢复', async () => {
  const begin = source.indexOf('async function recoverExit()')
  const code = ts.transpileModule(source.slice(begin, source.indexOf('function keyboard(', begin)), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText
  const result = await vm.runInNewContext(
    `(async()=>{
    const current=createDesktop(),old=createDesktop();old.navConfig[0].name='旧编辑';
    const state={value:{key:'guest',document:{snapshot:current,version:2}}},error={value:''};
    let draft,blocked=false,calls=0;
    const records=[{key:'guest',version:0,snapshot:old,baseline:createDesktop()}];
    const readExitCheckpoints=()=>records;
    const clearExitCheckpoint=value=>records.splice(records.indexOf(value),1);
    const request=async()=>{calls++;return {...state.value,document:{...state.value.document,exitRecovery:old}}};
    ${code}
    await recoverExit();await recoverExit();
    return {blocked,error:error.value,draft,remaining:records.length,calls,current:state.value.document.snapshot.navConfig[0].name};
  })()`,
    { createDesktop },
  )
  expect(result).toEqual({
    blocked: false,
    error: '',
    draft: undefined,
    remaining: 0,
    calls: 1,
    current: createDesktop().navConfig[0].name,
  })
})

it('空 flush 后继续编辑仍然提交，并允许后续多轮保存', async () => {
  const result = await vm.runInNewContext(
    `(async()=>{
 let pending,saveTask,saving=false,blocked=false,revision=0,lastSnapshot=JSON.stringify(createDesktop()),count=0;
 const checkpointId='test',writeExitCheckpoint=()=>({}),clearExitCheckpoint=()=>{};
 const state={value:{key:'guest',document:{version:0}}},error={value:''};
 const send=()=>{};
 const request=async()=>{count++;return {key:'guest',document:{version:count}};};
 ${baselineCode}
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
  const code = baselineCode + source.slice(source.indexOf('async function refresh('), source.indexOf('/** 显式恢复默认'))
  const before = { key: 'guest', document: { version: 1, snapshot: { name: 'before' } } },
    after = { key: 'guest', document: { version: 2, snapshot: { name: 'saved edit' } } }
  let release!: (value: unknown) => void
  const reloadDesktop = vi.fn()
  const context = vm.createContext({
    componentSyncPending: { value: false },
    state: { value: before },
    ready: { value: true },
    saving: false,
    pending: undefined,
    accountBusy: { value: false },
    blocked: false,
    busy: { value: false },
    refreshing: false,
    showAuthNotice: vi.fn(),
    showCloudUpdate: vi.fn(),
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
    runtimeDesktopChanged,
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
    baselineCode +
    (action === 'refresh'
      ? source.slice(source.indexOf('async function refresh('), source.indexOf('/** 显式恢复默认'))
      : source.slice(source.indexOf('function accountState('), source.indexOf('function close(')))
  const before = createDesktop()
  // 模拟后台持久化按键排序，内容与当前运行桌面完全相同。
  const snapshot = JSON.parse(stable(before))
  const next = { key: 'guest', document: { snapshot } }
  const reloadDesktop = vi.fn()
  const context = vm.createContext({
    componentSyncPending: { value: false },
    state: { value: { key: 'guest', document: { snapshot: before } } },
    ready: { value: true },
    saving: false,
    pending: undefined,
    accountBusy: { value: false },
    blocked: false,
    busy: { value: false },
    refreshing: false,
    showAuthNotice: vi.fn(),
    showCloudUpdate: vi.fn(),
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
    runtimeDesktopChanged,
    window: { dispatchEvent: vi.fn() },
    Event,
  })
  vm.runInContext(ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
  const invoke = () => vm.runInContext(action === 'refresh' ? 'refresh()' : 'accountState(next)', context)
  await invoke()
  expect(reloadDesktop).not.toHaveBeenCalled()
  snapshot.navConfig[0].name = '真正修改的分组'
  await invoke()
  expect(reloadDesktop).toHaveBeenCalledOnce()
})
