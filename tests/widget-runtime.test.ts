import { afterEach, expect, it, vi } from 'vitest'
import { executeWidgetRuntime } from '../src/widget-runtime'
import { registerDesktopCard } from '../native/script-desktop-debug.js'
import { handleAiCommand } from '../src/ai-commands'
import { validateWidgetRuntimeCommand } from '../src/widget-runtime-protocol'

const dispose: Array<() => void> = []
afterEach(() => dispose.splice(0).forEach((fn) => fn()))

it('AI 与宿主接受相同百分比尺寸和缩放开关，拒绝越界或 CSS 表达式', () => {
  expect(() =>
    validateWidgetRuntimeCommand('widget.detail.open', {
      itemId: 'one',
      options: {
        width: '100%',
        height: '88.5%',
        resizable: true,
        title: '自定义标题',
        showClose: false,
        mask: false,
        maskBlur: false,
        draggable: true,
        closeOnBackdrop: false,
        closeOnEsc: false,
        background: '#112233',
        color: 'rgba(1, 2, 3, 0.5)',
        maskColor: 'black',
        padding: 12,
        minWidth: 400,
        minHeight: 300,
        maxWidth: 800,
        maxHeight: 600,
        offset: 20,
        align: 'top',
        animation: false,
        border: true,
        shadow: false,
        showOpenPage: false,
        showFullscreen: false,
        lockScroll: false,
        restoreFocus: false,
      },
    }),
  ).not.toThrow()
  for (const options of [
    { width: '0%' },
    { height: '101%' },
    { width: 'calc(90%)' },
    { radius: '20%' },
    { resizable: 'true' },
    { title: 123 },
    { title: 'x'.repeat(81) },
    { mask: 'false' },
    { draggable: 'true' },
    { background: '#fff;bad' },
    { align: 'left' },
    { padding: '12' },
  ]) {
    expect(() => validateWidgetRuntimeCommand('widget.detail.update', { itemId: 'one', options })).toThrow()
  }
})

it('按实例精确控制详情，读取更新后的状态，不同时操作同款卡片', async () => {
  const state = { view: 'card', detail: { open: false, ready: false } }
  const first = {
    id: 'one',
    name: () => '电影站',
    pluginId: () => 'same',
    status: () => state,
    changeView: vi.fn(async (view: string) => {
      state.view = view
      state.detail.open = view === 'detail'
    }),
    updateDetail: vi.fn(async () => {}),
  }
  const other = { ...first, id: 'two', changeView: vi.fn() }
  dispose.push(registerDesktopCard(first), registerDesktopCard(other))
  expect(await executeWidgetRuntime('widget.detail.open', { itemId: 'one', options: { fullscreen: true, header: false } })).toMatchObject({
    itemId: 'one',
    name: '电影站',
    view: 'detail',
    detail: { open: true, ready: false },
  })
  expect(first.changeView).toHaveBeenCalledWith('detail', { options: { fullscreen: true, header: false } })
  expect(other.changeView).not.toHaveBeenCalled()
  await executeWidgetRuntime('widget.detail.update', { itemId: 'one', options: { width: 900 } })
  expect(first.updateDetail).toHaveBeenCalledWith({ width: 900 })
  await executeWidgetRuntime('widget.detail.close', { itemId: 'one' })
  expect(await executeWidgetRuntime('widget.runtime.status', { itemId: 'one' })).toMatchObject({ detail: { open: false } })
})

it('拒绝空目标、未挂载实例、非法选项和网页 tabId，不产生操作', async () => {
  const changeView = vi.fn()
  dispose.push(registerDesktopCard({ id: 'one', name: () => '一', status: () => ({}), changeView, updateDetail: vi.fn() }))
  for (const params of [
    {},
    { itemId: 'missing' },
    { itemId: 'one', options: { header: 'false' } },
    { itemId: 'one', options: { width: Infinity } },
    { itemId: 'one', options: { fullScreen: true } },
  ]) {
    await expect(executeWidgetRuntime('widget.detail.open', params)).rejects.toThrow()
  }
  await expect(executeWidgetRuntime('widget.detail.update', { itemId: 'one' })).rejects.toThrow('options')
  await expect(
    handleAiCommand({ mode: 'web', widgetRuntime: executeWidgetRuntime } as any, 'widget.detail.open', { itemId: 'one', tabId: 9 }),
  ).rejects.toThrow('tabId')
  expect(changeView).not.toHaveBeenCalled()
})

it('通用命令开放运行时端口，并在扩展与网页能力发现中返回新命令', async () => {
  const widgetRuntime = vi.fn(async () => ({ itemId: 'one', detail: { open: true } }))
  const deps: any = { mode: 'extension', widgetRuntime, browserTools: { execute: async () => ({ commands: ['page.evaluate'] }) } }
  await expect(handleAiCommand(deps, 'widget.detail.open', { tabId: 7, itemId: 'one' })).resolves.toMatchObject({ detail: { open: true } })
  expect(widgetRuntime).toHaveBeenCalledWith('widget.detail.open', { tabId: 7, itemId: 'one' })
  await expect(handleAiCommand(deps, 'widget.detail.close', { itemId: 'one' })).rejects.toThrow('tabId')
  expect((await handleAiCommand(deps, 'browser.capabilities')).commands).toContain('widget.runtime.status')
  expect((await handleAiCommand({ mode: 'web', widgetRuntime } as any, 'browser.capabilities')).commands).toContain('widget.detail.open')
})
