import { expect, it } from 'vitest'
import vm from 'node:vm'
import fs from 'node:fs'

// 最小 DOM 执行交付脚本；所有断言来自实际事件和存储结果。
class Element {
  children: Element[] = []
  attributes: Record<string, string> = {}
  style: Record<string, string> = {}
  textContent = ''
  className = ''
  hidden = false
  checked = false
  type = ''
  value = ''
  onclick?: Function
  onchange?: Function
  onkeydown?: Function
  onsubmit?: Function
  constructor(public tag: string) {}
  setAttribute(key: string, value: string) {
    this.attributes[key] = value
    if (key === 'type') this.type = value
  }
  append(...nodes: Element[]) {
    this.children.push(...nodes)
  }
  replaceChildren(...nodes: Element[]) {
    this.children = nodes
  }
}
const corePath = '../native/panda-core.js'
// 核心模块独立验证；总模板接线另由 builtin 系列测试覆盖。
async function templates() {
  const { pandaCoreTemplates } = await import(corePath)
  return pandaCoreTemplates(
    ['clock', 'calendar', 'todo', 'notes', 'daysMatter', 'worldClock'].map((id) => ({
      id,
      name: id,
      category: '生活',
      size: '2x2',
      source: '旧模板',
    })),
  )
}
async function run(id: string, data: any = {}, storage: any = {}, time?: string, failWrite = false) {
  const template = (await templates()).find((t: any) => t.id === id),
    root = new Element('main'),
    stores: any = structuredClone(storage),
    styles: string[] = []
  const model = vm.createContext({ URL, TextEncoder })
  vm.runInContext(
    fs.readFileSync('native/script-model.js', 'utf8').replaceAll('export function', 'function').replaceAll('export const', 'const'),
    model,
  )
  const NativeDate = Date,
    clock = time
      ? class extends NativeDate {
          constructor(value?: any) {
            super(value === undefined ? time! : value)
          }
          static now() {
            return new NativeDate(time!).getTime()
          }
        }
      : Date
  const context = vm.createContext({
    Date: clock,
    root,
    GM_info: { name: template.name, data },
    GM_addStyle: (css: string) => styles.push(css),
    GM_getValue: (key: string, fallback: any) => (Object.hasOwn(stores, key) ? structuredClone(stores[key]) : fallback),
    GM_setValue: (key: string, value: any) => {
      if (failWrite) throw Error('本地存储写入失败')
      const next = model.widgetStorage({ ...stores, [key]: value })
      Object.keys(stores).forEach((k) => delete stores[k])
      Object.assign(stores, next)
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
  })
  vm.runInContext(template.source, context, { timeout: 1000 })
  const all = (): Element[] => {
    const walk = (node: Element): Element[] => [node, ...node.children.flatMap(walk)]
    return walk(root)
  }
  const button = (text: string) => all().find((node) => node.tag === 'button' && node.textContent === text)!
  const field = (label: string) => all().find((node) => node.attributes['aria-label'] === label)!
  return { root, stores, all, button, field, styles }
}

it('六类替换脚本可独立执行，保留未知模板且源码符合大小和网络限制', async () => {
  const { pandaCoreTemplates } = await import(corePath),
    unknown = { id: 'custom', source: 'original' },
    mapped = pandaCoreTemplates([unknown])
  expect(mapped[0]).toBe(unknown)
  for (const id of ['clock', 'calendar', 'todo', 'notes', 'daysMatter', 'worldClock']) {
    const t = (await templates()).find((v: any) => v.id === id)
    expect(t.source.length).toBeLessThan(50000)
    expect(t.source).not.toMatch(/import\s*\(|fetch\s*\(|XMLHttpRequest/)
    const r = await run(id)
    expect(r.root.children.length).toBeGreaterThan(0)
    expect(r.styles.join('')).toContain('@media(max-width:')
  }
})

it('时钟沿用 seconds 存储并支持键盘切换', async () => {
  const r = await run('clock', { showSecond: false }, { seconds: true })
  expect(
    r
      .all()
      .find((n) => n.tag === 'strong')
      ?.textContent.split(':'),
  ).toHaveLength(3)
  r.root.onkeydown!({ key: 'Enter', preventDefault() {} })
  expect(r.stores.seconds).toBe(false)
  expect(
    r
      .all()
      .find((n) => n.tag === 'strong')
      ?.textContent.split(':'),
  ).toHaveLength(2)
})

it('便签继续应用历史单差量和累积差量，跨位置修改仍只保存小差量', async () => {
  const original = '正文'.repeat(12000),
    data = {
      notes: [{ id: 'large', title: '旧便签', content: '<p>' + original + '</p>' }, { _meta: 'sync' }, { id: 'removed', deleted: true }],
    },
    r = await run('notes', data, { 'note:large': { contentPatch: { start: original.length, remove: 0, insert: 'X' } } })
  r.button('旧便签').onclick!()
  expect(r.field('便签正文').value).toBe(original + 'X')
  r.field('便签正文').value = 'Y' + original + 'X'
  r.button('保存').onclick!()
  expect(r.stores['note:large'].contentPatches).toHaveLength(2)
  expect(JSON.stringify(r.stores).length).toBeLessThan(500)
  const reloaded = await run('notes', data, r.stores)
  reloaded.button('旧便签').onclick!()
  expect(reloaded.field('便签正文').value).toBe('Y' + original + 'X')
  reloaded.field('便签标题').value = '新标题'
  reloaded.button('保存').onclick!()
  expect(reloaded.stores['note:large'].content).toBeUndefined()
  reloaded.button('新标题').onclick!()
  reloaded.button('移除').onclick!()
  expect(reloaded.stores['note:large'].deleted).toBe(true)
})

it('新增便签持久化后可继续编辑；容量不足保留编辑内容且不产生半条记录', async () => {
  const r = await run('notes')
  r.button('+').onclick!()
  r.field('便签标题').value = '新便签'
  r.field('便签正文').value = '第一段'
  r.button('保存').onclick!()
  expect(r.stores.addedNotes).toHaveLength(1)
  const reloaded = await run('notes', {}, r.stores)
  reloaded.button('新便签').onclick!()
  expect(reloaded.field('便签正文').value).toBe('第一段')
  reloaded.field('便签正文').value = '第一段第二段'
  reloaded.button('保存').onclick!()
  expect(reloaded.stores['note:' + r.stores.addedNotes[0].id].contentPatches.at(-1).insert).toBe('第二段')
  const full = await run('notes', {}, {}, undefined, true)
  full.button('+').onclick!()
  full.field('便签正文').value = 'x'.repeat(1048577)
  full.button('保存').onclick!()
  expect(full.stores).toEqual({})
  expect(full.field('便签正文').value).toHaveLength(1048577)
  expect(full.all().some((n) => n.attributes.role === 'alert')).toBe(true)
})

it('新增便签按字面保留 HTML 字符，正文也可完整清空', async () => {
  const r = await run('notes')
  r.button('+').onclick!()
  r.field('便签标题').value = '代码'
  r.field('便签正文').value = '<section>原样保留</section>'
  r.button('保存').onclick!()
  r.button('代码').onclick!()
  expect(r.field('便签正文').value).toBe('<section>原样保留</section>')
  r.field('便签正文').value = ''
  r.button('保存').onclick!()
  r.button('代码').onclick!()
  expect(r.field('便签正文').value).toBe('')
})

it('旧待办字段和完成覆盖保留，新增、完成和删除经过存储回读', async () => {
  const data = { todos: [{ id: 'old', text: '保留分组', done: false, group: '项目', date: '2026-12-05' }] },
    r = await run('todo', data, { 'todo:old': { done: true } })
  const check = r.field('保留分组')
  expect(check.checked).toBe(true)
  check.checked = false
  check.onchange!()
  expect(r.stores['todo:old']).toMatchObject({ group: '项目', date: '2026-12-05', done: false })
  r.field('待办内容').value = ' 新任务 '
  r.button('+').onclick!()
  expect(r.stores.addedTodos[0].content).toBe('新任务')
  r.button('×').onclick!()
  expect(r.stores['todo:old'].deleted).toBe(true)
  const reloaded = await run('todo', data, r.stores)
  expect(reloaded.field('保留分组')).toBeUndefined()
  expect(reloaded.field('新任务').checked).toBe(false)
})

it('倒计日保留未补零日期、目标覆盖和年度重复当日零天', async () => {
  const r = await run('daysMatter', { config: { target: '1997-10-1', title: '纪念日' } })
  expect(r.field('目标日期').value).toBe('1997-10-01')
  r.field('目标日期').value = '2027-01-01'
  r.field('目标日期').onchange!()
  expect(r.stores.target).toBe('2027-01-01')
  const today = await run('daysMatter', { config: { target: '2000-12-5', repeat: 'year' } }, {}, '2026-12-05T12:00:00')
  expect(today.all().find((n) => n.tag === 'strong')?.textContent).toBe('0')
})

it('倒计日旧白字默认值不会覆盖浅底配色，成套自定义颜色保留且单独背景自动选字色', async () => {
  const config = { target: '2027-01-01', textColor: '#fff' },
    r = await run('daysMatter', { config })
  expect(r.root.style.color).toBeUndefined()
  expect(r.all().find((n) => n.className === 'day-number')?.style.color).toBeUndefined()
  expect(config).toEqual({ target: '2027-01-01', textColor: '#fff' })
  const custom = await run('daysMatter', { config: { bgColor: '#263448', textColor: '#ffeaaa' } })
  expect(custom.root.style.backgroundColor).toBe('#263448')
  expect(custom.root.style.color).toBe('#ffeaaa')
  expect(custom.all().find((n) => n.className === 'day-number')?.style.color).toBe('#ffeaaa')
  expect(custom.all().find((n) => n.className === 'row between days-head')?.style.color).toBe('#ffeaaa')
  const dark = await run('daysMatter', { config: { bgColor: '#222' } })
  expect(dark.root.style.color).toBe('#f8f8f7')
  const light = await run('daysMatter', { config: { bgColor: '#eee' } })
  expect(light.root.style.color).toBe('#383a34')
  const transparent = await run('daysMatter', { config: { bgColor: '#0000' } })
  expect(transparent.root.style.color).toBe('#383a34')
  const invalid = await run('daysMatter', { config: { bgColor: '#12345', textColor: 'white' } })
  expect(invalid.root.style.color).toBeUndefined()
  expect(invalid.root.style.backgroundColor).toBeUndefined()
})

it('世界时钟沿用城市名称和 code，表盘真实更新且非法时区不会覆盖保存', async () => {
  const r = await run('worldClock', { worldClock: [{ name: '我的东京', code: 'Asia/Tokyo' }] }, {}, '2026-12-05T00:20:30Z')
  expect(r.field('时区列表').value).toBe('Asia/Tokyo')
  expect(r.all().some((n) => n.textContent === '我的东京')).toBe(true)
  expect(r.all().some((n) => n.textContent === '09:20')).toBe(true)
  expect(r.all().find((n) => n.className === 'hand minute')?.style.transform).toBe('rotate(123deg)')
  r.field('时区列表').value = 'Not/AZone'
  r.button('应用时区').onclick!()
  expect(r.stores.zones).toBeUndefined()
  expect(r.all().some((n) => n.textContent === '请输入有效时区名称')).toBe(true)
  r.field('时区列表').value = 'Europe/London, Asia/Shanghai'
  r.button('应用时区').onclick!()
  expect(r.stores.zones).toEqual(['Europe/London', 'Asia/Shanghai'])
  const reloaded = await run('worldClock', {}, r.stores)
  expect(reloaded.field('时区列表').value).toBe('Europe/London, Asia/Shanghai')
})

it('日历切月与返回今天保留当前日期主视图', async () => {
  const r = await run('calendar')
  const day = r.all().find((n) => n.className === 'number')?.textContent
  r.button('›').onclick!()
  expect(r.all().find((n) => n.className === 'number')?.textContent).toBe(day)
  r.button('回到今天').onclick!()
  expect(r.all().filter((n) => n.className === 'today')).toHaveLength(1)
})
