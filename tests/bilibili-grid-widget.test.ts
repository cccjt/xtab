import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { expect, it } from 'vitest'

const path = new URL('../plugins/bilibili-grid/main.js', import.meta.url)

/** 模拟网页组件入口，验证加载、点击、恢复及卸载的真实脚本行为。 */
function run(hash = '', pathname = '/', savedState: Record<string, unknown> | null = null) {
  const classes = new Set<string>()
  const styles = new Set<any>()
  const menus = new Map<string, () => void>()
  const disposers: Array<() => void> = []
  const replaced: string[] = []
  const history = {
    state: savedState,
    replaceState: (state: Record<string, unknown>, _title: string, url: string) => {
      history.state = state
      replaced.push(url)
    },
  }
  const context = vm.createContext({
    location: { hostname: 'www.bilibili.com', pathname, hash, href: `https://www.bilibili.com${pathname}${hash}` },
    history,
    URL,
    document: { documentElement: { classList: { add: (s: string) => classes.add(s), remove: (s: string) => classes.delete(s) } } },
    GM_info: { url: `https://www.bilibili.com${pathname}` },
    GM_addStyle: (css: string) => {
      const node = { textContent: css, remove: () => styles.delete(node) }
      styles.add(node)
      return node
    },
    GM_registerMenuCommand: (label: string, callback: () => void) => {
      menus.set(label, callback)
      return () => menus.delete(label)
    },
    GM_onDispose: (callback: () => void) => disposers.push(callback),
    GM_log: () => {},
  })
  vm.runInContext(readFileSync(path, 'utf8'), context)
  return { classes, styles, menus, replaced, history, dispose: () => disposers.forEach((fn) => fn()) }
}

it('普通访问 B 站不注册启用入口，也不注入样式', () => {
  const page = run()
  expect([...page.menus.keys()]).toEqual([])
  expect(page.classes.size).toBe(0)
  expect(page.styles.size).toBe(0)
})

it('组件入口专用地址开启平铺，恢复和卸载清理样式', () => {
  const page = run('#xtab-bilibili-grid')
  expect(page.classes.size).toBe(1)
  expect(page.styles.size).toBe(1)
  expect(page.replaced).toEqual(['https://www.bilibili.com/'])
  expect([...page.menus.keys()]).toEqual(['恢复 B 站原样'])
  page.menus.get('恢复 B 站原样')!()
  expect(page.classes.size).toBe(0)
  expect(page.styles.size).toBe(0)
  expect(page.menus.size).toBe(0)
  page.dispose()
  expect(page.classes.size).toBe(0)
  expect(page.styles.size).toBe(0)
  expect(page.menus.size).toBe(0)
})

it('xTab 桌面只渲染图标，点击才打开带标记的 B 站，卸载取消点击', () => {
  const opened: string[] = []
  const listeners = new Map<string, () => void>()
  let dispose = () => {}
  let rendered: unknown
  const button = {
    setAttribute() {},
    addEventListener: (type: string, callback: () => void) => listeners.set(type, callback),
    removeEventListener: (type: string) => listeners.delete(type),
  }
  const context = vm.createContext({
    root: { replaceChildren: (child: unknown) => (rendered = child) },
    document: { createElement: () => button },
    GM_info: { view: 'card' },
    GM_addStyle: () => {},
    GM_openURL: (url: string) => opened.push(url),
    GM_onDispose: (callback: () => void) => (dispose = callback),
  })
  vm.runInContext(readFileSync(path, 'utf8'), context)
  expect(rendered).toBe(button)
  expect(opened).toEqual([])
  listeners.get('click')!()
  expect(opened).toEqual(['https://www.bilibili.com/#xtab-bilibili-grid'])
  dispose()
  expect(listeners.size).toBe(0)
})

it('视频页不会被首页平铺样式修改', () => {
  const page = run('#xtab-bilibili-grid', '/video/BV123')
  for (const callback of page.menus.values()) callback()
  expect(page.classes.size).toBe(0)
  expect(page.styles.size).toBe(0)
})

it('卸载正在生效的组件时恢复原样', () => {
  const page = run('#xtab-bilibili-grid')
  expect(page.styles.size).toBe(1)
  page.dispose()
  expect(page.styles.size).toBe(0)
  expect(page.classes.size).toBe(0)
})

it('图标打开后刷新继续平铺，普通新页面不继承状态', () => {
  const page = run('#xtab-bilibili-grid', '/', { other: 1 })
  page.dispose()
  const refreshed = run('', '/', page.history.state)
  expect(refreshed.classes.size).toBe(1)
  expect(refreshed.history.state?.other).toBe(1)
  expect(run().classes.size).toBe(0)
  expect(run('', '/video/BV123', page.history.state).classes.size).toBe(0)
})

it('主动恢复原样后刷新保持默认，保留网站自己的历史状态', () => {
  const page = run('#xtab-bilibili-grid', '/', { other: 1 })
  page.menus.get('恢复 B 站原样')!()
  expect(page.history.state).toEqual({ other: 1 })
  expect(run('', '/', page.history.state).classes.size).toBe(0)
})
