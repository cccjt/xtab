import { afterEach, expect, it, vi } from 'vitest'
import { createRenderer, nextTick } from 'vue'
import SettingsAi from '../src/desktop/settings-ai.js'

// 只替换桥接传输，真实组件负责展示状态、开关与复制行为。
vi.mock('../src/ai-ui', async () => {
  const { ref } = await import('vue')
  return { useAiBridgeStore: () => ({ settings: ref(), state: ref() }) }
})
// 顶部消息是带样式的 SFC，轻量渲染器无法编译，改为等价文本节点验证调用结果。
vi.mock('../src/desktop/DesktopMessage.vue', async () => {
  const { h } = await import('vue')
  return {
    default: {
      props: ['message', 'type', 'duration', 'showClose'],
      emits: ['close'],
      setup(props: Record<string, any>) {
        return () => h('div', { class: 'xtab-test-message', role: 'status' }, props.message)
      },
    },
  }
})

type Node = { tag: string; text: string; props: Record<string, any>; children: Node[]; parent?: Node }
const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  vi.unstubAllGlobals()
  vi.useRealTimers()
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
  // 配对只由 AI 客户端主动发起，未配对时不再提供「重新配对」按钮。
  expect(view.byText('重新配对')).toBeUndefined()
  const actions = view.nodes().find((el) => el.props.class === 'xtab-ai-status-actions')!
  expect(view.text(actions)).toContain('已开启')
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

it('示例浮层每屏展示提示词和一个示例，支持左右箭头与小圆点切换，自动轮播且悬停暂停', async () => {
  vi.useFakeTimers()
  const view = await mount()
  const wrap = view.nodes().find((el) => el.props.class === 'xtab-ai-tip-wrap')!
  wrap.props.onMouseenter()
  await nextTick()
  const tip = () => view.nodes().find((el) => el.props.role === 'tooltip')!
  const dots = () =>
    view.nodes().filter((el) => el.tag === 'button' && String(el.props.class || '').includes('xtab-ai-tip-dot'))
  const example = () => view.text(view.nodes().find((el) => el.props.class === 'xtab-ai-tip-example')!)
  // 保留原有 B站示例并追加 3 个模板，底部共 4 个可点击小圆点。
  expect(dots().map((el) => el.props['aria-label'])).toEqual(['查看示例 1', '查看示例 2', '查看示例 3', '查看示例 4'])
  expect(example()).toContain('B站去广告')
  // 每 4 秒自动切换到下一个示例。
  vi.advanceTimersByTime(4000)
  await nextTick()
  expect(example()).toBe('帮我做一个2048小游戏组件.')
  // 鼠标停在浮层内时暂停轮播。
  tip().props.onMouseenter()
  vi.advanceTimersByTime(8000)
  await nextTick()
  expect(example()).toBe('帮我做一个2048小游戏组件.')
  // 左右箭头可手动切换，并在首尾循环回绕。
  const prev = view.byAria('上一个示例')!
  const next = view.byAria('下一个示例')!
  next.props.onClick()
  await nextTick()
  expect(example()).toBe('帮我做一个番茄钟组件')
  prev.props.onClick()
  await nextTick()
  expect(example()).toBe('帮我做一个2048小游戏组件.')
  prev.props.onClick()
  await nextTick()
  expect(example()).toBe('帮我开发一个B站去广告平铺优化版组件，并帮我自动添加到主页。只有通过这个组件入口打开才生效')
  prev.props.onClick()
  await nextTick()
  expect(example()).toBe('帮我做一个IP归属地查询组件,可以在卡片上直接查询')
  next.props.onClick()
  await nextTick()
  expect(example()).toBe('帮我开发一个B站去广告平铺优化版组件，并帮我自动添加到主页。只有通过这个组件入口打开才生效')
  // 点击小圆点立即切换，并标记当前示例。
  dots()[2].props.onClick()
  await nextTick()
  expect(example()).toBe('帮我做一个番茄钟组件')
  expect(dots()[2].props['aria-current']).toBe('true')
  expect(dots()[0].props['aria-current']).toBeUndefined()
  // 鼠标移出浮层后继续轮播，并从最后一屏循环回第一屏。
  tip().props.onMouseleave()
  vi.advanceTimersByTime(4000)
  await nextTick()
  expect(example()).toBe('帮我做一个IP归属地查询组件,可以在卡片上直接查询')
  vi.advanceTimersByTime(4000)
  await nextTick()
  expect(example()).toBe('帮我开发一个B站去广告平铺优化版组件，并帮我自动添加到主页。只有通过这个组件入口打开才生效')
})

it('浏览器通道就绪但尚未上报身份时，设置页保持等待且不显示浏览器版本', async () => {
  const view = await mount({
    settings: { paired: true },
    state: { status: 'awaiting-client', clients: [], browser: { id: 'b1', label: 'Chrome', version: '159' } },
  })
  expect(view.nodes().some((el) => el.text.includes('等待 AI 接入'))).toBe(true)
  expect(view.nodes().some((el) => el.text.includes('查看 AI 连接状态，管理当前配对。'))).toBe(true)
  // 等待状态由胶囊展示，介绍语不附带浏览器名称和版本号。
  expect(view.nodes().some((el) => el.text.includes('Chrome 159'))).toBe(false)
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
  expect(prompt).toContain('并按页面说明接入 xTab AI 桥接。')
  // 配对、声明、断开与提交审核等规则统一由安装页说明，提示词不再重复。
  expect(prompt).not.toContain('多个 AI 客户端可能同时在线')
  expect(prompt).not.toContain('任务结束后必须主动断开')
  expect(prompt).not.toContain('提交审核')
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

it('开关按当前设置调用更新接口，未配对时不显示重新配对按钮', async () => {
  const view = await mount()
  await view.byAria('允许 AI 连接')!.props.onChange()
  expect(view.service).toHaveBeenCalledWith('aiBridge.update', { patch: { enabled: false, guideSeen: true } })
  await view.byAria('在桌面显示连接状态')!.props.onChange()
  expect(view.service).toHaveBeenCalledWith('aiBridge.update', { patch: { showIndicator: false } })
  expect(view.byText('重新配对')).toBeUndefined()
})

it('已配对时显示断开并撤销配对，不再展示已连接的浏览器区块', async () => {
  const view = await mount({
    settings: { paired: true },
    state: {
      status: 'connected',
      browser: { id: 'b1', label: 'Chrome', version: '120' },
      browsers: [{ id: 'b1', label: 'Chrome', version: '120', kind: 'ext', transport: 'ws' }],
    },
  })
  expect(view.byText('重新配对')).toBeUndefined()
  // 状态已由访问状态行展示，页面不再单列已连接的浏览器列表。
  expect(view.nodes().some((el) => el.text.includes('已连接的浏览器'))).toBe(false)
  expect(view.nodes().some((el) => el.text.includes('扩展 · WebSocket'))).toBe(false)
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

it('访问状态仅显示介绍语，客户端列表展示名称和模型，支持未上报模型', async () => {
  const view = await mount({
    state: {
      status: 'connected',
      sessionStartedAt: Date.now() - 3 * 60 * 1000,
      browser: { id: 'b1', label: 'Chrome', version: '159' },
      clients: [
        { id: 'chat-a', name: 'Codex', model: 'model-a' },
        { id: 'chat-b', name: 'Cursor', model: '' },
      ],
    },
  })
  // 访问状态只保留一句介绍，客户端名称与时长不再重复展示。
  const status = view.nodes().find((el) => el.props.class === 'xtab-ai-block xtab-ai-status')!
  const description = status.children.find((el) => el.props.class === 'xtab-ai-block-text')!
  expect(description.children.map((el) => view.text(el))).toEqual(['访问状态', '查看 AI 连接状态，管理当前配对。'])
  expect(view.nodes().some((el) => el.text.includes('持续 3 分钟'))).toBe(false)
  // 客户端另起内置格子，每个客户端一行，不混在状态说明里。
  expect(view.nodes().some((el) => el.text.includes('AI 客户端'))).toBe(true)
  expect(view.nodes().some((el) => el.text.includes('Codex / model-a'))).toBe(true)
  expect(view.nodes().some((el) => el.text.includes('Cursor / 模型未上报'))).toBe(true)
  expect(view.nodes().some((el) => el.text.includes('当前 AI 客户端：'))).toBe(false)
  // 已连接状态同样只显示 AI 客户端，不附带浏览器名称和版本号。
  expect(view.nodes().some((el) => el.text.includes('Chrome 159'))).toBe(false)
})

it('多个客户端在线时在各自行内展示操作声明', async () => {
  const view = await mount({
    settings: { paired: true },
    state: {
      status: 'connected',
      browser: { id: 'b1', label: 'Chrome', version: '159' },
      clients: [
        { id: 'chat-a', name: 'Codex', model: 'model-a' },
        { id: 'chat-b', name: 'Cursor', model: 'model-b' },
      ],
      browsers: [
        {
          id: 'b1',
          intents: [
            {
              clientId: 'chat-a',
              clientName: 'Codex',
              kind: 'widget',
              target: 'item-1',
              summary: '重构来源',
              updatedAt: Date.now(),
            },
            {
              clientId: 'chat-b',
              clientName: 'Cursor',
              kind: 'page',
              target: '7',
              summary: '调试页面',
              updatedAt: Date.now(),
            },
          ],
        },
      ],
      bridge: {
        pairingRequest: { requestId: 'request-c', client: { id: 'chat-c', name: 'Trae', model: 'model-c' } },
        pairingRequests: [{ requestId: 'request-c', client: { id: 'chat-c', name: 'Trae', model: 'model-c' } }],
      },
    },
  })
  expect(view.nodes().some((el) => el.text.includes('Codex 等 2 个 AI 客户端'))).toBe(false)
  expect(view.nodes().some((el) => el.text.includes('当前 AI 客户端：'))).toBe(false)
  // 声明归属到各自客户端行，不再重复客户端名称。
  expect(view.nodes().some((el) => el.text.includes('Codex / model-a'))).toBe(true)
  expect(view.nodes().some((el) => el.text.includes('Cursor / model-b'))).toBe(true)
  expect(view.nodes().some((el) => el.text.includes('正在修改：组件 item-1（重构来源）'))).toBe(true)
  expect(view.nodes().some((el) => el.text.includes('正在修改：页面 7（调试页面）'))).toBe(true)
  expect(view.nodes().some((el) => el.text.includes('还有 1 个客户端申请连接，等待确认。'))).toBe(false)
})

it('正在操作时状态胶囊显示操作中，并继续展示客户端列表', async () => {
  const view = await mount({
    state: {
      status: 'active',
      browser: { id: 'b1', label: 'Chrome', version: '159' },
      clients: [{ id: 'chat-a', name: 'Codex', model: 'model-a' }],
    },
  })
  expect(view.text(view.nodes().find((el) => el.props.class === 'xtab-ai-pill')!)).toBe('操作中')
  expect(view.nodes().filter((el) => el.text === 'Codex / model-a')).toHaveLength(1)
  expect(view.nodes().some((el) => el.text.includes('AI 客户端'))).toBe(true)
})

it('等待 AI 申请连接时不再重复显示说明句', async () => {
  const view = await mount({ state: { status: 'waiting', bridge: { id: 'bridge' } } })
  expect(view.text(view.nodes().find((el) => el.props.class === 'xtab-ai-pill')!)).toBe('等待申请')
  expect(view.nodes().some((el) => el.text.includes('在 AI 客户端中打开安装页即可'))).toBe(false)
})

it('未连接且未配对时可重置连接，按桥接结果提示并只在未连接状态显示', async () => {
  const view = await mount({ state: { status: 'waiting', bridge: { id: 'bridge' } } })
  view.service.mockImplementationOnce(
    async () =>
      ({
        settings: { enabled: true, paired: false },
        state: { status: 'waiting', bridge: { id: 'bridge' } },
        reset: { reset: true, outdated: false },
      }) as any,
  )
  const button = view.byText('重置连接')
  expect(button).toBeTruthy()
  await button!.props.onClick()
  await nextTick()
  expect(view.service).toHaveBeenLastCalledWith('aiBridge.reset', {})
  expect(view.nodes().some((el) => el.text.includes('已重置连接，请让 AI 重新申请连接'))).toBe(true)
  // 重置成功走顶部消息，不再出现底部错误提示。
  expect(view.nodes().some((el) => el.props.class === 'xtab-ai-error')).toBe(false)
  // 已配对或已连接时由「断开并撤销配对」处理，不再重复提供重置入口。
  expect((await mount({ settings: { paired: true }, state: { status: 'waiting' } })).byText('重置连接')).toBeUndefined()
  expect((await mount({ state: { status: 'connected' } })).byText('重置连接')).toBeUndefined()
})

it('重置连接遇到宿主拒绝时仍顶部提示成功且不显示报错', async () => {
  const view = await mount({ state: { status: 'waiting', bridge: { id: 'bridge' } } })
  view.service.mockRejectedValueOnce(Error('不支持的 AI 连接操作'))
  await view.byText('重置连接')!.props.onClick()
  await nextTick()
  await Promise.resolve()
  await nextTick()
  expect(view.nodes().some((el) => el.text.includes('不支持的 AI 连接操作'))).toBe(false)
  expect(view.nodes().some((el) => el.props.class === 'xtab-ai-error')).toBe(false)
  expect(view.nodes().some((el) => el.text.includes('已清空本机连接，桥接启动后会自动完成重置'))).toBe(true)
})
