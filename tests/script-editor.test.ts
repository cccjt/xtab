import { expect, it } from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'

type View = { type: unknown; props: Record<string, any>; children: any }

// 执行编辑器实际事件处理器，仅替代浏览器渲染和桌面保存边界。
function editor() {
  const created: any[] = []
  const listeners: Record<string, (event: any) => void> = {}
  const clipboard: string[] = []
  const sessions: any[] = []
  const h = (type: unknown, props: any, children: any): View => ({ type, props: props || {}, children })
  const context = vm.createContext({
    URL,
    TextEncoder,
    Headers,
    Request,
    crypto,
    location: { origin: 'https://xtab.ycwlsoft.com' },
    createDebugSession(options: any) {
      const session = {
        ...options,
        token: 'test-token-' + sessions.length,
        port: 17321,
        active: false,
        events: [] as any[],
        start() {
          this.active = true
          options.onState({ status: 'waiting' })
        },
        stop() {
          this.active = false
          options.onState({ status: 'closed' })
        },
        publish(event: any) {
          this.events.push(event)
        },
      }
      sessions.push(session)
      return session
    },
    setTimeout,
    clearTimeout,
    h,
    v: h,
    Teleport: 'teleport',
    ref: (value: any) => ({ value }),
    computed: (read: () => any) => ({
      get value() {
        return read()
      },
    }),
    watch() {},
    unmounted() {},
    nextTick: async () => {},
    innerWidth: 1200,
    innerHeight: 900,
    navigator: { clipboard: { writeText: async (text: string) => clipboard.push(text) } },
    window: {
      addEventListener(name: string, callback: (event: any) => void) {
        listeners[name] = callback
      },
      removeEventListener() {},
      innerHeight: 900,
    },
    document: { body: { style: {} }, querySelectorAll: () => [] },
    dialogIcon: { visible: true },
    grid: { value: {} },
    active: { value: 'main' },
    nav: () => ({ value: [{ id: 'main', name: '桌面', children: [] }] }),
    BUILTINS: [],
    createBuiltin() {},
    ScriptWidget: 'script-preview',
    BuiltinWidget: 'builtin',
    loadModule: async () => ({ default: (item: any) => created.push(item) }),
  })
  const read = (file: string) =>
    fs
      .readFileSync(file, 'utf8')
      .replace(/^import .*;\r?\n/gm, '')
      .replaceAll('export function', 'function')
      .replaceAll('export const', 'const')
  vm.runInContext(read('native/icon-size.js') + '\n' + read('native/script-model.js'), context)
  vm.runInContext(read('native/script-debug.js').slice(read('native/script-debug.js').indexOf('function scriptDebugPrompt')), context)
  vm.runInContext(read('native/icon-size-controls.js').replace('export default', 'const SizeControls ='), context)
  context.measureSizeLimits = () => ({ w: 8, h: 6 })
  vm.runInContext(
    read('native/add-dialog.js').replace('export default', 'const Editor =').replaceAll('import(', 'loadModule(') +
      '\nglobalThis.render = Editor.setup();',
    context,
  )
  const nodes = (): View[] => {
    const out: View[] = []
    const visit = (value: any) => {
      if (Array.isArray(value)) value.forEach(visit)
      else if (value && typeof value === 'object') {
        out.push(value)
        visit(value.children)
      }
    }
    visit(context.render())
    return out
  }
  const button = (label: string) => nodes().find((node) => node.type === 'button' && node.children === label)!
  button('+ 自定义组件').props.onClick()
  button('脚本').props.onClick()
  return { context, created, nodes, button, listeners, clipboard, sessions }
}

const code = '// ==UserScript==\n// @name 头部天气\n// @description 从头部读取名称\n// ==/UserScript==\nroot.textContent="天气";'

it('添加弹窗忽略遮罩点击和 Esc，关闭按钮仍可关闭', () => {
  const ui = editor()
  const overlay = ui.nodes().find((node) => node.props.class === 'xtab-library-overlay')!
  overlay.props.onClick?.({ target: overlay, currentTarget: overlay })
  ui.listeners.keydown({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
  expect(ui.context.dialogIcon.visible).toBe(true)
  ui.nodes()
    .find((node) => node.props['aria-label'] === '关闭添加组件')!
    .props.onClick()
  expect(ui.context.dialogIcon.visible).toBe(false)
})

it('AI 提示词是短段落，含文档和两种调试模式及当前窗口凭据', async () => {
  const ui = editor()
  const button = ui.button('复制AI提示词')
  button.props.onFocus({ currentTarget: { getBoundingClientRect: () => ({ bottom: 140, top: 120, right: 600 }) } })
  const tooltip = ui.nodes().find((node) => node.props.role === 'tooltip')!
  expect(tooltip.children).toHaveLength(1)
  const prompt = tooltip.children[0].children
  expect(tooltip.children[0].type).toBe('p')
  for (const text of [
    '开发xTab自定义组件',
    'https://www.ycwlsoft.com/products/xtab-widget-doc',
    'HTTP',
    'WebSocket',
    'test-token-0',
    '17321',
  ])
    expect(prompt).toContain(text)
  expect(prompt.length).toBeLessThan(800)
  await button.props.onClick()
  expect(ui.clipboard).toEqual([prompt])
  ui.nodes()
    .find((node) => node.props['aria-label'] === '关闭添加组件')!
    .props.onClick()
})

it('打开自定义编辑器自动连接，外部代码进入预览，返回列表即停止并生成新凭据', async () => {
  const ui = editor()
  expect(ui.sessions[0].active).toBe(true)
  expect(ui.nodes().some((n) => n.type === 'input' && n.props.type === 'checkbox')).toBe(false)
  await ui.sessions[0].onCommand({ method: 'source.set', params: { code } }, new AbortController().signal)
  expect(ui.nodes().find((n) => n.type === 'textarea')!.props.value).toBe(code)
  const preview = ui.nodes().find((n) => n.type === 'script-preview')!
  preview.props.onDebug({ type: 'log', args: ['hello'] })
  expect(ui.sessions[0].events[0]).toMatchObject({ type: 'log', args: ['hello'], version: 1 })
  ui.button('‹ 返回组件列表').props.onClick()
  expect(ui.sessions[0].active).toBe(false)
  preview.props.onDebug({ type: 'log', args: ['late'] })
  expect(ui.sessions[0].events).toHaveLength(1)
  ui.button('+ 自定义组件').props.onClick()
  expect(ui.sessions[1].active).toBe(true)
  expect(ui.sessions[1].token).not.toBe(ui.sessions[0].token)
  ui.nodes()
    .find((n) => n.props['aria-label'] === '关闭添加组件')!
    .props.onClick()
  expect(ui.sessions[1].active).toBe(false)
})

it('设置专用弹窗禁用隐式关闭，保留原组件的 setup 和显式关闭接口', async () => {
  const setup = () => ({ handleClose() {} })
  const original = { props: { modelValue: Boolean, closeOnClickModal: { default: true } }, setup }
  const context = vm.createContext({
    defineAsyncComponent: (loader: () => Promise<unknown>) => loader,
    preload: (loader: () => Promise<unknown>) => loader(),
    loadModule: async () => ({ E: original }),
  })
  const source = fs
    .readFileSync('native/settings-dialog.js', 'utf8')
    .replace(/^import .*;\r?\n/gm, '')
    .replace('export default', 'globalThis.loadDialog =')
    .replace('import(', 'loadModule(')
  vm.runInContext(source, context)
  const dialog = await context.loadDialog()
  expect(dialog.props.closeOnClickModal.default).toBe(false)
  expect(dialog.props.closeOnPressEscape.default).toBe(false)
  expect(dialog.props.modelValue).toBe(Boolean)
  expect(dialog.setup).toBe(setup)
  expect(original.props.closeOnClickModal.default).toBe(true)
})

it('脚本编辑器只用头部名称，长源码可预览和保存且至少占两格', async () => {
  const ui = editor()
  expect(ui.nodes().some((node) => node.type === 'label' && node.children?.[0]?.children === '名称')).toBe(false)
  const area = ui.nodes().find((node) => node.type === 'textarea')!
  expect(area.props.maxlength).toBeUndefined()
  area.props.onInput({ target: { value: code + '\n//' + '字'.repeat(51000) } })
  ui.button('▷ 运行预览').props.onClick()
  expect(ui.nodes().find((node) => node.type === 'script-preview')!.props.data.name).toBe('头部天气')
  await ui.button('添加到桌面').props.onClick()
  expect(ui.created[0]).toMatchObject({ name: '头部天气', layoutBounds: { min: { w: 2, h: 2 } } })
})

it('名称仍由网址表单填写，脚本头部错误不创建组件', async () => {
  const ui = editor()
  ui.nodes()
    .find((node) => node.type === 'textarea')!
    .props.onInput({ target: { value: 'root.textContent=1' } })
  await ui.button('添加到桌面').props.onClick()
  expect(ui.created).toEqual([])
  expect(ui.nodes().some((node) => node.props.role === 'alert')).toBe(true)
  ui.button('网址').props.onClick()
  expect(ui.nodes().some((node) => node.type === 'label' && node.children?.[0]?.children === '名称')).toBe(true)
})

it('旧脚本尺寸范围自动抬到两格，普通图标仍允许一格', () => {
  const { context } = editor()
  const old = { min: { w: 1, h: 1 }, max: { w: 1, h: 4 } }
  expect(context.componentSizeBounds(old, { w: 8, h: 6 }, 'xtabScript')).toEqual({ min: { w: 2, h: 2 }, max: { w: 2, h: 4 } })
  expect(context.componentSizeBounds(old, { w: 8, h: 6 }, '')).toEqual(old)
  expect(context.componentSizeBounds(undefined, { w: 1, h: 1 }, 'xtabScript')).toEqual({ min: { w: 2, h: 2 }, max: { w: 2, h: 2 } })
})
