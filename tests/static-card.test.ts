import { expect, it } from 'vitest'
import { validateStaticCard, validateStaticAction, renderStaticCard, createStaticCardCache, snapshotStaticCard } from '../native/static-card.js'
const card = (tree: any) => ({ width: 200, height: 120, theme: 'light', tree })
it('缓存保存声明式榜单；采集器修订后保留旧图作封面，不执行旧动作', () => {
 const values = new Map<string,string>()
 const storage = {getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>values.set(k,v),removeItem:(k:string)=>values.delete(k),key:(i:number)=>[...values.keys()][i],get length(){return values.size}}
 const cache=createStaticCardCache(storage)
 const tabs={active:'a',boards:[{id:'a',label:'百度',items:[{title:'头条',url:'https://example.com/'}]}]}
 expect(cache.write('news',{card:card({tag:'div',children:['新闻']}),tabs,action:{type:'detail'}},cache.begin('news'))).toBe(true)
 expect(cache.read('news')?.tabs).toEqual(tabs)
 const key=[...values.keys()][0],old=JSON.parse(values.get(key)!);delete old.rendererVersion;values.set(key,JSON.stringify(old))
 expect(cache.read('news')).toMatchObject({mode:'cover',card:{image:expect.any(String)}})
})
it('网格居中样式在受控图片中保留', () => {
 const result=snapshotStaticCard(card({tag:'div',style:{display:'grid','justify-items':'center','justify-self':'end'},children:['云盘']}))
 expect(result).not.toBeNull()
 expect(decodeURIComponent(result!.image!)).toContain('justify-items:center;justify-self:end')
})
it('拒绝脚本、事件、外链、越界定位和 CSS 资源，不把文本当 HTML', () => {
  for (const tree of [
    { tag: 'script', children: ['bad()'] }, { tag: 'iframe' }, { tag: 'foreignObject' },
    { tag: 'img', attrs: { onerror: 'bad()' } }, { tag: 'a', attrs: { href: 'https://example.com' } },
    { tag: 'div', style: { position: 'fixed' } }, { tag: 'div', style: { background: 'url(https://example.com)' } },
    { tag: 'input', attrs: { type: 'password' } }, { tag: 'div', attrs: { contenteditable: 'true' } },
  ]) expect(validateStaticCard(card(tree))).toBeNull()
  const safe = validateStaticCard(card({ tag: 'div', children: ['<img onerror=bad()>'] }))!
  const doc: any = { createElement: (tag: string) => ({ tag, style: { setProperty() {} }, setAttribute() {}, children: [] as any[], append(node: any) { this.children.push(node) } }), createTextNode: (text: string) => ({ text }) }
  const root: any = { ownerDocument: doc, children: [], replaceChildren(...nodes: any[]) { this.children = nodes } }
  const clear = renderStaticCard(root, safe)
  expect(root.children[0].tag).toBe('img')
  expect(decodeURIComponent(root.children[0].src)).toContain('&lt;img onerror=bad()&gt;')
  clear(); expect(root.children).toEqual([])
})
it('严格计算 UTF-8、节点与深度，拒绝任意动作代码', () => {
  expect(validateStaticCard(card({ tag: 'div', children: ['中'.repeat(90000)] }))).toBeNull()
  expect(validateStaticCard(card({ tag: 'div', children: Array(500).fill('x') }))).toBeNull()
  let tree: any = 'x'; for (let i = 0; i < 26; i++) tree = { tag: 'div', children: [tree] }
  expect(validateStaticCard(card(tree))).toBeNull()
  expect(validateStaticAction({ type: 'page', route: 'today' })).toEqual({ type: 'page', route: 'today' })
  expect(() => validateStaticAction({ type: 'eval', code: 'bad()' })).toThrow()
  expect(() => validateStaticAction({ type: 'page', route: 'x', onclick: 'bad()' })).toThrow()
  expect(validateStaticAction({ type: 'url', url: 'https://www.bilibili.com/#xtab' })).toEqual({ type: 'url', url: 'https://www.bilibili.com/#xtab' })
  for (const url of ['javascript:alert(1)', 'data:text/html,test', 'https://user:pass@example.com']) expect(() => validateStaticAction({ type: 'url', url })).toThrow()
})
it('显示缓存隔离身份、过期代次不能覆盖，容量受限且存储失败保留旧值', () => {
  const values = new Map<string, string>()
  const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v) }, removeItem: (k: string) => { values.delete(k) }, key: (i: number) => [...values.keys()][i], get length() { return values.size } }
  const cache = createStaticCardCache(storage)
  const record = { card: card({ tag: 'div', children: ['晴'] }), action: { type: 'detail' }, nextRefreshAt: 123 }
  const first = cache.begin('alice:weather:city1'), newer = cache.begin('alice:weather:city1')
  expect(cache.write('alice:weather:city1', record, first)).toBe(false)
  expect(cache.write('alice:weather:city1', record, newer)).toBe(true)
  expect(cache.read('bob:weather:city1')).toBeNull()
  expect(cache.read('alice:weather:city2')).toBeNull()
  for (let i = 0; i < 30; i++) { const key = 'item' + i; cache.write(key, record, cache.begin(key)) }
  expect(values.size).toBeLessThanOrEqual(24)
  const before = cache.read('item29')
  storage.setItem = () => { throw Error('quota') }
  expect(cache.write('item29', record, cache.begin('item29'))).toBe(false)
  expect(cache.read('item29')).toEqual(before)
})

it('首屏可同步读取同账号和源码的最近显示，配置确认后仍按完整身份取数', () => {
  const values = new Map<string, string>()
  const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v) }, removeItem: (k: string) => { values.delete(k) }, key: (i: number) => [...values.keys()][i], get length() { return values.size } }
  const cache = createStaticCardCache(storage), identity = ['alice', 'weather', 'source1', 'light', 'city1', 'package1']
  const key = JSON.stringify(identity), record = { card: card({ tag: 'div', children: ['上次天气'] }), mode: 'cover' }
  expect(cache.write(key, record, cache.begin(key))).toBe(true)
  expect(cache.findLatest([...identity.slice(0, 4), '', 'package1'])?.record.mode).toBe('cover')
  expect(cache.read(JSON.stringify([...identity.slice(0, 4), 'city2', 'package1']))).toBeNull()
  for (const index of [0, 1, 2, 3, 5]) {
    const other = [...identity]; other[index] = 'different'
    expect(cache.findLatest(other)).toBeNull()
  }
})

it('月历重复样式只存一份，经过校验和缓存仍保持紧凑，非法样式引用拒绝', () => {
  const style = { 'font-family': 'x'.repeat(900), 'font-variant': 'y'.repeat(900), color: 'rgb(20, 20, 20)' }
  const source = { ...card({ tag: 'div', children: Array.from({length: 200}, (_, i) => ({ tag: 'span', style: 0, children: [String(i)] })) }), styles: [style] }
  const safe = validateStaticCard(source)
  expect(safe).not.toBeNull()
  expect(JSON.stringify(safe).length).toBeLessThan(50000)
  expect(validateStaticCard(safe)).toEqual(safe)
  for (const index of [-1, 9]) expect(validateStaticCard({...source, tree: {tag:'div',style:index}})).toBeNull()
})

// 图片只经 img 解码，缓存不保存可在宿主运行的组件节点。
it('首屏保存独立图片并只创建一个 img，保留文字和原生按钮排版', () => {
  const image=snapshotStaticCard(card({tag:'button',children:['<img onerror=bad()>']}))!
  expect(image.image).toMatch(/^data:image\/svg\+xml;charset=utf-8,/)
  expect(image.tree).toBeUndefined()
  const xml=decodeURIComponent(image.image!.split(',').slice(1).join(','))
  expect(xml).toContain('<button')
  expect(xml).toContain('&lt;img onerror=bad()&gt;')
  expect(validateStaticCard(image)).toEqual(image)
  const nodes:any[]=[]
  const doc:any={createElement:(tag:string)=>{const n={tag,style:{setProperty(){}},setAttribute(){}};nodes.push(n);return n}}
  const root:any={ownerDocument:doc,replaceChildren(){}}
  renderStaticCard(root,image)
  expect(nodes).toHaveLength(1)
  expect(nodes[0]).toMatchObject({tag:'img',src:image.image,draggable:false})
  expect(snapshotStaticCard(card({tag:'script',children:['bad()']}))).toBeNull()
  expect(validateStaticCard({...image,image:'https://example.com/card.svg'})).toBeNull()
})

// 业务文本里的 XML 非法字符不能让图片缓存变成破图，合法换行和 emoji 保留。
it('图片序列化替换 XML 非法字符与孤立代理项，保留合法 Unicode', () => {
  const image=snapshotStaticCard(card({tag:'div',children:['a\u0000b\u000bc\ud800d\uffff\n晴😀']}))!
  const xml=decodeURIComponent(image.image!.slice(image.image!.indexOf(',')+1))
  expect(xml).toContain('a�b�c�d�\n晴😀')
})

// 卡片内嵌字体必须随图片保存，否则字体回退改变文字宽度。
it('图片保留有上限的内嵌字体，拒绝外站字体和 CSS 注入', () => {
 const font={family:'HarmonyOS_Sans',src:'data:font/woff;base64,AAAA',weight:'normal',style:'normal',stretch:'normal'}
 const value={...card({tag:'div',children:['日历']}),fonts:[font]}
 expect(validateStaticCard(value)?.fonts).toEqual([font])
 expect(decodeURIComponent(snapshotStaticCard(value)!.image!)).toContain('@font-face{font-family:&quot;HarmonyOS_Sans&quot;;src:url(&quot;data:font/woff;base64,AAAA&quot;)')
 for(const bad of [{...font,src:'https://example.com/font.woff'},{...font,family:'x";color:red'},{...font,src:'data:font/woff;base64,'+'A'.repeat(66000)}])expect(validateStaticCard({...value,fonts:[bad]})).toBeNull()
})
