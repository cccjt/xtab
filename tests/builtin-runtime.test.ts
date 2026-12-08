import { expect, it } from 'vitest'
import vm from 'node:vm'
import fs from 'node:fs'
const modulePath = '../native/builtin-scripts.js'
// 最小 DOM 运行真实模板源码，覆盖迁移字段与交互，不重新实现组件逻辑。
class Element {
  children: Element[] = []
  attributes: Record<string, string> = {}
  style: Record<string, string> = {}
  textContent = ''
  className = ''
  hidden = false
  checked = false
  type = ''
  private text = ''
  onclick?: Function
  onchange?: Function
  oninput?: Function
  onkeydown?: Function
  onsubmit?: Function
  constructor(public tag: string) {}
  set value(value: string) {
    this.text = this.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(value) ? '' : value
  }
  get value() {
    return this.text
  }
  setAttribute(key: string, value: string) {
    this.attributes[key] = value
    if (key === 'type') this.type = value
  }
  append(...items: Element[]) {
    this.children.push(...items)
  }
  replaceChildren(...items: Element[]) {
    this.children = items
  }
  focus() {}
  getContext() {
    return { clearRect() {}, fillRect() {} }
  }
}
async function run(id: string, data: any = {}) {
  // 历史脚本仍需支持用户保留的实例；原生创建不再返回源码。
  const { BUILTINS } = await import(modulePath),
    template = BUILTINS.find((entry: any) => entry.id === id),
    item = { name: template.name, config: { scriptData: { ...structuredClone(data), template: id }, sourceScript: template.source } },
    root = new Element('main'),
    stores: any = {}
  const model = vm.createContext({ URL, TextEncoder })
  vm.runInContext(
    fs.readFileSync('native/script-model.js', 'utf8').replaceAll('export function', 'function').replaceAll('export const', 'const'),
    model,
  )
  const ctx = vm.createContext({
    root,
    GM_info: { name: item.name, data: item.config.scriptData },
    GM_addStyle: () => {},
    GM_getValue: (key: string, fallback: any) => (Object.hasOwn(stores, key) ? structuredClone(stores[key]) : fallback),
    GM_setValue: (key: string, value: any) => {
      Object.assign(stores, model.widgetStorage({ ...stores, [key]: value }))
    },
    GM_deleteValue: (key: string) => delete stores[key],
    document: { createElement: (tag: string) => new Element(tag) },
    DOMParser: class {
      parseFromString(value: string) {
        return { body: { textContent: value.replace(/<[^>]*>/g, '') } }
      }
    },
    crypto: { randomUUID: () => Math.random().toString() },
    setInterval: () => 0,
    requestAnimationFrame: () => 0,
  })
  vm.runInContext(item.config.sourceScript, ctx, { timeout: 1000 })
  const all = (): Element[] => {
    const walk = (node: Element): Element[] => [node, ...node.children.flatMap(walk)]
    return walk(root)
  }
  const button = (text: string) => all().find((node) => node.tag === 'button' && node.textContent === text)!
  return { root, stores, all, button }
}
it('所有历史内置脚本仍可在通用运行环境初始化', async () => {
  const { BUILTINS } = await import(modulePath)
  for (const template of BUILTINS) await run(template.id)
})
it('倒数日接受原版未补零日期', async () => {
  const r = await run('daysMatter', { config: { target: '1997-10-1' } })
  expect(r.all().find((n) => n.type === 'date')?.value).toBe('1997-10-01')
  expect(r.all().find((n) => n.tag === 'strong')?.textContent).not.toBe('—')
})
it('迁移世界时钟使用已选城市 code，空配置仍有默认城市', async () => {
  const r = await run('worldClock', { zones: [], worldClock: [{ name: '东京', code: 'Asia/Tokyo' }] })
  expect(r.all().find((n) => n.attributes['aria-label'] === '时区列表')?.value).toBe('Asia/Tokyo')
  const empty = await run('worldClock', { zones: [], worldClock: [] })
  expect(empty.all().filter((n) => n.tag === 'strong').length).toBeGreaterThan(0)
})
it('下班倒计时读取原作息结束时间和休息日', async () => {
  const r = await run('countdown', {
    config: { workTime: ['2020-12-20 09:00:00', '2020-12-20 17:30:00'], repeatWeek: [String((new Date().getDay() + 1) % 7)] },
  })
  expect(r.all().find((n) => n.type === 'time')?.value).toBe('17:30')
  expect(r.all().some((n) => n.textContent === '休息时间')).toBe(true)
})
it('大便签只改标题及移除不重复写入正文', async () => {
  const content = '<p>' + '正文'.repeat(12000) + '</p>',
    r = await run('notes', { notes: [{ id: 'large', title: '原标题', content }] })
  r.button('原标题').onclick!()
  r.all().find((n) => n.attributes['aria-label'] === '便签标题')!.value = '新标题'
  r.button('保存').onclick!()
  expect(r.stores['note:large']).toMatchObject({ title: '新标题' })
  expect(r.stores['note:large'].content).toBeUndefined()
  r.button('新标题').onclick!()
  r.button('移除').onclick!()
  expect(r.stores['note:large'].deleted).toBe(true)
})
it('空的旧菜单使用默认食物，选择可以持久化', async () => {
  const r = await run('eat', { menus: '' })
  r.button('帮我选').onclick!()
  expect(r.stores.lastMeal).toBeTruthy()
})
it('大便签少量正文修改保存为差量，再次打开内容完整', async () => {
  const original = '正文'.repeat(12000),
    r = await run('notes', { notes: [{ id: 'large', title: '正文验证', content: original }] })
  r.button('正文验证').onclick!()
  r.all().find((n) => n.attributes['aria-label'] === '便签正文')!.value = original + '新增末尾'
  r.button('保存').onclick!()
  expect(r.stores['note:large'].contentPatches[0].insert).toBe('新增末尾')
  r.button('正文验证').onclick!()
  expect(r.all().find((n) => n.attributes['aria-label'] === '便签正文')!.value).toBe(original + '新增末尾')
})
it('大便签跨多个位置连续修改，不会把中间原文写回修改存储', async () => {
  const original = '正文'.repeat(12000),
    r = await run('notes', { notes: [{ id: 'large', title: '多处修改', content: original }] })
  r.button('多处修改').onclick!()
  r.all().find((n) => n.attributes['aria-label'] === '便签正文')!.value = original + 'X'
  r.button('保存').onclick!()
  r.button('多处修改').onclick!()
  r.all().find((n) => n.attributes['aria-label'] === '便签正文')!.value = 'Y' + original + 'X'
  r.button('保存').onclick!()
  r.button('多处修改').onclick!()
  expect(r.all().find((n) => n.attributes['aria-label'] === '便签正文')!.value).toBe('Y' + original + 'X')
  expect(JSON.stringify(r.stores).length).toBeLessThan(500)
})

it('原生倒数日桥接接受原版 date 字段、未补零日期及脚本目标覆盖', async () => {
  const path = '../native/builtin-data.js',
    { initialNativeStorage } = await import(path)
  const read = (config: any) =>
    JSON.parse(initialNativeStorage({ name: '纪念日', config: { builtinTemplate: 'daysMatter', ...config } })['newtab:v2:countdowns'])
      .events[0]
  expect(read({ scriptData: { config: { date: '1997-10-1', repeat: 'year' } } })).toMatchObject({ date: '1997-10-01', repeat: 'yearly' })
  expect(read({ legacyBuiltin: { config: { date: '2027-2-8' } }, scriptStorage: { target: '2028-3-9' } })).toMatchObject({
    date: '2028-03-09',
  })
  expect(
    initialNativeStorage({ config: { builtinTemplate: 'daysMatter', scriptData: { config: { date: '2027-2-31' } } } })[
      'newtab:v2:countdowns'
    ],
  ).toBeUndefined()
})
