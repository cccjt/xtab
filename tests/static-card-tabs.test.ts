import { describe, expect, it, vi } from 'vitest'

const modulePath = '../native/static-card-tabs.js'
const { validateStaticTabs, renderStaticTabs } = await import(modulePath)

// 两个榜单足以区分选择行为、空状态和链接目标，数据不依赖实现生成。
const sample = () => ({
  active: 'news',
  boards: [
    { id: 'news', label: '新闻', items: [{ title: '<img src=x onerror=bad()>', url: 'https://example.com/news', meta: '10万' }] },
    { id: 'tech', label: '科技', items: [], message: '暂无内容' },
  ],
})

describe('静态榜单边界校验', () => {
  it('返回独立的规范副本，标题作为纯文本保留', () => {
    const input = sample()
    input.boards[0]!.items[0]!.url = 'HTTPS://EXAMPLE.COM:443/news'
    const result = validateStaticTabs(input)
    expect(result.boards[0].items[0]).toEqual({ title: '<img src=x onerror=bad()>', url: 'https://example.com/news', meta: '10万' })
    input.boards[0]!.label = '变更'
    input.boards[0]!.items[0]!.title = '变更'
    expect(result.boards[0].label).toBe('新闻')
    expect(result.boards[0].items[0].title).toBe('<img src=x onerror=bad()>')
    expect(validateStaticTabs(result)).toEqual(result)
  })

  it.each([
    'javascript:alert(1)',
    'data:text/html,x',
    '//example.com',
    '/news',
    'https://user:pass@example.com',
    'https://user@example.com',
    'https://example.com/\nnews',
    'https://example.com/\u007f',
    ' https://example.com',
  ])('拒绝不安全网址 %j', (url) => {
    const input = sample()
    input.boards[0]!.items[0]!.url = url
    expect(() => validateStaticTabs(input)).toThrow()
  })

  it('拒绝脚本字段、访问器、非普通对象、稀疏数组和无效活动榜单', () => {
    const getter = vi.fn(() => 'news')
    const withGetter = {
      ...sample(),
      get active() {
        return getter()
      },
    }
    const bad = [
      null,
      [],
      { ...sample(), active: 'absent' },
      { ...sample(), onclick: 'bad()' },
      withGetter,
      { ...sample(), boards: [{ ...sample().boards[0], html: '<script>bad()</script>' }] },
      { ...sample(), boards: [{ ...sample().boards[0], items: [{ title: 'x', url: 'https://example.com', action: () => {} }] }] },
      { ...sample(), boards: [sample().boards[0], sample().boards[0]] },
      { ...sample(), boards: new Array(2) },
      Object.assign(Object.create({ active: 'news' }), { boards: sample().boards }),
    ]
    for (const value of bad) expect(() => validateStaticTabs(value)).toThrow()
    expect(getter).not.toHaveBeenCalled()
  })

  it('限制榜单、单榜条目、总条目和 UTF-8 字节，拒绝而非截断', () => {
    const item = { title: '标题', url: 'https://example.com' }
    expect(() =>
      validateStaticTabs({ active: '0', boards: Array.from({ length: 13 }, (_, i) => ({ id: String(i), label: '榜单', items: [] })) }),
    ).toThrow()
    expect(() => validateStaticTabs({ active: 'news', boards: [{ id: 'news', label: '新闻', items: Array(51).fill(item) }] })).toThrow()
    expect(() =>
      validateStaticTabs({
        active: '0',
        boards: Array.from({ length: 7 }, (_, i) => ({ id: String(i), label: '榜单', items: Array(50).fill(item) })),
      }),
    ).toThrow()
    const oversized = {
      active: 'news',
      boards: [{ id: 'news', label: '新闻', items: Array(50).fill({ ...item, title: '中'.repeat(500) }) }],
    }
    expect(JSON.stringify(oversized).length).toBeLessThan(65536)
    expect(() => validateStaticTabs(oversized)).toThrow()
    expect(() => validateStaticTabs({ ...sample(), active: 'x'.repeat(81) })).toThrow()
  })

  it('编码后网址仍受长度限制，避免第一次通过但缓存回读拒绝', () => {
    const input = sample()
    input.boards[0]!.items[0]!.url = 'https://example.com/' + '中'.repeat(500)
    expect(() => validateStaticTabs(input)).toThrow()
  })
})

// 仓库采用最小 DOM 替身运行真实宿主函数；事件冒泡独立模拟浏览器边界。
class Element {
  children: Element[] = []
  parent: Element | null = null
  attributes: Record<string, string> = {}
  listeners = new Map<string, Set<(event: Event) => void>>()
  textContent = ''
  className = ''
  style: Record<string, string> = {}
  scrollTop = 0
  tabIndex = 0
  href = ''
  target = ''
  rel = ''
  id = ''
  type = ''
  focused = false
  constructor(
    public tag: string,
    public ownerDocument: any,
  ) {}
  setAttribute(key: string, value: string) {
    this.attributes[key] = String(value)
  }
  append(...nodes: Element[]) {
    for (const node of nodes) {
      node.parent = this
      this.children.push(node)
    }
  }
  replaceChildren(...nodes: Element[]) {
    for (const child of this.children) child.parent = null
    this.children = []
    this.append(...nodes)
  }
  addEventListener(type: string, listener: (event: Event) => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set())
    this.listeners.get(type)!.add(listener)
  }
  removeEventListener(type: string, listener: (event: Event) => void) {
    this.listeners.get(type)?.delete(listener)
  }
  dispatchEvent(event: Event) {
    if (!event.target) Object.defineProperty(event, 'target', { value: this })
    for (const listener of this.listeners.get(event.type) || []) listener(event)
    if (event.bubbles && !event.cancelBubble) this.parent?.dispatchEvent(event)
    return !event.defaultPrevented
  }
  focus() {
    this.focused = true
    this.dispatchEvent(new Event('focus'))
  }
}

// 提供可检查的影子根和外围详情监听，不给渲染器任何组件回调。
function mount(options = {}) {
  const document = { createElement: (tag: string): Element => new Element(tag, document) }
  const outer = document.createElement('host')
  const root = document.createElement('shadow-root')
  outer.append(root)
  const detail = vi.fn()
  for (const type of ['click', 'dblclick', 'auxclick', 'pointerdown', 'mousedown', 'touchstart', 'keydown', 'wheel'])
    outer.addEventListener(type, detail)
  const clear = renderStaticTabs(root, sample(), options)
  const all = (): Element[] => {
    const visit = (node: Element): Element[] => [node, ...node.children.flatMap(visit)]
    return visit(root)
  }
  const tabs = () => all().filter((node) => node.attributes.role === 'tab')
  const panel = () => all().find((node) => node.attributes.role === 'tabpanel')!
  const links = () => all().filter((node) => node.tag === 'a')
  return { root, outer, detail, all, tabs, panel, links, clear }
}

function fire(node: Element, type: string, props: Record<string, unknown> = {}) {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.assign(event, props)
  node.dispatchEvent(event)
  return event
}

describe('冻结后的宿主榜单交互', () => {
  it('右上角详情箭头已移除，点击空白位置打开详情且不冒泡', () => {
    const detail = vi.fn()
    const ui = mount({ onDetail: detail })
    expect(ui.all().some((node) => node.attributes['aria-label'] === '打开详情' || node.textContent === '↗')).toBe(false)
    fire(ui.panel(), 'click')
    expect(detail).toHaveBeenCalledTimes(1)
    expect(ui.detail).not.toHaveBeenCalled()
    const panel = ui.panel()
    fire(ui.all().find((node) => node.className === 'toolbar')!, 'click')
    expect(detail).toHaveBeenCalledTimes(2)
    ui.clear()
    fire(panel, 'click')
    expect(detail).toHaveBeenCalledTimes(2)
  })

  it('文章链接、榜单标签、文本选择与滚轮交互不误触发详情', () => {
    const detail = vi.fn(),
      open = vi.fn()
    const ui = mount({ onOpen: open, onDetail: detail })
    const link = fire(ui.links()[0]!, 'click', { button: 0 })
    expect(link.defaultPrevented).toBe(true)
    expect(open).toHaveBeenCalledTimes(1)
    fire(ui.tabs()[0]!, 'click')
    expect(detail).not.toHaveBeenCalled()
    const doc = ui.root.ownerDocument
    doc.getSelection = () => ({ toString: () => '选中的标题' })
    fire(ui.panel(), 'click')
    expect(detail).not.toHaveBeenCalled()
    doc.getSelection = () => ({ toString: () => '' })
    fire(ui.panel(), 'click')
    expect(detail).toHaveBeenCalledTimes(1)
    for (const type of ['wheel', 'pointerdown', 'mousedown', 'touchstart', 'dblclick', 'auxclick']) fire(ui.panel(), type)
    expect(detail).toHaveBeenCalledTimes(1)
  })

  it('用安全链接和纯文本显示条目，不创建 iframe 或标题中的 HTML', () => {
    const ui = mount()
    expect(ui.links()).toHaveLength(1)
    expect(ui.links()[0]).toMatchObject({ href: 'https://example.com/news', target: '_blank', rel: 'noopener noreferrer' })
    expect(ui.all().some((node) => node.textContent === '<img src=x onerror=bad()>')).toBe(true)
    expect(ui.all().some((node) => ['img', 'iframe', 'script'].includes(node.tag))).toBe(false)
    expect(ui.tabs()[0]!.attributes['aria-selected']).toBe('true')
    expect(ui.tabs()[1]!.tabIndex).toBe(-1)
    expect(ui.panel().attributes['aria-labelledby']).toBe(ui.tabs()[0]!.id)
    const event = fire(ui.links()[0]!, 'click', { button: 0 })
    expect(event.defaultPrevented).toBe(false)
    expect(ui.detail).not.toHaveBeenCalled()
  })

  it('悬停不切换榜单，聚焦和点击才切换并保留各榜滚动位置', () => {
    const change = vi.fn()
    const detail = vi.fn()
    const ui = mount({ onChange: change, onDetail: detail })
    ui.panel().scrollTop = 99
    fire(ui.tabs()[1]!, 'mouseenter')
    expect(ui.links()).toHaveLength(1)
    expect(ui.tabs()[0]!.attributes['aria-selected']).toBe('true')
    expect(change).not.toHaveBeenCalled()
    fire(ui.tabs()[1]!, 'click')
    expect(ui.links()).toHaveLength(0)
    expect(ui.all().some((node) => node.textContent === '暂无内容')).toBe(true)
    expect(ui.tabs()[1]!.attributes['aria-selected']).toBe('true')
    fire(ui.tabs()[0]!, 'focus')
    expect(ui.panel().scrollTop).toBe(99)
    fire(ui.tabs()[1]!, 'click')
    expect(change.mock.calls.map((call) => call[0])).toEqual(['tech', 'news', 'tech'])
    expect(ui.detail).not.toHaveBeenCalled()
    expect(detail).not.toHaveBeenCalled()
  })

  it('方向键循环切换，Home/End 定位并同步焦点和无障碍状态', () => {
    const ui = mount()
    const right = fire(ui.tabs()[0]!, 'keydown', { key: 'ArrowRight' })
    expect(right.defaultPrevented).toBe(true)
    expect(ui.tabs()[1]!.focused).toBe(true)
    expect(ui.tabs()[1]!.tabIndex).toBe(0)
    fire(ui.tabs()[1]!, 'keydown', { key: 'ArrowRight' })
    expect(ui.tabs()[0]!.attributes['aria-selected']).toBe('true')
    fire(ui.tabs()[0]!, 'keydown', { key: 'End' })
    expect(ui.tabs()[1]!.attributes['aria-selected']).toBe('true')
    fire(ui.tabs()[1]!, 'keydown', { key: 'Home' })
    expect(ui.tabs()[0]!.attributes['aria-selected']).toBe('true')
    fire(ui.tabs()[0]!, 'keydown', { key: 'ArrowLeft' })
    expect(ui.tabs()[1]!.attributes['aria-selected']).toBe('true')
    expect(ui.detail).not.toHaveBeenCalled()
  })

  it('滚轮保留浏览器默认滚动，鼠标与触摸事件不冒泡启动详情', () => {
    const ui = mount()
    for (const type of ['wheel', 'pointerdown', 'mousedown', 'touchstart', 'dblclick', 'auxclick']) {
      const event = fire(ui.panel(), type)
      expect(event.defaultPrevented).toBe(false)
    }
    expect(ui.detail).not.toHaveBeenCalled()
  })

  it('列表默认显示四行且保持可滚动，滚动条全部隐藏', () => {
    const ui = mount()
    const css = ui.all().find((node) => node.tag === 'style')!.textContent
    const panel = css.match(/\.panel\{[^}]*\}/)?.[0] ?? ''
    const row = css.match(/\.list>li\{[^}]*\}/)?.[0] ?? ''
    expect(panel).toContain('overflow:auto')
    expect(panel).toContain('scrollbar-width:none')
    expect(panel).toContain('padding:.25em .67em 0')
    expect(row).toContain('flex:0 0 25%')
    expect(row).toContain('overflow:hidden')
    expect(css).toMatch(/\*::-webkit-scrollbar\{display:none/)
    expect(css).not.toContain('scrollbar-width:thin')
    expect(css).not.toContain('.detail{')
  })

  it('标题字号随卡片宽度轻微缩小，限制在 12px 与 14px 之间', () => {
    const ui = mount()
    const css = ui.all().find((node) => node.tag === 'style')!.textContent
    const root = css.match(/\.static-tabs\{[^}]*\}/)?.[0] ?? ''
    const item = css.match(/\.item\{[^}]*\}/)?.[0] ?? ''
    expect(root).toContain('container-type:inline-size')
    expect(item).toContain('font-size:clamp(12px,calc(14px + (100cqw - 320px) * .02),14px)')
  })

  it('仅宿主显式提供回调时接管普通链接点击，修饰键保留原生链接行为', () => {
    const open = vi.fn()
    const ui = mount({ onOpen: open })
    const event = fire(ui.links()[0]!, 'click', { button: 0 })
    expect(event.defaultPrevented).toBe(true)
    expect(open).toHaveBeenCalledWith('https://example.com/news', event)
    expect(fire(ui.links()[0]!, 'click', { button: 0, ctrlKey: true }).defaultPrevented).toBe(false)
    expect(open).toHaveBeenCalledTimes(1)
    expect(ui.detail).not.toHaveBeenCalled()
  })

  it('清理移除所有监听及 DOM，保留旧节点的外部引用也不能再执行动作', () => {
    const open = vi.fn(),
      change = vi.fn()
    const ui = mount({ onOpen: open, onChange: change })
    const oldLink = ui.links()[0]!,
      oldTab = ui.tabs()[1]!
    ui.clear()
    ui.clear()
    expect(ui.root.children).toEqual([])
    fire(oldLink, 'click', { button: 0 })
    fire(oldTab, 'mouseenter')
    expect(open).not.toHaveBeenCalled()
    expect(change).not.toHaveBeenCalled()
  })
})
