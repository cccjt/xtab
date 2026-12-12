import { expect, it } from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'

// 直接执行桌面调试模块，验证注册表、目标匹配和命令钩子的实际行为。
function debugModule() {
  const hooks: { command: any; end: any } = { command: null, end: null }
  const context = vm.createContext({
    setDebugCommandHook(fn: any) {
      hooks.command = fn
    },
    setDebugEndHook(fn: any) {
      hooks.end = fn
    },
  })
  const source = fs
    .readFileSync('native/script-desktop-debug.js', 'utf8')
    .replace(/^import .*;\r?\n/gm, '')
    .replaceAll('export async function', 'async function')
    .replaceAll('export function', 'function')
  vm.runInContext(source, context)
  return { context, hooks }
}

/** 生成只记录调用的桌面卡片替身。 */
function card(id: string, pluginId = '', status: Record<string, unknown> = {}) {
  const calls: string[] = []
  const sinks: ((event: any) => void)[] = []
  return {
    calls,
    sinks,
    api: {
      id,
      pluginId: () => pluginId,
      name: () => '卡片' + id,
      status: () => ({ view: 'card', running: true, error: '', run: 'run-' + id, ...status }),
      runDebug: async (code: string, sink: (event: any) => void) => {
        calls.push('run:' + code)
        sinks.push(sink)
      },
      stopDebug: async () => {
        calls.push('stop')
      },
      changeView: async (view: string) => {
        calls.push('view:' + view)
      },
    },
  }
}

it('桌面卡片按当前实例、试用实例或插件关联，注销只移除本次注册', () => {
  const { context } = debugModule()
  const a = card('a', 'p1')
  const b = card('b', 'p2')
  const offA = context.registerDesktopCard(a.api)
  context.registerDesktopCard(b.api)
  expect(context.listDesktopCards().map((item: any) => item.id)).toEqual(['a', 'b'])
  expect(context.matchDesktopCards(context.listDesktopCards(), { id: 'a' }).map((item: any) => item.id)).toEqual(['a'])
  expect(context.matchDesktopCards(context.listDesktopCards(), { pluginId: 'p2' }).map((item: any) => item.id)).toEqual(['b'])
  expect(context.matchDesktopCards(context.listDesktopCards(), {})).toEqual([])
  offA()
  expect(context.listDesktopCards().map((item: any) => item.id)).toEqual(['b'])
  const next = card('a')
  context.registerDesktopCard(next.api)
  offA()
  expect(context.listDesktopCards().map((item: any) => item.id)).toEqual(['b', 'a'])
})

it('状态汇总包含卡片错误，桌面命令推送临时源码并在更新和停止时同步', async () => {
  const { context, hooks } = debugModule()
  const target = card('a', 'p1', { error: '脚本运行出错' })
  context.registerDesktopCard(target.api)
  const published: any[] = []
  context.installDesktopDebug({
    mode: () => 'create',
    source: () => 'current source',
    editorItem: () => ({ id: 'a' }),
    pluginId: () => 'p1',
    version: () => 7,
    publish: (event: any) => published.push(event),
  })
  const run = async () => ({ editorOpen: true, version: 7 })
  expect(hooks.command).toBeTypeOf('function')
  expect(hooks.end).toBeTypeOf('function')

  const status = await hooks.command({ method: 'status', params: {} }, undefined, run)
  expect(status).toMatchObject({ editorOpen: true, desktop: [{ id: 'a', error: '脚本运行出错' }] })

  const attached = await hooks.command({ method: 'desktop.attach', params: {} }, undefined, run)
  expect(attached.cards).toHaveLength(1)
  expect(target.calls).toContain('run:current source')
  expect(target.sinks[0]).toBeTypeOf('function')
  target.sinks[0]({ type: 'log', args: ['hello'] })
  expect(published[0]).toMatchObject({ type: 'log', preview: 'desktop', desktopId: 'a', version: 7 })

  await hooks.command({ method: 'desktop.view', params: { view: 'detail' } }, undefined, run)
  expect(target.calls).toContain('view:detail')

  const updated = await hooks.command({ method: 'source.set', params: { code: 'ignored' } }, undefined, run)
  expect(updated.desktop).toHaveLength(1)
  expect(target.calls.filter((call: string) => call === 'run:current source')).toHaveLength(2)

  await hooks.command({ method: 'stop', params: {} }, undefined, run)
  expect(target.calls.filter((call: string) => call === 'stop')).toHaveLength(1)

  await hooks.command({ method: 'desktop.attach', params: {} }, undefined, run)
  hooks.end()
  expect(target.calls.filter((call: string) => call === 'stop')).toHaveLength(2)
})

it('非创建页不接管命令，桌面事件带上卡片标识', async () => {
  const { context } = debugModule()
  const target = card('a')
  context.registerDesktopCard(target.api)
  context.installDesktopDebug({
    mode: () => 'store',
    source: () => 'source',
    editorItem: () => ({ id: 'a' }),
    pluginId: () => '',
    version: () => 1,
    publish: () => {},
  })
  const result = await context.handleDesktopCommand({ method: 'status', params: {} }, async () => ({ editorOpen: false }))
  expect(result.handled).toBe(false)
})
