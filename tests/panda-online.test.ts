import { expect, it } from 'vitest'
import vm from 'node:vm'
const path = '../native/panda-online.js'
// 运行真实生成脚本，记录 DOM 属性与交互，不复制组件的格式化实现。
class Element {
  children: Element[] = []
  attributes: Record<string, string> = {}
  style: Record<string, string> = {}
  textContent = ''
  className = ''
  value = ''
  hidden = false
  onclick?: Function
  onchange?: Function
  oninput?: Function
  onsubmit?: Function
  constructor(public tag: string) {}
  setAttribute(key: string, value: string) {
    this.attributes[key] = value
  }
  append(...items: Element[]) {
    this.children.push(...items)
  }
  replaceChildren(...items: Element[]) {
    this.children = items
  }
}
async function run(id: string, service?: Function, info: any = {}, stored: any = {}) {
  const { pandaOnlineTemplates } = await import(path),
    template = pandaOnlineTemplates([]).find((item: any) => item.id === id),
    root = new Element('main'),
    store: any = structuredClone(stored)
  const context = vm.createContext({
    root,
    URL,
    GM_info: info,
    GM_addStyle: () => {},
    GM_getValue: (key: string, fallback: any) => store[key] ?? fallback,
    GM_setValue: (key: string, value: any) => (store[key] = value),
    GM_getService: service,
    document: { createElement: (tag: string) => new Element(tag) },
    setInterval: () => 0,
  })
  vm.runInContext(template.source, context, { timeout: 1000 })
  await flush()
  const all = (): Element[] => {
    const visit = (n: Element): Element[] => [n, ...n.children.flatMap(visit)]
    return visit(root)
  }
  return {
    root,
    store,
    all,
    text: () =>
      all()
        .map((n) => n.textContent)
        .join(' '),
  }
}
async function flush() {
  for (let i = 0; i < 8; i++) await Promise.resolve()
}
it('八类独立脚本无桥接时显示真实缺服务状态，不渲染示例行情', async () => {
  const { pandaOnlineTemplates } = await import(path),
    templates = pandaOnlineTemplates([])
  expect(templates).toHaveLength(8)
  for (const t of templates) {
    expect(t.source.length).toBeLessThan(50000)
    const r = await run(t.id)
    expect(r.text()).toContain('服务未接入')
    expect(r.text()).not.toContain('示例数据')
  }
})
it('监控使用规范字段，非法百分比显示缺值而不绘制越界进度', async () => {
  const r = await run('pandaMonitor', async () => ({
    status: 'ok',
    data: { items: [{ name: 'node', status: 'online', cpu: 12.5, memory: NaN, disk: 900 }] },
  }))
  expect(r.text()).toContain('12.5%')
  expect(r.text()).not.toContain('900%')
  expect(r.text()).not.toContain('NaN')
  expect(r.text()).toContain('在线')
})
it('远程标题只作为文字，拒绝脚本链接与外部图片', async () => {
  const attack = '<img src=x onerror=alert(1)>',
    r = await run('topsearch', async () => ({ status: 'ok', data: { items: [{ title: attack, url: 'javascript:alert(1)' }] } }))
  expect(r.text()).toContain(attack)
  expect(r.all().some((n) => n.tag === 'img' || n.attributes.href)).toBe(false)
  const picture = await run('pandaScenery', async () => ({
    status: 'ok',
    data: { title: attack, image: 'https://tracker.invalid/pixel.png' },
  }))
  expect(picture.all().some((n) => n.tag === 'img')).toBe(false)
})
it('异步服务错误和无效响应可见，且不泄露原始异常', async () => {
  const failed = await run('weather', async () => {
    throw Error('secret backend detail')
  })
  expect(failed.text()).toContain('暂时无法获取')
  expect(failed.text()).not.toContain('secret')
  const invalid = await run('pandaStocks', async () => ({ status: 'ok', data: null }))
  expect(invalid.text()).toContain('暂无数据')
})
it('只有显式预览可展示示例且不会请求接口', async () => {
  let calls = 0
  const r = await run(
    'weather',
    async () => {
      calls++
      return {}
    },
    { preview: true },
  )
  expect(r.text()).toContain('示例数据')
  expect(r.text()).toContain('23')
  expect(calls).toBe(0)
})
it('城市偏好保存并传给服务，后到的旧请求不覆盖新选择', async () => {
  const resolvers: Function[] = [],
    params: any[] = []
  const r = await run('weather', (_service: string, p: any) => {
    params.push(p)
    return new Promise((resolve) => resolvers.push(resolve))
  })
  const city = r.all().find((n) => n.attributes['aria-label'] === '城市')!
  city.value = '上海'
  const form = r.all().find((n) => n.tag === 'form')!
  form.onsubmit!({ preventDefault() {} })
  expect(r.store.preferences.city).toBe('上海')
  expect(params.at(-1).city).toBe('上海')
  resolvers[1]({ status: 'ok', data: { city: '上海', temperature: 21, condition: '晴' } })
  await flush()
  resolvers[0]({ status: 'ok', data: { city: '旧城市', temperature: 8, condition: '雨' } })
  await flush()
  expect(r.text()).toContain('上海')
  expect(r.text()).not.toContain('旧城市')
})
it('汇率换算使用返回汇率和本地金额，不伪造变动值', async () => {
  const r = await run('pandaRates', async () => ({ status: 'ok', data: { base: 'CNY', items: [{ code: 'USD', rate: 0.14 }] } }))
  const amount = r.all().find((n) => n.attributes['aria-label'] === '换算金额')!
  amount.value = '100'
  amount.oninput!()
  expect(r.text()).toContain('14.00')
})
it('全部预览可初始化，示例显式标记且真实服务请求参数最小化', async () => {
  const { pandaOnlineTemplates } = await import(path)
  for (const template of pandaOnlineTemplates([])) {
    const preview = await run(template.id, undefined, { preview: true })
    expect(preview.text()).toContain('示例数据')
    expect(preview.text()).not.toContain('暂时无法获取')
  }
  let actual: any
  await run('pandaMonitor', async (_name: string, params: any) => {
    actual = params
    return { status: 'ok', data: { items: [] } }
  })
  expect(actual).toEqual({})
})
it('偏好读回，监控名称筛选允许清空，股票缺值不会冒充零报价', async () => {
  const payload = {
    status: 'ok',
    data: {
      items: [
        { name: '甲服务器', status: 'offline', cpu: null },
        { name: '乙服务器', status: 'unknown' },
      ],
    },
  }
  const r = await run('pandaMonitor', async () => payload, {}, { preferences: { node: '甲' } })
  expect(r.text()).toContain('甲服务器')
  expect(r.text()).not.toContain('乙服务器')
  const filter = r.all().find((n) => n.attributes['aria-label'] === '服务器筛选')!
  filter.value = ''
  r.all().find((n) => n.tag === 'form')!.onsubmit!({ preventDefault() {} })
  await flush()
  expect(r.text()).toContain('乙服务器')
  const stocks = await run('pandaStocks', async () => ({
    status: 'ok',
    data: { items: [{ name: '证券', symbol: '000001', price: null, change: null }] },
  }))
  expect(stocks.text()).not.toContain('0.00')
})
it('用户提供的服务数据标注非实时，并接受自有服务内联栅格图', async () => {
  const data = { status: 'ok', data: { title: '本地画作', image: 'data:image/png;base64,aGVsbG8=' } },
    r = await run('pandaPainting', undefined, { data: { serviceData: data } })
  expect(r.text()).toContain('自定义数据 · 非实时')
  expect(r.all().find((n) => n.tag === 'img')?.attributes.src).toBe(data.data.image)
})
it('查询表单默认收起，标题按钮展开并在保存后收回', async () => {
  const r = await run('weather'),
    form = r.all().find((n) => n.tag === 'form')!
  expect(form.hidden).toBe(true)
  const toggle = r.all().find((n) => n.attributes['aria-label'] === '编辑城市')!
  toggle.onclick!()
  expect(form.hidden).toBe(false)
  expect(toggle.attributes['aria-expanded']).toBe('true')
  r.all().find((n) => n.attributes['aria-label'] === '城市')!.value = '杭州'
  form.onsubmit!({ preventDefault() {} })
  await flush()
  expect(form.hidden).toBe(true)
  expect(toggle.attributes['aria-expanded']).toBe('false')
  expect(toggle.textContent).toContain('杭州')
})
it('监控先筛选全部50个节点再限制显示数量', async () => {
  const items = Array.from({ length: 50 }, (_, i) => ({ name: '节点' + i, status: 'online' }))
  const r = await run('pandaMonitor', async () => ({ status: 'ok', data: { items } }), {}, { preferences: { node: '节点49' } })
  expect(r.text()).toContain('节点49')
  expect(r.text()).not.toContain('暂无服务器')
})
