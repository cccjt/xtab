import { expect, it } from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'

type View = { type: unknown; props: Record<string, any>; children: any }

// 执行编辑器实际事件处理器，仅替代浏览器渲染和桌面保存边界。
function editor() {
  const created: any[] = []
  const h = (type: unknown, props: any, children: any): View => ({ type, props: props || {}, children })
  const context = vm.createContext({
    URL,
    TextEncoder,
    Headers,
    Request,
    crypto,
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
    window: { addEventListener() {}, removeEventListener() {}, innerHeight: 900 },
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
  return { context, created, nodes, button }
}

const code = '// ==UserScript==\n// @name 头部天气\n// @description 从头部读取名称\n// ==/UserScript==\nroot.textContent="天气";'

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
