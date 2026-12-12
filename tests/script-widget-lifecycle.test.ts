import { referencePath } from '../tools/reference-path.mjs'
import { expect, it } from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'

// 执行宿主真实生命周期，保留跨窗口清理回执的异步边界。
function widget() {
  const messages: any[] = [],
    hosts: any[] = [],
    listeners = new Map<string, Function>()
  let restart!: Function, unmount!: Function
  const source = { postMessage: (value: any) => messages.push(value) }
  const props = { data: { id: 'test', config: { sourceScript: 'code', scriptEnabled: true } }, preview: true }
  const context = vm.createContext({
    h: (tag: any, attrs: any, children: any) => ({ tag, attrs, children }),
    ref: (value: any) => ({ value }),
    watch: (_read: any, fn: Function) => {
      restart = fn
    },
    unmounted: (fn: Function) => {
      unmount = fn
    },
    nextTick: async () => {},
    crypto,
    setTimeout,
    clearTimeout,
    document: {},
    window: {
      addEventListener: (name: string, fn: Function) => listeners.set(name, fn),
      removeEventListener: (name: string) => listeners.delete(name),
    },
    BUILTINS: [],
    LEGACY_BUILTINS: [],
    WidgetMoveHandle: {},
    scriptSource: (v: any) => v,
    scriptMetadata: () => ({ name: '测试' }),
    pageUrl: () => 'plugin.html',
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
      source,
      data: { type: 'xtab-script:disposed', run: messages.find((m) => m.type === 'xtab-script:dispose').run },
    })
  return { exposed, props, render, tree, frame, messages, hosts, restart: () => restart(), unmount: () => unmount(), reply }
}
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
