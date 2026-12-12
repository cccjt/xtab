import { referencePath } from '../tools/reference-path.mjs'
import { expect, it } from 'vitest'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import ts from 'typescript'
import * as vue from 'vue'
// @ts-expect-error 适配生成器为 JavaScript 模块。
import { patchSearchSettings } from '../tools/patch-search-settings.mjs'

// 用真实 Vue 渲染器执行交付组件，确认删除子节点后模板数组仍然有效。
function renderSearch() {
  const control = {
    props: { title: String, modelValue: {} },
    render() {
      return vue.h('div', String((this as { title?: string }).title || ''))
    },
  }
  const aliases = {
    H: vue.openBlock,
    I: vue.createElementBlock,
    Q: vue.createStaticVNode,
    J: vue.createElementVNode,
    _: vue.createVNode,
    u: vue.unref,
    G: vue.Fragment,
    X: vue.renderList,
    d: vue.ref,
    Z: vue.createCommentVNode,
    $: vue.withCtx,
  }
  const scope = vm.createContext({
    exports: {},
    require: (name: string) => {
      if (name.includes('vendor-vue')) return aliases
      if (name.includes('d-switch') || name.includes('d-slider')) return { D: control }
      if (name.includes('tailwind')) return { _: vue.defineComponent }
      if (name.includes('overlay')) return { checkAuthorized: () => {}, isOverlayEnabled: () => false, enableOverlay: () => {} }
      return {}
    },
  })
  const source = readFileSync(referencePath('public/xtab/chunks/search-CVdFS_gd.js'), 'utf8')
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
  const app = renderer.createApp(scope.exports.default, { data: { show: true, history: false, height: 46, radius: 23, bgColor: 0.5 } })
  app.config.errorHandler = (error) => errors.push(error)
  app.mount(root)
  const text = (el: Node): string => el.text + el.children.map(text).join('')
  return { errors, text: () => text(root) }
}

// 翻译与全局页签搜索依赖的原版在线能力已停用，设置与搜索入口必须一起消失，避免出现无法生效的开关。
it('搜索设置不再提供翻译与全局页签搜索，搜索栏也移除翻译入口', () => {
  const settings = readFileSync(referencePath('public/xtab/chunks/search-CVdFS_gd.js'), 'utf8')
  for (const text of ['关闭翻译', '开启全局页签搜索', '默认翻译']) expect(settings).not.toContain(text)
  const suggest = readFileSync(referencePath('public/xtab/chunks/SuggestPanel-0YgyQZR7.js'), 'utf8')
  expect(suggest).not.toContain('showTranslateRow')
  const main = readFileSync(referencePath('public/xtab/chunks/main-Cup55hnY.js'), 'utf8')
  expect(main).not.toContain('translateHide')
  expect(main).not.toContain('showTranslateRow')
  expect(main).not.toContain('开启全局页签搜索')
  expect(main).toContain('s=S(()=>-1),u=S(()=>({}))')
  expect(main).toContain('r&&r.preventDefault(),n.saveSearchHistory(a);const m=a;c.value&&')
  const rendered = renderSearch()
  expect(rendered.errors).toEqual([])
  expect(rendered.text()).toContain('显示搜索栏')
  expect(rendered.text()).toContain('搜索历史')
  for (const text of ['关闭翻译', '开启全局页签搜索', '默认翻译']) expect(rendered.text()).not.toContain(text)
})

// 搜索引擎弹窗必须展示已添加项，并从本地资源加载图标，避免自建后端下列表为空或破图。
it('搜索引擎弹窗显示已添加项并使用本地图标', () => {
  for (const name of ['SearchEngineList-C8zXxUNM.js', 'searchList-BtdDivFn.js']) {
    const code = readFileSync(referencePath(`public/xtab/chunks/${name}`), 'utf8')
    expect(code).toContain('searchListDefaults')
    expect(code).toContain('searchListCurrent')
  }
  const picker = readFileSync(referencePath('public/xtab/chunks/SearchEnginePicker-KGlHNtGr.js'), 'utf8')
  expect(picker).not.toContain('${y(o)}xtab/search/')
  expect(picker).toContain('/xtab/search/custom.svg')
  for (const name of ['baidu', 'bing', '360', 'custom'])
    expect(existsSync(referencePath(`public/xtab/search/${name}.svg`)), name).toBe(true)
})

// 重新生成参考包后会再次执行补丁，已处理的产物必须保持原样。
it('重复执行搜索设置补丁保持幂等', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'xtab-search-'))
  try {
    mkdirSync(path.join(directory, 'chunks'))
    const files = [
      'search-CVdFS_gd.js',
      'SuggestPanel-0YgyQZR7.js',
      'main-Cup55hnY.js',
      'SearchEnginePicker-KGlHNtGr.js',
      'searchList-BtdDivFn.js',
      'SearchEngineList-C8zXxUNM.js',
    ]
    for (const name of files) copyFileSync(path.join(referencePath('public/xtab/chunks'), name), path.join(directory, 'chunks', name))
    const before = files.map((name) => readFileSync(path.join(directory, 'chunks', name), 'utf8'))
    await patchSearchSettings(directory)
    expect(files.map((name) => readFileSync(path.join(directory, 'chunks', name), 'utf8'))).toEqual(before)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
