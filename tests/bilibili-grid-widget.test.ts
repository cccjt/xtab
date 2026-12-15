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
  const nodes: any[] = []
  const events = new Map<string, (event: any) => void>()
  const createElement = (tag: string) => {
    const node: any = {
      tag,
      children: [],
      events: new Map(),
      attrs: new Map(),
      isConnected: true,
      setAttribute(name: string, value: string) {
        this.attrs.set(name, value)
      },
      append(...children: any[]) {
        this.children.push(...children)
      },
      addEventListener(type: string, callback: (event: any) => void) {
        this.events.set(type, callback)
      },
      remove() {
        this.isConnected = false
      },
      showModal() {
        this.open = true
      },
      close() {
        this.open = false
      },
      focus() {},
    }
    nodes.push(node)
    return node
  }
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
    document: {
      documentElement: { classList: { add: (s: string) => classes.add(s), remove: (s: string) => classes.delete(s) }, append() {} },
      createElement,
      addEventListener: (type: string, callback: (event: any) => void) => events.set(type, callback),
      removeEventListener: (type: string) => events.delete(type),
    },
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
  return { classes, styles, menus, replaced, history, nodes, events, dispose: () => disposers.forEach((fn) => fn()) }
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

/** 视频链接和作者链接保留各自的原生语义，只有普通左键打开站内播放页弹窗。 */
function cardClick(page: ReturnType<typeof run>, href: string, modifiers = {}) {
  const anchor = { href, isConnected: true, focus() {} }
  const card = { closest: () => ({}), querySelector: () => anchor }
  let prevented = false
  page.events.get('click')?.({
    button: 0,
    defaultPrevented: false,
    target: { closest: (selector: string) => (selector === 'a[href]' ? anchor : selector.includes('.feed-card') ? card : null) },
    preventDefault() {
      prevented = true
    },
    stopImmediatePropagation() {},
    ...modifiers,
  })
  return prevented
}

it('点击卡片弹出完整原始播放页，关闭销毁 iframe 停止播放', () => {
  const page = run('#xtab-bilibili-grid')
  const url = 'https://www.bilibili.com/video/BV123?p=2'
  expect(cardClick(page, url)).toBe(true)
  const frame = page.nodes.find((n) => n.tag === 'iframe')
  const dialog = page.nodes.find((n) => n.tag === 'dialog')
  expect(frame.src).toBe(url)
  expect(dialog.open).toBe(true)
  dialog.events.get('cancel')({ preventDefault() {} })
  expect(frame.isConnected).toBe(false)
  expect(dialog.isConnected).toBe(false)
})

it('作者链接与组合键保持原行为，退出组件清理弹窗和点击监听', () => {
  const page = run('#xtab-bilibili-grid')
  expect(cardClick(page, 'https://space.bilibili.com/123')).toBe(false)
  expect(cardClick(page, 'https://www.bilibili.com/video/BV123', { ctrlKey: true })).toBe(false)
  expect(page.nodes).toHaveLength(0)
  cardClick(page, 'https://www.bilibili.com/bangumi/play/ep123')
  page.dispose()
  expect(page.nodes.find((n) => n.tag === 'iframe').isConnected).toBe(false)
  expect(page.events.has('click')).toBe(false)
})

it('打开另一张卡片时销毁上个播放页，不同时播放多个视频', () => {
  const page = run('#xtab-bilibili-grid')
  cardClick(page, 'https://www.bilibili.com/video/BV123')
  const first = page.nodes.find((n) => n.tag === 'iframe')
  cardClick(page, 'https://www.bilibili.com/video/BV456')
  expect(first.isConnected).toBe(false)
  expect(page.nodes.filter((n) => n.tag === 'iframe' && n.isConnected)).toHaveLength(1)
  page.dispose()
})

it('弹窗每次加载同源播放页时注入一次紧凑样式，跨域跳转与关闭后不处理', () => {
  const page = run('#xtab-bilibili-grid')
  cardClick(page, 'https://www.bilibili.com/video/BV123')
  const frame = page.nodes.find((n) => n.tag === 'iframe')
  const injected: any[] = []
  const appended: any[] = []
  const attributes = new Map<string, string>()
  let disconnected = 0
  const doc = {
    location: { hostname: 'www.bilibili.com', pathname: '/video/BV123' },
    querySelector: () => ({}),
    getElementById: (id: string) => injected.find((node) => node.id === id),
    createElement: () => ({
      attrs: new Map(),
      events: new Map(),
      children: [] as any[],
      setAttribute(key: string, value: string) {
        this.attrs.set(key, value)
      },
      addEventListener(key: string, value: () => void) {
        this.events.set(key, value)
      },
      append(node: unknown) {
        this.children.push(node)
      },
    }),
    head: { append: (node: unknown) => injected.push(node) },
    documentElement: {
      append: (node: unknown) => appended.push(node),
      setAttribute: (key: string, value: string) => attributes.set(key, value),
    },
    defaultView: {
      scrollTo() {},
      MutationObserver: class {
        observe() {}
        disconnect() {
          disconnected++
        }
      },
    },
  }
  frame.contentDocument = doc
  const loaded = frame.events.get('load')
  loaded()
  loaded()
  expect(injected).toHaveLength(1)
  const tabs = appended[0].children
  expect(tabs.map((tab: any) => tab.textContent)).toEqual(['评论', '简介', '相关推荐'])
  tabs[1].events.get('click')()
  expect(attributes.get('data-xtab-panel')).toBe('detail')
  expect(tabs.map((tab: any) => tab.attrs.get('aria-selected'))).toEqual(['false', 'true', 'false'])
  injected.length = 0
  loaded()
  expect(injected).toHaveLength(1)
  Object.defineProperty(frame, 'contentDocument', {
    get() {
      throw new Error('cross-origin')
    },
  })
  expect(() => loaded()).not.toThrow()
  page.dispose()
  expect(disconnected).toBe(2)
  expect(() => loaded()).not.toThrow()
})
