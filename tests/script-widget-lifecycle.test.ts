import { referencePath } from '../tools/reference-path.mjs'
import { expect, it } from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'
import { effectScope, reactive, ref as vueRef, watch as vueWatch, nextTick } from 'vue'
import { jsonValue } from '../native/script-model.js'
import { notesClipPath } from '../native/notes-surfaces.js'
import {
  cardMenuItems,
  clearCardMenu,
  invokeCardMenu,
  registerCardMenu,
  unregisterCardMenu,
  updateCardMenu,
} from '../native/script-card-menu.js'

// 执行宿主真实生命周期，保留跨窗口清理回执的异步边界。
function widget(
  options: {
    reactive?: boolean
    resolveSource?: (key: string, source: string) => Promise<any>
    preview?: boolean
    config?: Record<string, any>
  } = {},
) {
  const messages: any[] = [],
    hosts: any[] = [],
    listeners = new Map<string, Function>()
  let restart!: Function, unmount!: Function
  const source = { postMessage: (value: any) => messages.push(structuredClone(value)) }
  const props = reactive({
    data: {
      id: 'test',
      size: '2x2',
      config: { sourceScript: 'code', scriptEnabled: true, pluginId: 'package', ...(options.config || {}) },
    },
    preview: options.preview ?? true,
  })
  const context = vm.createContext({
    h: (tag: any, attrs: any, children: any) => ({ tag, attrs, children }),
    ref: options.reactive ? vueRef : (value: any) => ({ value }),
    inject: () => vueRef('light'),
    watch: options.reactive
      ? vueWatch
      : (_read: any, fn: Function) => {
          restart = fn
        },
    unmounted: (fn: Function) => {
      unmount = fn
    },
    nextTick: async () => {},
    crypto,
    jsonValue,
    notesClipPath,
    registerCardMenu,
    updateCardMenu,
    unregisterCardMenu,
    clearCardMenu,
    setTimeout,
    clearTimeout,
    // 卡片坐标会扣掉所属分组面板的平移量，按测试元素自带的 transform 返回计算样式。
    getComputedStyle: (element: any) => ({ transform: element?.transform || 'none', borderRadius: element?.borderRadius || '' }),
    document: {
      addEventListener: (name: string, fn: Function) => listeners.set('document:' + name, fn),
      removeEventListener: (name: string) => listeners.delete('document:' + name),
    },
    window: {
      innerWidth: 1200,
      innerHeight: 800,
      addEventListener: (name: string, fn: Function) => listeners.set(name, fn),
      removeEventListener: (name: string) => listeners.delete(name),
    },
    BUILTINS: [],
    LEGACY_BUILTINS: [],
    WidgetMoveHandle: {},
    scriptSource: (v: any) => v,
    scriptMetadata: (value: string) => ({ name: '测试', version: /@version\s+(\S+)/.exec(value)?.[1] || '' }),
    scriptPageCapable: () => false,
    registerDesktopCard: () => () => {},
    pageUrl: () => 'plugin.html',
    ...(options.resolveSource ? { resolvePluginSource: options.resolveSource } : {}),
    scriptMessage: (event: any, target: any, run: string) => event.source === target && event.data.run === run,
    createScriptHost: (options: any) => {
      const host = {
        options,
        stopped: false,
        paused: false,
        stop() {
          this.stopped = true
        },
        pause() {
          this.paused = true
        },
        resume() {
          this.paused = false
        },
      }
      hosts.push(host)
      return host
    },
  })
  vm.runInContext(
    fs
      .readFileSync('native/script-widget.js', 'utf8')
      .replace(/^import .*;\r?\n/gm, '')
      .replace('export default', 'globalThis.Widget='),
    context,
  )
  let exposed: any
  // Vue 仅在 setup 声明两个参数时创建上下文，否则传入 null。
  const render = context.Widget.setup(
      props,
      context.Widget.setup.length > 1
        ? {
            expose: (value: any) => {
              exposed = value
            },
          }
        : null,
    ),
    tree = render(),
    popover = tree.children[1],
    surface = popover.children[0],
    frame = surface.children.find((child: any) => child?.tag === 'iframe')
  // 详情弹窗是独立元素，用固定假元素承接 showModal/close，卡片弹窗不再参与详情。
  const detailElement = {
    open: false,
    modal: false,
    showModal() {
      this.open = true
      this.modal = true
    },
    close() {
      this.open = false
      this.modal = false
    },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 }),
  }
  tree.children[2].attrs.ref.value = detailElement
  frame.attrs.ref.value = { contentWindow: source }
  const reply = () =>
    listeners.get('message')?.({
      source: frame.attrs.ref.value.contentWindow,
      data: { type: 'xtab-script:disposed', run: messages.find((m) => m.type === 'xtab-script:dispose').run },
    })
  return {
    exposed,
    props,
    render,
    tree,
    popover,
    surface,
    frame,
    detail: () => render().children[2],
    detailElement,
    messages,
    hosts,
    listeners,
    window: context.window,
    restart: () => restart(),
    unmount: () => unmount(),
    reply,
    receive: (type: string, value: any) =>
      listeners.get('message')?.({
        source: frame.attrs.ref.value.contentWindow,
        data: { type, value, run: messages.find((m) => m.type === 'xtab-script:init').run },
      }),
  }
}
it('浮层通过普通容器打开，只有详情聚焦 dialog，尺寸与视图变化不重载 iframe', async () => {
  const scope = effectScope(),
    w = scope.run(() => widget({ reactive: true }))!
  let popup = false,
    modal = false
  // 分开模拟两个顶层入口，防止下拉再次调用 dialog.showPopover 抢走 iframe 焦点。
  const popover = {
    matches: () => popup,
    showPopover() {
      popup = true
    },
    hidePopover() {
      popup = false
    },
  }
  const element = {
    open: true,
    showPopover() {
      throw new Error('卡片浮层不能使用 dialog 的自动聚焦')
    },
    close() {
      this.open = false
      modal = false
    },
    show() {
      this.open = true
    },
    showModal() {
      this.open = true
      modal = true
    },
    querySelector: () => null,
  }
  w.tree.attrs.ref.value = { getBoundingClientRect: () => ({ left: 350, top: 280, width: 120, height: 120, right: 470, bottom: 400 }) }
  expect(w.popover.tag).toBe('div')
  expect(w.surface.attrs.popover).toBeUndefined()
  w.popover.attrs.ref.value = popover
  w.surface.attrs.ref.value = element
  try {
    await w.frame.attrs.onLoad()
    w.props.data.size = '2x4'
    await nextTick()
    await new Promise((resolve) => setImmediate(resolve))
    expect(w.messages.at(-1)).toMatchObject({
      type: 'xtab-script:layout',
      layout: { size: '2x4', cardBounds: { x: 350, y: 280, width: 120, height: 120 } },
    })
    expect(w.messages.some((m) => m.type === 'xtab-script:dispose')).toBe(false)
    // 预览不能创建覆盖桌面的浮窗；正式实例只接受有限矩形。
    w.receive('xtab-script:surfaces', [{ x: 90, y: 90, width: 210, height: 160 }])
    await nextTick()
    expect(popup).toBe(false)
    w.props.preview = false
    w.receive('xtab-script:surfaces', [{ x: 90, y: 90, width: 210, height: 160 }])
    await nextTick()
    await new Promise((resolve) => setImmediate(resolve))
    expect(popup).toBe(true)
    w.window.innerWidth = 300
    w.window.innerHeight = 200
    w.listeners.get('resize')?.()
    expect(popup).toBe(false)
    w.window.innerWidth = 1200
    w.window.innerHeight = 800
    w.listeners.get('resize')?.()
    expect(popup).toBe(true)
    expect(w.render().children[1].children[0].attrs.style['--script-surfaces-clip']).toContain('M90 90H300V250H90Z')
    await w.exposed.changeView('detail', { options: { width: 1080, height: 720, header: false, radius: 22 } })
    expect(w.detailElement.modal).toBe(true)
    expect(popup).toBe(false)
    expect(w.detail().attrs.style['--script-detail-width']).toBe('1080px')
    // 卡片弹窗永远是卡片视图，不承载详情。
    expect(w.render().children[1].children[0].attrs.class).not.toContain('is-detail')
    await w.exposed.changeView('card')
    expect(w.detailElement.modal).toBe(false)
    expect(popup).toBe(true)
    expect(w.messages.filter((m) => m.type === 'xtab-script:init')).toHaveLength(1)
    w.receive('xtab-script:surfaces', [])
    await nextTick()
    expect(popup).toBe(false)
    w.receive('xtab-script:surfaces', [{ x: 0, y: 0, width: 1200, height: 800 }])
    await nextTick()
    expect(popup).toBe(false)
    const stop = w.exposed.stop()
    w.receive('xtab-script:surfaces', [{ x: 90, y: 90, width: 210, height: 160 }])
    await nextTick()
    expect(popup).toBe(false)
    w.reply()
    await stop
  } finally {
    scope.stop()
  }
})
it('详情使用独立实例，打开时暂停卡片宿主，关闭后销毁详情并恢复卡片', async () => {
  const w = widget({ reactive: true, preview: false })
  w.tree.attrs.ref.value = { getBoundingClientRect: () => ({ left: 100, top: 120, width: 240, height: 160, right: 340, bottom: 280 }) }
  await w.frame.attrs.onLoad()
  expect(w.hosts).toHaveLength(1)
  await w.exposed.changeView('detail')
  // 卡片实例保持原样：不销毁、不重载、不再收到详情视图消息。
  expect(w.hosts[0].paused).toBe(true)
  expect(w.messages.filter((message) => message.type === 'xtab-script:init')).toHaveLength(1)
  expect(w.messages.some((message) => message.type === 'xtab-script:dispose')).toBe(false)
  expect(w.messages.some((message) => message.type === 'xtab-script:view')).toBe(false)
  const dialog = w.detail()
  expect(dialog.attrs.class).toContain('is-detail')
  const detailFrame = dialog.children[1].children.find((child: any) => child?.tag === 'iframe')
  const detailMessages: any[] = []
  detailFrame.attrs.ref.value = { contentWindow: { postMessage: (value: any) => detailMessages.push(structuredClone(value)) } }
  await detailFrame.attrs.onLoad()
  const init = detailMessages.find((message) => message.type === 'xtab-script:init')
  expect(init?.view).toBe('detail')
  expect(init?.code).toBe('code')
  expect(init?.layout.cardBounds).toEqual({ x: 100, y: 120, width: 240, height: 160 })
  expect(w.hosts).toHaveLength(2)
  expect(w.hosts[1].options.cacheComponent).toBe(w.hosts[0].options.component)
  expect(w.hosts[1].options.component).not.toBe(w.hosts[0].options.component)
  expect(w.hosts[1].stopped).toBe(false)
  await w.exposed.changeView('card')
  expect(w.detail().children[1].children.find((child: any) => child?.tag === 'iframe')).toBeUndefined()
  expect(w.hosts[1].stopped).toBe(true)
  expect(w.hosts[0].paused).toBe(false)
  expect(detailMessages.some((message) => message.type === 'xtab-script:dispose')).toBe(true)
  expect(w.messages.filter((message) => message.type === 'xtab-script:init')).toHaveLength(1)
})
it('桌面重新构造同值渲染条目时不销毁脚本 iframe', async () => {
  const scope = effectScope()
  const w = scope.run(() => widget({ reactive: true }))!
  try {
    await w.frame.attrs.onLoad()
    expect(w.exposed.status().error).toBe('')
    expect(w.messages.filter((m) => m.type === 'xtab-script:init')).toHaveLength(1)
    w.props.data = { ...w.props.data, config: { ...w.props.data.config } }
    await nextTick()
    expect(w.messages.filter((m) => m.type === 'xtab-script:dispose')).toHaveLength(0)
  } finally {
    scope.stop()
  }
})
it('宿主展开收起只改变裁切与偏移，iframe 始终保持相同视口', async () => {
  const w = widget({ preview: false })
  let popup = false
  w.tree.attrs.ref.value = { getBoundingClientRect: () => ({ left: 250, top: 180, width: 600, height: 80 }) }
  w.popover.attrs.ref.value = {
    matches: () => popup,
    showPopover() {
      popup = true
    },
    hidePopover() {
      popup = false
    },
  }
  const frameStyle = () => w.render().children[1].children[0].children[0].attrs.style
  await w.frame.attrs.onLoad()
  expect(w.messages.find((m) => m.type === 'xtab-script:init').layout.stableViewport).toBe(true)
  expect(frameStyle()).toMatchObject({ width: '1200px', height: '800px', left: '-250px', top: '-180px' })
  for (let count = 0; count < 3; count++) {
    w.receive('xtab-script:surfaces', [{ x: 250, y: 260, width: 300, height: 160 }])
    await nextTick()
    expect(popup).toBe(true)
    expect(frameStyle()).toMatchObject({ width: '1200px', height: '800px', left: '0px', top: '0px' })
    w.receive('xtab-script:surfaces', [])
    await nextTick()
    expect(popup).toBe(false)
    expect(frameStyle()).toMatchObject({ width: '1200px', height: '800px', left: '-250px', top: '-180px' })
  }
  expect(w.messages.filter((m) => m.type === 'xtab-script:init')).toHaveLength(1)
  expect(w.messages.some((m) => m.type === 'xtab-script:dispose')).toBe(false)
})

it('组件常驻时按「本组在前台」的坐标布局，切换分组只平移不再重新对齐', async () => {
  // 分组面板用 transform 整屏平移，非当前分组的卡片会带着平移量出现在屏幕外。
  const w = widget({ preview: false })
  const panel = { transform: 'matrix(1, 0, 0, 1, 0, 800)' }
  w.tree.attrs.ref.value = {
    getBoundingClientRect: () => ({ left: 682, top: 940, right: 1150, bottom: 987, width: 468, height: 47 }),
    closest: (selector: string) => (selector === '.app-icon-item' ? panel : null),
  }
  await w.frame.attrs.onLoad()
  // 沙箱根节点与 iframe 偏移使用同一个平移后的坐标，滑动期间内容自然跟随卡片。
  expect(w.messages.find((m) => m.type === 'xtab-script:init').layout.cardBounds).toEqual({ x: 682, y: 140, width: 468, height: 47 })
  const frameStyle = w.render().children[1].children[0].children[0].attrs.style
  expect(frameStyle).toMatchObject({ left: '-682px', top: '-140px' })
  // 面板滑到前台后 transform 归零，窗口尺寸与滚动事件重新同步时坐标才是屏幕真实位置。
  panel.transform = 'none'
  w.listeners.get('resize')?.()
  expect(w.messages.at(-1)).toMatchObject({ type: 'xtab-script:layout', layout: { cardBounds: { x: 682, y: 940 } } })
})

it('资源加载中重启，新 iframe 不被旧初始化阻塞', async () => {
  let complete!: (value: any) => void
  let calls = 0
  const w = widget({
    resolveSource: async (_key, source) =>
      ++calls === 1
        ? new Promise((resolve) => {
            complete = resolve
          })
        : { code: source },
  })
  const previous = w.frame.attrs.onLoad()
  w.props.data.config.sourceScript = 'new code'
  const restart = w.restart()
  w.reply()
  await restart
  // watch 回调不返回重启 Promise，等待旧 iframe 的异步清理完成再模拟新 load。
  await new Promise((resolve) => setImmediate(resolve))
  await w.frame.attrs.onLoad()
  complete({ code: 'old code' })
  await previous
  expect(w.exposed.status().error).toBe('')
  expect(w.messages.filter((m) => m.type === 'xtab-script:init').map((m) => m.code)).toEqual(['new code'])
})
it('真实 Vue 调用约定下挂载预览并提供调试接口', () => {
  const w = widget()
  expect(w.exposed.status()).toMatchObject({ view: 'card', running: true })
  expect(w.exposed.changeView).toBeTypeOf('function')
  expect(w.exposed.stop).toBeTypeOf('function')
})
it('桌面实际 Vue 克隆脚本根节点时保留独立离场钩子和清理等待', async () => {
  // 使用扩展交付的 Vue，覆盖透传属性导致 cloneVNode 克隆 transition 的真实路径。
  const context = vm.createContext({ console })
  const vendor = fs.readFileSync(referencePath('public/xtab/chunks/vendor-vue-QiEyXJYV.js'), 'utf8')
  vm.runInContext(vendor.slice(0, vendor.lastIndexOf('export{')) + ';globalThis.api={cloneVNode:ao,h:lo};', context)
  const w = widget(),
    node = context.api.h('section')
  node.transition = w.tree.transition
  const cloned = context.api.cloneVNode(node, { class: 'desktop-card' }, false, true)
  expect(cloned.transition).not.toBe(node.transition)
  expect(() => context.api.cloneVNode(cloned, null, false, true)).not.toThrow()
  let removed = false
  cloned.transition.leave({}, () => {
    removed = true
  })
  await Promise.resolve()
  expect(removed).toBe(false)
  w.reply()
  await new Promise((resolve) => setImmediate(resolve))
  expect(removed).toBe(true)
})
it('清理等待期间的旧 iframe load 不创建新宿主', async () => {
  const w = widget(),
    pending = w.restart()
  w.frame.attrs.onLoad()
  expect(w.hosts).toHaveLength(0)
  expect(w.messages.map((m) => m.type)).toEqual(['xtab-script:dispose'])
  w.reply()
  await pending
})
it('暂停和删除等待清理回执后才移除 DOM，重复 load 不重复初始化', async () => {
  const w = widget()
  await w.frame.attrs.onLoad()
  const duplicate = w.frame.attrs.onLoad()
  // 沙箱存活回执：同一文档的重复 load 不应重建宿主。
  const ping = w.messages.find((message) => message.type === 'xtab-script:ping')
  w.listeners.get('message')?.({
    source: w.frame.attrs.ref.value.contentWindow,
    data: { type: 'xtab-script:pong', token: ping.token },
  })
  await duplicate
  expect(w.hosts).toHaveLength(1)
  w.props.data.config.scriptEnabled = false
  const pending = w.restart()
  expect(w.render().children[1].children[0].tag).toBe('dialog')
  w.reply()
  await pending
  expect(w.render().children[1].tag).toBe('div')
  const other = widget()
  other.frame.attrs.onLoad()
  other.unmount()
  let removed = false
  other.tree.transition.leave({}, () => {
    removed = true
  })
  await Promise.resolve()
  expect(removed).toBe(false)
  other.reply()
  await new Promise((resolve) => setImmediate(resolve))
  expect(removed).toBe(true)
  expect(other.hosts[0].stopped).toBe(true)
})
it('iframe 文档重载后重新初始化沙箱，避免卡片永久空白', async () => {
  const w = widget()
  await w.frame.attrs.onLoad()
  expect(w.hosts).toHaveLength(1)
  // 重载后的新文档没有沙箱运行时，不会回应 ping；宿主应重建并重新下发初始化。
  const reloaded = w.frame.attrs.onLoad()
  await new Promise((resolve) => setTimeout(resolve, 350))
  await reloaded
  expect(w.hosts).toHaveLength(2)
  expect(w.hosts[0].stopped).toBe(true)
  expect(w.hosts[1].stopped).toBe(false)
  expect(w.messages.filter((message) => message.type === 'xtab-script:init')).toHaveLength(2)
})
it('卡片句柄只作用于视觉外壳，停止脚本时撤销全部修改', async () => {
  const w = widget()
  const styles = new Map<string, { value: string; priority: string }>(),
    classes = new Set<string>(),
    attributes = new Map<string, string>()
  const parent = {
    style: {
      setProperty(name: string, value: string, priority = '') {
        styles.set(name, { value, priority })
      },
      removeProperty(name: string) {
        styles.delete(name)
      },
    },
    classList: {
      add(name: string) {
        classes.add(name)
      },
      remove(name: string) {
        classes.delete(name)
      },
    },
    setAttribute(name: string, value: string) {
      attributes.set(name, value)
    },
    removeAttribute(name: string) {
      attributes.delete(name)
    },
  }
  await w.frame.attrs.onLoad()
  w.tree.attrs.ref.value = {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 120, height: 120 }),
    parentElement: parent,
  }
  w.receive('xtab-script:card', { action: 'style', name: 'box-shadow', value: 'none', priority: 'important' })
  w.receive('xtab-script:card', { action: 'class-add', names: ['flat'] })
  w.receive('xtab-script:card', { action: 'attribute', name: 'data-flat', value: '1' })
  // 布局属性与事件特性被拒绝，不能借句柄接管桌面。
  w.receive('xtab-script:card', { action: 'style', name: 'position', value: 'fixed' })
  w.receive('xtab-script:card', { action: 'attribute', name: 'onclick', value: 'alert(1)' })
  expect(styles.get('box-shadow')).toEqual({ value: 'none', priority: 'important' })
  expect(classes.has('flat')).toBe(true)
  expect(attributes.get('data-flat')).toBe('1')
  expect(styles.has('position')).toBe(false)
  expect(attributes.has('onclick')).toBe(false)
  const stop = w.exposed.stop()
  w.reply()
  await stop
  expect([styles.size, classes.size, attributes.size]).toEqual([0, 0, 0])
})
it('旧版天气插件未传 header:false 时也隐藏宿主白底详情标题栏', async () => {
  // 源码必须在创建时传入，避免 watch 触发重启后详情实例尚未拿到初始化结果。
  const w = widget({
    reactive: true,
    config: {
      sourceScript:
        "// ==UserScript==\n// @name 天气\n// @author 云创未来\n// @description 天气组件\n// ==/UserScript==\nclass:'wx-detail' weather-icon",
    },
  })
  const surface = {
    open: true,
    close() {
      this.open = false
    },
    show() {
      this.open = true
    },
    showModal() {
      this.open = true
    },
    querySelector: () => null,
  }
  w.surface.attrs.ref.value = surface
  await w.frame.attrs.onLoad()
  await w.exposed.changeView('detail')
  const dialog = w.detail()
  expect(dialog.attrs.class).toContain('is-detail')
  expect(dialog.attrs.class).toContain('has-custom-header')
  expect(dialog.children[0].attrs.style.display).toBe('none')
  await w.exposed.changeView('card')

  // 普通脚本省略 header 时继续使用宿主标题栏，避免一刀切隐藏关闭入口。
  const normal = widget({
    reactive: true,
    config: {
      sourceScript: '// ==UserScript==\n// @name 其他\n// @description 普通组件\n// ==/UserScript==\nwx-detail weather-icon',
    },
  })
  normal.surface.attrs.ref.value = { ...surface, open: true }
  await normal.frame.attrs.onLoad()
  await normal.exposed.changeView('detail')
  const normalDialog = normal.detail()
  expect(normalDialog.attrs.class).not.toContain('has-custom-header')
  expect(normalDialog.children[0].attrs.style.display).toBe('flex')
  await normal.exposed.changeView('card')
})
it('预览等待云端运行包就绪后加载资源，不回写桌面实例', async () => {
  let finishDownload!: (value: any) => void
  let downloaded = false
  const pending = new Promise((resolve) => {
    finishDownload = resolve
  })
  const source = '// @version 2.0.0\nroot.textContent = "preview"'
  const w = widget({
    preview: true,
    config: { pluginId: 'p-cloud', pluginVersion: '1.0.0' },
    resolveSource: async (_key, code) => {
      if (!downloaded) throw Error('插件包尚未下载')
      return { code: code + '\n// assets ready' }
    },
  })
  const events: any[] = []
  w.window.CustomEvent = class {
    constructor(public type: string) {}
  }
  w.window.dispatchEvent = (event: any) => {
    events.push(event)
    return true
  }
  w.window.__XTAB_SERVICE = async (service: string, params: any) => {
    expect(service).toBe('pluginPackage')
    expect(params).toMatchObject({ action: 'runtime', id: 'p-cloud' })
    const runtime = await pending
    downloaded = true
    return runtime
  }
  const loading = w.frame.attrs.onLoad()
  await Promise.resolve()
  await Promise.resolve()
  expect(w.messages.some((message) => message.type === 'xtab-script:init')).toBe(false)
  finishDownload({ source, version: '2.0.0' })
  await loading
  expect(w.messages.find((message) => message.type === 'xtab-script:init')).toMatchObject({
    code: source + '\n// assets ready',
    preview: true,
  })
  expect(events).toEqual([])
})
it('插件包回源不会用旧版本源码覆盖已升级的本地插件', async () => {
  const source = (version: string) =>
    `// ==UserScript==\n// @name 测试\n// @version ${version}\n// ==/UserScript==\nroot.textContent = '${version}'`
  const local = widget({
    reactive: true,
    preview: false,
    config: { pluginPackage: true, pluginVersion: '1.1.0', sourceScript: source('1.1.0') },
  })
  local.window.__XTAB_SERVICE = async () => ({ source: source('1.0.0') })
  await local.frame.attrs.onLoad()
  const kept = local.messages.find((message) => message.type === 'xtab-script:init')
  expect(kept?.code).toContain('@version 1.1.0')
  expect(kept?.code).not.toContain('@version 1.0.0')

  // 服务端确实发布了更新版本时仍允许覆盖本地源码。
  const remote = widget({
    reactive: true,
    preview: false,
    config: { pluginPackage: true, pluginVersion: '1.1.0', sourceScript: source('1.0.0') },
  })
  remote.window.__XTAB_SERVICE = async () => ({ source: source('1.2.0') })
  await remote.frame.attrs.onLoad()
  const upgraded = remote.messages.find((message) => message.type === 'xtab-script:init')
  expect(upgraded?.code).toContain('@version 1.2.0')
})
it('天气插件包回源即使版本号相同，也不恢复旧的滚动条、全屏缺失与来源栏', async () => {
  const weather = (extra: string) =>
    `// ==UserScript==\n// @name 天气\n// @version 1.2.0\n// @author 云创未来\n// ==/UserScript==\nwx-detail weather-icon wx-fullscreen\n${extra}`
  const local = widget({
    reactive: true,
    preview: false,
    config: { pluginPackage: true, pluginVersion: '1.2.0', sourceScript: weather('#root{overflow:hidden}') },
  })
  local.window.__XTAB_SERVICE = async () => ({
    source: weather("#root{overflow:auto}\n wx-source\n height:'92px'\n height:'150px'"),
  })
  await local.frame.attrs.onLoad()
  const kept = local.messages.find((message) => message.type === 'xtab-script:init')
  expect(kept?.code).toContain('#root{overflow:hidden}')
  expect(kept?.code).not.toContain('wx-source')
  expect(kept?.code).not.toContain("height:'92px'")
})
it('云端组件运行包升级后使用新源码并通知桌面更新全部实例配置', async () => {
  const source = (version: string) =>
    `// ==UserScript==\n// @name 测试\n// @version ${version}\n// ==/UserScript==\nroot.textContent = '${version}'`
  const w = widget({
    reactive: true,
    preview: false,
    config: { pluginId: 'p-cloud', pluginVersion: '1.0.0', sourceScript: source('1.0.0') },
  })
  const events: any[] = []
  w.window.CustomEvent = class {
    type: string
    detail: any
    constructor(type: string, init?: { detail?: any }) {
      this.type = type
      this.detail = init?.detail
    }
  }
  w.window.dispatchEvent = (event: any) => {
    events.push(event)
    return true
  }
  w.window.__XTAB_SERVICE = async () => ({ source: source('2.0.0'), version: '2.0.0' })
  await w.frame.attrs.onLoad()
  expect(w.messages.find((message) => message.type === 'xtab-script:init')?.code).toContain('@version 2.0.0')
  expect(events).toEqual([
    {
      type: 'xtab:plugin-runtime',
      detail: { pluginId: 'p-cloud', version: '2.0.0', source: source('2.0.0') },
    },
  ])

  // 旧运行包返回较低版本时不能覆盖已经升级的本地源码。
  const newer = widget({
    reactive: true,
    preview: false,
    config: { pluginId: 'p-cloud', pluginVersion: '2.0.0', sourceScript: source('2.0.0') },
  })
  newer.window.__XTAB_SERVICE = async () => ({ source: source('1.0.0'), version: '1.0.0' })
  await newer.frame.attrs.onLoad()
  expect(newer.messages.find((message) => message.type === 'xtab-script:init')?.code).toContain('@version 2.0.0')
})
it('脚本菜单项注册到卡片外壳，点击回传沙箱并在停止时清理', async () => {
  const w = widget()
  const id = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee:1'
  w.props.preview = false
  await w.frame.attrs.onLoad()
  w.receive('xtab-script:card', { action: 'menu-add', item: { id, label: '属性', divider: true } })
  expect(cardMenuItems.get('test')?.[0]).toMatchObject({ label: '属性', divider: true })
  expect(invokeCardMenu('card:' + id)).toBe(true)
  expect(w.messages.some((message) => message.type === 'xtab-script:menuClick' && message.id === id)).toBe(true)
  w.receive('xtab-script:card', { action: 'menu-update', id, patch: { label: '设置', disabled: true } })
  expect(cardMenuItems.get('test')?.[0]).toMatchObject({ label: '设置', disabled: true })
  const stop = w.exposed.stop()
  w.reply()
  await stop
  expect(cardMenuItems.has('test')).toBe(false)
  expect(invokeCardMenu('card:' + id)).toBe(false)
})
