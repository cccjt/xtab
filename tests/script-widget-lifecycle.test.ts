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
function widget(options: { reactive?: boolean; resolveSource?: (key: string, source: string) => Promise<any> } = {}) {
  const messages: any[] = [],
    hosts: any[] = [],
    listeners = new Map<string, Function>()
  let restart!: Function, unmount!: Function
  const source = { postMessage: (value: any) => messages.push(structuredClone(value)) }
  const props = reactive({
    data: { id: 'test', size: '2x2', config: { sourceScript: 'code', scriptEnabled: true, pluginId: 'package' } },
    preview: true,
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
    document: {},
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
    scriptMetadata: () => ({ name: '测试' }),
    pageUrl: () => 'plugin.html',
    ...(options.resolveSource ? { resolvePluginSource: options.resolveSource } : {}),
    scriptMessage: (event: any, target: any, run: string) => event.source === target && event.data.run === run,
    createScriptHost: () => {
      const host = {
        stopped: false,
        stop() {
          this.stopped = true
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
    surface = tree.children[1],
    frame = surface.children[1]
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
    frame,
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
it('尺寸变化实时通知但不重载 iframe，浮动便签开关与详情共用同一文档', async () => {
  const scope = effectScope(),
    w = scope.run(() => widget({ reactive: true }))!
  let popup = false,
    modal = false
  const element = {
    open: true,
    matches: () => popup,
    showPopover() {
      popup = true
    },
    hidePopover() {
      popup = false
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
  w.tree.children[1].attrs.ref.value = element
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
    expect(w.render().children[1].attrs.style['--script-surfaces-clip']).toContain('M90 90H300V250H90Z')
    await w.exposed.changeView('detail', { options: { width: 1080, height: 720, header: false, radius: 22 } })
    expect(modal).toBe(true)
    expect(popup).toBe(false)
    expect(w.render().children[1].attrs.style['--script-detail-width']).toBe('1080px')
    await w.exposed.changeView('card')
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
  w.frame.attrs.onLoad()
  w.frame.attrs.onLoad()
  expect(w.hosts).toHaveLength(1)
  w.props.data.config.scriptEnabled = false
  const pending = w.restart()
  expect(w.render().children[1].tag).toBe('dialog')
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
