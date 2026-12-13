import { afterEach, expect, it, vi } from 'vitest'
import { installStartupScreen } from '../src/startup-screen'

/** 使用真实事件与虚拟时钟验证首屏退出时序，不依赖网络或图片下载。 */
function setup() {
  vi.useFakeTimers()
  const events = new EventTarget()
  const classes = new Set(['xtab-starting'])
  const remove = vi.fn()
  const doc = {
    documentElement: { classList: { remove: (name: string) => classes.delete(name) } },
    getElementById: () => ({ remove }),
  } as unknown as Document
  const dispose = installStartupScreen(doc, events)
  return { events, classes, remove, dispose }
}

afterEach(() => vi.useRealTimers())

it('桌面与壁纸都就绪后淡出，动画结束才删除骨架', () => {
  const { events, classes, remove } = setup()
  events.dispatchEvent(new Event('xtab-desktop-ready'))
  expect(classes.has('xtab-starting')).toBe(true)
  events.dispatchEvent(new Event('xtab-wallpaper-settled'))
  expect(classes.has('xtab-starting')).toBe(false)
  expect(remove).not.toHaveBeenCalled()
  vi.advanceTimersByTime(320)
  expect(remove).toHaveBeenCalledOnce()
})

it('壁纸先完成时仍等待桌面，后续事件不重复过渡', () => {
  const { events, classes, remove } = setup()
  events.dispatchEvent(new Event('xtab-wallpaper-settled'))
  expect(classes.has('xtab-starting')).toBe(true)
  events.dispatchEvent(new Event('xtab-desktop-ready'))
  events.dispatchEvent(new Event('xtab-wallpaper-settled'))
  vi.runAllTimers()
  expect(remove).toHaveBeenCalledOnce()
})

it('慢壁纸只在桌面就绪后最多等待 1800ms', () => {
  const { events, classes } = setup()
  vi.advanceTimersByTime(2000)
  expect(classes.has('xtab-starting')).toBe(true)
  events.dispatchEvent(new Event('xtab-desktop-ready'))
  vi.advanceTimersByTime(1799)
  expect(classes.has('xtab-starting')).toBe(true)
  vi.advanceTimersByTime(1)
  expect(classes.has('xtab-starting')).toBe(false)
})

it('初始化失败时退出骨架，让错误提示可见', () => {
  const { events, classes } = setup()
  events.dispatchEvent(new Event('xtab-startup-error'))
  expect(classes.has('xtab-starting')).toBe(false)
  expect(vi.getTimerCount()).toBe(1)
})

it('卸载时清除计时器和监听，不再响应迟到事件', () => {
  const { events, dispose, remove } = setup()
  events.dispatchEvent(new Event('xtab-desktop-ready'))
  dispose()
  events.dispatchEvent(new Event('xtab-wallpaper-settled'))
  expect(vi.getTimerCount()).toBe(0)
  expect(remove).toHaveBeenCalledOnce()
})
