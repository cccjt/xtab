import { afterEach, expect, it, vi } from 'vitest'
import { createRenderer, nextTick } from 'vue'
import SettingsAi from '../src/desktop/settings-ai.js'

// 只替换桥接传输，真实组件负责展示状态、开关与复制行为。
vi.mock('../src/ai-ui', async () => {
  const { ref } = await import('vue')
  return { useAiBridgeStore: () => ({ settings: ref(), state: ref() }) }
})

type Node = { tag: string; text: string; props: Record<string, any>; children: Node[]; parent?: Node }
const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  vi.unstubAllGlobals()
})

/** 以轻量宿主挂载真实组件，不读写本机 AI 配对配置。 */
async function mount(options: { settings?: Record<string, any>; state?: Record<string, any> } = {}) {
  vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {} })
  const node = (tag = '', text = ''): Node => ({ tag, text, props: {}, children: [] })
  const renderer = createRenderer<Node, Node>({
    createElement: (tag) => node(tag),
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
    parentNode: (el) => el.parent || null,
    nextSibling: () => null,
    insert(el, parent) {
      el.parent = parent
      parent.children.push(el)
    },
    remove(el) {
      if (el.parent) el.parent.children.splice(el.parent.children.indexOf(el), 1)
    },
    insertStaticContent() {
      throw Error('不应出现静态模板')
    },
  })
  const settings = { enabled: true, paired: false, showIndicator: true, port: 17333, ...options.settings }
  const state = { status: 'waiting', browser: { id: 'local-xtab' }, browsers: [], ...options.state }
  const service = vi.fn(async (name: string, params: any = {}) => {
    if (name === 'aiBridge.update') return { settings: { ...settings, ...params.patch }, state }
    return { settings, state }
  })
  const app = renderer.createApp(SettingsAi)
  app.provide('desktopSettingsContext', { service })
  const root = node()
  app.mount(root)
  cleanups.push(() => app.unmount())
  await nextTick()
  await Promise.resolve()
  await nextTick()
  const flatten = (el: Node): Node[] => [el, ...el.children.flatMap(flatten)]
  const nodes = () => flatten(root)
  const text = (el: Node): string => el.text + el.children.map(text).join('')
  const byAria = (label: string) => nodes().find((el) => el.props['aria-label'] === label)
  const byText = (value: string) => nodes().find((el) => el.tag === 'button' && text(el) === value)
  return { nodes, text, byAria, byText, service }
}

it('界面不显示端口号，提示词展示安装页链接，鼠标移入示例按钮显示合并提示内容', async () => {
  const view = await mount()
  expect(view.nodes().some((el) => el.text.includes('桥接端口') || el.text.includes('17333'))).toBe(false)
  expect(view.byAria('桥接端口')).toBeUndefined()
  expect(view.nodes().some((el) => el.text === '保存')).toBe(false)
  expect(view.nodes().some((el) => el.text.includes('Codex、Claude Code、WorkBuddy、Trae、Cursor'))).toBe(true)
  // 桌面连接状态开关紧跟允许连接，访问状态排在两项开关之后。
  const blockText = view
    .nodes()
    .filter((el) => String(el.props.class || '').includes('xtab-ai-block'))
    .map((el) => view.text(el))
  expect(blockText.findIndex((text) => text.includes('允许 AI 连接'))).toBeLessThan(
    blockText.findIndex((text) => text.includes('在桌面显示连接状态')),
  )
  expect(blockText.findIndex((text) => text.includes('在桌面显示连接状态'))).toBeLessThan(
    blockText.findIndex((text) => text.includes('访问状态')),
  )
  const pair = view.byText('重新配对')!
  expect(pair.parent?.props.class).toBe('xtab-ai-status-actions')
  const link = view.nodes().find((el) => el.tag === 'a')!
  expect(link.props.href).toBe('https://xtab.ycwlsoft.com/dev/xtab-ai.html')
  expect(link.props.rel).toBe('noopener noreferrer')
  const body = view.nodes().find((el) => el.props.class === 'xtab-ai-prompt-body')!
  expect(view.text(body)).not.toContain('端口')
  expect(view.text(body)).toContain('https://xtab.ycwlsoft.com/dev/xtab-ai.html')
  expect(view.text(body)).toContain('当前 xTab 识别码（browserId）：local-xtab')
  const tipButton = view.byAria('示例')!
  expect(view.text(tipButton)).toBe('示例')
  const wrap = view.nodes().find((el) => el.props.class === 'xtab-ai-tip-wrap')!
  expect(view.nodes().some((el) => el.props.role === 'tooltip')).toBe(false)
  wrap.props.onMouseenter()
  await nextTick()
  const tip = view.nodes().find((el) => el.props.role === 'tooltip')!
  // 展开内容不包含顶部标题与“示例”文案，直接展示提示词与示例指令。
  expect(view.text(tip)).toContain('请阅读 https://xtab.ycwlsoft.com/dev/xtab-ai.html')
  // 示例指令与默认提示词空一行分隔，并使用独立类名着色。
  expect(view.text(tip)).toContain('\n\n帮我开发一个B站去广告平铺优化版组件，并帮我自动添加到主页。只有通过这个组件入口打开才生效')
  expect(view.text(view.nodes().find((el) => el.props.class === 'xtab-ai-tip-example')!)).toBe(
    '帮我开发一个B站去广告平铺优化版组件，并帮我自动添加到主页。只有通过这个组件入口打开才生效',
  )
  expect(view.text(tip)).not.toContain('默认提示词')
  expect(view.text(tip)).not.toContain('AI 接入帮助')
  expect(view.text(tip)).not.toContain('示例')
  // 复制图标位于页面提示词框右上角，不单独显示“复制指令”按钮。
  const copy = view.byAria('复制 AI 安装提示词')!
  expect(copy.parent).toBe(body)
  expect(view.byText('复制指令')).toBeUndefined()
  wrap.props.onMouseleave()
  await nextTick()
  expect(view.nodes().some((el) => el.props.role === 'tooltip')).toBe(false)
})

it('浏览器通道就绪但尚未上报身份时，设置页保持等待且不显示绿色已连接', async () => {
  const view = await mount({ settings: { paired: true }, state: { status: 'awaiting-client', clients: [] } })
  expect(view.nodes().some((el) => el.text.includes('等待 AI 接入'))).toBe(true)
  expect(view.nodes().some((el) => el.text.includes('客户端名称和实际模型'))).toBe(true)
  expect(view.nodes().some((el) => el.text.includes('AI 已连接'))).toBe(false)
  expect(view.nodes().some((el) => String(el.props.class || '').includes('is-online'))).toBe(false)
})

it('点击提示词框右上角复制图标复制默认提示词并显示已复制', async () => {
  const view = await mount()
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  await view.byAria('复制 AI 安装提示词')!.props.onClick()
  await nextTick()
  expect(writeText).toHaveBeenCalledTimes(1)
  const prompt = writeText.mock.calls[0][0]
  expect(prompt).toContain('https://xtab.ycwlsoft.com/dev/xtab-ai.html')
  expect(prompt).toContain('生成好后自动帮我打开页面，然后等待我进行下一步调整')
  expect(prompt).toContain('当前 xTab 识别码（browserId）：local-xtab')
  expect(prompt).not.toContain('端口')
  expect(view.byAria('已复制')).toBeTruthy()
})

it.each(['chrome-profile-a', 'chrome-profile-b'])('复制时绑定本机识别码 %s，不选择在线列表第一项', async (id) => {
  const view = await mount({ settings: { enabled: false }, state: { browser: { id }, browsers: [{ id: 'another-browser' }] } })
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const copy = view.byAria('复制 AI 安装提示词')!
  view.service.mockClear()
  await copy.props.onClick()
  await copy.props.onClick()
  expect(view.service.mock.calls.filter(([name]) => name === 'aiBridge.get')).toHaveLength(2)
  expect(writeText).toHaveBeenCalledTimes(2)
  const prompt = writeText.mock.calls[0][0]
  expect(prompt).toContain(`当前 xTab 识别码（browserId）：${id}`)
  // 识别码匹配与携带规则留在安装页，提示词只附带识别码本身。
  expect(prompt).not.toContain('带上该 browserId')
  expect(prompt).not.toContain('不得改用其他浏览器')
  // 详细命令约定留在安装页，界面只保留基本提示词。
  for (const detail of ['widget.detail.open', 'browser.capabilities', 'POST /client']) expect(prompt).not.toContain(detail)
  expect(prompt).not.toContain('another-browser')
  expect(writeText.mock.calls[1][0]).toBe(prompt)
})

it('缺少本机识别码时不复制，不能用在线列表补猜', async () => {
  const view = await mount({ state: { browser: { id: '' }, browsers: [{ id: 'someone-else' }] } })
  const writeText = vi.fn()
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  await view.byAria('复制 AI 安装提示词')!.props.onClick()
  await nextTick()
  expect(writeText).not.toHaveBeenCalled()
  expect(view.nodes().some((el) => el.text.includes('识别码'))).toBe(true)
  expect(view.byAria('已复制')).toBeUndefined()
})

it('复制前状态读取失败时不沿用缓存身份或报告复制成功', async () => {
  const view = await mount()
  view.service.mockRejectedValueOnce(Error('后台不可用'))
  const writeText = vi.fn()
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  await view.byAria('复制 AI 安装提示词')!.props.onClick()
  await nextTick()
  expect(writeText).not.toHaveBeenCalled()
  expect(view.byAria('已复制')).toBeUndefined()
})

it('旧版剪贴板也复制完整识别码，复制失败不显示成功', async () => {
  const view = await mount()
  const area = { value: '', style: {}, setAttribute() {}, select: vi.fn(), remove: vi.fn() }
  const execCommand = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false)
  vi.stubGlobal('navigator', {})
  vi.stubGlobal('document', { createElement: () => area, body: { appendChild() {} }, execCommand })
  const copy = view.byAria('复制 AI 安装提示词')!
  await copy.props.onClick()
  expect(area.value).toContain('当前 xTab 识别码（browserId）：local-xtab')
  await copy.props.onClick()
  await nextTick()
  expect(view.byAria('已复制')).toBeUndefined()
  expect(area.remove).toHaveBeenCalledTimes(2)
})

it('开关按当前设置调用更新接口，未配对时可重新配对', async () => {
  const view = await mount()
  await view.byAria('允许 AI 连接')!.props.onChange()
  expect(view.service).toHaveBeenCalledWith('aiBridge.update', { patch: { enabled: false, guideSeen: true } })
  await view.byAria('在桌面显示连接状态')!.props.onChange()
  expect(view.service).toHaveBeenCalledWith('aiBridge.update', { patch: { showIndicator: false } })
  await view.byText('重新配对')!.props.onClick()
  expect(view.service).toHaveBeenLastCalledWith('aiBridge.allowPairing', {})
})

it('已配对时显示断开并撤销配对，并列出已连接的浏览器', async () => {
  const view = await mount({
    settings: { paired: true },
    state: {
      status: 'connected',
      browser: { id: 'b1', label: 'Chrome', version: '120' },
      browsers: [{ id: 'b1', label: 'Chrome', version: '120', kind: 'ext', transport: 'ws' }],
    },
  })
  expect(view.byText('重新配对')).toBeUndefined()
  expect(view.nodes().some((el) => el.text.includes('Chrome 120'))).toBe(true)
  expect(view.nodes().some((el) => el.text.includes('扩展 · WebSocket'))).toBe(true)
  await view.byText('断开并撤销配对')!.props.onClick()
  expect(view.service).toHaveBeenLastCalledWith('aiBridge.unpair', {})
})

it('示例提示支持键盘聚焦显示，焦点移到提示内链接时不隐藏', async () => {
  const view = await mount()
  const wrap = view.nodes().find((el) => el.props.class === 'xtab-ai-tip-wrap')!
  wrap.props.onFocusin()
  await nextTick()
  expect(view.nodes().some((el) => el.props.role === 'tooltip')).toBe(true)
  const tip = view.nodes().find((el) => el.props.role === 'tooltip')!
  // relatedTarget 仍在触发区域内时保持显示。
  wrap.props.onFocusout({ relatedTarget: tip, currentTarget: { contains: (node: unknown) => node === tip } })
  await nextTick()
  expect(view.nodes().some((el) => el.props.role === 'tooltip')).toBe(true)
  wrap.props.onFocusout({ relatedTarget: null, currentTarget: { contains: () => false } })
  await nextTick()
  expect(view.nodes().some((el) => el.props.role === 'tooltip')).toBe(false)
})

it('已连接时展示客户端和模型，支持多个会话及未上报模型', async () => {
  const view = await mount({
    state: {
      status: 'connected',
      clients: [
        { id: 'chat-a', name: 'Codex', model: 'model-a' },
        { id: 'chat-b', name: 'Cursor', model: '' },
      ],
    },
  })
  expect(view.nodes().some((el) => el.text.includes('Codex / model-a'))).toBe(true)
  expect(view.nodes().some((el) => el.text.includes('Cursor / 模型未上报'))).toBe(true)
})
