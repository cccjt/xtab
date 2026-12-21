import { afterEach, expect, it, vi } from 'vitest'
import { createRenderer, nextTick, ssrContextKey } from 'vue'
import * as Vue from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import * as nativeModel from '../src/native-model'
import * as pickerModule from '../src/desktop/wallpaper-picker'
import * as localModule from '../src/desktop/wallpaper-local'
import * as layoutModule from '../src/desktop/layout'
import * as gradientModule from '../src/desktop/wallpaper-gradients'
import * as itemModule from '../src/desktop/wallpaper-item-media'
import * as cacheModule from '../src/remote-media-cache'
import * as friendlyModule from '../src/friendly-error'
import { createDesktop } from '../src/native-model'
import { resolveWallpaperItem } from '../src/desktop/wallpaper-item-media'

vi.mock('../src/desktop/media-images', () => ({ useMediaImages: () => ({ value: {} }) }))
vi.mock('../src/desktop/wallpaper-item-media', () => ({ resolveWallpaperItem: vi.fn() }))
vi.mock('../src/desktop/wallpaper-picker', async (original) => ({ ...(await original<object>()), preloadPickerWallpaper: vi.fn() }))
vi.mock('../src/remote-media-cache', async (original) => ({
  ...(await original<object>()),
  hasPersistedRemoteMedia: vi.fn(async () => true),
}))

// Vitest 的默认 Vue 导入只有 SSR 模板；编译正式客户端模板，保留真实 setup 与事件。
const descriptor = parse(readFileSync('src/desktop/DesktopWallpaperPicker.vue', 'utf8')).descriptor
const code = ts.transpileModule(compileScript(descriptor, { id: 'wallpaper-ui', inlineTemplate: true }).content, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
const compiled: Record<string, any> = {}
new Function('require', 'exports', code)((name: string) => {
  const modules: Record<string, unknown> = {
    vue: Vue,
    '../native-model': nativeModel,
    '../friendly-error': friendlyModule,
    './wallpaper-picker': pickerModule,
    './wallpaper-local': localModule,
    './layout': layoutModule,
    './wallpaper-gradients': gradientModule,
    './wallpaper-item-media': itemModule,
    '../remote-media-cache': cacheModule,
    './media-images': { useMediaImages: () => Vue.ref({}) },
    './settings-controls': { SettingsColor: { render: () => Vue.h('span') }, SettingsSlider: { render: () => Vue.h('span') } },
  }
  if (name.endsWith('.vue')) return { default: { render: () => Vue.h('span') } }
  if (name in modules) return modules[name]
  throw Error('未知依赖 ' + name)
}, compiled)
const Picker = compiled.default

type Node = { tag: string; text: string; children: Node[]; props: Record<string, any>; parent?: Node; querySelector(): null }
const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach((fn) => fn())
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})
/** 用正式组件运行来源切换与异步请求，媒体下载隔离以避免依赖联网。 */
async function mount(request: ReturnType<typeof vi.fn>, desktop = createDesktop()) {
  vi.stubGlobal('document', { addEventListener() {}, removeEventListener() {} })
  const node = (tag = '', text = ''): Node =>
    Object.assign(
      { tag, text, children: [], props: {}, querySelector: () => null },
      {
        style: {},
        options: [],
        addEventListener() {},
        removeEventListener() {},
      },
    )
  const renderer = createRenderer<Node, Node>({
    setScopeId() {},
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
    change = vi.fn(),
    errors: unknown[] = []
  const app = renderer.createApp(Picker, {
    desktop,
    service: { request, upload: vi.fn(), commons: async () => ({ items: [], hasMore: false }) },
    onChange: change,
  })
  app.config.errorHandler = (e) => errors.push(e)
  app.provide(ssrContextKey, { modules: new Set() })
  app.mount(root)
  cleanups.push(() => app.unmount())
  const nodes = (): Node[] => {
    const visit = (n: Node): Node[] => [n, ...n.children.flatMap(visit)]
    return visit(root)
  }
  const text = (n: Node): string => n.text + n.children.map(text).join('')
  const click = async (label: string) => {
    expect(errors).toEqual([])
    const target = nodes().find((n) => n.props.onClick && (text(n).trim() === label || n.props.name === label))
    expect(target, label).toBeTruthy()
    target!.props.onClick({ stopPropagation() {} })
    await nextTick()
  }
  await nextTick()
  return { nodes, click, change, errors, text }
}
const row = {
  id: 'douyin-1',
  name: '风景',
  url: 'https://p3.douyinpic.com/one',
  thumb: 'https://p3.douyinpic.com/one',
  source: 'douyin',
  type: 1,
  author: '作者',
  sourceUrl: 'https://www.douyin.com/note/123',
}
/** 清空已完成的请求及其 Vue 响应式更新。 */
async function settle() {
  await new Promise((resolve) => setImmediate(resolve))
  await nextTick()
}

it('抖音入口紧随官方壁纸菜单，直接进入且切回官方时恢复自有图库', async () => {
  const request = vi.fn(async (p) =>
    p.action === 'douyin' ? { data: [row], cursor: 0, hasMore: false, tags: [] } : { data: [], count: 0 },
  )
  const view = await mount(request)
  const menu = view.nodes().filter((n) => n.tag === 'li' && n.props.name)
  const officialIndex = menu.findIndex((n) => n.props.name === '官方壁纸')
  expect(menu[officialIndex + 1]?.props.name).toBe('抖音壁纸')
  expect(view.nodes().some((n) => n.props['aria-label'] === '官方壁纸来源')).toBe(false)
  await view.click('抖音壁纸')
  await settle()
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'douyin', cursor: 0 }))
  expect(menu[officialIndex + 1]?.props.class).toContain('active')
  expect(menu[officialIndex]?.props.class).not.toContain('active')
  await view.click('最新')
  await settle()
  const requestCount = request.mock.calls.length
  await view.click('抖音壁纸')
  await settle()
  expect(request).toHaveBeenCalledTimes(requestCount)
  expect(view.nodes().find((n) => n.props['data-xtab-wallpaper-sort'] !== undefined && view.text(n) === '最新')?.props.class).toContain(
    'active',
  )
  await view.click('官方壁纸')
  await settle()
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'official' }))
  expect(view.nodes().some((n) => n.props.class === 'wallpaper-card-name' && view.text(n) === row.name)).toBe(false)
})

it('有管理权限也不能在抖音来源上传或删除，迟到自有图库响应不覆盖抖音', async () => {
  let finish!: (value: unknown) => void
  const request = vi.fn(async (p) =>
    p.action === 'officialPermission'
      ? { admin: true }
      : p.action === 'official'
        ? new Promise((resolve) => {
            finish = resolve
          })
        : p.action === 'douyin'
          ? { data: [row], cursor: 16, hasMore: true, tags: [] }
          : { data: [], count: 0 },
  )
  const view = await mount(request)
  await view.click('官方壁纸')
  await view.click('抖音壁纸')
  await settle()
  finish({ data: [{ id: 'stale', url: 'https://example.com/stale' }], count: 1 })
  await settle()
  expect(view.nodes().some((n) => n.props.class === 'wallpaper-card-name' && view.text(n) === row.name)).toBe(true)
  expect(view.nodes().some((n) => view.text(n) === '上传壁纸' || view.text(n) === '删除')).toBe(false)
  // 「加载更多」按钮已由无限滚动取代，触底滚动继续请求下一页。
  const scroller = view.nodes().find((n) => n.props.onScroll)!
  scroller.props.onScroll({ target: { scrollHeight: 300, scrollTop: 250, clientHeight: 100 } })
  await settle()
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'douyin', cursor: 16 }))
  expect(view.nodes().filter((n) => n.props.class === 'wallpaper-card-name' && view.text(n) === row.name)).toHaveLength(1)
  expect(view.errors).toEqual([])
})

it('应用失败保留当前壁纸，成功后保存实际可用候选地址', async () => {
  const request = vi.fn(async (p) =>
    p.action === 'douyin' ? { data: [row], cursor: 16, hasMore: false, tags: [] } : { data: [], count: 0 },
  )
  const view = await mount(request)
  await view.click('官方壁纸')
  await view.click('抖音壁纸')
  await settle()
  vi.mocked(resolveWallpaperItem).mockRejectedValueOnce(Error('下载失败'))
  // 精确使用卡片的「设为壁纸」文字按钮入口，不触发预览或来源链接。
  const select = view.nodes().find((n) => n.props.class === 'd-image-select' && n.props.onClick)!
  expect(select).toBeTruthy()
  expect(view.text(select)).toBe('设为壁纸')
  // 文字按钮自带文案，去掉原生 title 提示气泡。
  expect(select.props.title).toBeUndefined()
  await select.props.onClick({ stopPropagation() {} })
  await settle()
  expect(view.change).not.toHaveBeenCalled()
  vi.mocked(resolveWallpaperItem).mockResolvedValue({
    item: { id: row.id, name: row.name, src: 'https://p9.douyinpic.com/working', thumb: row.thumb, source: 'douyin', type: 1 },
    media: { src: 'blob:working', thumb: 'blob:thumb', type: 1 },
  })
  vi.mocked(cacheModule.hasPersistedRemoteMedia).mockResolvedValueOnce(false)
  await select.props.onClick({ stopPropagation() {} })
  await settle()
  expect(view.change).not.toHaveBeenCalled()
  await select.props.onClick({ stopPropagation() {} })
  await settle()
  expect(view.change).toHaveBeenCalledTimes(1)
  expect(view.change.mock.calls[0]![0].baseConfig.wallpaper.src).toBe('https://p9.douyinpic.com/working')
  expect(view.errors).toEqual([])
})

it('轮换时间提供指定选项，关闭再开启保留间隔且不覆盖其他壁纸配置', async () => {
  const desktop = createDesktop()
  desktop.baseConfig.wallpaper = { src: 'existing.jpg', mask: 0.4, blur: 7, time: 4, autoCategory: ['nature'] }
  const original = JSON.stringify(desktop)
  const view = await mount(
    vi.fn(async () => ({ data: [], count: 0 })),
    desktop,
  )
  await view.click('参数设置')
  const toggle = () => view.nodes().find((n) => n.tag === 'input' && n.props.type === 'checkbox')!
  const interval = () => view.nodes().find((n) => n.tag === 'select' && n.props['aria-label'] === '轮换时间')!
  expect(toggle().props.checked).toBe(true)
  expect(interval().props.value).toBe(4)
  expect(
    interval()
      .children.filter((n) => n.tag === 'option')
      .map((n) => n.props.value),
  ).toEqual([1, 2, 4, 16, 24])
  expect(view.nodes().some((n) => view.text(n) === '随机壁纸类型')).toBe(false)
  interval().props.onChange({ target: { value: '16' } })
  await nextTick()
  expect(view.change.mock.lastCall?.[0].baseConfig.wallpaper.time).toBe(16)
  toggle().props.onChange({ target: { checked: false } })
  await nextTick()
  expect(toggle().props.checked).toBe(false)
  expect(interval().props.disabled).toBe(true)
  expect(interval().props.value).toBe(16)
  expect(view.change.mock.lastCall?.[0].baseConfig.wallpaper.time).toBe(0)
  toggle().props.onChange({ target: { checked: true } })
  await nextTick()
  expect(toggle().props.checked).toBe(true)
  expect(interval().props.disabled).toBe(false)
  expect(view.change.mock.lastCall?.[0].baseConfig.wallpaper).toEqual({
    src: 'existing.jpg',
    mask: 0.4,
    blur: 7,
    time: 16,
    rotationInterval: 16,
    autoCategory: ['nature'],
  })
  expect(JSON.stringify(desktop)).toBe(original)
  expect(view.errors).toEqual([])
})

it('打开壁纸库默认停在左侧菜单第一项，不再默认进入摄影图库', async () => {
  const request = vi.fn(async (p) =>
    p.action === 'libraries'
      ? {
          libraries: [
            { id: 'lib-color', name: '纯色', source: 'color' },
            { id: 'lib-picsum', name: '摄影图库', source: 'picsum' },
          ],
        }
      : { data: [], count: 0 },
  )
  const view = await mount(request)
  await settle()
  const menu = view.nodes().filter((n) => n.tag === 'li' && n.props.name)
  expect(menu.map((n) => n.props.name)).toEqual(['纯色', '摄影图库', '我的收藏'])
  expect(menu[0]?.props.class).toContain('active')
  expect(menu[1]?.props.class).not.toContain('active')
  expect(request).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'picsum' }))
  expect(view.errors).toEqual([])
})

it('我的收藏合并本人上传壁纸，重复地址只保留收藏记录且上传项不可取消收藏', async () => {
  const request = vi.fn(async (p) => {
    if (p.action === 'favorites')
      return {
        data: [
          {
            _id: 'fav-1',
            raw: 'https://cdn.example/fav.jpg',
            thumb: 'https://cdn.example/fav.jpg',
            name: '收藏壁纸',
            type: 1,
            source: 'wallhaven',
          },
        ],
        count: 1,
      }
    if (p.action === 'mine')
      return {
        items: [
          {
            id: 'u1',
            url: 'https://api.example/xtab/wallpapers/u1.jpg',
            thumb: 'https://api.example/xtab/wallpapers/u1.jpg',
            name: '上传壁纸',
            type: 4,
          },
          { id: 'u2', url: 'https://cdn.example/fav.jpg', thumb: 'https://cdn.example/fav.jpg', name: '重复上传', type: 4 },
        ],
      }
    return { data: [], count: 0 }
  })
  const view = await mount(request)
  await view.click('我的收藏')
  await settle()
  expect(request).toHaveBeenCalledWith(expect.objectContaining({ action: 'mine' }))
  const names = view
    .nodes()
    .filter((n) => n.props.class === 'wallpaper-card-name')
    .map((n) => view.text(n))
  expect(names).toContain('收藏壁纸')
  expect(names).toContain('上传壁纸')
  expect(names).not.toContain('重复上传')
  // 上传项没有收藏记录，不显示取消收藏；只有真实收藏项保留。
  expect(view.nodes().filter((n) => n.props.title === '取消收藏')).toHaveLength(1)
  expect(view.nodes().some((n) => view.text(n) === '上传壁纸' && n.props.onClick)).toBe(true)
  expect(view.errors).toEqual([])
})
