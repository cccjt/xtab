import { expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import vm from 'node:vm'
import { createDesktop, validateDesktop } from '../src/native-model'

// 执行实际浏览器协议模块，测试元信息与数据边界。
function model() {
  const ctx = vm.createContext({ URL, TextEncoder, Headers, Request })
  vm.runInContext(
    fs.readFileSync('native/script-model.js', 'utf8').replaceAll('export function', 'function').replaceAll('export const', 'const'),
    ctx,
  )
  return ctx
}
const header = '// ==UserScript==\n// @name 天气\n// @description 显示天气\n// @require vue3\n// ==/UserScript==\n'
it('头部名称说明行必须存在且唯一，值可以为空，内置 Vue 由头部声明', () => {
  const m = model()
  expect(m.scriptMetadata('\ufeff \n' + header)).toMatchObject({ name: '天气', description: '显示天气', vue: true })
  expect(
    m.scriptMetadata(header.replace('// @name 天气', '// @name').replace('// @description 显示天气', '// @description')),
  ).toMatchObject({ name: '', description: '', vue: true })
  for (const code of [
    'root.textContent=1',
    header.replace('// @name 天气\n', ''),
    header.replace('// @description 显示天气\n', ''),
    header.replace('// @name 天气', '// @name 天气\n// @name 第二个'),
    header.replace('vue3', 'vue2'),
  ])
    expect(() => m.scriptSource(code)).toThrow()
  expect(m.scriptSource(header + '// ' + '字'.repeat(1100000))).toContain('字'.repeat(100))
})
it('存储普通 JSON 不受旧容量和字段限制，拒绝非 JSON', () => {
  const m = model(),
    data = { content: '<script>文本</script>', password: '用户自有数据', items: Array(1200).fill(1), large: '中'.repeat(400000) }
  expect(m.widgetStorage(data)).toEqual(data)
  expect(m.widgetStorage(JSON.parse('{"__proto__":{"x":1}}'))).toEqual(JSON.parse('{"__proto__":{"x":1}}'))
  for (const value of [{ x: undefined }, { x: Infinity }, { x: () => {} }, []]) expect(() => m.widgetStorage(value)).toThrow()
  const cycle: any = {}
  cycle.x = cycle
  expect(() => m.widgetStorage(cycle)).toThrow()
})

it('分类和尺寸头部兼容旧脚本，显式非法值与重复配置仍拒绝运行', () => {
  const m = model()
  const configured = header.replace('// ==/UserScript==', '// @category 开发\n// @size 3x4\n// ==/UserScript==')
  expect(m.scriptMetadata(configured)).toMatchObject({ category: '开发', size: '3x4' })
  expect(() => m.scriptSource(header)).not.toThrow()
  for (const source of [
    configured.replace('开发', '未知'),
    configured.replace('3x4', '0x4'),
    configured.replace('3x4', '3x'),
    configured.replace('// @size 3x4', '// @size 3x4\n// @size 2x2'),
  ]) {
    expect(() => m.scriptSource(source)).toThrow()
  }
})

it('@sizes 支持逗号或空格分隔的声明尺寸，去重、最多 9 个并拒绝非法值', () => {
  const m = model()
  const declared = header.replace('// ==/UserScript==', '// @size 2x2\n// @sizes 2x3,4x2 1x1\n// ==/UserScript==')
  expect(m.scriptMetadata(declared)).toMatchObject({ size: '2x2', sizes: ['2x3', '4x2', '1x1'] })
  expect(m.scriptHeaderFields(declared)).toMatchObject({ sizes: '2x3,4x2 1x1' })
  for (const value of [
    '',
    '2x3,2x3',
    '0x3',
    '2x10',
    '2x3;4x2',
    Array.from({ length: 10 }, (_, index) => index + 1 + 'x1').join(','),
  ]) {
    expect(() => m.scriptSource(declared.replace('2x3,4x2 1x1', value))).toThrow('@sizes')
  }
  expect(m.scriptSizes('2X3, 4x2, 2x3 abc')).toEqual(['2x3', '4x2'])
})
it('表单头部更新保留 BOM、CRLF、额外指令及正文中的同名文本', () => {
  const m = model()
  const body = '\r\n\r\nconst text = "// @name 正文";\r\n'
  const source = '\ufeff\r\n' + header.replace(/\n/g, '\r\n').trimEnd() + body
  const updated = m.updateScriptHeader(source, { name: '新名称', category: '生活', size: '2x3' })
  expect(updated).toBe(
    '\ufeff\r\n// ==UserScript==\r\n// @name 新名称\r\n// @description 显示天气\r\n// @require vue3\r\n// @category 生活\r\n// @size 2x3\r\n// ==/UserScript==' +
      body,
  )
  const incomplete = source.replace('// ==/UserScript==', '// ==/UserScr')
  expect(m.updateScriptHeader(incomplete, { name: '忽略本次回写' })).toBe(incomplete)
  expect(m.scriptHeaderFields(incomplete)).toBeNull()
})
it('请求支持 HTTP、局域网与鉴权头，同时遵守 Fetch 基础规则', () => {
  const m = model()
  expect(
    m.scriptFetch({ url: 'http://127.0.0.1/weather', options: { method: 'POST', headers: { Authorization: 'Bearer own' }, body: '{}' } }),
  ).toMatchObject({ url: 'http://127.0.0.1/weather', method: 'POST' })
  for (const value of [
    { url: 'file:///a' },
    { url: 'https://x.test', options: { method: 'GET', body: 'x' } },
    { url: 'https://x.test', options: { method: 'TRACE' } },
  ])
    expect(() => m.scriptFetch(value)).toThrow()
})
it('消息只信任当前沙箱和当前运行 ID', () => {
  const m = model(),
    source = {}
  const event = { source, origin: 'null', data: { type: 'xtab-script:service', run: 'a' } }
  expect(m.scriptMessage(event, source, 'a')).toBe(true)
  expect(m.scriptMessage({ ...event, data: { type: 'xtab-script:card', run: 'a' } }, source, 'a')).toBe(true)
  expect(m.scriptMessage(event, source, 'b')).toBe(false)
  expect(m.scriptMessage({ ...event, source: {} }, source, 'a')).toBe(false)
  expect(m.scriptMessage({ ...event, origin: 'https://x.test' }, source, 'a')).toBe(false)
})
it('脚本 JSON 能通过桌面快照往返，配置内源码与内联图片被拒绝', () => {
  const desktop = createDesktop()
  ;(desktop.navConfig[0]!.children as any[]).push({
    id: 'script-test',
    type: 'component',
    component: 'xtabScript',
    name: '天气',
    size: '2x2',
    config: {
      scriptEnabled: true,
    },
  })
  expect(validateDesktop(JSON.parse(JSON.stringify(desktop)))).toEqual(desktop)
  const withBusiness = structuredClone(desktop)
  ;(withBusiness.navConfig[0]!.children as any[])[(withBusiness.navConfig[0]!.children as any[]).length - 1].config.scriptStorage = { legacy: true }
  expect(() => validateDesktop(withBusiness)).toThrow('业务数据')
  const withSource = structuredClone(desktop)
  ;(withSource.navConfig[0]!.children as any[]).push({
    id: 'source-test',
    type: 'component',
    component: 'xtabScript',
    name: '天气',
    size: '2x2',
    config: { sourceScript: header, scriptEnabled: true },
  })
  expect(() => validateDesktop(withSource)).toThrow('源码')
  const withImage = structuredClone(desktop)
  ;(withImage.navConfig[0]!.children as any[]).push({
    id: 'data-icon',
    type: 'icon',
    name: '内联图标',
    src: 'data:image/png;base64,AAAA',
  })
  expect(() => validateDesktop(withImage)).toThrow('内联数据')
  desktop.baseConfig.wallpaper = { src: 'javascript:alert(1)' }
  expect(() => validateDesktop(desktop)).toThrow()
})
it('初始数据先复制成普通 JSON 再交给沙箱，桌面响应式代理不会触发克隆错误', () => {
  const m = model()
  // 桌面配置由 Vue 响应式代理包装，直接 postMessage 会抛 DataCloneError。
  const reactive = new Proxy({ city: '杭州', nested: new Proxy({ list: [1, 2] }, {}) }, {})
  const initialData = m.jsonValue(reactive)
  expect(initialData).toEqual({ city: '杭州', nested: { list: [1, 2] } })
  expect(() => structuredClone(initialData)).not.toThrow()
  expect(() => structuredClone(reactive)).toThrow()
  // 初始化消息必须使用复制后的数据，不能把桌面代理直接发给沙箱。
  expect(fs.readFileSync('native/script-widget.js', 'utf8')).toContain('initialData:jsonValue({})')
})

it('脚本详情提供全屏按钮并适配手机全屏，运行页暴露共享账号函数', () => {
  const widget = fs.readFileSync('native/script-widget.js', 'utf8')
  expect(widget).toContain('is-fullscreen')
  expect(widget).toContain('xtab-script-detail-full')
  const runner = fs.readFileSync('native/script-runner.js', 'utf8')
  expect(runner).toContain("GM_user:()=>request('user')")
  expect(runner).toContain("GM_openAccount:()=>request('account')")
  // 独立页：卡片打开新标签页，页面内切换路由，并支持监听路由变化。
  expect(widget).toContain('xtab-script-detail-open')
  expect(runner).toContain("GM_openPage:value=>request('page'")
  expect(runner).toContain("GM_setRoute:value=>request('page'")
  expect(runner).toContain('GM_onRouteChange(callback)')
  expect(runner).toContain('get route(){return route;}')
  const css = fs.readFileSync('native/component-library.css', 'utf8')
  expect(css).toContain('.xtab-script-surface.is-detail.is-fullscreen')
  expect(css).toContain('.xtab-script-detail-actions .xtab-script-detail-full{display:none}')
})

it('沙箱维持独立来源，不允许直接访问扩展权限', () => {
  const manifest = JSON.parse(fs.readFileSync('public/manifest.json', 'utf8'))
  expect(manifest.sandbox.pages).toEqual(['sandbox/widget.html', 'sandbox/webapp.html'])
  expect(manifest.content_security_policy.extension_pages).not.toContain('unsafe-eval')
  // 组件沙箱仍无同源权限与扩展 API；网络直连与独立 Web 应用策略一致（仅限 HTTP/HTTPS/WS/WSS）。
  expect(manifest.content_security_policy.sandbox).toContain('connect-src http: https: ws: wss:')
  const widgetHtml = fs.readFileSync('public/sandbox/widget.html', 'utf8')
  expect(widgetHtml).toContain('connect-src http: https: ws: wss: data: blob:')
  expect(widgetHtml).toContain("script-src 'self' 'unsafe-eval'")
  expect(widgetHtml).toContain("frame-src 'none'")
  const runnerHtml = fs.readFileSync('native/script-runner.html', 'utf8')
  expect(runnerHtml).toContain('connect-src http: https: ws: wss: data: blob:')
})

it('Web 应用默认在捕获阶段禁止浏览器原生右键菜单', () => {
  const listeners = new Map<string, Function>()
  const scope = vm.createContext({
    window: { addEventListener: (name: string, fn: Function) => listeners.set(name, fn) },
    parent: { postMessage() {} },
    location: { origin: 'null', href: 'about:blank' },
    URL,
    Map,
    Promise,
    Error,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    setTimeout,
    clearTimeout,
    queueMicrotask,
    atob,
    btoa,
  })
  vm.runInContext(fs.readFileSync('public/sandbox/webapp-loader.js', 'utf8'), scope)
  let prevented = false
  listeners.get('contextmenu')!({
    preventDefault() {
      prevented = true
    },
  })
  expect(prevented).toBe(true)
})

it('沙箱入口与脚本带版本参数，部署后不会沿用旧静态缓存', () => {
  const widget = fs.readFileSync('native/script-widget.js', 'utf8')
  expect(widget).toContain("'/sandbox/widget.html'+(typeof __XTAB_BUILD__==='string'?'?v='+encodeURIComponent(__XTAB_BUILD__):'')")
  expect(widget).toContain('src:SANDBOX_PAGE_URL')
  expect(fs.readFileSync('src/plugin-page.ts', 'utf8')).toContain("'/sandbox/widget.html?v='")
  const version = (file: string) => createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 12)
  const html = fs.readFileSync('public/sandbox/widget.html', 'utf8')
  expect(html).toContain(`./runner.js?v=${version('native/script-runner.js')}`)
  expect(html).toContain(`./scrollbars.js?v=${version('native/widget-scrollbars.js')}`)
  expect(html).toContain(`./ui.js?v=${version('public/sandbox/ui.js')}`)
  expect(html).toContain(`./player.js?v=${version('public/sandbox/player.js')}`)
  expect(html.indexOf('./ui.js')).toBeLessThan(html.indexOf('./runner.js'))
  expect(html.indexOf('./player.js')).toBeLessThan(html.indexOf('./runner.js'))
})

it('调试日志经过与其他沙箱消息相同的来源和运行 ID 校验', () => {
  const m = model(),
    source = {}
  const event = { source, origin: 'null', data: { type: 'xtab-script:debug', run: 'current' } }
  expect(m.scriptMessage(event, source, 'current')).toBe(true)
  expect(m.scriptMessage(event, source, 'old')).toBe(false)
  expect(m.scriptMessage({ ...event, source: {} }, source, 'current')).toBe(false)
})

it('网页匹配规则支持多行声明，并据此判定插件仅扩展可用', () => {
  const m = model()
  const page = header.replace(
    '// ==/UserScript==',
    '// @match https://a.test/*\n// @match *://*.b.test/*\n// @exclude https://a.test/private/*\n// @run-at document-start\n// ==/UserScript==',
  )
  expect(m.scriptMetadata(page)).toMatchObject({
    matches: ['https://a.test/*', '*://*.b.test/*'],
    excludes: ['https://a.test/private/*'],
    runAt: 'document_start',
    extensionOnly: true,
  })
  expect(m.scriptPageCapable(page)).toBe(true)
  expect(m.scriptPageCapable(header)).toBe(false)
  // 没有头部或规则非法时按普通组件处理，不阻断桌面渲染。
  expect(m.scriptPageCapable('root.textContent=1')).toBe(false)
  expect(() => m.scriptSource(page.replace('https://a.test/*', '不是规则'))).toThrow('@match 格式无效')
  expect(() => m.scriptSource(page.replace('document-start', 'document-load'))).toThrow('@run-at')
})

it('网页版桌面为仅扩展组件显示遮罩，且不创建沙箱 iframe', () => {
  const widget = fs.readFileSync('native/script-widget.js', 'utf8')
  expect(widget).toContain('is-web-locked')
  expect(widget).toContain('仅扩展可用')
  expect(widget).toContain('请在扩展新标签页使用')
  expect(widget).toContain('xtab:script-permission-help')
  expect(widget).toContain('webLocked.value')
  const css = fs.readFileSync('native/component-library.css', 'utf8')
  expect(css).toContain('.xtab-ext-lock')
  expect(css).toContain('.xtab-web-only')
})
