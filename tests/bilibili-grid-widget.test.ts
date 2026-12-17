import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { expect, it } from 'vitest'

const path = new URL('../plugins/bilibili-grid/main.js', import.meta.url)

/** 模拟网页组件入口，验证加载、点击、恢复及卸载的真实脚本行为。 */
function run(
  hash = '',
  pathname = '/',
  savedState: Record<string, unknown> | null = null,
  storedMode: string | null = null,
  storedWidth: number | null = null,
  readError = false,
) {
  let changed = (_event: { key: string }) => {}
  const classes = new Set<string>()
  const styles = new Set<any>()
  const menus = new Map<string, (value?: unknown) => unknown>()
  const menuControls = new Map<string, any>()
  const cssVars = new Map<string, string>()
  const disposers: Array<() => void> = []
  const replaced: string[] = []
  const opened: string[] = []
  const storage = new Map<string, unknown>([
    ['playbackMode', storedMode],
    ['cardWidth', storedWidth],
  ])
  const nodes: any[] = []
  const events = new Map<string, (event: any) => void>()
  const windowEvents = new Map<string, (event: any) => void>()
  const loadingTimers = new Map<number, () => void>()
  const loadingObservers: any[] = []
  const dispatched: string[] = []
  let loadingTimerId = 0
  let anchorBounds: any = null
  class LoadingObserver {
    connected = true
    constructor(public callback: () => void) {
      loadingObservers.push(this)
    }
    observe() {}
    disconnect() {
      this.connected = false
    }
  }
  const browserWindow = {
    innerWidth: 1200,
    innerHeight: 800,
    addEventListener: (type: string, callback: (event: any) => void) => windowEvents.set(type, callback),
    removeEventListener: (type: string) => windowEvents.delete(type),
    dispatchEvent: (event: Event) => dispatched.push(event.type),
  }
  const createElement = (tag: string) => {
    const node: any = {
      tag,
      children: [],
      events: new Map(),
      attrs: new Map(),
      style: {},
      isConnected: true,
      setPointerCapture() {},
      releasePointerCapture() {},
      hasPointerCapture() {
        return true
      },
      getBoundingClientRect() {
        return {
          left: parseFloat(this.style.left),
          top: parseFloat(this.style.top),
          width: parseFloat(this.style.width),
          height: parseFloat(this.style.height),
        }
      },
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
      show() {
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
    Event,
    MutationObserver: LoadingObserver,
    ResizeObserver: LoadingObserver,
    setTimeout: (callback: () => void) => {
      const id = ++loadingTimerId
      loadingTimers.set(id, callback)
      return id
    },
    clearTimeout: (id: number) => loadingTimers.delete(id),
    window: browserWindow,
    document: {
      location: { hostname: 'www.bilibili.com', pathname },
      getElementById: (id: string) => nodes.find((node) => node.id === id),
      head: { append() {} },
      documentElement: {
        style: {
          setProperty: (key: string, value: string) => cssVars.set(key, value),
          removeProperty: (key: string) => cssVars.delete(key),
        },
        classList: { add: (s: string) => classes.add(s), remove: (s: string) => classes.delete(s) },
        append() {},
      },
      createElement,
      querySelector: () => (anchorBounds ? { getBoundingClientRect: () => anchorBounds } : null),
      addEventListener: (type: string, callback: (event: any) => void) => events.set(type, callback),
      removeEventListener: (type: string) => events.delete(type),
    },
    GM_info: { url: `https://www.bilibili.com${pathname}` },
    GM_openURL: (url: string) => opened.push(url),
    GM_cloudStorage: {
      onChange: (callback: typeof changed) => {
        changed = callback
        return () => {}
      },
      getItem: async (key: string) => {
        if (readError) throw Error('读取中断')
        return storage.get(key)
      },
      setItem: async (key: string, value: unknown) => {
        storage.set(key, value)
      },
    },
    GM_addStyle: (css: string) => {
      const node = { textContent: css, remove: () => styles.delete(node) }
      styles.add(node)
      return node
    },
    GM_registerMenuCommand: (label: string, callback: (value?: unknown) => unknown, control: any) => {
      menuControls.set(label, control)
      menus.set(label, callback)
      return () => menus.delete(label)
    },
    GM_onDispose: (callback: () => void) => disposers.push(callback),
    GM_log: () => {},
  })
  vm.runInContext(readFileSync(path, 'utf8'), context)
  return {
    change: (key: string, value: unknown) => {
      storage.set(key, value)
      changed({ key })
    },
    classes,
    menuControls,
    cssVars,
    styles,
    menus,
    replaced,
    opened,
    storage,
    history,
    nodes,
    events,
    windowEvents,
    browserWindow,
    dispatched,
    loadingObservers,
    loadingTimers,
    setAnchorBounds: (bounds: any) => (anchorBounds = bounds),
    flushLoading: () => {
      const callbacks = [...loadingTimers.values()]
      loadingTimers.clear()
      callbacks.forEach((callback) => callback())
    },
    dispose: () => disposers.forEach((fn) => fn()),
  }
}

it('普通访问 B 站不注册启用入口，也不注入样式', () => {
  const page = run()
  expect([...page.menus.keys()]).toEqual([])
  expect(page.classes.size).toBe(0)
  expect(page.styles.size).toBe(0)
  expect(page.loadingObservers).toHaveLength(0)
})

it('首屏与列表布局变化时唤醒原生加载，远处占位不触发且卸载停止检查', () => {
  const page = run('#xtab-bilibili-grid')
  page.setAnchorBounds({ top: 600, bottom: 601, height: 1 })
  page.flushLoading()
  expect(page.dispatched).toEqual(['scroll'])
  expect(page.loadingTimers.size).toBe(0)
  page.setAnchorBounds({ top: 1600, bottom: 1601, height: 1 })
  page.loadingObservers.forEach((observer) => observer.callback())
  expect(page.loadingTimers.size).toBe(1)
  page.flushLoading()
  expect(page.dispatched).toHaveLength(1)
  page.setAnchorBounds({ top: 700, bottom: 701, height: 1 })
  page.loadingObservers[0].callback()
  page.flushLoading()
  expect(page.dispatched).toEqual(['scroll', 'scroll'])
  page.loadingObservers[0].callback()
  page.dispose()
  page.flushLoading()
  page.loadingObservers[0].callback()
  expect(page.loadingTimers.size).toBe(0)
  expect(page.dispatched).toHaveLength(2)
  expect(page.loadingObservers.every((observer) => !observer.connected)).toBe(true)
})

it('配置通知更新网页布局，读取失败不覆盖已有配置', async () => {
  const page = run('#xtab-bilibili-grid')
  await new Promise((resolve) => setImmediate(resolve))
  page.change('cardWidth', 480)
  await new Promise((resolve) => setImmediate(resolve))
  expect(page.cssVars.get('--xtab-card-width')).toBe('480px')
  const failed = run('#xtab-bilibili-grid', '/', null, 'page', 500, true)
  await failed.menus.get('列表卡片宽度')!(300)
  expect(failed.storage.get('cardWidth')).toBe(500)
  page.dispose()
  failed.dispose()
})

it('组件自行提供播放设置，选择新页面后保存且重新进入继续生效', async () => {
  const page = run('#xtab-bilibili-grid')
  await page.menus.get('播放页打开方式')!('page')
  expect(page.storage.get('playbackMode')).toBe('page')
  expect(page.menuControls.get('播放页打开方式').value).toBe('page')
  cardClick(page, 'https://www.bilibili.com/video/BV123')
  expect(page.opened).toEqual(['https://www.bilibili.com/video/BV123#xtab-bilibili-player'])
  expect(page.nodes.some((node) => node.tag === 'iframe')).toBe(false)
  const restored = run('#xtab-bilibili-grid', '/', null, 'page')
  await new Promise((resolve) => setTimeout(resolve, 0))
  cardClick(restored, 'https://www.bilibili.com/video/BV456')
  expect(restored.opened).toEqual(['https://www.bilibili.com/video/BV456#xtab-bilibili-player'])
  await restored.menus.get('播放页打开方式')!('popup')
  cardClick(restored, 'https://www.bilibili.com/video/BV789')
  expect(restored.nodes.some((node) => node.tag === 'iframe')).toBe(true)
  restored.dispose()
  expect(restored.menus.size).toBe(0)
})

it('组件入口专用地址开启平铺，恢复和卸载清理样式', () => {
  const page = run('#xtab-bilibili-grid')
  expect(page.classes.size).toBe(1)
  expect(page.styles.size).toBe(1)
  expect(page.replaced).toEqual(['https://www.bilibili.com/'])
  expect([...page.menus.keys()]).toEqual(['播放页打开方式', '播放页布局', '列表卡片宽度', '恢复 B 站原样'])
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
function cardClick(page: ReturnType<typeof run>, href: string, modifiers = {}, area = 'cover') {
  const anchor = { href, isConnected: true, focus() {} }
  const card = { closest: () => ({}), querySelector: () => anchor }
  const cover = { closest: () => anchor, querySelector: () => anchor }
  let prevented = false
  page.events.get('click')?.({
    button: 0,
    defaultPrevented: false,
    target: {
      closest: (selector: string) =>
        selector === 'a[href]'
          ? area === 'blank'
            ? null
            : anchor
          : selector.includes('.feed-card')
            ? card
            : selector.includes('.bili-video-card__image') && area === 'cover'
              ? cover
              : null,
    },
    preventDefault() {
      prevented = true
    },
    stopImmediatePropagation() {},
    ...modifiers,
  })
  return prevented
}

it('点击封面弹出完整原始播放页，关闭销毁 iframe 停止播放', () => {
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

it('白色信息区空白不播放，标题链接阻止跳转且不创建播放窗', () => {
  const page = run('#xtab-bilibili-grid')
  const url = 'https://www.bilibili.com/video/BV123'
  expect(cardClick(page, url, {}, 'blank')).toBe(false)
  expect(page.nodes).toHaveLength(0)
  expect(cardClick(page, url, {}, 'title')).toBe(true)
  expect(page.nodes).toHaveLength(0)
  expect(cardClick(page, 'https://space.bilibili.com/123', {}, 'author')).toBe(false)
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

it('播放窗支持拖动缩放、最大化还原且保留原位置和尺寸', () => {
  const page = run('#xtab-bilibili-grid')
  cardClick(page, 'https://www.bilibili.com/video/BV123')
  const dialog = page.nodes.find((n) => n.tag === 'dialog')
  const toolbar = page.nodes.find((n) => n.className === 'xtab-video-toolbar')
  const resize = page.nodes.find((n) => n.className === 'xtab-video-resize')
  const maximize = page.nodes.find((n) => n.className === 'xtab-video-maximize')
  expect(dialog.getBoundingClientRect()).toEqual({ left: 180, top: 120, width: 840, height: 560 })
  const pointer = (x: number, y: number) => ({
    button: 0,
    pointerId: 1,
    clientX: x,
    clientY: y,
    target: { closest: () => null },
    preventDefault() {},
  })
  toolbar.events.get('pointerdown')(pointer(200, 130))
  toolbar.events.get('pointermove')(pointer(230, 150))
  toolbar.events.get('pointerup')(pointer(230, 150))
  resize.events.get('pointerdown')(pointer(1050, 700))
  resize.events.get('pointermove')(pointer(1100, 740))
  resize.events.get('pointerup')(pointer(1100, 740))
  const restored = { left: 210, top: 140, width: 890, height: 600 }
  expect(dialog.getBoundingClientRect()).toEqual(restored)
  maximize.events.get('click')()
  expect(dialog.getBoundingClientRect()).toEqual({ left: 0, top: 0, width: 1200, height: 800 })
  maximize.events.get('click')()
  expect(dialog.getBoundingClientRect()).toEqual(restored)
  page.dispose()
  expect(page.windowEvents.size).toBe(0)
  expect(page.events.has('keydown')).toBe(false)
})

it('视口缩小时夹紧浮窗边界，Esc 关闭并清理监听', () => {
  const page = run('#xtab-bilibili-grid')
  cardClick(page, 'https://www.bilibili.com/video/BV123')
  page.browserWindow.innerWidth = 600
  page.browserWindow.innerHeight = 400
  page.windowEvents.get('resize')!({})
  const dialog = page.nodes.find((n) => n.tag === 'dialog')
  expect(dialog.getBoundingClientRect()).toEqual({ left: 0, top: 0, width: 600, height: 400 })
  page.events.get('keydown')!({ key: 'Escape', preventDefault() {} })
  expect(dialog.isConnected).toBe(false)
  expect(page.windowEvents.size).toBe(0)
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

// 数字输入保存并驱动网格，非法值不影响已保存的有效设置。
it('卡片宽度为数字控件，修改即时应用并在重新进入时恢复', async () => {
  const page = run('#xtab-bilibili-grid')
  expect(page.menuControls.get('列表卡片宽度')).toMatchObject({ type: 'number', value: 360, unit: 'px' })
  await page.menus.get('列表卡片宽度')!(420)
  expect(page.cssVars.get('--xtab-card-width')).toBe('420px')
  expect(page.storage.get('cardWidth')).toBe(420)
  await page.menus.get('列表卡片宽度')!(0)
  expect(page.storage.get('cardWidth')).toBe(420)
  const restored = run('#xtab-bilibili-grid', '/', null, null, 420)
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(restored.cssVars.get('--xtab-card-width')).toBe('420px')
  restored.dispose()
  expect(restored.cssVars.size).toBe(0)
})
it('原版布局不注入播放样式，新页面链接也不附带改版标记', async () => {
  const page = run('#xtab-bilibili-grid')
  await page.menus.get('播放页布局')!('original')
  cardClick(page, 'https://www.bilibili.com/video/BV123')
  const frame = page.nodes.find((n) => n.tag === 'iframe')
  let reads = 0
  frame.contentDocument = {
    querySelector() {
      reads++
      return {}
    },
    addEventListener() {},
    removeEventListener() {},
  }
  frame.events.get('load')()
  expect(reads).toBe(0)
  await page.menus.get('播放页打开方式')!('page')
  cardClick(page, 'https://www.bilibili.com/video/BV123')
  expect(page.opened).toEqual(['https://www.bilibili.com/video/BV123'])
  page.dispose()
})

it('组件标记打开的新视频页应用紧凑布局并在刷新时保持，普通访问不继承', () => {
  const page = run('#xtab-bilibili-player', '/video/BV123')
  expect(page.nodes.some((n) => n.id === 'xtab-player-compact')).toBe(true)
  expect(page.history.state?.__xtabBilibiliPlayer).toBe(true)
  const refreshed = run('', '/video/BV123', page.history.state)
  expect(refreshed.nodes.some((n) => n.id === 'xtab-player-compact')).toBe(true)
  expect(run('', '/video/BV123').nodes).toHaveLength(0)
})
