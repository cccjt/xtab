import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'
import { createDesktop, type Json } from '../src/native-model'
import { readEntry } from '../src/desktop/layout'
import { findEntry } from '../src/desktop/model'
import { isWebAppEntry, webAppPageUrl } from '../src/webapp-entry'

/** 提取实际 SFC 函数执行，确保测试覆盖生产分支而非复制实现。 */
function functionsFrom(path: string, names: string[]) {
  const source = readFileSync(path, 'utf8').match(/<script[^>]*>([\s\S]*?)<\/script>/)![1]
  const ast = ts.createSourceFile(path + '.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const declarations = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && names.includes(node.name?.text || ''))
  expect(declarations).toHaveLength(names.length)
  return ts.transpileModule(declarations.map((node) => node.getText(ast)).join('\n'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText
}

const openCode = functionsFrom('src/desktop/DesktopShell.vue', ['openEntry', 'openSearchEntry', 'openChild', 'openWebApp', 'commit', 'recordEntryOpen'])
const commitCode = functionsFrom('src/App.vue', ['commitDesktop'])
const icon = { id: 'site', name: '网站', type: 'icon', url: 'https://example.com' }
const click = { button: 0, ctrlKey: false, metaKey: false }

/** 使用真实条目转换与查找，保留渲染模型没有携带的原始 target。 */
function harness(nodes: Json[] = [icon], iconBlank = true) {
  const desktop = createDesktop()
  desktop.navConfig[0].children = structuredClone(nodes)
  desktop.baseConfig.open = { iconBlank }
  const context = vm.createContext({
    props: { blocked: false },
    local: { value: desktop },
    gridDraggableState: { dragId: '' },
    suppressOpenUntil: 0,
    openFolder: { value: undefined },
    // 尺寸会话进行中禁止误开页面，测试环境补上空值。
    entryResize: undefined,
    openComponents: vi.fn(),
    openSettings: vi.fn(),
    guideOpen: { value: false },
    emit: vi.fn(),
    readEntry,
    findEntry,
    isWebAppEntry,
    webAppPageUrl,
    navigator: { platform: 'Win32' },
    window: { open: vi.fn() },
    location: { href: '', origin: 'chrome-extension://test' },
    chrome: { tabs: { create: vi.fn() }, runtime: { getURL: (path: string) => 'chrome-extension://test/' + path } },
  })
  vm.runInContext(openCode, context)
  return context
}

describe('真实 Shell 图标开页链路', () => {
  it('静态 Web 应用图标点击直接打开整页应用并记录使用次数', () => {
    const app = {
      ...icon,
      id: 'webapp-1',
      name: '静态应用',
      type: 'component',
      component: 'xtabScript',
      size: '1x1',
      config: { webApp: true, scriptUid: 'local-web' },
    }
    const context = harness([app])
    context.openEntry(readEntry(app), click)
    expect(context.chrome.tabs.create).toHaveBeenCalledExactlyOnceWith({
      url: 'chrome-extension://test/app.html?i=webapp-1&u=local-web',
    })
    expect(context.window.open).not.toHaveBeenCalled()
    expect(findEntry(context.local.value, 'webapp-1')!.node.view).toBe(1)
  })
  it('指南走自有弹层，普通与修饰键点击每次只累计一次使用次数', () => {
    const guide = { ...icon, id: 'guide', url: 'xtab://guide', view: 3 }
    const context = harness([icon, guide])
    context.openEntry(readEntry(guide), click)
    expect(context.guideOpen.value).toBe(true)
    expect(context.chrome.tabs.create).not.toHaveBeenCalled()
    expect(findEntry(context.local.value, 'guide')!.node.view).toBe(4)
    context.openEntry(readEntry(icon), click)
    expect(findEntry(context.local.value, 'site')!.node.view).toBe(1)
    context.openSearchEntry(icon, { ...click, ctrlKey: true })
    expect(findEntry(context.local.value, 'site')!.node.view).toBe(2)
  })
  it.each([true, false])('普通点击遵循 iconBlank=%s，显式 target 优先', (iconBlank) => {
    const targetNode = { ...icon, id: 'target', target: 'named-window' }
    const context = harness([icon, targetNode], iconBlank)
    context.openEntry(readEntry(icon), click)
    expect(context.window.open).toHaveBeenLastCalledWith(icon.url, iconBlank ? '_blank' : '_self', 'noopener')
    context.openEntry(readEntry(targetNode), click)
    expect(context.window.open).toHaveBeenLastCalledWith(icon.url, 'named-window', 'noopener')
    expect(context.chrome.tabs.create).not.toHaveBeenCalled()
  })

  it.each([
    ['Win32', { ...click, ctrlKey: true }],
    ['MacIntel', { ...click, metaKey: true }],
    ['Win32', { ...click, button: 1 }],
  ])('%s 修饰键或中键使用后台标签页', (platform, event) => {
    const node = { ...icon, target: '_self' }
    const context = harness([node], false)
    context.navigator.platform = platform
    context.openEntry(readEntry(node), event)
    expect(context.chrome.tabs.create).toHaveBeenCalledExactlyOnceWith({ url: icon.url, active: false })
    expect(context.window.open).not.toHaveBeenCalled()
  })

  it('普通图标和全局搜索的非 HTTP 地址均使用扩展 tabs API', () => {
    const node = { ...icon, url: 'chrome://extensions' }
    const context = harness([node])
    context.openEntry(readEntry(node), click)
    context.openSearchEntry(node, click)
    expect(context.chrome.tabs.create).toHaveBeenCalledTimes(2)
    expect(context.chrome.tabs.create).toHaveBeenLastCalledWith({ url: node.url })
    expect(context.window.open).not.toHaveBeenCalled()
  })

  it('没有扩展 API 时修饰键回退新窗口，内部地址不交给 window.open', () => {
    const context = harness()
    context.chrome = undefined
    context.openEntry(readEntry(icon), { ...click, ctrlKey: true })
    expect(context.window.open).toHaveBeenCalledExactlyOnceWith(icon.url, '_blank', 'noopener')
    context.openSearchEntry({ ...icon, url: 'edge://downloads' }, click)
    expect(context.window.open).toHaveBeenCalledTimes(1)
  })

  it('全局搜索特殊入口返回桌面操作，不递归开页', () => {
    const context = harness()
    context.openSearchEntry({ ...icon, url: 'xtab://setting' }, click)
    context.openSearchEntry({ ...icon, url: 'xtab://store' }, click)
    context.openSearchEntry({ ...icon, url: 'chrome://history' }, click)
    context.openSearchEntry({ ...icon, type: 'component' }, click)
    context.openSearchEntry({ ...icon, type: 'folder', children: [] }, click)
    expect(context.openSettings).toHaveBeenCalledOnce()
    expect(context.openComponents).toHaveBeenCalledOnce()
    expect(context.emit.mock.calls.filter(([name]: [string]) => name === 'history')).toEqual([['history']])
    expect(context.openFolder.value.type).toBe('folder')
    expect(context.window.open).not.toHaveBeenCalled()
    expect(context.chrome.tabs.create).not.toHaveBeenCalled()
  })

  it('文件夹子项透传原始鼠标事件并关闭浮层', () => {
    const node = { ...icon, target: 'child-window' }
    const context = harness([{ id: 'folder', name: '文件夹', type: 'folder', children: [node] }])
    context.openFolder.value = { id: 'folder' }
    context.openChild(readEntry(node), click)
    expect(context.openFolder.value).toBeUndefined()
    expect(context.window.open).toHaveBeenCalledExactlyOnceWith(icon.url, 'child-window', 'noopener')
    context.openChild(readEntry(node), { ...click, ctrlKey: true })
    expect(context.chrome.tabs.create).toHaveBeenCalledExactlyOnceWith({ url: icon.url, active: false })
  })

  it('忙碌或拖拽时普通图标和搜索均不能打开页面', () => {
    const context = harness()
    for (const state of ['busy', 'drag', 'suppressed']) {
      context.props.blocked = state === 'busy'
      context.gridDraggableState.dragId = state === 'drag' ? 'site' : ''
      context.suppressOpenUntil = state === 'suppressed' ? Date.now() + 60_000 : 0
      context.openEntry(readEntry(icon), click)
      context.openSearchEntry(icon, click)
    }
    expect(context.window.open).not.toHaveBeenCalled()
    expect(context.chrome.tabs.create).not.toHaveBeenCalled()
  })
})

// 异步组件回调不能在导入替换桌面期间覆盖新快照。
it('宿主忙碌时拒绝旧桌面提交，空闲提交正常', () => {
  const context = vm.createContext({
    ownDesktop: { value: true },
    busy: { value: true },
    validateDesktop: vi.fn((value) => value),
    preserveComponentState: vi.fn((value) => value),
    state: { value: { document: { snapshot: createDesktop() } } },
    ownDraft: { value: 'original' },
    draft: 'original',
    pending: undefined,
    flush: vi.fn(),
    error: {},
    friendlyError: (reason: unknown) => (reason instanceof Error ? reason.message : '操作失败'),
  })
  vm.runInContext(commitCode, context)
  context.commitDesktop('stale')
  expect(context.validateDesktop).not.toHaveBeenCalled()
  expect(context.ownDraft.value).toBe('original')
  expect(context.flush).not.toHaveBeenCalled()
  context.busy.value = false
  context.commitDesktop('current')
  expect(context.pending).toBe('current')
  context.busy.value = true
  context.ownDesktop.value = false
  context.commitDesktop('iframe-flush')
  expect(context.pending).toBe('current')
  expect(context.flush).toHaveBeenCalledTimes(1)
})
