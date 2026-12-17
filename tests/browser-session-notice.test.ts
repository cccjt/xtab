import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { afterEach, expect, it, vi } from 'vitest'

const source = readFileSync('src/App.vue', 'utf8')
afterEach(() => vi.useRealTimers())

it('退出提示关闭后不因旧响应重复弹出，新一次退出仍可提示', async () => {
  const code = source.slice(source.indexOf('function showAuthNotice('), source.indexOf('let pending:'))
  const request = vi.fn().mockResolvedValue({})
  const context = vm.createContext({ authNotice: { value: undefined }, dismissedAuthNotice: '', request })
  vm.runInContext(ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
  const state = (id: string) => ({ document: { authNotice: { id, message: '本浏览器另一端已退出' } } })
  context.showAuthNotice(state('first'))
  expect(context.authNotice.value.id).toBe('first')
  await context.dismissAuthNotice()
  expect(request).toHaveBeenCalledWith({ type: 'dismissAuthNotice', noticeId: 'first' })
  context.showAuthNotice(state('first'))
  expect(context.authNotice.value).toBeUndefined()
  context.showAuthNotice(state('second'))
  expect(context.authNotice.value.id).toBe('second')
})

it('网页空闲不检查云端，返回前台只刷新本地状态并释放监听', async () => {
  vi.useFakeTimers()
  const listeners = new Map<string, () => void>()
  const document = {
    hidden: false,
    addEventListener: (name: string, listener: () => void) => listeners.set(name, listener),
    removeEventListener: (name: string) => listeners.delete(name),
  }
  const reconnect = vi.fn().mockResolvedValue(undefined),
    refresh = vi.fn().mockResolvedValue(undefined)
  const context = vm.createContext({ document, isExtension: false, reconnect, refresh, Date, setInterval, clearInterval })
  const code = source.slice(source.indexOf('function startRefreshPolling('), source.indexOf('// 立即用本地缓存'))
  vm.runInContext(ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
  const stop = context.startRefreshPolling()
  await vi.advanceTimersByTimeAsync(60000)
  expect(reconnect).not.toHaveBeenCalled()
  expect(refresh).not.toHaveBeenCalled()
  document.hidden = true
  listeners.get('visibilitychange')!()
  await vi.advanceTimersByTimeAsync(120000)
  expect(reconnect).not.toHaveBeenCalled()
  expect(refresh).not.toHaveBeenCalled()
  document.hidden = false
  listeners.get('visibilitychange')!()
  await Promise.resolve()
  expect(reconnect).not.toHaveBeenCalled()
  expect(refresh).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(60000)
  expect(refresh).toHaveBeenCalledOnce()
  stop()
  expect(listeners.size).toBe(0)
})
