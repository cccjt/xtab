import { referencePath } from '../tools/reference-path.mjs'
import { expect, it, vi } from 'vitest'
import { createRenderer, h, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import fs from 'node:fs'
import vm from 'node:vm'

// 使用真实 Vue 渲染调度器和最小宿主树，验证异常不会中断相邻卡片。
function fixture(phase: string) {
  const context = vm.createContext({ h, console: { error: vi.fn() } })
  vm.runInContext(
    fs
      .readFileSync('native/widget-error-boundary.js', 'utf8')
      .replace(/^import .*;\r?\n/gm, '')
      .replace('export function', 'function') + ';globalThis.wrap=withWidgetBoundary',
    context,
  )
  const node = (type: string, text = ''): any => ({ type, text, props: {}, children: [], parent: null })
  const renderer = createRenderer<any, any>({
    createElement: node,
    createText: (text) => node('#text', text),
    createComment: (text) => node('#comment', text),
    setText: (el, text) => {
      el.text = text
    },
    setElementText: (el, text) => {
      el.text = text
      el.children = []
    },
    patchProp: (el, key, _old, value) => {
      el.props[key] = value
    },
    parentNode: (el) => el.parent,
    nextSibling: (el) => el.parent?.children[el.parent.children.indexOf(el) + 1],
    insert(el, parent, anchor) {
      if (el.parent) el.parent.children.splice(el.parent.children.indexOf(el), 1)
      el.parent = parent
      const index = anchor ? parent.children.indexOf(anchor) : -1
      if (index < 0) parent.children.push(el)
      else parent.children.splice(index, 0, el)
    },
    remove(el) {
      if (el.parent) el.parent.children.splice(el.parent.children.indexOf(el), 1)
      el.parent = null
    },
  })
  const fail = ref(phase !== 'watch' && phase !== 'update'),
    trigger = ref(0),
    clicks = ref(0)
  let healthyMounts = 0,
    healthyUnmounts = 0
  const crash = () => {
    if (fail.value) throw Error('broken widget')
  }
  const Bad = context.wrap({
    props: { data: Object },
    setup() {
      if (phase === 'setup') crash()
      if (phase === 'mounted') onMounted(crash)
      if (phase === 'async')
        onMounted(async () => {
          await Promise.resolve()
          crash()
        })
      if (phase === 'watch') watch(trigger, crash)
      return () => {
        if (phase === 'render' || phase === 'update') crash()
        return h('p', null, 'recovered')
      }
    },
  })
  const Good = {
    setup() {
      onMounted(() => healthyMounts++)
      onUnmounted(() => healthyUnmounts++)
      return () => h('button', { id: 'healthy', onClick: () => clicks.value++ }, String(clicks.value))
    },
  }
  const root = node('root'),
    errors = vi.fn()
  const app = renderer.createApp({ render: () => h('main', null, [h(Bad, { data: { id: 'bad' }, class: 'desktop-card' }), h(Good)]) })
  app.config.errorHandler = errors
  app.mount(root)
  // 遍历真实渲染树，不依赖组件实现中的状态字段。
  const find = (predicate: (item: any) => boolean, item = root): any =>
    predicate(item) ? item : item.children.map((child: any) => find(predicate, child)).find(Boolean)
  return { root, find, fail, trigger, errors, app, counts: () => [healthyMounts, healthyUnmounts] }
}

it.each(['setup', 'render', 'mounted', 'async', 'watch', 'update'])(
  '%s 异常仅替换当前卡片，其他卡片可操作且重试不重挂桌面',
  async (phase) => {
    const f = fixture(phase)
    f.fail.value = true
    f.trigger.value++
    await new Promise((resolve) => setImmediate(resolve))
    await nextTick()
    expect(f.find((n) => n.props.role === 'alert')).toBeTruthy()
    const healthy = f.find((n) => n.props.id === 'healthy')
    healthy.props.onClick()
    await nextTick()
    expect(healthy.text).toBe('1')
    expect(f.errors).not.toHaveBeenCalled()
    f.fail.value = false
    f.find((n) => n.type === 'button' && n.text === '重试').props.onClick({ stopPropagation() {} })
    await nextTick()
    expect(f.find((n) => n.props.role === 'alert')).toBeUndefined()
    expect(f.find((n) => n.text === 'recovered').props.class).toBe('desktop-card')
    expect(f.counts()).toEqual([1, 0])
    f.app.unmount()
  },
)

it('搜索框和时钟不存在时启动无异常，后续挂载仍能聚焦', () => {
  const clickHandlers: Function[] = []
  let input: any = null
  const context = vm.createContext({
    document: {
      querySelector: () => input,
      querySelectorAll: () => [],
      addEventListener: (_name: string, fn: Function) => clickHandlers.push(fn),
    },
    window: {},
    navigator: { userAgent: '' },
    setTimeout: () => {},
    o: () => ({ value: [] }),
    a: () => ({ value: { layout: {} } }),
    t: { value: '' },
    n: (fn: Function) => fn,
    c: (fn: Function) => fn(),
    s: (_read: any, fn: Function, options: any) => {
      if (options?.immediate) fn()
    },
    r: () => {},
    i: false,
  })
  const code = fs
    .readFileSync(referencePath('public/xtab/chunks/index-CvkvpQjR.js'), 'utf8')
    .replace(/import(?!\()[^;]+;/g, '')
    .replace(/export\{[^}]+\};?/, '')
  expect(() => vm.runInContext(code, context)).not.toThrow()
  const event = { target: { closest: () => ({}) } }
  expect(() => clickHandlers.forEach((fn) => fn(event))).not.toThrow()
  input = { focus: vi.fn() }
  clickHandlers.forEach((fn) => fn(event))
  expect(input.focus).toHaveBeenCalledOnce()
})
