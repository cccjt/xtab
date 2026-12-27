import { afterEach, expect, it, vi } from 'vitest'
import * as Vue from 'vue'
import { compileScript, compileTemplate, parse } from 'vue/compiler-sfc'
import { readFileSync } from 'node:fs'
import NativeClock from '../src/desktop/NativeClock.vue'
import NativeSearch from '../src/desktop/NativeSearch.vue'
import { builtinWidgetKind } from '../native/builtin-widget-kind.js'
import { SEARCH_ENHANCE_COLUMN_OPTIONS } from '../src/search-enhance/settings'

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
  // 每行列数使用下拉选择单列/双列/三列/四列，双列及以上为卡片式布局。
  expect(source).toContain('class="enhance-select"')
  expect(source).toContain('label="每行列数"')
  expect(SEARCH_ENHANCE_COLUMN_OPTIONS.map((item) => item.label)).toEqual(['单列', '双列', '三列', '四列'])
  expect(source).toContain('setEnhanceColumns')
  expect(source).toContain('aria-label="内容区最小宽度"')
  expect(source).toContain('aria-label="内容区最大宽度"')
  expect(source).toContain('setEnhanceContentWidth')
  // 新标签页打开使用与搜索历史一致的开关，不再使用勾选框。
  expect(source).toContain('aria-label="在新标签页打开搜索结果"')
  expect(source).toContain('@click="toggleOpenInNewTab"')
  expect(source).not.toContain('class="option-check"')
  // 打开弹窗先聚焦容器本身，标签只保留键盘焦点样式，避免刚进入就出现浏览器默认焦点环。
  expect(source).toContain('.picker-tab:focus {')
  expect(source).toContain('.picker-tab:focus-visible {')
  const dialog = readFileSync(new URL('../src/desktop/NativeWidgetDialog.vue', import.meta.url), 'utf8')
  expect(dialog).toContain('tabindex="-1"')
  expect(dialog).toContain('@contextmenu.prevent.stop')
  expect(dialog).toContain('dialog.value?.focus({ preventScroll: true })')
  expect(dialog).toContain('.native-widget-dialog:focus {')
})

it('搜索历史浮层使用独立圆角卡片、加高行距并强化悬停与删除按钮层级', () => {
  const sources = [
    readFileSync(new URL('../src/desktop/NativeSearch.vue', import.meta.url), 'utf8'),
    readFileSync(new URL('../src/desktop/open-widgets/search.js', import.meta.url), 'utf8'),
  ]
  for (const source of sources) {
    expect(source).not.toContain('has-suggest')
    expect(source).not.toContain('suggestOpen')
    expect(source).toMatch(/\.se-suggest\s*\{[^}]*margin:\s*6px 0;[^}]*border-radius:\s*var\(--search-radius\);[^}]*box-shadow:/s)
    expect(source).toMatch(/\.se-suggest\s*\{[^}]*--row-height:\s*36px;[^}]*height:\s*calc\(var\(--row-count\) \* var\(--row-height\)\)/s)
    expect(source).toMatch(/\.se-suggest-item\.focus\s*,\s*\.se-suggest-item:hover\s*\{[^}]*box-shadow:\s*inset 3px 0 0 /s)
    expect(source).toMatch(/\.se-suggest-del\s*\{[^}]*width:\s*18px;[^}]*height:\s*18px;[^}]*color:\s*rgba\(var\(--alpha-color\),\s*(?:0?\.38|\.38)\)/s)
  }
})

it('搜索历史单条删除使用垃圾箱图标，设置面板提供直接清空历史的入口', () => {
  const sources = [
    readFileSync(new URL('../src/desktop/NativeSearch.vue', import.meta.url), 'utf8'),
    readFileSync(new URL('../src/desktop/open-widgets/search.js', import.meta.url), 'utf8'),
  ]
  for (const source of sources) {
    const deleteButton = source.match(/<i class="se-suggest-del"[\s\S]*?<\/i>/)?.[0] || ''
    expect(deleteButton).toContain('TRASH_PATHS')
    expect(deleteButton).not.toContain('CLEAR_PATHS')
    expect(source).toContain('清空搜索历史')
    expect(source).toContain(':disabled="!history.length"')
    expect(source).toContain('@click="clearHistory"')
    expect(source).toContain('const clearHistory = () =>')
    expect(source).toMatch(/const clearHistory\s*=\s*\(\)\s*=>\s*\{[\s\S]*?history\.value = \[\][\s\S]*?saveHistory\(\)/)
    expect(source).toContain('.history-clear')
  }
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

it('内置搜索支持多选勾选（最多 4 个至少 1 个）、层叠图标与聚合页同时搜索', async () => {
  const engineList = [
    { key: 'baidu', title: '百度', href: 'https://www.baidu.com/s?wd=' },
    { key: 'bing', title: '必应', href: 'https://www.bing.com/search?q=' },
    { key: 'google', title: '谷歌', href: 'https://www.google.com/search?q=' },
    { key: 'sogou', title: '搜狗', href: 'https://www.sogou.com/web?query=' },
    { key: 'so', title: '360', href: 'https://www.so.com/s?q=' },
  ]
  const view = mount(NativeSearch, {
    engines: { engines: engineList, active: 'baidu', selected: ['baidu'], openInNewTab: true },
    history: [],
  })
  const nodes = () => view.nodes()
  const engineBtn = nodes().find((el) => el.props.role === 'button' && String(el.props['aria-label'] || '').startsWith('搜索引擎：'))
  expect(engineBtn).toBeDefined()
  engineBtn.props.onClick()
  await Vue.nextTick()
  const checkbox = (title: string) =>
    nodes().find((el) => el.props.role === 'checkbox' && el.props['aria-label'] === '同时搜索 ' + title)
  const click = { stopPropagation() {}, preventDefault() {} }
  // 最后一个已勾选引擎不可取消。
  expect(checkbox('百度').props['aria-disabled']).toBe(true)
  expect(checkbox('必应').props['aria-disabled']).toBe(false)
  checkbox('必应').props.onClick(click)
  await Vue.nextTick()
  expect(view.save).toHaveBeenCalledWith(
    'engines',
    expect.objectContaining({ selected: ['baidu', 'bing'], active: 'baidu' }),
  )
  expect(nodes().filter((el) => el.props.class === 'se-icon-stack-item')).toHaveLength(2)
  for (const title of ['谷歌', '搜狗']) {
    const box = checkbox(title)
    expect(box.props['aria-disabled']).toBe(false)
    box.props.onClick(click)
    await Vue.nextTick()
  }
  expect(view.save).toHaveBeenLastCalledWith(
    'engines',
    expect.objectContaining({ selected: ['baidu', 'bing', 'google', 'sogou'] }),
  )
  // 已满 4 个后其余引擎不可再勾选。
  expect(checkbox('360').props['aria-disabled']).toBe(true)
  const savesBeforeLimit = view.save.mock.calls.length
  checkbox('360').props.onClick(click)
  await Vue.nextTick()
  expect(view.save.mock.calls.length).toBe(savesBeforeLimit)
  // 多选提交打开聚合搜索页，携带关键词与最终结果地址。
  const input = nodes().find((el) => el.tag === 'input')
  input.props.onInput({ target: { value: '多引擎' } })
  await Vue.nextTick()
  input.props.onKeydown({ key: 'Enter', preventDefault() {} })
  expect(view.open).toHaveBeenCalledTimes(1)
  const aggregate = String(view.open.mock.calls[0][0])
  expect(aggregate.startsWith('aggregate.html?')).toBe(true)
  const params = new URLSearchParams(aggregate.slice(aggregate.indexOf('?') + 1))
  expect(params.get('q')).toBe('多引擎')
  expect(JSON.parse(params.get('engines') || '[]').map((item: any) => item.key)).toEqual([
    'baidu',
    'bing',
    'google',
    'sogou',
  ])
  // 点击引擎图标本体回到单选并关闭菜单，搜索仍直接打开该引擎结果页。
  view.open.mockClear()
  const li = nodes().find((el) => el.tag === 'li' && el.props.title === '谷歌')
  li.props.onClick()
  await Vue.nextTick()
  expect(view.save).toHaveBeenLastCalledWith('engines', expect.objectContaining({ selected: ['google'], active: 'google' }))
  expect(nodes().filter((el) => el.props.class === 'se-icon-stack-item')).toHaveLength(0)
  input.props.onInput({ target: { value: '单引擎' } })
  await Vue.nextTick()
  input.props.onKeydown({ key: 'Enter', preventDefault() {} })
  expect(view.open).toHaveBeenCalledWith(
    'https://www.google.com/search?q=%E5%8D%95%E5%BC%95%E6%93%8E',
    '_blank',
    'noopener,noreferrer',
  )
  // 脚本版保持同类交互与聚合接口调用。
  const scriptSource = readFileSync(new URL('../src/desktop/open-widgets/search.js', import.meta.url), 'utf8')
  for (const token of ['MAX_SELECTED_ENGINES', 'toggleEngineCheck', 'se-engine-check', 'se-icon-stack', 'GM_openAggregateSearch']) {
    expect(scriptSource).toContain(token)
  }
  expect(scriptSource).toContain("selected: selected.value.slice()")
})

it('搜索增强内容脚本在文档开始时注入，先行隐藏原始结果并移除百度推荐模块', () => {
  const manifest = JSON.parse(readFileSync(new URL('../public/manifest.json', import.meta.url), 'utf8'))
  const entry = manifest.content_scripts.find((item: any) => (item.js || []).includes('content/search-enhance.js'))
  expect(entry.run_at).toBe('document_start')
  const source = readFileSync(new URL('../src/search-enhance/content.ts', import.meta.url), 'utf8')
  expect(source).toContain('BOOT_STYLE_ID')
  expect(source).toContain('installBootHide(profile)')
  expect(source).toContain('大家还在搜')
  expect(source).toContain('相关搜索')
  expect(source).toContain('上一条搜索内容')
  expect(source).toContain('removeBaiduSurvey')
  const nativeSource = readFileSync(new URL('../src/desktop/NativeSearch.vue', import.meta.url), 'utf8')
  expect(nativeSource).toContain("{ key: 'google', title: '谷歌', href: 'https://www.google.com/search?q=' }")
  expect(nativeSource).not.toContain("{ key: '360', title: '360搜索'")
  expect(source).toContain('removeBingNoise')
  expect(source).toContain('removeGoogleNoise')
  expect(source).toContain('markEmptyGoogleItems')
  expect(source).toContain('#b_content{padding-left:0')
  expect(source).toContain('removeRelatedSearchBlocks')
  expect(source).toContain('autoPageHide')
  expect(source).toContain('Math.max(3000, Math.round(window.innerHeight * 3))')
})
