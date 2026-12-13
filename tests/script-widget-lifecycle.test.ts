import { referencePath } from '../tools/reference-path.mjs'
import { expect, it } from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'
import { effectScope, reactive, ref as vueRef, watch as vueWatch, nextTick } from 'vue'
import { jsonValue } from '../native/script-model.js'

// 执行宿主真实生命周期，保留跨窗口清理回执的异步边界。
function widget(options: { reactive?: boolean; resolveSource?: (key: string, source: string) => Promise<any> } = {}) {
  const messages: any[] = [],
    hosts: any[] = [],
    listeners = new Map<string, Function>()
  let restart!: Function, unmount!: Function
  const source = { postMessage: (value: any) => messages.push(structuredClone(value)) }
  const props = reactive({
    data: { id: 'test', config: { sourceScript: 'code', scriptEnabled: true, pluginId: 'package' } },
    preview: true,
  })
  const context = vm.createContext({
    h: (tag: any, attrs: any, children: any) => ({ tag, attrs, children }),
    ref: options.reactive ? vueRef : (value: any) => ({ value }),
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
      source,
      data: { type: 'xtab-script:disposed', run: messages.find((m) => m.type === 'xtab-script:dispose').run },
    })
  return { exposed, props, render, tree, frame, messages, hosts, restart: () => restart(), unmount: () => unmount(), reply }
}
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
