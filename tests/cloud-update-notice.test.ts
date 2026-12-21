import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { afterEach, expect, it, vi } from 'vitest'
import { runtimeDesktopChanged } from '../src/component-config-view'

const source = readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8')
const begin = source.indexOf('function showCloudUpdate(')
const code = ts.transpileModule(source.slice(begin, source.indexOf('let pending:', begin)), {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText
afterEach(() => vi.useRealTimers())

/** 执行宿主实际弱提示处理器，验证计时和跨轮询去重。 */
it('新更新提示三秒后消失，旧缓存及重复同步不会再次提示或延长计时', () => {
  vi.useFakeTimers()
  const context = vm.createContext({
    componentSyncPending: { value: false },
    lastCloudUpdate: 'cached',
    cloudNotice: { value: false },
    cloudNoticeTimer: undefined,
    setTimeout,
    clearTimeout,
  })
  vm.runInContext(code, context)
  const show = (cloudUpdateId?: string) => context.showCloudUpdate({ document: { cloudUpdateId } })
  show('cached')
  show()
  expect(context.cloudNotice.value).toBe(false)
  show('new')
  expect(context.cloudNotice.value).toBe(true)
  vi.advanceTimersByTime(2000)
  show('new')
  vi.advanceTimersByTime(1000)
  expect(context.cloudNotice.value).toBe(false)
  show('new')
  expect(context.cloudNotice.value).toBe(false)
  show('next')
  expect(context.cloudNotice.value).toBe(true)
  vi.advanceTimersByTime(3000)
  expect(context.cloudNotice.value).toBe(false)
})

it('编辑期间暂缓的云端数据不提前提示，实际接纳后提示', async () => {
  const before = { key: 'guest', document: { snapshot: { title: '旧数据' } } }
  const next = { key: 'guest', document: { snapshot: { title: '云端数据' }, cloudUpdateId: 'new' } }
  const showCloudUpdate = vi.fn(),
    reloadDesktop = vi.fn()
  const context = vm.createContext({
    componentSyncPending: { value: false },
    ready: { value: true },
    saving: false,
    pending: undefined,
    accountBusy: { value: false },
    blocked: false,
    busy: { value: false },
    refreshing: false,
    revision: 0,
    initConfig: { value: {} },
    state: { value: before },
    lastSnapshot: JSON.stringify(before.document.snapshot),
    request: async () => next,
    showAuthNotice: vi.fn(),
    showCloudUpdate,
    stable: JSON.stringify,
    editing: true,
    panel: { value: '' },
    accountTarget: { value: null },
    reloadDesktop,
    runtimeDesktopChanged,
  })
  vm.runInContext(
    ts.transpileModule(
      source.slice(source.indexOf('/** 读取上次确认的基线快照'), source.indexOf('/** 顶部错误条')) +
        source.slice(source.indexOf('async function refresh('), source.indexOf('/** 显式恢复默认')),
      {
        compilerOptions: { target: ts.ScriptTarget.ES2022 },
      },
    ).outputText,
    context,
  )
  await context.refresh()
  expect(showCloudUpdate).not.toHaveBeenCalled()
  expect(context.state.value).toEqual(before)
  context.editing = false
  await context.refresh()
  expect(showCloudUpdate).toHaveBeenCalledWith(next)
  expect(reloadDesktop).toHaveBeenCalledOnce()
})
