import { expect, it } from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'
import { createDesktop, validateDesktop } from '../src/native-model'
// 运行交付的纯协议模块，避免测试与实际浏览器规则分叉。
function model() {
  const ctx = vm.createContext({ URL, TextEncoder })
  vm.runInContext(
    fs.readFileSync('native/script-model.js', 'utf8').replaceAll('export function', 'function').replaceAll('export const', 'const'),
    ctx,
  )
  return ctx
}
it('网址只允许普通 http/https，不接受脚本、凭据或控制字符', () => {
  const m = model()
  expect(m.websiteUrl('example.com')).toBe('https://example.com/')
  for (const url of ['javascript:alert(1)', 'data:text/html,x', 'https://u:p@example.com', 'https://exa\nmple.com'])
    expect(() => m.websiteUrl(url)).toThrow()
})
it('组件存储拒绝危险键和超额数据，保留普通 JSON', () => {
  const m = model()
  expect(m.widgetStorage({ count: 2 })).toEqual({ count: 2 })
  for (const data of [JSON.parse('{"__proto__":1}'), { data: 'x'.repeat(262145) }, ['bad']]) expect(() => m.widgetStorage(data)).toThrow()
})
it('消息限定实际子窗口、运行 ID、无同源权限及已知动作', () => {
  const m = model(),
    source = {}
  const e = { source, origin: 'null', data: { type: 'xtab-script:store', run: 'a', value: { count: 2 } } }
  expect(m.scriptMessage(e, source, 'a')).toBe(true)
  for (const patch of [
    { source: {} },
    { origin: 'https://evil.example' },
    { data: { ...e.data, run: 'b' } },
    { data: { type: 'xtab:change', run: 'a' } },
  ])
    expect(m.scriptMessage({ ...e, ...patch }, source, 'a')).toBe(false)
})
it('脚本服务限制业务名称和查询字段，不能指定地址及认证信息', () => {
  const m = model()
  expect(m.scriptService({ service: 'weather', params: { city: '成都' } })).toEqual({ service: 'weather', params: { city: '成都' } })
  for (const value of [
    { service: 'fetch', params: {} },
    { service: 'weather', params: { url: 'https://evil.example' } },
    { service: 'monitor', params: { token: 'secret' } },
    { service: 'weather', params: { city: { x: 'nested' } } },
  ])
    expect(() => m.scriptService(value)).toThrow()
})
it('脚本源码及独立存储可通过现有桌面快照往返', () => {
  const desktop = createDesktop()
  ;(desktop.navConfig[0]!.children as unknown[]).push({
    id: 'script-test',
    type: 'component',
    component: 'xtabScript',
    name: '计数',
    size: '2x2',
    config: { sourceScript: 'root.textContent = GM_getValue("count", 0)', scriptStorage: { count: 2 }, scriptEnabled: true },
  })
  expect(validateDesktop(JSON.parse(JSON.stringify(desktop)))).toEqual(desktop)
})

it('非法脚本存储在更新前拒绝，不能污染桌面快照', () => {
  const m = model(),
    desktop = createDesktop()
  const config = { scriptStorage: { count: 2 } }
  ;(desktop.navConfig[0]!.children as unknown[]).push({
    id: 'script-safe',
    type: 'component',
    component: 'xtabScript',
    name: '计数',
    size: '2x2',
    config,
  })
  for (const invalid of [
    { items: Array(1001).fill(0) },
    { password: 'example' },
    { content: '<script>alert(1)</script>' },
    { url: 'javascript:alert(1)' },
    Object.fromEntries(Array.from({ length: 301 }, (_, i) => [String(i), 0])),
  ]) {
    expect(() => {
      config.scriptStorage = m.widgetStorage(invalid)
    }).toThrow()
    expect(config.scriptStorage).toEqual({ count: 2 })
    expect(validateDesktop(desktop)).toEqual(desktop)
  }
})

it('实际沙箱执行示例，拒绝其他窗口初始化并回传独立存储', async () => {
  const messages: any[] = [],
    handlers: Record<string, Function> = {}
  const parent = { postMessage: (data: any) => messages.push(data) }
  const root: { textContent?: number } = {}
  const ctx = vm.createContext({
    TextEncoder,
    parent,
    window: { addEventListener: (type: string, fn: Function) => (handlers[type] = fn) },
    document: { addEventListener: () => {}, getElementById: () => root, createElement: () => ({}), head: { append: () => {} } },
  })
  vm.runInContext(fs.readFileSync('native/script-runner.js', 'utf8'), ctx)
  const data = {
    type: 'xtab-script:init',
    run: 'test-run',
    storage: { count: 1 },
    code: 'GM_setValue("count", GM_getValue("count", 0)+1); root.textContent=GM_getValue("count");',
  }
  await handlers.message!({ source: {}, data })
  expect(messages).toHaveLength(0)
  await handlers.message!({ source: parent, data })
  expect(root.textContent).toBe(2)
  expect(messages).toEqual([
    { type: 'xtab-script:store', run: 'test-run', value: { count: 2 } },
    { type: 'xtab-script:ready', run: 'test-run', value: undefined },
  ])
  await handlers.message!({ source: parent, data })
  expect(messages).toHaveLength(2)
})
it('脚本仅通过独立打包沙箱执行，禁用网络与子框架', () => {
  const manifest = JSON.parse(fs.readFileSync('public/manifest.json', 'utf8'))
  expect(manifest.sandbox.pages).toEqual(['sandbox/widget.html'])
  for (const rule of ["connect-src 'none'", "frame-src 'none'", "worker-src 'none'"])
    expect(manifest.content_security_policy.sandbox).toContain(rule)
  expect(manifest.content_security_policy.extension_pages).not.toContain('unsafe-eval')
  expect(fs.readFileSync('native/script-widget.js', 'utf8')).toContain("sandbox:'allow-scripts'")
})
it('真实运行页同步拒绝超额中文与非法字段，拒绝后旧值保持可读', async () => {
  const messages: any[] = [],
    handlers: Record<string, Function> = {}
  const parent = { postMessage: (data: any) => messages.push(data) },
    root: any = {}
  const ctx = vm.createContext({
    TextEncoder,
    parent,
    window: { addEventListener: (type: string, fn: Function) => (handlers[type] = fn) },
    document: { addEventListener: () => {}, getElementById: () => root, createElement: () => ({}), head: { append: () => {} } },
  })
  vm.runInContext(fs.readFileSync('native/script-runner.js', 'utf8'), ctx)
  await handlers.message!({
    source: parent,
    data: {
      type: 'xtab-script:init',
      run: 'limits',
      storage: { title: '旧值' },
      code: 'let failed=0;for(const value of [{title:"中".repeat(90000)},{password:"secret"}]){try{GM_setValue("draft",value)}catch{failed++}}root.textContent=failed+":"+GM_getValue("title");',
    },
  })
  expect(root.textContent).toBe('2:旧值')
  expect(messages.some((m) => m.type === 'xtab-script:store')).toBe(false)
  expect(messages.at(-1).type).toBe('xtab-script:ready')
})
it('迁移初始数据只读入沙箱副本，脚本修改不会污染原快照', async () => {
  const messages: any[] = [],
    handlers: Record<string, Function> = {}
  const parent = { postMessage: (data: any) => messages.push(data) },
    root: { textContent?: string } = {}
  const ctx = vm.createContext({
    TextEncoder,
    parent,
    window: { addEventListener: (type: string, fn: Function) => (handlers[type] = fn) },
    document: { addEventListener: () => {}, getElementById: () => root, createElement: () => ({}), head: { append: () => {} } },
  })
  vm.runInContext(fs.readFileSync('native/script-runner.js', 'utf8'), ctx)
  const initialData = { notes: [{ title: '原始标题', content: '历史正文' }] }
  await handlers.message!({
    source: parent,
    data: {
      type: 'xtab-script:init',
      run: 'seed',
      name: '便签',
      storage: {},
      initialData,
      code: 'root.textContent=GM_info.data.notes[0].title;GM_info.data.notes[0].title="只改副本";GM_setValue("newTitle","修改标题");',
    },
  })
  expect(root.textContent).toBe('原始标题')
  expect(initialData.notes[0].title).toBe('原始标题')
  expect(messages[0].value).toEqual({ newTitle: '修改标题' })
})
