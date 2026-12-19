import { afterEach, expect, it, vi } from 'vitest'
import * as Vue from 'vue'
import { compileScript, compileTemplate, parse } from 'vue/compiler-sfc'
import { readFileSync } from 'node:fs'
import NativeClock from '../src/desktop/NativeClock.vue'
import NativeSearch from '../src/desktop/NativeSearch.vue'
import { builtinWidgetKind } from '../native/builtin-widget-kind.js'

// 测试使用客户端编译模板和真实 Vue 生命周期；生产组件由 Vite 预编译，无运行时编译。
for (const [name, component] of Object.entries({ NativeClock, NativeSearch })) {
  const filename = new URL(`../src/desktop/${name}.vue`, import.meta.url)
  const { descriptor } = parse(readFileSync(filename, 'utf8'))
  const script = compileScript(descriptor, { id: name })
  const template = compileTemplate({
    source: descriptor.template!.content,
    filename: filename.pathname,
    id: name,
    compilerOptions: { mode: 'function', bindingMetadata: script.bindings, hoistStatic: false },
  })
  ;(component as any).render = new Function('Vue', template.code)(Vue)
}
const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach((fn) => fn())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** 内存宿主足以检查真实渲染、键盘/输入行为及定时器和监听清理。 */
function mount(component: any, values: Record<string, any>) {
  vi.useFakeTimers()
  const listeners = new Map<string, { fn: (e: any) => void; capture: boolean }>()
  const add = (name: string, fn: any, capture = false) => listeners.set(name, { fn, capture })
  const remove = (name: string) => listeners.delete(name)
  const open = vi.fn()
  vi.stubGlobal('window', { addEventListener: add, removeEventListener: remove, innerHeight: 800, open, location: { assign: vi.fn() } })
  vi.stubGlobal('document', { addEventListener: add, removeEventListener: remove })
  const disconnect = vi.fn()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect = disconnect
    },
  )
  const node = (tag = '', text = ''): any => ({
    tag,
    text,
    children: [],
    props: {},
    style: {},
    parent: null,
    querySelector: () => null,
    hidePopover() {},
  })
  const renderer = Vue.createRenderer<any, any>({
    createElement: node,
    createText: (text) => node('', text),
    createComment: () => node(),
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
    nextSibling: (el) => el.parent?.children[el.parent.children.indexOf(el) + 1] || null,
    insert(el, parent, anchor) {
      el.parent = parent
      const i = anchor ? parent.children.indexOf(anchor) : -1
      if (i < 0) parent.children.push(el)
      else parent.children.splice(i, 0, el)
    },
    remove(el) {
      if (el.parent) el.parent.children.splice(el.parent.children.indexOf(el), 1)
    },
    insertStaticContent(text, parent) {
      const el = node('', text)
      el.parent = parent
      parent.children.push(el)
      return [el, el]
    },
  })
  const root = node(),
    save = vi.fn(),
    app = renderer.createApp(component, { values, onSave: save })
  app.provide(Vue.ssrContextKey, { modules: new Set() })
  app.mount(root)
  let mounted = true
  const unmount = () => {
    if (mounted) {
      mounted = false
      app.unmount()
    }
  }
  cleanups.push(unmount)
  const flatten = (el: any): any[] => [el, ...el.children.flatMap(flatten)]
  return { nodes: () => flatten(root), save, open, listeners, disconnect, unmount }
}

it('只有固定内置 UID 走原生渲染，带云包的同名组件仍隔离', () => {
  const entry = {
    type: 'component',
    component: 'xtabScript',
    config: { scriptUid: 'xtab-open-clock', sourceScript: 'throw Error("must not run")' },
  }
  expect(builtinWidgetKind(entry)).toBe('clock')
  expect(builtinWidgetKind({ ...entry, config: { ...entry.config, pluginId: 'remote' } })).toBeNull()
  expect(builtinWidgetKind({ ...entry, config: { scriptUid: 'third-party' } })).toBeNull()
})

it('时钟首次渲染即有真实时间和本地外观，卸载清理计时器', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 17, 13, 5, 6))
  const view = mount(NativeClock, { settings: { hour24: false, sec: false, color: '#9de5fe', timeGap: 12 } })
  expect(
    view
      .nodes()
      .filter((el) => el.tag === 'time')
      .map((el) => el.text),
  ).toEqual(['01', '05'])
  const clock = view.nodes().find((el) => el.props.class === 'clock')
  expect(clock.props.style['--time-sec']).toBe('none')
  expect(clock.props.style['--time-color']).toBe('#9de5fe')
  expect(clock.props.style['--time-gap']).toBe('12px')
  expect(view.nodes().some((el) => el.tag === 'iframe')).toBe(false)
  expect(vi.getTimerCount()).toBeGreaterThan(0)
  view.unmount()
  expect(vi.getTimerCount()).toBe(0)
})

it('内置搜索设置提供顶部标签、结果增强与开关样式的新标签页打开', () => {
  const source = readFileSync(new URL('../src/desktop/NativeSearch.vue', import.meta.url), 'utf8')
  expect(source).toContain('class="picker-tabs"')
  expect(source).toContain('role="tablist"')
  expect(source).toContain("settingsTab === 'engines'")
  expect(source).toContain("settingsTab === 'appearance'")
  expect(source).toContain("settingsTab === 'enhance'")
  expect(source).toContain("toggleEnhance('redirect')")
  expect(source).toContain("toggleEnhance('blockEnabled')")
  expect(source).toContain('aria-label="屏蔽网站规则"')
  expect(source).toContain('aria-label="自定义样式 CSS"')
  // 新标签页打开使用与搜索历史一致的开关，不再使用勾选框。
  expect(source).toContain('aria-label="在新标签页打开搜索结果"')
  expect(source).toContain('@click="toggleOpenInNewTab"')
  expect(source).not.toContain('class="option-check"')
  // 打开弹窗先聚焦容器本身，标签只保留键盘焦点样式，避免刚进入就出现浏览器默认焦点环。
  expect(source).toContain('.picker-tab:focus {')
  expect(source).toContain('.picker-tab:focus-visible {')
  const dialog = readFileSync(new URL('../src/desktop/NativeWidgetDialog.vue', import.meta.url), 'utf8')
  expect(dialog).toContain('tabindex="-1"')
  expect(dialog).toContain('dialog.value?.focus({ preventScroll: true })')
  expect(dialog).toContain('.native-widget-dialog:focus {')
})

it('搜索首帧有输入框，支持历史/中文输入保护/新标签搜索，Escape 与卸载释放监听', async () => {
  const view = mount(NativeSearch, {
    engines: { engines: [{ key: 'bing', title: '必应', href: 'https://www.bing.com/search?q=%s' }], active: 'bing', openInNewTab: true },
    history: ['既有历史'],
  })
  const input = view.nodes().find((el) => el.tag === 'input')
  expect(input.props['aria-label']).toBe('搜索内容')
  expect(view.nodes().some((el) => el.tag === 'iframe')).toBe(false)
  input.props.onClick()
  await Vue.nextTick()
  expect(view.nodes().some((el) => el.text === '既有历史')).toBe(true)
  // 输入事件在宿主停止冒泡，Escape 必须在捕获阶段接收。
  expect(view.listeners.get('keydown')?.capture).toBe(true)
  view.listeners.get('keydown')!.fn({ key: 'Escape' })
  input.props.onCompositionstart()
  input.props.onInput({ target: { value: '中文搜索' } })
  const enter = { key: 'Enter', preventDefault() {} }
  input.props.onKeydown(enter)
  expect(view.open).not.toHaveBeenCalled()
  input.props.onCompositionend()
  vi.advanceTimersByTime(40)
  input.props.onKeydown(enter)
  expect(view.open).toHaveBeenCalledWith(
    'https://www.bing.com/search?q=%E4%B8%AD%E6%96%87%E6%90%9C%E7%B4%A2',
    '_blank',
    'noopener,noreferrer',
  )
  expect(view.save).toHaveBeenCalledWith('history', ['中文搜索', '既有历史'])
  view.unmount()
  await Vue.nextTick()
  expect(view.listeners.size).toBe(0)
  expect(view.disconnect).toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})
