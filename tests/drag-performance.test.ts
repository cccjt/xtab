import { referencePath } from '../tools/reference-path.mjs'
import { expect, it } from 'vitest'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'

// 执行实际拖动类，验证注册范围及跨分组生命周期，不依赖业务账号和桌面数据。
function setup(options: any = {}) {
  const code = readFileSync(referencePath('public/xtab/chunks/draggable-BlkQp43N.js'), 'utf8')
  const registrations: any[] = []
  const interact = (target: any) => {
    const instance: any = {
      target,
      preventDefault() {},
      draggable(config: any) {
        this.drag = config
        return this
      },
      dropzone(config: any) {
        this.drop = config
        return this
      },
      unset() {
        this.removed = true
      },
    }
    registrations.push(instance)
    return instance
  }
  const state: any = { interactions: {} },
    timers: Function[] = [],
    emitted: any[] = []
  const context = vm.createContext({
    Zt: interact,
    Ze: class {
      emit(...args: any[]) {
        emitted.push(args)
      }
    },
    e: (obj: any, key: string, value: any) => (obj[key] = value),
    o: false,
    ln: state,
    pn() {},
    document: { removeEventListener() {}, querySelectorAll: () => [] },
    window: {},
    en: () => ({ T_OPEN_ARM: 500 }),
    setTimeout: (fn: Function) => {
      timers.push(fn)
      return timers.length
    },
    clearTimeout() {},
  })
  vm.runInContext(code.slice(code.indexOf('const tn='), code.indexOf('Zt.dynamicDrop(!0)')), context)
  const Grid = vm.runInContext(code.slice(code.indexOf('function un('), code.indexOf('export{gn')) + ';gn', context)
  const root = { setAttribute() {} }
  const grid = new Grid({ id: 'home', root, selector: '.app-item', canDrop: () => true, ...options })
  return { grid, root, registrations, state, timers, emitted }
}
it('每组只注册一个容器放置区，避免每次鼠标移动扫描每个图标矩形', () => {
  const { root, registrations } = setup()
  const zones = registrations.filter((item) => item.drop)
  expect(zones).toHaveLength(1)
  expect(zones[0].target).toBe(root)
  expect(zones[0].id).toBe('home')
  expect(zones[0].layoutMode).toBe('dense')
})
it('切换自由布局或分组标识后，放置区域同步更新', () => {
  const { grid, registrations, state } = setup()
  grid.setLayout('sparse')
  grid.setId('renamed')
  const zone = registrations.find((item) => item.drop)
  expect(zone.layoutMode).toBe('sparse')
  expect(zone.id).toBe('renamed')
  expect(state.interactions.renamed).toBe(grid)
  expect(state.interactions.home).toBeUndefined()
})
it('桌面滚动容器的空白区域也能接收文件夹拖出的图标', () => {
  const dropRoot = { contains: () => true }
  const { registrations } = setup({ dropRoot })
  expect(registrations.find((item) => item.drop).target).toBe(dropRoot)
})
it('文件夹成功拖出先保存再关闭，内部排序则保持弹窗', () => {
  const source = readFileSync(referencePath('public/xtab/chunks/IconFolderDialog-rauPB0f1.js'), 'utf8')
  const handler = source.split('.on("dragend",')[1].split(').on("makefolder"')[0]
  const calls: string[] = [],
    state = { dragging: true }
  const end = vm.runInNewContext('(' + handler + ')', {
    L: state,
    K: 1,
    clearTimeout: () => calls.push('cancel'),
    V: () => calls.push('save'),
    B: () => calls.push('close'),
  })
  end({ toDraggableId: 'home' })
  expect(calls).toEqual(['cancel', 'save', 'close'])
  expect(state.dragging).toBe(false)
  calls.length = 0
  end({ toDraggableId: 'folder' })
  expect(calls).toEqual(['cancel', 'save'])
})
it('重复停留同一图标保留合并状态，只触发一次打开流程', () => {
  const { grid, state, timers, emitted } = setup()
  const classes = new Set()
  const target = {
    classList: {
      add: (name: string) => classes.add(name),
      remove: (name: string) => classes.delete(name),
      contains: (name: string) => classes.has(name),
    },
  }
  grid.beginFolderHover(target, 'target')
  grid.beginFolderHover(target, 'target')
  expect(state.willFolder).toBe(true)
  expect(timers).toHaveLength(1)
  expect(classes.has('will-folder')).toBe(true)
  timers[0]()
  expect(classes.has('open-folder')).toBe(true)
  timers[1]()
  expect(emitted.filter((item) => item[0] === 'makefolder')).toHaveLength(1)
  expect(classes.size).toBe(0)
})
it('销毁分组时同时清理拖动与放置实例', () => {
  const { grid, registrations, state } = setup()
  grid.destroy()
  expect(registrations.every((item) => item.removed)).toBe(true)
  expect(state.interactions.home).toBeUndefined()
})
it('已有文件夹接收独立尺寸图标与组件，不接收自身、文件夹或系统添加入口', () => {
  const source = readFileSync(referencePath('public/xtab/chunks/main-Cup55hnY.js'), 'utf8')
  const items: any = {
    folder: { id: 'folder', type: 'folder', children: [] },
    large: { id: 'large', type: 'icon', size: '2x3' },
    widget: { id: 'widget', type: 'component', component: 'xtabBuiltin' },
    add: { id: 'add', type: 'icon', url: 'xtab://add' },
    other: { id: 'other', type: 'folder' },
  }
  const can = vm.runInNewContext('(' + source.slice(source.indexOf('function Kn('), source.indexOf('function Hn(')) + ')', {
    u: (id: string) => items[id],
    De: { visible: false },
    _: () => ({ value: [] }),
    Bn: (item: any) => item.url === 'xtab://add',
  })
  expect(can('large', 'folder')).toBe(true)
  expect(can('widget', 'folder')).toBe(true)
  expect(can('folder', 'folder')).toBe(false)
  expect(can('other', 'folder')).toBe(false)
  expect(can('add', 'folder')).toBe(false)
  items.folder.children.push(items.large)
  expect(can('large', 'folder')).toBe(false)
  items.small = { id: 'small', type: 'icon', size: '1x1' }
  expect(can('small', 'large')).toBe(true)
  expect(can('widget', 'large')).toBe(false)
})
it('拖进已有文件夹中央即可进入合并状态，无需继续移动触发停留判定', () => {
  const { grid, state } = setup({ isFolder: (id: string) => id === 'folder' })
  const target = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }) }
  expect(grid.stepMergeIntent({ belowEl: target, belowId: 'folder' }, 100, 100).action).toBe('startMerge')
  state.willFolder = true
  state.folderId = 'folder'
  expect(grid.stepMergeIntent({ belowEl: target, belowId: 'folder' }, 100, 100).action).toBe('keepMerge')
  state.willFolder = false
  state.folderId = ''
  state.layoutMode = 'sparse'
  expect(grid.stepMergeIntent({ belowEl: target, belowId: 'folder' }, 100, 100).action).toBe('startMerge')
  expect(grid.stepMergeIntent({ belowEl: target, belowId: 'folder' }, 199, 100).action).not.toBe('startMerge')
})
it('排序先读完全部位置再启动动画，取消上次动画不丢失当前视觉位置', () => {
  const source = readFileSync(referencePath('public/xtab/chunks/globStorageState-Ci2MglOw.js'), 'utf8')
  const start = source.search(/class O\s*\{/)
  const Animator = vm.runInNewContext(source.slice(start, source.indexOf('function _(', start)) + ';O', {
    i: (obj: any, key: string, value: any) => (obj[key] = value),
    clearTimeout() {},
  })
  const calls: string[] = []
  const items = [0, 1, 2].map((id) => ({
    classList: { contains: () => false },
    style: {},
    getBoundingClientRect() {
      calls.push('read' + id)
      return { left: 0, top: 0, width: 60, height: 60 }
    },
    getAnimations() {
      return [
        {
          id: 'xtab-grid-flip',
          cancel() {
            calls.push('cancel' + id)
          },
        },
      ]
    },
    animate() {
      calls.push('write' + id)
      return {}
    },
  }))
  const animator = new Animator(items, { placeholder: {} })
  animator.snapshot()
  expect(calls).toEqual(['read0', 'read1', 'read2', 'cancel0', 'cancel1', 'cancel2'])
  items.forEach((item) => animator.prevRects.set(item, { x: 60, y: 0 }))
  calls.length = 0
  animator.play()
  expect(calls.slice(0, 3)).toEqual(['read0', 'read1', 'read2'])
  expect(calls.slice(3)).toEqual(['write0', 'write1', 'write2'])
})
