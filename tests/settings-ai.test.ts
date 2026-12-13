import { afterEach, expect, it, vi } from 'vitest'
import { createRenderer, nextTick } from 'vue'
import SettingsAi from '../src/desktop/settings-ai.js'

// 只替换桥接传输，真实组件负责输入、自动保存及卸载行为。
vi.mock('../src/ai-ui', async () => {
  const { ref } = await import('vue')
  return { useAiBridgeStore: () => ({ settings: ref(), state: ref() }) }
})

type Node = { tag: string; text: string; props: Record<string, any>; children: Node[]; parent?: Node }
const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** 以轻量宿主挂载真实组件，不读写本机 AI 配对或端口配置。 */
async function mount(update = async (params: any) => ({ settings: { port: params.patch.port } })) {
  vi.useFakeTimers()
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
  const service = vi.fn((name, params) => (name === 'aiBridge.get' ? Promise.resolve({ settings: { port: 17333 } }) : update(params)))
  const app = renderer.createApp(SettingsAi)
  app.provide('desktopSettingsContext', { service })
  const root = node()
  app.mount(root)
  const unmount = () => app.unmount()
  cleanups.push(unmount)
  await nextTick()
  const flatten = (el: Node): Node[] => [el, ...el.children.flatMap(flatten)]
  const nodes = () => flatten(root)
  const input = () => nodes().find((el) => el.props['aria-label'] === '桥接端口')!
  const type = (value: string) => input().props.onInput({ target: { value } })
  return { nodes, input, type, service, unmount }
}

it('端口输入自动应用最终值，不再显示保存按钮，并介绍 AI 能力', async () => {
  const view = await mount()
  expect(view.nodes().some((el) => el.tag === 'button' && el.text === '保存')).toBe(false)
  expect(view.nodes().some((el) => el.text.includes('Codex、Claude Code、WorkBuddy、Trae、Cursor'))).toBe(true)
  expect(view.nodes().some((el) => el.text === 'AI 能做什么')).toBe(false)
  expect(view.nodes().find((el) => el.text === '重新配对')?.parent?.props.class).toBe('xtab-ai-status')
  const link = view.nodes().find((el) => el.tag === 'a')!
  expect(link.props.href).toBe('https://xtab.ycwlsoft.com/dev/xtab-ai.md')
  expect(link.props.rel).toBe('noopener noreferrer')
  expect(view.nodes().some((el) => el.text === '打开安装页')).toBe(false)
  view.type('1800')
  await vi.advanceTimersByTimeAsync(200)
  view.type('18000')
  await vi.advanceTimersByTimeAsync(400)
  expect(view.service.mock.calls.filter(([name]) => name === 'aiBridge.update')).toEqual([['aiBridge.update', { patch: { port: 18000 } }]])
  // 复制内容必须与可见提示词一致，并使用已经生效的端口。
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const body = view.nodes().find((el) => el.props.class === 'xtab-ai-prompt-body')!
  const text = (el: Node): string => el.text + el.children.map(text).join('')
  await view
    .nodes()
    .find((el) => el.props['aria-label'] === '复制 AI 安装提示词')!
    .props.onClick()
  expect(writeText).toHaveBeenCalledWith(text(body))
  expect(text(body)).toContain('本机端口 18000')
})

it('无效端口不提交，失焦立即应用有效值，相同端口不重复提交', async () => {
  const view = await mount()
  for (const value of ['', '12', '65536', '1e4', '17333.5']) {
    view.type(value)
    await vi.advanceTimersByTimeAsync(400)
  }
  expect(view.service).toHaveBeenCalledTimes(1)
  view.type('18001')
  view.input().props.onBlur()
  await nextTick()
  expect(view.service).toHaveBeenLastCalledWith('aiBridge.update', { patch: { port: 18001 } })
  view.type('18001')
  await vi.advanceTimersByTimeAsync(400)
  expect(view.service).toHaveBeenCalledTimes(2)
})

it('保存期间继续输入会保留并串行应用最新端口', async () => {
  let resolve!: (data: any) => void
  const update = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done
        }),
    )
    .mockImplementation(async (params) => ({ settings: { port: params.patch.port } }))
  const view = await mount(update)
  view.type('18001')
  await vi.advanceTimersByTimeAsync(400)
  expect(view.input().props.disabled).toBeFalsy()
  view.type('18002')
  await vi.advanceTimersByTimeAsync(400)
  expect(update).toHaveBeenCalledTimes(1)
  resolve({ settings: { port: 18001 } })
  await vi.advanceTimersByTimeAsync(0)
  expect(update).toHaveBeenLastCalledWith({ patch: { port: 18002 } })
  expect(view.input().props.value).toBe('18002')
})

it('保存失败显示错误并保留输入，修正后可再次自动保存', async () => {
  const update = vi
    .fn()
    .mockRejectedValueOnce(Error('端口更新失败'))
    .mockImplementation(async (params) => ({ settings: { port: params.patch.port } }))
  const view = await mount(update)
  view.type('18001')
  await vi.advanceTimersByTimeAsync(1000)
  expect(update).toHaveBeenCalledTimes(1)
  expect(view.nodes().some((el) => el.text === '端口更新失败')).toBe(true)
  expect(view.input().props.value).toBe('18001')
  view.type('18002')
  await vi.advanceTimersByTimeAsync(400)
  expect(update).toHaveBeenLastCalledWith({ patch: { port: 18002 } })
})

it('离开页面立即提交尚在防抖等待中的有效端口', async () => {
  const view = await mount()
  view.type('18003')
  view.unmount()
  cleanups.length = 0
  await nextTick()
  expect(view.service).toHaveBeenLastCalledWith('aiBridge.update', { patch: { port: 18003 } })
  expect(vi.getTimerCount()).toBe(0)
})
