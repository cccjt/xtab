import { expect, it } from 'vitest'
import vm from 'node:vm'
import fs from 'node:fs'

// 运行实际独立源码，存储校验复用正式规则，模拟失败而不是重复实现业务。
class Element {
  children: Element[] = []
  attributes: Record<string, string> = {}
  style: Record<string, string> = {}
  textContent = ''
  className = ''
  value = ''
  checked = false
  hidden = false
  disabled = false
  files: any[] = []
  onclick?: Function
  onchange?: Function
  oninput?: Function
  onkeydown?: Function
  constructor(public tag: string) {}
  setAttribute(key: string, value: string) {
    this.attributes[key] = value
  }
  append(...nodes: Element[]) {
    this.children.push(...nodes)
  }
  replaceChildren(...nodes: Element[]) {
    this.children = nodes
  }
  focus() {}
}
async function run(id: string, stored: any = {}, reject = false) {
  const path = '../native/panda-extras.js'
  const { PANDA_EXTRAS } = await import(path)
  const template = PANDA_EXTRAS.find((t: any) => t.id === id),
    root = new Element('main'),
    stores: any = structuredClone(stored),
    opened: string[] = []
  const model = vm.createContext({ URL, TextEncoder })
  vm.runInContext(
    fs.readFileSync('native/script-model.js', 'utf8').replaceAll('export function', 'function').replaceAll('export const', 'const'),
    model,
  )
  const parsedDocuments: string[] = []
  const ctx = vm.createContext({
    root,
    TextEncoder,
    URL,
    GM_info: { name: template.name, data: {} },
    GM_addStyle: () => {},
    GM_getValue: (key: string, fallback: any) => (Object.hasOwn(stores, key) ? structuredClone(stores[key]) : fallback),
    GM_setValue: (key: string, value: any) => {
      if (reject) throw Error('模拟存储失败')
      const next = model.widgetStorage({ ...stores, [key]: value })
      Object.assign(stores, next)
    },
    GM_deleteValue: (key: string) => delete stores[key],
    GM_openURL: (url: string) => opened.push(url),
    document: { createElement: (tag: string) => new Element(tag) },
    DOMParser: class {
      parseFromString(raw: string) {
        parsedDocuments.push(raw)
        return {
          body: {
            textContent: raw
              .replace(/^<body>/, '')
              .replaceAll('&amp;', '&')
              .replaceAll('&lt;', '<')
              .replaceAll('&gt;', '>'),
          },
        }
      }
    },
    setInterval: () => 0,
    setTimeout: () => 0,
  })
  vm.runInContext(template.source, ctx, { timeout: 1000 })
  const all = (): Element[] => {
    const walk = (n: Element): Element[] => [n, ...n.children.flatMap(walk)]
    return walk(root)
  }
  const button = (text: string) => {
    const found = all().find((n) => n.tag === 'button' && n.textContent === text)
    if (!found) throw Error('缺少按钮 ' + text)
    return found
  }
  const field = (label: string) => all().find((n) => n.attributes['aria-label'] === label)!
  return { root, stores, opened, all, button, field, parsedDocuments }
}
it('十种扩展是可初始化、可编辑且不依赖网络的独立脚本', async () => {
  const path = '../native/panda-extras.js'
  const { PANDA_EXTRAS } = await import(path)
  expect(PANDA_EXTRAS).toHaveLength(10)
  for (const t of PANDA_EXTRAS) {
    expect(t.source.length).toBeLessThan(50000)
    expect(t.source).not.toMatch(/\bfetch\s*\(|\bimport\s*\(/)
    const r = await run(t.id)
    expect(r.root.children.length).toBeGreaterThan(0)
  }
})
it('木鱼点击持久化，存储失败不提前改变计数', async () => {
  const r = await run('pandaWoodfish')
  r.button('敲一下').onclick!()
  expect(r.stores.state.total).toBe(1)
  const failed = await run('pandaWoodfish', {}, true)
  failed.button('敲一下').onclick!()
  expect(failed.stores.state).toBeUndefined()
  expect(failed.all().some((n) => n.textContent.includes('保存失败'))).toBe(true)
})
it('打卡切换和管理持久化，热图包含 56 天', async () => {
  const r = await run('pandaHabits')
  expect(r.all().filter((n) => n.attributes['data-day'])).toHaveLength(56)
  const box = r.field('阅读 今日打卡')
  box.checked = true
  box.onchange!()
  expect(Object.values(r.stores.state.days)[0]).toEqual([r.stores.state.items[0].id])
  r.button('管理').onclick!()
  r.field('新习惯').value = '散步'
  r.button('添加习惯').onclick!()
  expect(r.stores.state.items.some((i: any) => i.name === '散步')).toBe(true)
})
it('单词练习只在正确拼写时记录，支持编辑词库', async () => {
  const r = await run('pandaWords')
  r.button('拼写练习').onclick!()
  r.field('拼写单词').value = 'wrong'
  r.button('检查').onclick!()
  expect(r.stores.state).toBeUndefined()
  r.field('拼写单词').value = 'serendipity'
  r.button('检查').onclick!()
  expect(r.stores.state.practiced).toBe(1)
  r.button('词库').onclick!()
  r.field('自定义词库').value = 'calm | 平静'
  r.button('保存词库').onclick!()
  expect(r.stores.state.words).toEqual([['calm', '平静']])
})
it('链接拒绝执行协议、允许增改删普通网页', async () => {
  const r = await run('pandaLinks')
  r.button('+').onclick!()
  r.field('名称').value = '恶意'
  r.field('网址').value = 'javascript:alert(1)'
  r.button('保存').onclick!()
  expect(r.stores.state).toBeUndefined()
  r.field('名称').value = '文档'
  r.field('网址').value = 'https://example.com/docs'
  r.button('保存').onclick!()
  expect(r.stores.state.items).toHaveLength(1)
  r.button('文档').onclick!()
  expect(r.opened).toEqual(['https://example.com/docs'])
  r.button('编辑 文档').onclick!()
  r.button('删除').onclick!()
  expect(r.stores.state.items).toHaveLength(0)
})
it('随机结果和候选项保存；熄灯与五子棋真实落子并可撤销', async () => {
  const random = await run('pandaRandom')
  random.button('掷骰子').onclick!()
  expect(random.stores.state.result).toMatch(/^[1-6] · [1-6]$/)
  const game = await run('pandaGames')
  game.button('灯 1').onclick!()
  expect(game.stores.state.moves).toBe(1)
  const board = await run('pandaBoard')
  board.button('落子 1,1').onclick!()
  expect(board.stores.state.history).toHaveLength(2)
  board.button('悔棋').onclick!()
  expect(board.stores.state.history).toHaveLength(0)
})
it('TXT 导入保留正文与进度，拒绝超限文件', async () => {
  const r = await run('pandaBooks')
  r.field('导入 TXT').files = [{ name: 'test.txt', size: 400, text: async () => '章节文字'.repeat(100) }]
  await r.field('导入 TXT').onchange!()
  expect(r.stores.state.books).toHaveLength(1)
  r.button('test').onclick!()
  r.button('下一页').onclick!()
  expect(r.stores.state.books[0].page).toBe(1)
  const before = JSON.stringify(r.stores)
  r.button('书架').onclick!()
  r.field('导入 TXT').files = [{ name: 'large.txt', size: 13000, text: async () => '' }]
  await r.field('导入 TXT').onchange!()
  expect(JSON.stringify(r.stores)).toBe(before)
})
it('书签导入去重并拒绝危险协议，非锚点 HTML 不进入 DOM', async () => {
  const r = await run('pandaBookmarks'),
    raw =
      '<img src="https://tracker.invalid/a"><A HREF="https://example.com/?a=1&amp;b=2">开发 &amp; 文档</A><a href="javascript:alert(1)">坏书签</a><A HREF="https://example.com/?a=1&amp;b=2">重复</A>'
  r.field('导入浏览器书签').files = [{ name: 'bookmarks.html', size: raw.length, text: async () => raw }]
  await r.field('导入浏览器书签').onchange!()
  expect(r.stores.state.items).toHaveLength(1)
  expect(r.stores.state.items[0]).toMatchObject({ name: '开发 & 文档', url: 'https://example.com/?a=1&b=2' })
  expect(r.parsedDocuments.join('')).not.toContain('<img')
  r.field('搜索书签').value = '未匹配'
  r.field('搜索书签').oninput!()
  expect(r.all().some((n) => n.textContent === '没有匹配的书签')).toBe(true)
})
it('组件存储上限提升后，超过 16 KiB 的词库仍能正常保存', async () => {
  const words = await run('pandaWords')
  words.button('词库').onclick!()
  words.field('自定义词库').value = Array(100)
    .fill('vocabulary | ' + '释'.repeat(100))
    .join('\n')
  words.button('保存词库').onclick!()
  expect(words.stores.state.words).toHaveLength(100)
  expect(words.stores.state.words[0][1]).toBe('释'.repeat(100))
})
it('超过 256 KiB 时拒绝写入并保留已保存的书架数据', async () => {
  const big = { state: { books: [{ id: 'big', name: 'big.txt', text: '文'.repeat(90000), page: 0 }] } }
  const r = await run('pandaBooks', big)
  const upload = async (name: string) => {
    r.field('导入 TXT').files = [{ name, size: 9000, text: async () => '文'.repeat(3000) }]
    await r.field('导入 TXT').onchange!()
  }
  const before = JSON.stringify(r.stores)
  await upload('first.txt')
  expect(JSON.stringify(r.stores)).toBe(before)
  expect(r.all().some((n) => n.textContent.includes('256 KiB'))).toBe(true)
  r.button('big.txt').onclick!()
  expect(r.all().some((n) => n.textContent.startsWith('文文文'))).toBe(true)
})
it('五子棋 AI 优先完成五连、其次阻挡；刷新与失败保存保留旧局面', async () => {
  const win = await run('pandaBoard', { state: { history: [0, 9, 1, 10, 2, 11, 30, 12] } })
  win.button('落子 4,1').onclick!()
  expect(win.stores.state.history.at(-1)).toBe(13)
  expect(win.all().some((n) => n.textContent === '电脑获胜')).toBe(true)
  const block = await run('pandaBoard', { state: { history: [0, 20, 1, 21, 2, 40] } })
  block.button('落子 4,1').onclick!()
  expect(block.stores.state.history.at(-1)).toBe(4)
  const restored = await run('pandaBoard', block.stores)
  expect(restored.all().filter((n) => n.className.includes('stone'))).toHaveLength(8)
  const failed = await run('pandaBoard', { state: { history: [] } }, true)
  failed.button('落子 1,1').onclick!()
  expect(failed.stores.state.history).toHaveLength(0)
  expect(failed.all().filter((n) => n.className.includes('stone'))).toHaveLength(0)
})
