import { afterEach, expect, it } from 'vitest'
import { effectScope, ref, reactive, watch, nextTick } from 'vue'
import fs from 'node:fs'
import vm from 'node:vm'

type View = { type: unknown; props: Record<string, any>; children: any }
const scopes: ReturnType<typeof effectScope>[] = []
afterEach(() => scopes.splice(0).forEach((scope) => scope.stop()))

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
    ref,
    computed: (read: () => any) => ({
      get value() {
        return read()
      },
    }),
    watch,
    unmounted() {},
    nextTick,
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
    dialogIcon: reactive({ visible: true }),
    grid: ref({}),
    active: { value: 'main' },
    nav: () => ({ value: [{ id: 'main', name: '桌面', children: [] }] }),
    BUILTINS: [],
    createBuiltin() {},
    ScriptWidget: 'script-preview',
    UrlIconDialog: 'url-icon-dialog',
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
  const scope = effectScope()
  scopes.push(scope)
  scope.run(() =>
    vm.runInContext(
      read('native/add-dialog.js').replace('export default', 'const Editor =').replaceAll('import(', 'loadModule(') +
        '\nglobalThis.render = Editor.setup();',
      context,
    ),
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

it('帮助展开后可单独复制简短提示词，保留文档、存储说明和当前会话', async () => {
  const ui = editor()
  const button = ui.button('帮助')
  button.props.onFocus({ currentTarget: { getBoundingClientRect: () => ({ bottom: 140, top: 120, right: 600 }) } })
  const tooltip = ui.nodes().find((node) => node.props.class === 'xtab-prompt-popover')!
  const parts = tooltip.children.find((node: View) => node.type === 'p').children
  const link = parts.find((part: any) => part.type === 'a')
  expect(link.props).toMatchObject({
    href: 'https://www.ycwlsoft.com/products/xtab-widget-doc',
    target: '_blank',
    rel: 'noopener noreferrer',
  })
  const prompt = parts.map((part: any) => (typeof part === 'string' ? part : part.children)).join('')
  for (const text of [
    '帮我开发 xTab 自定义组件',
    'https://www.ycwlsoft.com/products/xtab-widget-doc',
    '未登录用户脚本只保存在当前浏览器',
    '已登录用户会保存在云端',
    'test-token-0',
    '17321',
  ])
    expect(prompt).toContain(text)
  for (const text of ['HTTP', 'WebSocket', 'Node.js', '/dev/xtab-debug']) expect(prompt).not.toContain(text)
  expect(prompt.length).toBeLessThan(800)
  await ui
    .nodes()
    .find((node) => node.props['aria-label'] === '复制 AI 提示词')!
    .props.onClick()
  expect(ui.clipboard).toEqual([prompt])
  expect(ui.clipboard[0]).not.toMatch(/<\/?a[\s>]/)
  expect(ui.nodes().some((node) => node.props['aria-label'] === '已复制')).toBe(true)
  ui.nodes()
    .find((node) => node.props['aria-label'] === '关闭添加组件')!
    .props.onClick()
})

it('帮助按钮通过点击或 Tab 将焦点交给复制按钮，阻止弹窗重复处理 Tab', async () => {
  const ui = editor()
  let focused = false
  let prevented = false
  let stopped = false
  ui.context.document.querySelector = (selector: string) =>
    selector === '.xtab-prompt-copy'
      ? {
          focus: () => {
            focused = true
          },
        }
      : null
  const event = {
    currentTarget: { getBoundingClientRect: () => ({ bottom: 140, top: 120, right: 600 }) },
    key: 'Tab',
    shiftKey: false,
    preventDefault() {
      prevented = true
    },
    stopPropagation() {
      stopped = true
    },
  }
  await ui.button('帮助').props.onClick(event)
  expect(focused).toBe(true)
  focused = false
  ui.button('帮助').props.onKeydown(event)
  // VM 与测试各有微任务队列，等待焦点更新完成后再断言。
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect([focused, prevented, stopped]).toEqual([true, true, true])
  // 浮层之后仍能进入编辑器，反向导航可返回帮助。
  let target = ''
  ui.context.document.querySelector = (selector: string) => ({
    focus: () => {
      target = selector
    },
  })
  const copy = ui.nodes().find((node) => node.props['aria-label'] === '复制 AI 提示词')!
  copy.props.onKeydown(event)
  expect(target).toBe('.xtab-prompt-popover a')
  const link = ui.nodes().find((node) => node.type === 'a')!
  link.props.onKeydown(event)
  expect(target).toBe('.xtab-debug-status')
  link.props.onKeydown({ ...event, shiftKey: true })
  expect(target).toBe('.xtab-prompt-copy')
  copy.props.onKeydown({ ...event, shiftKey: true })
  expect(target).toBe('.xtab-script-help button')
  ui.nodes()
    .find((node) => node.props['aria-label'] === '关闭添加组件')!
    .props.onClick()
})

it('连接圆点随等待、成功和断开切换，并提供悬停提示', () => {
  const ui = editor()
  const indicator = () => ui.nodes().find((node) => Array.isArray(node.props.class) && node.props.class.includes('xtab-debug-status'))!
  expect(indicator().props.title).toContain('等待连接')
  expect(indicator().children).toBeUndefined()
  ui.sessions[0].onState({ status: 'connected', message: 'HTTP' })
  expect(indicator().props.class).toContain('is-connected')
  expect(indicator().props.title).toContain('HTTP')
  ui.sessions[0].onState({ status: 'waiting', message: '连接已断开' })
  expect(indicator().props.class).not.toContain('is-connected')
  expect(indicator().props.title).toContain('连接已断开')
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
  expect(ui.sessions[1].active).toBe(true)
})

it('误关保留草稿与会话，状态查询不弹窗，开发命令自动恢复且不重置代码', async () => {
  const ui = editor()
  const session = ui.sessions[0]
  const send = (method: string, params = {}) => session.onCommand({ method, params }, new AbortController().signal)
  await send('source.set', { code })
  ui.nodes()
    .find((n) => n.props['aria-label'] === '关闭添加组件')!
    .props.onClick()
  await nextTick()
  expect(session.active).toBe(true)
  expect(ui.context.dialogIcon.keepAlive).toBe(true)
  expect(await send('status')).toMatchObject({ editorOpen: false, preview: null })
  expect(ui.context.dialogIcon.visible).toBe(false)
  await send('stop')
  expect(ui.context.dialogIcon.visible).toBe(false)
  expect(await send('editor.open')).toMatchObject({ editorOpen: true })
  expect(ui.nodes().find((n) => n.type === 'textarea')!.props.value).toBe(code)
  expect(ui.sessions).toHaveLength(1)
  ui.nodes()
    .find((n) => n.props['aria-label'] === '关闭添加组件')!
    .props.onClick()
  await nextTick()
  await send('source.set', { code: code + '\nconsole.log("恢复")' })
  expect(ui.nodes().find((n) => n.type === 'script-preview')!.props.data.config.sourceScript).toContain('恢复')
  expect(await send('status')).toMatchObject({ editorOpen: true })
})

it('取消或打开另一个组件结束旧会话，旧命令不能恢复或覆盖新编辑器', async () => {
  const ui = editor()
  const old = ui.sessions[0]
  ui.button('取消').props.onClick()
  ui.button('+ 自定义组件').props.onClick()
  await expect(old.onCommand({ method: 'source.set', params: { code } }, new AbortController().signal)).rejects.toThrow()
  const current = ui.sessions[1]
  ui.nodes()
    .find((n) => n.props['aria-label'] === '关闭添加组件')!
    .props.onClick()
  await nextTick()
  ui.context.dialogIcon.data = { editScript: { id: 'other', component: 'xtabScript', config: { sourceScript: code } } }
  ui.context.dialogIcon.visible = true
  await nextTick()
  expect(current.active).toBe(false)
  expect(ui.sessions).toHaveLength(3)
  await expect(current.onCommand({ method: 'editor.open' }, new AbortController().signal)).rejects.toThrow()
  expect(ui.nodes().find((n) => n.type === 'textarea')!.props.value).toBe(code)
})

it('保存完成结束会话，关闭弹窗不会让旧请求重开', async () => {
  const ui = editor()
  await ui.button('添加到桌面').props.onClick()
  await nextTick()
  expect(ui.sessions[0].active).toBe(false)
  expect(ui.context.dialogIcon.keepAlive).toBe(false)
  await expect(ui.sessions[0].onCommand({ method: 'run' }, new AbortController().signal)).rejects.toThrow()
})

it('旧保存等待期间切换编辑目标，不新增旧组件或关闭新会话', async () => {
  const ui = editor()
  let release!: (value: unknown) => void
  ui.context.loadModule = () =>
    new Promise((resolve) => {
      release = resolve
    })
  const saving = ui.button('添加到桌面').props.onClick()
  ui.nodes()
    .find((n) => n.props['aria-label'] === '关闭添加组件')!
    .props.onClick()
  await nextTick()
  ui.context.dialogIcon.data = { editScript: { id: 'other', component: 'xtabScript', config: { sourceScript: code } } }
  ui.context.dialogIcon.visible = true
  await nextTick()
  release({ default: (item: any) => ui.created.push(item) })
  await saving
  expect(ui.created).toHaveLength(0)
  expect(ui.context.dialogIcon.visible).toBe(true)
  expect(ui.sessions[1].active).toBe(true)
  expect(ui.button('保存修改').props.disabled).toBe(false)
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
  expect(ui.created[0]).toMatchObject({ name: '头部天气', size: '2x3' })
  expect(ui.created[0].layoutBounds).toBeUndefined()
})

it('脚本头部错误不创建组件，网址由独立弹窗添加', async () => {
  const ui = editor()
  ui.nodes()
    .find((node) => node.type === 'textarea')!
    .props.onInput({ target: { value: 'root.textContent=1' } })
  await ui.button('添加到桌面').props.onClick()
  expect(ui.created).toEqual([])
  expect(ui.nodes().some((node) => node.props.role === 'alert')).toBe(true)
  expect(ui.button('网址')).toBeUndefined()
})

it('旧脚本尺寸范围自动抬到两格，普通图标仍允许一格', () => {
  const { context } = editor()
  const old = { min: { w: 1, h: 1 }, max: { w: 1, h: 4 } }
  expect(context.componentSizeBounds(old, { w: 8, h: 6 }, 'xtabScript')).toEqual({ min: { w: 2, h: 2 }, max: { w: 2, h: 4 } })
  expect(context.componentSizeBounds(old, { w: 8, h: 6 }, '')).toEqual(old)
  expect(context.componentSizeBounds(undefined, { w: 1, h: 1 }, 'xtabScript')).toEqual({ min: { w: 2, h: 2 }, max: { w: 2, h: 2 } })
})
