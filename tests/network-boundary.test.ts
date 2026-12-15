import { referencePath } from '../tools/reference-path.mjs'
import { afterEach, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import ts from 'typescript'
import { api } from '../src/auth'

afterEach(() => vi.unstubAllGlobals())
it('拒绝非自有接口路径，不能向网络发送凭据', async () => {
  const request = vi.fn()
  vi.stubGlobal('fetch', request)
  for (const url of [
    'https://evil.example/api',
    '//evil.example/api',
    '/\\evil.example/api',
    '/app/../proxy',
    '/app/%2e%2e/proxy',
    '/app/auth/login\n',
  ])
    await expect(api(url, 'secret')).rejects.toThrow()
  expect(request).not.toHaveBeenCalled()
})
it('自有接口固定域名且禁止重定向，保留真实响应', async () => {
  const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: 200, data: { revision: 3 } })))
  vi.stubGlobal('fetch', request)
  await expect(api('/xtab/desktop', 'session')).resolves.toEqual({ revision: 3 })
  expect(request).toHaveBeenCalledWith(
    'https://api.ycwlsoft.com/xtab/desktop',
    expect.objectContaining({
      redirect: 'error',
      credentials: 'omit',
      headers: expect.objectContaining({ Authorization: 'Bearer session' }),
    }),
  )
})
it('交付资源不再包含原版 API 主机、JSONP 注入或 OSS 上传实现', () => {
  const root = referencePath('public/xtab')
  const violations: string[] = []
  // 检查交付物而非忽略的原始参考包，防止重新生成时带回旧接口。
  function scan(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name)
      if (entry.isDirectory()) scan(file)
      else if (/\.(js|html|css)$/.test(file)) {
        const text = fs.readFileSync(file, 'utf8')
        if (
          /(?:base|api|files)\.xtab\.link|files\.codelife\.cc|gtimg\.c[nm]|push2delay\.eastmoney|suggestion\.baidu|baidu\.com\/sugrec|baidu_sugrec|downpack\.baidu|accessKeySecret|callbackParam/.test(
            text,
          )
        )
          violations.push(file)
      }
    }
  }
  scan(root)
  expect(violations).toEqual([])
})
it('脚本请求允许 HTTP/HTTPS 直连，执行代码与页面出口仍隔离', () => {
  const manifest = JSON.parse(fs.readFileSync('public/manifest.json', 'utf8'))
  // AI 截图要求 <all_urls>，它也覆盖原来的 HTTP/HTTPS 访问范围。
  expect(manifest.host_permissions).toEqual(['<all_urls>'])
  const csp = manifest.content_security_policy.extension_pages
  expect(csp).toContain("connect-src 'self' http: https: blob: data:")
  expect(csp).toContain("form-action 'none'")
  expect(csp).toContain("frame-src 'self'")
})
it('全部生成模块语法有效，动态组件不会在打开时才发现语法错误', () => {
  const errors: string[] = []
  for (const name of fs.readdirSync(referencePath('public/xtab/chunks'))) {
    const file = ts.createSourceFile(
      name,
      fs.readFileSync(referencePath('public/xtab/chunks/') + name, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.JS,
    )
    // TypeScript 的语法诊断独立于未压缩宿主的类型检查，覆盖静态复制资源。
    if ((file as typeof file & { parseDiagnostics: unknown[] }).parseDiagnostics.length) errors.push(name)
  }
  expect(errors).toEqual([])
})
it('离线图片完整且倒计时使用原图，旧传输层不包含网络实现', () => {
  const mapping = JSON.parse(fs.readFileSync('native/offline-assets.json', 'utf8')) as Record<string, string>
  for (const file of Object.values(mapping)) expect(fs.statSync('public' + file.replace('/xtab/', '/media/')).size).toBeGreaterThan(0)
  const countdown = Object.entries(mapping).find(([url]) => url.endsWith('/offwork-1.png'))
  expect(countdown).toBeDefined()
  const code = fs
    .readdirSync(referencePath('public/xtab/chunks'))
    .map((file) => fs.readFileSync(referencePath('public/xtab/chunks/') + file, 'utf8'))
    .join('\n')
  expect(code).toContain(countdown![1])
  expect(fs.readFileSync(referencePath('public/xtab/chunks/vendor-axios-DPPXISNf.js'), 'utf8')).not.toMatch(/fetch\(|XMLHttpRequest/)
  expect(fs.readFileSync(referencePath('public/xtab/chunks/overlay-BdcW4Q1m.js'), 'utf8')).not.toMatch(
    /all_urls|chrome\.storage|permissions\.request/,
  )
})
it('本地资源入口拒绝外部 API、伪造同源与重定向，保留本机壁纸', async () => {
  const source = fs.readFileSync('native/network-policy.js', 'utf8').replaceAll('export function', 'function')
  const context = vm.createContext({ URL, Request, Error, location: { href: 'https://preview.example/newtab.html' } })
  vm.runInContext(source, context)
  for (const value of [
    'https://evil.example/icon.png',
    '//evil.example/icon.png',
    'https://preview.example.evil/xtab/i.png',
    'https://preview.example@evil.example/xtab/i.png',
    '/xtab/icon.svg?proxy=evil',
    'blob:https://evil.example/id',
    '/xtab/../../api',
    '/xtab/../app/login',
  ])
    expect(() => context.localResourceUrl(value)).toThrow()
  // 网页包目录与自有接口共用 /xtab/ 前缀，同步校验不再区分资源与接口路径；跨域、带查询串、路径穿越仍拒绝。
  for (const value of ['/xtab/catalog/000.webp', '/xtab/desktop', 'blob:https://preview.example/id', 'data:image/png;base64,AAAA'])
    expect(() => context.localResourceUrl(value)).not.toThrow()
  expect(() => context.localResourceUrl('/xtab/catalog/000.webp', 'chrome-extension://abc/xtab/index.html')).not.toThrow()
  // 壁纸公开源只在扩展上下文放行固定 JSON 路径，网页版仍只能走自有后端。
  const extension = vm.createContext({
    URL,
    Request,
    Error,
    location: { href: 'chrome-extension://abc/xtab/index.html' },
    chrome: { runtime: { id: 'abc' } },
  })
  vm.runInContext(source, extension)
  for (const value of [
    'https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n=8',
    'https://wallhaven.cc/api/v1/search?purity=100&page=1',
  ])
    expect(() => extension.localResourceUrl(value)).not.toThrow()
  for (const value of [
    'https://www.bing.com/evil',
    'https://wallhaven.cc/other',
    'https://wallhaven.cc.evil/api/v1/search',
    'https://wallhaven.cc/api/v1/../admin',
  ])
    expect(() => extension.localResourceUrl(value)).toThrow()
  const request = vi.fn().mockResolvedValue(new Response('ok'))
  const scope = {
    fetch: request,
    location: { href: 'https://preview.example/newtab.html' },
    XMLHttpRequest: class {
      open() {}
    },
  }
  context.installLocalNetworkPolicy(scope)
  await expect(scope.fetch('https://evil.example')).rejects.toThrow()
  expect(request).not.toHaveBeenCalled()
  await scope.fetch('/xtab/catalog/000.webp')
  expect(request).toHaveBeenCalledWith(
    'https://preview.example/xtab/catalog/000.webp',
    expect.objectContaining({ redirect: 'error', credentials: 'omit' }),
  )
})

it('本地调试仅放行已打开会话的指定端口和两个接口，关闭后撤销', () => {
  const source = fs.readFileSync('native/network-policy.js', 'utf8').replaceAll('export function', 'function')
  const ctx = vm.createContext({ URL, Request, Error, location: { href: 'https://xtab.ycwlsoft.com/xtab/index.html' } })
  vm.runInContext(source, ctx)
  const endpoint = 'http://127.0.0.1:17321/xtab-debug/hello?challenge=x'
  expect(() => ctx.localResourceUrl(endpoint)).toThrow()
  const close = ctx.allowLocalDebug(17321)
  expect(ctx.localResourceUrl(endpoint)).toBe(endpoint)
  for (const url of [
    'http://127.0.0.1:17322/xtab-debug/hello',
    'http://127.0.0.1:17321/xtab-debug/command',
    'http://localhost:17321/xtab-debug/hello',
    'http://127.0.0.1:17321/other',
  ])
    expect(() => ctx.localResourceUrl(url)).toThrow()
  close()
  close()
  expect(() => ctx.localResourceUrl(endpoint)).toThrow()
})
