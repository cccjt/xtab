import { referencePath } from '../tools/reference-path.mjs'
import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import * as vue from 'vue'

// 外观分组必须由桌面外观页以 themeOnly 复用，顺序在时间与搜索栏之前。
it('桌面外观页首位渲染主题外观，并传入 themeOnly', () => {
  const theme = {
    props: ['themeOnly', 'data'],
    render() {
      return vue.h('div', `主题外观:${(this as { themeOnly?: boolean }).themeOnly}`)
    },
  }
  const child = {
    render() {
      return vue.h('div', '子设置')
    },
  }
  const scope = vm.createContext({
    exports: {},
    require: (name: string) => {
      if (name.includes('vendor-vue')) return { _: vue.h }
      if (name.includes('wallpaper-Bj-bbvdk')) return { default: theme }
      return { default: child }
    },
  })
  const source = readFileSync(referencePath('public/xtab/chunks/appearance-settings.js'), 'utf8')
  vm.runInContext(
    ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText,
    scope,
  )
  type Node = { text: string; children: Node[]; parent?: Node }
  const node = (text = ''): Node => ({ text, children: [] })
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
    patchProp() {},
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
    insertStaticContent(text, parent, anchor) {
      const el = node(text)
      el.parent = parent
      const index = anchor ? parent.children.indexOf(anchor) : -1
      if (index < 0) parent.children.push(el)
      else parent.children.splice(index, 0, el)
      return [el, el]
    },
  })
  const root = node(),
    errors: unknown[] = []
  const app = renderer.createApp(scope.exports.default, { data: { time: {}, search: {} } })
  app.config.errorHandler = (error) => errors.push(error)
  app.mount(root)
  const text = (el: Node): string => el.text + el.children.map(text).join('')
  const content = text(root)
  expect(errors).toEqual([])
  expect(content).toContain('主题外观:true')
  expect(content.indexOf('主题外观')).toBeLessThan(content.indexOf('时间 / 日期'))
  expect(content.indexOf('时间 / 日期')).toBeLessThan(content.indexOf('搜索栏'))
})

// 壁纸页用同一组件按 themeOnly 隐藏主题外观，只保留壁纸、遮罩与自动轮换。
it('壁纸设置移除主题外观，侧边栏分类副标题同步', () => {
  const wall = readFileSync(referencePath('public/xtab/chunks/wallpaper-Bj-bbvdk.js'), 'utf8')
  expect(wall).toContain('themeOnly:{type:Boolean,default:!1}')
  expect(wall).toContain('g(async function(){if(d.themeOnly)return;')
  expect(wall).toContain('d.themeOnly?x("div",$,')
  expect(wall).toContain('d.themeOnly?E("",!0):x("div",L,[')
  expect(wall).toContain('d.themeOnly?E("",!0):x("div",T,[')
  const sidebar = readFileSync(referencePath('public/xtab/chunks/index-Bx-SdUO7.js'), 'utf8')
  expect(sidebar).toContain('name:"桌面外观",p:"主题、时间与搜索栏"')
  expect(sidebar).toContain('name:"壁纸设置",p:"壁纸、遮罩与轮换"')
})
