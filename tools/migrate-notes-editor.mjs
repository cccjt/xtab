import { createRequire } from 'node:module'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { referencePath } from './reference-path.mjs'
const require = createRequire(import.meta.url)
const viteRequire = createRequire(require.resolve('vite/package.json'))
const esbuild = viteRequire('esbuild')
const base = referencePath('public/xtab/chunks')
// 一次性提取旧编辑器；账号和上传通过沙箱接口注入，绝不带旧请求实现。
const plugin = {
  name: 'notes-editor-isolation',
  setup(build) {
    build.onResolve({ filter: /^entry$/ }, () => ({ path: 'entry', namespace: 'bridge' }))
    build.onResolve({ filter: /ossClient-BfsOBP7i\.js/ }, () => ({ path: 'upload', namespace: 'bridge' }))
    build.onResolve({ filter: /userInfo-1AiSjoSi\.js/ }, () => ({ path: 'user', namespace: 'bridge' }))
    build.onResolve({ filter: /\.js\?/ }, (args) => ({ path: path.resolve(args.resolveDir || base, args.path.split('?')[0]) }))
    build.onLoad({ filter: /.*/, namespace: 'bridge' }, (args) => {
      if (args.path === 'upload') return { contents: 'export const ossUpload=({file})=>window.xtabNotesUpload(file)', loader: 'js' }
      if (args.path === 'user') return { contents: 'export const useUserInfo=()=>({value:{_id:"local"}})', loader: 'js' }
      return {
        contents: `import Editor from ${JSON.stringify(base + '/tiptap-iMnSy1eP.js')}; import { a8 as createApp, _ as h, s as ref } from ${JSON.stringify(base + '/vendor-vue-QiEyXJYV.js')}; window.xtabNotesEditor={mount(element,initial,onUpdate,props={}){const value=ref(initial||'');let component;const app=createApp({render(){return h(Editor,{...props,ref:node=>component=node,modelValue:value.value,'onUpdate:modelValue':next=>{value.value=next;onUpdate(next)}})}});app.mount(element);return {setContent(next){value.value=next||''},focus(){component?.focus()},getMarkdown(){return component?.getMarkdown()},applyFormat(command,arg){return component?.applyFormat(command,arg)},destroy(){app.unmount()}}}}`,
        loader: 'js',
        resolveDir: base,
      }
    })
    build.onLoad({ filter: /tiptap-iMnSy1eP\.js$/ }, async (args) => {
      let text = await readFile(args.path, 'utf8')
      // 仅移除预加载副作用；实际使用的导入仍由 esbuild 静态跟踪。
      text = text.replace(/import\s*["'][^"']+["'];/g, '').replace('allowBase64:!1,HTMLAttributes', 'allowBase64:!0,HTMLAttributes')
      return { contents: text, loader: 'js', resolveDir: base }
    })
  },
}
await esbuild.build({
  entryPoints: ['entry'],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  minify: true,
  outfile: 'plugins/notes/assets/editor.js',
  plugins: [plugin],
  logLevel: 'info',
})

// 从旧工具类样式中只保留编辑器源码出现的类；弹层位于 body，不能限定祖先节点。
const postcss = viteRequire('postcss')
const selectorParser = viteRequire('postcss-selector-parser')
const original = await readFile(path.join(base, 'tiptap-iMnSy1eP.js'), 'utf8')
const css = postcss.parse(await readFile(path.join(base, '../assets/tailwind-CIMBKJ8D.css'), 'utf8'))
css.walkRules((rule) => {
  const classes = []
  try {
    selectorParser((selectors) => selectors.walkClasses((node) => classes.push(node.value))).processSync(rule.selector)
  } catch {
    rule.remove()
    return
  }
  if (!classes.length || !classes.some((name) => original.includes(name))) rule.remove()
})
css.walkAtRules((rule) => {
  if (rule.nodes && !rule.nodes.length) rule.remove()
})
await writeFile('plugins/notes/assets/editor-utilities.css', css.toString())
