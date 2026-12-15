import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { expect, it } from 'vitest'

// 使用真实组件脚本和最小 DOM，验证行情解析与失败保留行为。
class Element {
  children: Element[] = []
  textContent = ''
  className = ''
  disabled = false
  onclick?: () => Promise<void>
  append(...children: Element[]) {
    this.children.push(...children)
  }
  replaceChildren(...children: Element[]) {
    this.children = children
  }
  setAttribute() {}
}

// 构造行情协议夹具，数值与时间仅用于测试，不进入发布源码。
function quotes(price = '3627.56') {
  return ['sh000001', 'sz399001', 'sz399006']
    .map((code) => {
      const fields = Array(33).fill('')
      Object.assign(fields, { 2: code.slice(2), 3: price, 4: '3632.59', 30: '20261215161427', 31: '-5.03', 32: '-0.14' })
      return `v_${code}="${fields.join('~')}";`
    })
    .join('\n')
}

// 捕获宿主回调，测试数据从实际 load 进入实际渲染。
function run(response = quotes()) {
  const root = new Element()
  let options: any
  let dispose: () => void = () => {}
  let stopped = false
  const context = vm.createContext({
    root,
    TextDecoder,
    Date,
    Intl,
    console,
    document: { createElement: () => new Element() },
    GM_addStyle: () => {},
    GM_fetch: async () => ({ ok: true, arrayBuffer: async () => new TextEncoder().encode(response).buffer }),
    GM_poll: (o: any) => {
      options = o
      return {
        refresh: async () => {},
        stop: () => {
          stopped = true
        },
      }
    },
    GM_onDispose: (fn: () => void) => {
      dispose = fn
    },
  })
  vm.runInContext(readFileSync(new URL('../plugins/stock-market/main.js', import.meta.url), 'utf8'), context)
  const text = (n = root): string => [n.textContent, ...n.children.map((child) => text(child))].join(' ')
  return { options, text, dispose, stopped: () => stopped }
}

it('真实协议解析三个指数，保留原始行情时间及涨跌符号', async () => {
  const r = run()
  const data = await r.options.load({ signal: undefined })
  r.options.onData(data, { updatedAt: Date.now(), stale: false, fromCache: false })
  expect(r.text()).toContain('3,627.56')
  expect(r.text()).toContain('-0.14%')
  expect(r.text()).toContain('12-15 16:14')
  expect(r.text()).toContain('创业板指')
})

it.each(['', 'NaN', '0'])('拒绝缺失或无效点位 %s，不用零报价填充', async (value) => {
  await expect(run(quotes(value)).options.load({ signal: undefined })).rejects.toThrow()
})

it('拒绝缺失指数和异常行情时间', async () => {
  await expect(run(quotes().split('\n')[0]).options.load({})).rejects.toThrow()
  await expect(run(quotes().replaceAll('20261215161427', '')).options.load({})).rejects.toThrow()
})

it('刷新失败保留上次行情、显示失败提示，销毁停止调度', async () => {
  const r = run()
  r.options.onData(await r.options.load({}), { updatedAt: Date.now(), stale: false, fromCache: true })
  r.options.onError(new Error('网络不可用'))
  expect(r.text()).toContain('3,627.56')
  expect(r.text()).toContain('更新失败')
  r.dispose()
  expect(r.stopped()).toBe(true)
})
