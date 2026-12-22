import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'
import { createDesktop, type Json } from '../src/native-model'
import { edgeResizeSpan, entrySizeRange, resizeDesktopEntry, shiftResizeAnchor } from '../src/desktop/resize-model'

/** 使用独立的已保存坐标，防止测试跟随被测装箱算法一起变化。 */
function fixture() {
  const desktop = createDesktop()
  const items: Record<string, Json>[] = [
    { id: 'before', name: 'before', size: '1x1', pos: '4:2,2', type: 'icon' },
    { id: 'target', name: 'target', size: '1x1', pos: '8:6,6;4:1,2', type: 'icon' },
    { id: 'after', name: 'after', size: '1x1', pos: '4:1,3', type: 'icon' },
    { id: 'far', name: 'far', size: '1x1', pos: '4:4,5', type: 'icon' },
  ]
  desktop.navConfig = [{ id: 'group', name: 'group', children: items }]
  return { desktop, items }
}

describe('尺寸编辑范围与自由布局保存', () => {
  it('从原始条目的 layoutBounds 读取上下限并收紧到可见容量', () => {
    expect(entrySizeRange({ layoutBounds: { min: { w: 3, h: 2 }, max: { w: 8, h: 4 } } }, { cols: 5, rows: 3 })).toEqual({
      minCols: 3,
      minRows: 2,
      maxCols: 5,
      maxRows: 3,
    })
  })
  it('脚本组件和普通图标均可一格，宽高不强制绑定', () => {
    expect(entrySizeRange({ component: 'xtabScript', layoutBounds: { max: { w: 1, h: 1 } } }, { cols: 1, rows: 1 })).toEqual({
      minCols: 1,
      minRows: 1,
      maxCols: 1,
      maxRows: 1,
    })
    expect(entrySizeRange({}, { cols: 4, rows: 3 })).toEqual({ minCols: 1, minRows: 1, maxCols: 4, maxRows: 3 })
    const { desktop, items } = fixture()
    items[1].component = 'xtabScript'
    for (const size of ['1x3', '3x1', '1x1']) {
      expect(resizeDesktopEntry(desktop, 'target', size, { cols: 4, rows: 4 }, 4, 'dense')).toBe(true)
      expect(items[1].size).toBe(size)
    }
  })
  it('官方搜索框和时钟保留各自的专用尺寸下限', () => {
    expect(entrySizeRange({ component: 'xtabScript', config: { scriptUid: 'xtab-open-search' } }, { cols: 8, rows: 4 })).toEqual({
      minCols: 2,
      minRows: 1,
      maxCols: 8,
      maxRows: 4,
    })
    expect(entrySizeRange({ component: 'xtabScript', config: { scriptUid: 'xtab-open-clock' } }, { cols: 8, rows: 4 })).toEqual({
      minCols: 2,
      minRows: 2,
      maxCols: 8,
      maxRows: 4,
    })
  })
  it('实际提交时官方搜索框可以从两行缩回一行', () => {
    const desktop = createDesktop()
    desktop.navConfig = [
      {
        id: 'group',
        name: 'group',
        children: [
          {
            id: 'search',
            type: 'component',
            component: 'xtabScript',
            config: { scriptUid: 'xtab-open-search' },
            size: '2x7',
            pos: '8:1,1',
          },
        ],
      },
    ]
    expect(resizeDesktopEntry(desktop, 'search', '1x7', { cols: 8, rows: 4 }, 8, 'dense')).toBe(true)
    expect((desktop.navConfig[0].children as Record<string, Json>[])[0].size).toBe('1x7')
  })
  it('放大目标优先占位，按列表顺序把碰撞项移到目标之后并保存坐标', () => {
    const { desktop, items } = fixture()
    expect(resizeDesktopEntry(desktop, 'target', '2x2', { cols: 4, rows: 4 }, 4, 'sparse')).toBe(true)
    expect(items.map((item) => item.pos)).toEqual(['4:3,2', '8:6,6;4:1,2', '4:4,2', '4:4,5'])
    expect(items[1].size).toBe('2x2')
  })
  it('右边界放不下时把目标追加到网格末尾，邻居不动', () => {
    const { desktop, items } = fixture()
    items[1].pos = '8:6,6;4:4,2'
    resizeDesktopEntry(desktop, 'target', '2x2', { cols: 4, rows: 4 }, 4, 'sparse')
    expect(items.map((item) => item.pos)).toEqual(['4:2,2', '8:6,6;4:1,6', '4:1,3', '4:4,5'])
  })
  it('固定布局改尺寸不移动自由布局记录', () => {
    const { desktop, items } = fixture()
    resizeDesktopEntry(desktop, 'target', '2x2', { cols: 4, rows: 4 }, 4, 'dense')
    expect(items.map((item) => item.pos)).toEqual(['4:2,2', '8:6,6;4:1,2', '4:1,3', '4:4,5'])
    expect(items[1].size).toBe('2x2')
  })
  it('提交时重新应用条目范围和容量，防止菜单打开后缩窗越界', () => {
    const { desktop, items } = fixture()
    items[1].layoutBounds = { min: { w: 2, h: 2 }, max: { w: 6, h: 6 } }
    resizeDesktopEntry(desktop, 'target', '1x8', { cols: 3, rows: 3 }, 4, 'dense')
    expect(items[1].size).toBe('2x3')
  })
  it('文件夹子项始终按固定布局改尺寸，不挤走桌面其他图标', () => {
    const { desktop, items } = fixture()
    const child = { id: 'child', name: 'child', size: '1x1', type: 'icon', pos: '4:1,1' }
    items[1].type = 'folder'
    items[1].children = [child]
    resizeDesktopEntry(desktop, 'child', '2x2', { cols: 4, rows: 4 }, 4, 'sparse')
    expect(child.size).toBe('2x2')
    expect(items.map((item) => item.pos)).toEqual(['4:2,2', '8:6,6;4:1,2', '4:1,3', '4:4,5'])
  })
  it('非法尺寸与不存在条目不修改快照并报告失败', () => {
    const { desktop } = fixture()
    const before = JSON.stringify(desktop)
    expect(resizeDesktopEntry(desktop, 'target', '0x2', { cols: 4, rows: 4 }, 4, 'sparse')).toBe(false)
    expect(resizeDesktopEntry(desktop, 'missing', '2x2', { cols: 4, rows: 4 }, 4, 'sparse')).toBe(false)
    expect(JSON.stringify(desktop)).toBe(before)
  })
})

describe('四边拖拽的整格吸附', () => {
  const metrics = { cell: 60, gap: 30, rowGap: 30, columns: 6 }
  const range = { minCols: 1, minRows: 1, maxCols: 5, maxRows: 4 }
  const start = { cols: 2, rows: 2 }

  it('左右边只改列、上下边只改行，且不足半格不改变跨度', () => {
    expect(edgeResizeSpan(start, 'right', 44, metrics, range)).toMatchObject({ cols: 2, rows: 2 })
    expect(edgeResizeSpan(start, 'right', 45, metrics, range)).toMatchObject({ cols: 3, rows: 2 })
    expect(edgeResizeSpan(start, 'bottom', 90, metrics, range)).toMatchObject({ cols: 2, rows: 3 })
    expect(edgeResizeSpan(start, 'left', -46, metrics, range)).toMatchObject({ cols: 3, rows: 2 })
    expect(edgeResizeSpan(start, 'top', -90, metrics, range)).toMatchObject({ cols: 2, rows: 3 })
  })
  it('左/上边反向平移格数保持对边不动，并受网格左上角限制', () => {
    expect(edgeResizeSpan(start, 'left', -90, metrics, range, { x: 4, y: 3 }).shift).toEqual({ cols: 1, rows: 0 })
    expect(edgeResizeSpan(start, 'top', -90, metrics, range).shift).toEqual({ cols: 0, rows: 0 })
    expect(edgeResizeSpan(start, 'left', -90, metrics, range, { x: 1, y: 1 }).shift).toEqual({ cols: 0, rows: 0 })
  })
  it('收缩时反向平移为负，跨度同时受组件上限与网格列数限制', () => {
    expect(edgeResizeSpan({ cols: 3, rows: 3 }, 'left', 90, metrics, range).shift).toEqual({ cols: -1, rows: 0 })
    expect(edgeResizeSpan({ cols: 4, rows: 1 }, 'right', 900, metrics, range)).toMatchObject({ cols: 5, rows: 1 })
    expect(edgeResizeSpan({ cols: 5, rows: 3 }, 'right', 900, { ...metrics, columns: 4 }, range)).toMatchObject({
      cols: 4,
      rows: 3,
    })
    expect(edgeResizeSpan({ cols: 2, rows: 1 }, 'top', 900, metrics, range)).toMatchObject({ cols: 2, rows: 1 })
  })
  it('预览像素尺寸仍与桌面条目宽度、高度公式一致', () => {
    expect(edgeResizeSpan({ cols: 3, rows: 2 }, 'right', 0, metrics, range)).toEqual({
      cols: 3,
      rows: 2,
      width: 3 * 60 + 2 * 30,
      height: 2 * 60 + 1 * 30,
      shift: { cols: 0, rows: 0 },
    })
  })
  it('改尺寸后同步平移网格与自由像素起点', () => {
    const { desktop, items } = fixture()
    items[1].gridPosition = items[1].pos
    items[1].freePosition = { x: 100, y: 80 }
    expect(shiftResizeAnchor(desktop, 'target', 4, metrics, { cols: 1, rows: 1 })).toBe(true)
    expect(items[1].gridPosition).toContain('4:1,1')
    expect(items[1].freePosition).toEqual({ x: 10, y: 0 })
  })
})

/** 提取 SFC 内的真实会话函数，覆盖生产分支而不是复制一份实现。 */
function resizeSessionCode() {
  const path = 'src/desktop/DesktopShell.vue'
  const source = readFileSync(path, 'utf8').match(/<script[^>]*>([\s\S]*?)<\/script>/)![1]
  const ast = ts.createSourceFile(path + '.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const names = ['startEdgeResize', 'previewEntryResize', 'moveEntryResize', 'upEntryResize', 'cancelEntryResize', 'finishEntryResize']
  const declarations = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && names.includes(node.name?.text || ''))
  expect(declarations).toHaveLength(names.length)
  return ts.transpileModule(declarations.map((node) => node.getText(ast)).join('\n'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText
}

/** 模拟拖拽边元素：记录指针捕获与监听器，便于断言松手路径。 */
function fakeCapture() {
  const listeners = new Map<string, Set<() => void>>()
  const captured = new Set<number>()
  return {
    captured,
    setPointerCapture: vi.fn((id: number) => captured.add(id)),
    hasPointerCapture: (id: number) => captured.has(id),
    releasePointerCapture: vi.fn((id: number) => captured.delete(id)),
    addEventListener: vi.fn((type: string, fn: () => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)!.add(fn)
    }),
    removeEventListener: vi.fn((type: string, fn: () => void) => listeners.get(type)?.delete(fn)),
    fire(type: string) {
      for (const fn of listeners.get(type) || []) fn()
    },
  }
}

/** 指针事件只保留会话函数读取的字段。 */
function pointerEvent(clientX: number, clientY: number, pointerId = 1) {
  return {
    currentTarget: undefined as unknown,
    target: undefined as unknown,
    pointerId,
    clientX,
    clientY,
    button: 0,
    isPrimary: true,
    preventDefault: vi.fn(),
  }
}

/** 用最小依赖运行尺寸会话，网格度量与范围使用固定值。 */
function resizeHarness(locked = false) {
  const edge = fakeCapture()
  const documentListeners = new Map<string, (event: any) => void>()
  const windowListeners = new Map<string, () => void>()
  const context = vm.createContext({
    props: { blocked: false },
    layoutLocked: { value: locked },
    entryResize: undefined,
    dragId: { value: '' },
    local: { value: {} },
    activeGroup: { value: 'group' },
    resizePreview: { value: undefined },
    nextTick: (fn: () => void) => fn(),
    disposeSelection: { selectedIds: () => ['item'], refresh: vi.fn() },
    findEntry: () => ({ node: {}, folderId: undefined }),
    readEntry: () => ({ size: '1x1' }),
    resizeMetrics: () => ({ cell: 60, gap: 20, rowGap: 20, columns: 8 }),
    entrySizeRange: () => ({ minCols: 1, minRows: 1, maxCols: 8, maxRows: 4 }),
    visibleCapacity: () => ({ cols: 8, rows: 4 }),
    entrySpan: () => ({ cols: 1, rows: 1 }),
    placements: () => [{ entry: { id: 'item' }, x: 2, y: 1 }],
    edgeResizeSpan,
    applyEntrySize: vi.fn(() => true),
    suppressOpenUntil: 0,
    document: {
      addEventListener: vi.fn((type: string, fn: (event: any) => void) => documentListeners.set(type, fn)),
      removeEventListener: vi.fn((type: string, fn: (event: any) => void) => {
        if (documentListeners.get(type) === fn) documentListeners.delete(type)
      }),
    },
    window: {
      addEventListener: vi.fn((type: string, fn: () => void) => windowListeners.set(type, fn)),
      removeEventListener: vi.fn((type: string, fn: () => void) => {
        if (windowListeners.get(type) === fn) windowListeners.delete(type)
      }),
    },
  })
  vm.runInContext(resizeSessionCode(), context)
  const down = { ...pointerEvent(100, 100), currentTarget: edge, target: edge }
  return { edge, context, documentListeners, windowListeners, down }
}

describe('四边拖拽的指针会话', () => {
  it('按下边框捕获指针，松手位置直接结算并提交尺寸', () => {
    const { edge, context, documentListeners, down } = resizeHarness()
    context.startEdgeResize(down, 'item', 'right')
    expect(edge.setPointerCapture).toHaveBeenCalledWith(1)
    expect(context.entryResize.capture).toBe(edge)
    // 中途只移动一格；松手在两格外时按松手位置结算，避免漏掉最后一格。
    documentListeners.get('pointermove')!(pointerEvent(180, 100))
    expect(context.resizePreview.value.cols).toBe(2)
    documentListeners.get('pointerup')!(pointerEvent(270, 100))
    expect(context.applyEntrySize).toHaveBeenCalledWith('item', '1x3', { cols: 0, rows: 0 }, { cell: 60, gap: 20, rowGap: 20, columns: 8 })
    expect(edge.releasePointerCapture).toHaveBeenCalledWith(1)
    expect(context.entryResize).toBeUndefined()
    expect(context.resizePreview.value).toBeUndefined()
  })
  it('指针捕获意外丢失时取消预览，不提交尺寸', () => {
    const { edge, context, down } = resizeHarness()
    context.startEdgeResize(down, 'item', 'right')
    edge.fire('lostpointercapture')
    expect(context.applyEntrySize).not.toHaveBeenCalled()
    expect(context.entryResize).toBeUndefined()
    expect(context.resizePreview.value).toBeUndefined()
  })
  it('其他指针的松开事件不结束当前会话', () => {
    const { context, documentListeners, down } = resizeHarness()
    context.startEdgeResize(down, 'item', 'right')
    documentListeners.get('pointerup')!(pointerEvent(270, 100, 2))
    expect(context.entryResize).toBeDefined()
    expect(context.applyEntrySize).not.toHaveBeenCalled()
  })
  it('布局锁定时按下边框不启动尺寸会话', () => {
    const { edge, context, documentListeners, down } = resizeHarness(true)
    context.startEdgeResize(down, 'item', 'right')
    expect(edge.setPointerCapture).not.toHaveBeenCalled()
    expect(context.entryResize).toBeUndefined()
    expect(context.resizePreview.value).toBeUndefined()
    expect(documentListeners.size).toBe(0)
  })
})
