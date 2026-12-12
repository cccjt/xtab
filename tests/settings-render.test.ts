import { referencePath } from '../tools/reference-path.mjs'
import { expect, it } from 'vitest'
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import ts from 'typescript'
import * as vue from 'vue'
// @ts-expect-error 适配生成器为 JavaScript 模块。
import { patchIconSettings } from '../tools/patch-icon-settings.mjs'

// 使用真实 Vue 渲染器执行交付组件，避免仅语法校验遗漏优化子节点里的裸 null。
function renderIcon(source = readFileSync(referencePath('public/xtab/chunks/icon-D1J0ceWc.js'), 'utf8')) {
  const control = { render: () => vue.h('input') }
  const aliases = {
    c: vue.computed,
    H: vue.openBlock,
    I: vue.createElementBlock,
    J: vue.createElementVNode,
    G: vue.Fragment,
    X: vue.renderList,
    _: vue.createVNode,
    $: vue.withCtx,
    M: vue.renderSlot,
    a0: vue.mergeProps,
    K: vue.createTextVNode,
    O: vue.createBlock,
    Z: vue.createCommentVNode,
  }
  const scope = vm.createContext({
    exports: {},
    require: (name: string) =>
      name.includes('vendor-vue')
        ? aliases
        : name.includes('globStorageState')
          ? { a: () => vue.ref({ icon: {} }) }
          : name.includes('vendor-lodash')
            ? { b: structuredClone }
            : { D: control },
  })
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
    config = JSON.parse(readFileSync('src/bootstrap-defaults.json', 'utf8')).baseConfig.icon
  const errors: unknown[] = []
  const app = renderer.createApp(scope.exports.default, { data: config })
  app.config.errorHandler = (error) => errors.push(error)
  app.mount(root)
  const text = (el: Node): string => el.text + el.children.map(text).join('')
  return { errors, text: () => text(root), unmount: () => app.unmount() }
}

it('图标页复用原版开关时按具名导出导入', () => {
  const settings = readFileSync(referencePath('public/xtab/chunks/icon-settings.js'), 'utf8')
  const dswitch = readFileSync(referencePath('public/xtab/chunks/d-switch-CM3806Fi.js'), 'utf8')
  expect(settings).toMatch(/import\s*\{\s*D\s+as\s+Switch\s*\}\s*from\s*'\.\/d-switch-CM3806Fi\.js/)
  expect(settings).not.toMatch(/import\s+Switch\s+from\s*'\.\/d-switch-CM3806Fi\.js/)
  expect(dswitch).toMatch(/export\s*\{[^}]*\bD\b[^}]*\}/)
  expect(dswitch).not.toContain('export default')
})
it('图标设置移除重置入口后仍正常渲染，关闭时不留下损坏的组件树', () => {
  const result = renderIcon()
  expect(result.errors).toEqual([])
  expect(result.text()).toContain('图标最大宽度')
  expect(result.text()).toContain('名称颜色')
  expect(result.text()).not.toContain('重置图标布局')
  expect(() => result.unmount()).not.toThrow()
  expect(result.errors).toEqual([])
})

// 重现原始按钮与旧补丁裸 null 两条输入，重新生成也必须保持可渲染且没有重复重置入口。
it.each(['null', 'p("div",{onClick:z,class:"setting-panel ac mt10",style:{padding:"0px 16px",color:"#ff5a5d"}},"重置图标布局")'])(
  '生成器处理旧占位 %s，重复运行保持幂等',
  async (placeholder) => {
    const directory = mkdtempSync(path.join(tmpdir(), 'xtab-settings-'))
    try {
      mkdirSync(path.join(directory, 'chunks'))
      const file = path.join(directory, 'chunks/icon-D1J0ceWc.js')
      const source = readFileSync(referencePath('public/xtab/chunks/icon-D1J0ceWc.js'), 'utf8').replace(
        ',g("",!0)]))}});export{k as default};',
        ',' + placeholder + ']))}});export{k as default};',
      )
      writeFileSync(file, source)
      await patchIconSettings(directory)
      const result = renderIcon(readFileSync(file, 'utf8'))
      expect(result.errors).toEqual([])
      expect(result.text()).toContain('图标最大宽度')
      expect(result.text()).not.toContain('重置图标布局')
      result.unmount()
      const generated = readFileSync(file, 'utf8')
      await patchIconSettings(directory)
      expect(readFileSync(file, 'utf8')).toBe(generated)
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  },
)
