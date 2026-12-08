import { afterEach, expect, it, vi } from 'vitest'
import * as vue from 'vue'
// @ts-expect-error 交付适配组件使用 JavaScript。
import { createOfficialWallpaper } from '../native/official-wallpaper.js'

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  vi.unstubAllGlobals()
})
type Node = { text: string; children: Node[]; props: Record<string, any>; parent?: Node }
const item = { _id: '0123456789abcdef0123456789abcdef', name: '演示', url: '/video', thumb: '/cover', createTime: '2026-12-07 12:00:00' }

/** 真实 Vue 渲染移回 native 的组件，宿主和文件选择器均为隔离替身。 */
async function mount(permission: Promise<{ admin: boolean }>) {
  const service = vi.fn((_: string, params: { action: string }) =>
    params.action === 'officialPermission' ? permission : Promise.resolve({}),
  )
  const upload = vi.fn().mockResolvedValue({}),
    confirm = vi.fn().mockResolvedValue(undefined),
    reload = vi.fn(),
    errors: unknown[] = []
  const inputs: any[] = []
  vi.stubGlobal('window', { __XTAB_SERVICE: service, __XTAB_UPLOAD: upload })
  vi.stubGlobal('document', {
    createElement: () => {
      const input = { click: vi.fn(), files: [] }
      inputs.push(input)
      return input
    },
  })
  const List = vue.defineComponent({
    setup(_props, { slots, expose }) {
      expose({ reload })
      return () => vue.h('section', slots.default?.({ row: item }))
    },
  })
  const Card = vue.defineComponent({
    props: ['src', 'thumb'],
    setup: (props) => () => vue.h('video', { src: props.src, poster: props.thumb }),
  })
  const component = createOfficialWallpaper({
    Q: (component: any, extra: [string, unknown][]) => Object.assign(component, Object.fromEntries(extra)),
    f: vue.ref,
    Ie: { get: vi.fn() },
    ne: vi.fn(),
    ie: { confirm },
    h: vue.openBlock,
    y: vue.createElementBlock,
    w: vue.createElementVNode,
    D: vue.normalizeClass,
    L: vue.createCommentVNode,
    x: vue.createVNode,
    ke: List,
    C: vue.withCtx,
    lo: Card,
    $: vue.toDisplayString,
  })
  const node = (text = ''): Node => ({ text, children: [], props: {} })
  const renderer = vue.createRenderer<Node, Node>({
    createElement: () => node(),
    createText: node,
    createComment: () => node(),
    setText: (el, text) => {
      el.text = text
    },
    setElementText: (el, text) => {
      el.text = text
      el.children = []
    },
    patchProp: (el, key, _previous, next) => {
      el.props[key] = next
    },
    parentNode: (el) => el.parent || null,
    nextSibling: (el) => el.parent?.children[el.parent.children.indexOf(el) + 1] || null,
    insert(el, parent, anchor) {
      el.parent = parent
      const index = anchor ? parent.children.indexOf(anchor) : -1
      if (index < 0) parent.children.push(el)
      else parent.children.splice(index, 0, el)
    },
    remove(el) {
      if (el.parent) el.parent.children.splice(el.parent.children.indexOf(el), 1)
    },
    insertStaticContent(text, parent) {
      const el = node(text)
      el.parent = parent
      parent.children.push(el)
      return [el, el]
    },
  })
  const root = node(),
    app = renderer.createApp(component)
  app.config.errorHandler = (error) => errors.push(error)
  app.mount(root)
  unmounts.push(() => app.unmount())
  await Promise.resolve()
  await vue.nextTick()
  const flatten = (el: Node): Node[] => [el, ...el.children.flatMap(flatten)]
  return { nodes: () => flatten(root), errors, inputs, service, upload, confirm, reload }
}

it('管理员可见上传和删除入口，保留视频封面与上传日期，操作后刷新列表', async () => {
  const view = await mount(Promise.resolve({ admin: true }))
  expect(view.errors).toEqual([])
  expect(view.nodes().some((node) => node.props.src === item.url && node.props.poster === item.thumb)).toBe(true)
  expect(view.nodes().some((node) => node.text === '2026-12-07')).toBe(true)
  view
    .nodes()
    .find((node) => node.text === '上传壁纸')!
    .props.onClick()
  const video = new File(['video'], 'demo.mp4', { type: 'video/mp4' }),
    cover = new File(['image'], 'cover.jpg', { type: 'image/jpeg' })
  view.inputs[0].files = [video]
  view.inputs[0].onchange()
  view.inputs[1].files = [cover]
  view.inputs[1].onchange()
  await Promise.resolve()
  expect(view.upload).toHaveBeenCalledWith(video, { kind: 'official', name: 'demo', cover })
  expect(view.reload).toHaveBeenCalledWith(true)
  view
    .nodes()
    .find((node) => node.text === '删除')!
    .props.onClick({ stopPropagation: vi.fn() })
  expect(view.confirm).toHaveBeenCalledTimes(1)
  await Promise.resolve()
  await Promise.resolve()
  expect(view.service).toHaveBeenCalledWith('wallpaper', { action: 'officialDelete', id: item._id })
  expect(view.reload).toHaveBeenCalledTimes(2)
  expect(view.errors).toEqual([])
})

it.each(['guest', 'error'])('非管理员或权限服务失败时保持可读列表：%s', async (mode) => {
  const view = await mount(mode === 'guest' ? Promise.resolve({ admin: false }) : Promise.reject(Error('离线')))
  expect(view.errors).toEqual([])
  expect(view.nodes().some((node) => node.props.src === item.url)).toBe(true)
  expect(view.nodes().some((node) => ['上传壁纸', '删除'].includes(node.text))).toBe(false)
  expect(view.upload).not.toHaveBeenCalled()
})
