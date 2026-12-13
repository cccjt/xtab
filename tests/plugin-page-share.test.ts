import { afterEach, expect, it, vi } from 'vitest'
import { decodeShare, encodeShare, parsePageUrl, shareLink } from '../native/script-share.js'

vi.mock('../src/bridge', () => ({
  isExtension: false,
  request: async () => ({ key: 'guest', document: { snapshot: { navConfig: [] } } }),
  requestWidget: vi.fn(),
}))

// 只提供浏览器 DOM 外壳，真实执行独立页启动、按钮事件及分享编解码。
class Element extends EventTarget {
  textContent = ''
  className = ''
  children: Element[] = []
  classList = { add() {}, remove() {} }
  constructor(public tag: string) {
    super()
  }
  append(...nodes: Element[]) {
    this.children.push(...nodes)
  }
  setAttribute() {}
  remove() {}
  querySelector(selector: string): Element | undefined {
    return this.children.find((node) => '.' + node.className === selector)
  }
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

it('闭源链接经独立页再次分享和添加到桌面都保留闭源状态', async () => {
  const source = '// ==UserScript==\n// @name 闭源组件\n// @description 分享测试\n// ==/UserScript==\nGM_setHtml("hello")'
  const payload = await encodeShare({ uid: 'closedPage123', name: '闭源组件', source, openSource: false })
  const shell = new Element('main')
  const elements: Element[] = []
  const open = vi.fn(),
    writeText = vi.fn(async (_text: string) => {})
  vi.stubGlobal('document', {
    getElementById: () => shell,
    createElement: (tag: string) => {
      const node = new Element(tag)
      elements.push(node)
      return node
    },
    title: '',
    addEventListener() {},
  })
  vi.stubGlobal('location', { href: shareLink(payload), origin: 'https://xtab.ycwlsoft.com' })
  vi.stubGlobal('window', { addEventListener() {}, open })
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  await import('../src/plugin-page')
  await vi.waitFor(() => expect(elements.some((node) => node.textContent === '添加到桌面')).toBe(true))
  elements.find((node) => node.textContent === '分享链接')!.dispatchEvent(new Event('click'))
  await vi.waitFor(() => expect(writeText).toHaveBeenCalledOnce())
  expect(await decodeShare(parsePageUrl(writeText.mock.calls[0][0]).share)).toMatchObject({ openSource: false, source })
  elements.find((node) => node.textContent === '添加到桌面')!.dispatchEvent(new Event('click'))
  await vi.waitFor(() => expect(open).toHaveBeenCalledOnce())
  const imported = new URL(open.mock.calls[0][0]).hash.slice('#import='.length)
  expect(await decodeShare(imported)).toMatchObject({ openSource: false, source })
})
